"""Normalized academic catalog CRUD endpoints (campuses, buildings, semesters, departments, programs, batches, courses, instructors, classrooms, sections, constraints, audit logs) via Supabase PostgreSQL."""

from __future__ import annotations

import re
import uuid
from collections import defaultdict
from typing import Any, Dict, List, Optional

from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    CATALOG_MANAGER_ROLES,
    DEPARTMENT_SCOPED_MANAGER_ROLES,
    FACULTY_ROLES,
    assert_department_access,
    assert_institution_access,
    get_authorized_department_ids,
    get_query_param,
    is_department_admin,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    resolve_batch_department_id,
    resolve_matching_batches_for_course,
    resolve_program_for_batch,
    safe_json_loads,
    safe_select_optional,
    sanitize_building_id,
    sanitize_term_id,
    scoped_uni_id,
    strip_synthetic_session_suffix,
    write_audit_log,
)
from database import now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["catalog"])


def _fetch_owned_row(client: Any, table: str, row_id: str, auth_user: Dict[str, Any], label: str = "Record") -> Dict[str, Any]:
    row = client.select_one(table, filters={"id": f"eq.{row_id}"})
    if not row:
        raise HTTPException(status_code=404, detail={"error": f"{label} not found."})
    assert_institution_access(auth_user, row.get("institution_id"))
    return row


def _assert_no_duplicate_on_create(
    client: Any,
    table: str,
    uni_id: str,
    req_id: Optional[str],
    filters: Dict[str, str],
    message: str,
) -> None:
    dup = client.select_one(table, filters={"institution_id": f"eq.{uni_id}", **filters}, select="id")
    if dup and (not req_id or str(dup.get("id") or "") != str(req_id)):
        raise HTTPException(
            status_code=409,
            detail={"error": message, "existingId": dup.get("id")},
        )


def _load_published_timetable_entries(client: Any, uni_id: str) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    pub_versions = client.select(
        "timetable_versions",
        filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
        select="id,name,semester_id",
    )
    if not pub_versions:
        return [], []
    pub_ver_ids = {str(v["id"]) for v in pub_versions if v.get("id")}
    all_entries = client.select("timetable_entries", filters={"institution_id": f"eq.{uni_id}"})
    pub_entries = [e for e in all_entries if str(e.get("timetable_version_id") or "") in pub_ver_ids]
    return pub_versions, pub_entries


def _sync_instructor_availability(
    client: Any,
    uni_id: str,
    inst_id: str,
    unavailable_slots: List[Any],
) -> None:
    existing_rows = client.select(
        "instructor_availability",
        filters={"institution_id": f"eq.{uni_id}", "instructor_id": f"eq.{inst_id}"},
    )
    rows: List[Dict[str, Any]] = []
    seen = set()
    for item in unavailable_slots:
        if isinstance(item, dict):
            day = str(item.get("day") or "Mon").strip()[:3].title()
            ts = str(item.get("timeSlot") or item.get("startTime") or "09:00").strip()
            reason = str(item.get("reason") or "Unavailable")
        elif isinstance(item, str) and "-" in item:
            parts = item.split("-", 1)
            day = parts[0].strip()[:3].title()
            ts = parts[1].strip()
            reason = "Unavailable"
        else:
            continue
        start_time = ts.split("-")[0].split("–")[0].strip() or "09:00"
        end_time = ts.split("-")[1].strip() if "-" in ts else (ts.split("–")[1].strip() if "–" in ts else start_time)
        key = (day, start_time)
        if key in seen:
            continue
        seen.add(key)
        rows.append(
            {
                "institution_id": uni_id,
                "instructor_id": inst_id,
                "day_of_week": day,
                "start_time": start_time,
                "end_time": end_time,
                "is_available": False,
                "reason": reason,
            }
        )
    client.delete(
        "instructor_availability",
        {"institution_id": f"eq.{uni_id}", "instructor_id": f"eq.{inst_id}"},
    )
    if rows:
        try:
            client.insert("instructor_availability", rows)
        except Exception:
            if existing_rows:
                restore_payload = [
                    {k: v for k, v in r.items() if k != "id"}
                    for r in existing_rows
                ]
                try:
                    client.insert("instructor_availability", restore_payload)
                except Exception:
                    pass
            raise


# ============================================================================
# CAMPUSES & BUILDINGS
# ============================================================================

@router.get("/api/campuses")
def list_campuses(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = safe_select_optional(client, "campuses", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"campuses": rows}


@router.post("/api/campuses", status_code=201)
async def create_campus(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or body.get("institutionId") or ""))
    name = str(body.get("name") or "").strip()
    code = str(body.get("code") or "").strip().upper()
    if not name or not code:
        raise HTTPException(status_code=400, detail={"error": "Campus name and code are required."})
    req_id = str(body.get("id") or "").strip() or None
    camp_id = req_id or f"camp-{uuid.uuid4().hex[:8]}"
    client = require_supabase_client()
    try:
        _assert_no_duplicate_on_create(
            client,
            "campuses",
            uni_id,
            req_id,
            {"code": f"eq.{code}"},
            f"A campus with code '{code}' already exists in this university.",
        )
        inserted = client.insert(
            "campuses",
            {
                "id": camp_id,
                "institution_id": uni_id,
                "name": name,
                "code": code,
                "address": str(body.get("address") or ""),
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="institution_id,code",
        )
        created = inserted[0] if inserted else None
        write_audit_log(client, uni_id, auth_user, "create", "campus", camp_id, f"Saved campus {code} ({name})")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Campus saved.", "campus": created}


@router.delete("/api/campuses/{campusId}")
def delete_campus(campusId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        row = _fetch_owned_row(client, "campuses", campusId, auth_user, "Campus")
        client.delete("campuses", {"id": f"eq.{campusId}"})
        write_audit_log(client, row["institution_id"], auth_user, "delete", "campus", campusId, f"Deleted campus {row.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Campus deleted."}


@router.get("/api/buildings")
def list_buildings(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = safe_select_optional(client, "buildings", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"buildings": rows}


@router.post("/api/buildings", status_code=201)
async def create_building(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or body.get("institutionId") or ""))
    name = str(body.get("name") or "").strip()
    code = str(body.get("code") or "").strip().upper()
    if not name or not code:
        raise HTTPException(status_code=400, detail={"error": "Building name and code are required."})
    req_id = str(body.get("id") or "").strip() or None
    bld_id = req_id or f"bld-{uuid.uuid4().hex[:8]}"
    client = require_supabase_client()
    try:
        _assert_no_duplicate_on_create(
            client,
            "buildings",
            uni_id,
            req_id,
            {"code": f"eq.{code}"},
            f"A building with code '{code}' already exists in this university.",
        )
        inserted = client.insert(
            "buildings",
            {
                "id": bld_id,
                "institution_id": uni_id,
                "campus_id": body.get("campusId") or None,
                "name": name,
                "code": code,
                "floors": max(1, int(body.get("floors") or 1)),
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="institution_id,code",
        )
        created = inserted[0] if inserted else None
        write_audit_log(client, uni_id, auth_user, "create", "building", bld_id, f"Saved building {code} ({name})")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Building saved.", "building": created}


@router.delete("/api/buildings/{buildingId}")
def delete_building(buildingId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        row = _fetch_owned_row(client, "buildings", buildingId, auth_user, "Building")
        client.delete("buildings", {"id": f"eq.{buildingId}"})
        write_audit_log(client, row["institution_id"], auth_user, "delete", "building", buildingId, f"Deleted building {row.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Building deleted."}


# ============================================================================
# SEMESTERS / ACADEMIC TERMS
# ============================================================================

@router.get("/api/semesters")
def list_semesters(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"semesters": rows}


@router.post("/api/semesters", status_code=201)
async def create_semester(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or body.get("institutionId") or ""))
    name = str(body.get("name") or "").strip()
    code = str(body.get("code") or "").strip().upper()
    if not name or not code:
        raise HTTPException(status_code=400, detail={"error": "Semester name and code are required."})

    req_id = str(body.get("id") or "").strip() or None
    sem_id = req_id or f"term-{uuid.uuid4().hex[:8]}"
    status_val = str(body.get("status") or "active")
    if status_val not in ("draft", "active", "archived"):
        status_val = "active"
    is_active = bool(body.get("isActive", status_val == "active"))
    client = require_supabase_client()
    try:
        _assert_no_duplicate_on_create(
            client,
            "semesters",
            uni_id,
            req_id,
            {"code": f"eq.{code}"},
            f"An academic term with code '{code}' already exists in this university.",
        )
        inserted = client.insert(
            "semesters",
            {
                "id": sem_id,
                "institution_id": uni_id,
                "name": name,
                "code": code,
                "academic_year": str(body.get("academicYear") or "2026–2027"),
                "semester_number": max(1, int(body.get("semesterNumber") or 1)),
                "start_date": body.get("startDate") or "2026-09-01",
                "end_date": body.get("endDate") or "2026-12-20",
                "is_active": is_active,
                "status": status_val,
                "weeks_count": max(1, int(body.get("weeksCount") or 16)),
                "department_ids": body.get("departmentIds") if isinstance(body.get("departmentIds"), list) else [],
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="institution_id,code",
        )
        created = inserted[0] if inserted else None
        if status_val == "active":
            inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"}, select="*")
            active_ids = safe_json_loads((inst or {}).get("active_term_ids"), [])
            if isinstance(active_ids, list) and sem_id not in active_ids:
                active_ids.append(sem_id)
                client.update("institutions", {"id": f"eq.{uni_id}"}, {"active_term_ids": active_ids})
        write_audit_log(client, uni_id, auth_user, "create", "term", sem_id, f"Created semester {name} ({code})")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Semester saved.", "semester": created}


@router.patch("/api/semesters/{semesterId}")
async def update_semester(semesterId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "semesters", semesterId, auth_user, "Semester")
        patch: Dict[str, Any] = {}
        if "name" in body:
            patch["name"] = str(body["name"]).strip()
        if "code" in body:
            patch["code"] = str(body["code"]).strip().upper()
        if "academicYear" in body:
            patch["academic_year"] = str(body["academicYear"])
        if "startDate" in body:
            patch["start_date"] = body["startDate"]
        if "endDate" in body:
            patch["end_date"] = body["endDate"]
        if "weeksCount" in body:
            patch["weeks_count"] = max(1, int(body["weeksCount"]))
        if "departmentIds" in body and isinstance(body["departmentIds"], list):
            patch["department_ids"] = body["departmentIds"]
        if "status" in body and body["status"] in ("draft", "active", "archived"):
            patch["status"] = body["status"]
            patch["is_active"] = body["status"] == "active"
        elif "isActive" in body:
            patch["is_active"] = bool(body["isActive"])
            patch["status"] = "active" if patch["is_active"] else "archived"

        updated = client.update("semesters", {"id": f"eq.{semesterId}"}, patch) if patch else [existing]
        if "status" in patch or "is_active" in patch:
            uni_id = existing["institution_id"]
            all_sems = client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, select="id,is_active")
            active_ids = [s["id"] for s in all_sems if s.get("status") == "active" or s.get("is_active")]
            client.update("institutions", {"id": f"eq.{uni_id}"}, {"active_term_ids": active_ids})
        write_audit_log(client, existing["institution_id"], auth_user, "update", "term", semesterId, f"Updated semester {existing.get('name')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Semester updated.", "semester": updated[0] if updated else existing}


@router.delete("/api/semesters/{semesterId}")
def delete_semester(semesterId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "semesters", semesterId, auth_user, "Semester")
        uni_id = existing["institution_id"]
        pub_versions, _ = _load_published_timetable_entries(client, uni_id)
        if any(str(v.get("semester_id") or "") == semesterId for v in pub_versions):
            raise HTTPException(
                status_code=409,
                detail={"error": f"Cannot delete academic term '{existing.get('name')}' while a published timetable belongs to it."},
            )
        client.delete("semesters", {"id": f"eq.{semesterId}"})
        inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"}, select="*")
        active_ids = safe_json_loads((inst or {}).get("active_term_ids"), [])
        if isinstance(active_ids, list) and semesterId in active_ids:
            client.update("institutions", {"id": f"eq.{uni_id}"}, {"active_term_ids": [x for x in active_ids if x != semesterId]})
        write_audit_log(client, uni_id, auth_user, "delete", "term", semesterId, f"Deleted semester {existing.get('name')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Semester deleted."}


# ============================================================================
# DEPARTMENTS
# ============================================================================

@router.get("/api/departments")
def list_departments(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = client.select("departments", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    normalized = [
        {
            **r,
            "university_id": r["institution_id"],
            "faculty_group": r.get("school") or r.get("faculty_name") or "Engineering & Computing",
            "school": r.get("school") or r.get("faculty_name") or "Engineering & Computing",
            "colorHex": r.get("color_hex") or "#171717",
            "subDepartments": safe_json_loads(r.get("sub_departments"), []),
        }
        for r in rows
    ]
    return {"departments": normalized}


@router.post("/api/departments", status_code=201)
async def create_department(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    code = str(body.get("code") or "").strip().upper()
    name = str(body.get("name") or "").strip()
    if not code or not name:
        raise HTTPException(status_code=400, detail={"error": "Department code and name are required."})

    req_id = str(body.get("id") or "").strip() or None
    dept_id = req_id or f"dept-{uuid.uuid4().hex[:8]}"
    school = str(body.get("school") or body.get("facultyGroup") or body.get("facultyName") or "Engineering & Computing").strip()
    sub_depts = body.get("subDepartments") if isinstance(body.get("subDepartments"), list) else []
    client = require_supabase_client()
    try:
        _assert_no_duplicate_on_create(
            client,
            "departments",
            uni_id,
            req_id,
            {"code": f"eq.{code}"},
            f"A department with code '{code}' already exists in this university.",
        )
        inserted = client.insert(
            "departments",
            {
                "id": dept_id,
                "institution_id": uni_id,
                "code": code,
                "name": name,
                "school": school,
                "faculty_name": school,
                "head_of_department": body.get("headOfDepartment") or "",
                "color_hex": str(body.get("colorHex") or "#171717"),
                "sub_departments": sub_depts,
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="institution_id,code",
        )
        created = inserted[0] if inserted else None
        write_audit_log(client, uni_id, auth_user, "create", "department", created["id"] if created else dept_id, f"Saved department {code} ({name})")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Department created.", "department": created}


@router.patch("/api/departments/{deptId}")
async def update_department(deptId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "departments", deptId, auth_user, "Department")
        patch: Dict[str, Any] = {}
        if "code" in body:
            patch["code"] = str(body["code"]).strip().upper()
        if "name" in body:
            patch["name"] = str(body["name"]).strip()
        if "school" in body or "facultyName" in body or "facultyGroup" in body:
            val = str(body.get("school") or body.get("facultyName") or body.get("facultyGroup") or "").strip()
            patch["school"] = val
            patch["faculty_name"] = val
        if "colorHex" in body:
            patch["color_hex"] = str(body["colorHex"])
        if "subDepartments" in body and isinstance(body["subDepartments"], list):
            patch["sub_departments"] = body["subDepartments"]
        if "headOfDepartment" in body:
            patch["head_of_department"] = str(body["headOfDepartment"])

        updated = client.update("departments", {"id": f"eq.{deptId}"}, patch) if patch else [existing]
        write_audit_log(client, existing["institution_id"], auth_user, "update", "department", deptId, f"Updated department {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Department updated.", "department": updated[0] if updated else existing}


@router.delete("/api/departments/{deptId}")
def delete_department(deptId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "departments", deptId, auth_user, "Department")
        uni_id = existing["institution_id"]
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if any(str(e.get("department_id") or "") == deptId for e in pub_entries):
            raise HTTPException(
                status_code=409,
                detail={"error": f"Cannot delete department '{existing.get('code')}' while it has classes in an active published timetable."},
            )
        client.delete("departments", {"id": f"eq.{deptId}"})
        write_audit_log(client, uni_id, auth_user, "delete", "department", deptId, f"Deleted department {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Department deleted."}


# ============================================================================
# ACADEMIC PROGRAMS
# ============================================================================

@router.get("/api/programs")
def list_programs(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"programs": rows}


@router.post("/api/programs", status_code=201)
async def create_program(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    code = str(body.get("code") or "").strip().upper()
    name = str(body.get("name") or "").strip()
    if not code or not name:
        raise HTTPException(status_code=400, detail={"error": "Program code and name are required."})

    req_id = str(body.get("id") or "").strip() or None
    prog_id = req_id or f"prog-{uuid.uuid4().hex[:8]}"
    raw_level = str(body.get("degreeLevel") or "BS").strip()
    level_map = {"Undergraduate": "BS", "Graduate": "MS", "Postgraduate": "PhD"}
    mapped_level = level_map.get(raw_level, raw_level)
    level = mapped_level if mapped_level in ("BS", "BE", "MS", "PhD", "Diploma", "Associate") else "BS"
    req_dept_id = str(body.get("departmentId") or "").strip() or None
    if is_department_admin(auth_user) and not req_dept_id:
        auth_depts = get_authorized_department_ids(auth_user)
        if not auth_depts:
            raise HTTPException(status_code=403, detail={"error": "No authorized department assigned."})
        req_dept_id = auth_depts[0]
    assert_department_access(auth_user, req_dept_id, "academic programs")

    client = require_supabase_client()
    try:
        if req_id:
            existing_prog = client.select_one("academic_programs", filters={"id": f"eq.{req_id}", "institution_id": f"eq.{uni_id}"})
            if existing_prog:
                assert_department_access(auth_user, existing_prog.get("department_id"), "academic programs")
        _assert_no_duplicate_on_create(
            client,
            "academic_programs",
            uni_id,
            req_id,
            {"code": f"eq.{code}"},
            f"An academic program with code '{code}' already exists in this university.",
        )
        inserted = client.insert(
            "academic_programs",
            {
                "id": prog_id,
                "institution_id": uni_id,
                "department_id": req_dept_id,
                "code": code,
                "name": name,
                "degree_level": level,
                "duration_years": max(1, int(body.get("durationYears") or 4)),
                "total_semesters": max(1, int(body.get("totalSemesters") or 8)),
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="institution_id,code",
        )
        created = inserted[0] if inserted else None
        write_audit_log(client, uni_id, auth_user, "create", "program", created["id"] if created else prog_id, f"Saved program {code} ({name})")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Program saved.", "program": created}


@router.delete("/api/programs/{programId}")
def delete_program(programId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "academic_programs", programId, auth_user, "Program")
        assert_department_access(auth_user, existing.get("department_id"), "academic programs")
        uni_id = existing["institution_id"]
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if pub_entries:
            prog_batches = client.select("batches", filters={"institution_id": f"eq.{uni_id}", "program_id": f"eq.{programId}"}, select="id")
            prog_batch_ids = {str(b["id"]) for b in prog_batches if b.get("id")}
            if any(str(e.get("batch_id") or "") in prog_batch_ids for e in pub_entries):
                raise HTTPException(
                    status_code=409,
                    detail={"error": f"Cannot delete program '{existing.get('code')}' while its cohorts are in an active published timetable."},
                )
        client.delete("academic_programs", {"id": f"eq.{programId}"})
        write_audit_log(client, uni_id, auth_user, "delete", "program", programId, f"Deleted program {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Program deleted."}


# ============================================================================
# BATCHES / STUDENT GROUPS
# ============================================================================

@router.get("/api/batches")
def list_batches(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = client.select("batches", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"batches": rows}


@router.post("/api/batches", status_code=201)
async def create_batch(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    code = str(body.get("code") or "").strip().upper()
    name = str(body.get("name") or f"{code} Cohort").strip()
    if not code:
        raise HTTPException(status_code=400, detail={"error": "Batch code is required."})

    req_id = str(body.get("id") or "").strip() or None
    batch_id = req_id or f"batch-{uuid.uuid4().hex[:8]}"
    dept_code = str(body.get("departmentCode") or "GEN").strip().upper()
    prog_code = str(body.get("programCode") or "").strip().upper()
    prog_id = str(body.get("programId") or "").strip() or None
    client = require_supabase_client()
    try:
        if req_id:
            existing_b = client.select_one("batches", filters={"id": f"eq.{req_id}", "institution_id": f"eq.{uni_id}"})
            if existing_b:
                depts_chk = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
                progs_chk = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
                assert_department_access(auth_user, resolve_batch_department_id(existing_b, depts_chk, progs_chk), "batches and cohorts")
        _assert_no_duplicate_on_create(
            client,
            "batches",
            uni_id,
            req_id,
            {"code": f"eq.{code}"},
            f"A batch/cohort with code '{code}' already exists in this university.",
        )
        depts = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
        progs = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
        sems = client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        valid_dept_ids = {d["id"] for d in depts if d.get("id")}
        prog_by_id = {p["id"]: p for p in progs if p.get("id")}
        valid_term_ids = {s["id"] for s in sems if s.get("id")}

        if prog_id and prog_id not in prog_by_id:
            prog_id = None

        req_dept_id = str(body.get("departmentId") or "").strip()
        if req_dept_id and req_dept_id not in valid_dept_ids:
            req_dept_id = ""

        if req_dept_id and prog_id:
            p_dept = str(prog_by_id[prog_id].get("department_id") or "")
            if p_dept and p_dept != req_dept_id:
                raise HTTPException(
                    status_code=400,
                    detail={"error": "Selected program does not belong to the selected department."},
                )

        batch_probe = {
            "code": code,
            "department_id": req_dept_id or None,
            "department_code": dept_code,
            "program_id": prog_id,
            "program_code": prog_code,
        }
        resolved_dept_id = (
            req_dept_id
            or resolve_batch_department_id(batch_probe, depts, progs)
            or None
        )
        if is_department_admin(auth_user):
            if not resolved_dept_id:
                auth_depts = get_authorized_department_ids(auth_user)
                resolved_dept_id = auth_depts[0] if auth_depts else None
            assert_department_access(auth_user, resolved_dept_id, "batches and cohorts")
        if not prog_id:
            matched_prog = resolve_program_for_batch(batch_probe, progs, resolved_dept_id or "")
            prog_id = matched_prog["id"] if matched_prog else None

        inserted = client.insert(
            "batches",
            {
                "id": batch_id,
                "institution_id": uni_id,
                "department_id": resolved_dept_id,
                "code": code,
                "name": name,
                "department_code": dept_code,
                "program_id": prog_id,
                "term_id": sanitize_term_id(body.get("termId"), valid_term_ids),
                "batch_code": str(body.get("batchCode") or code.split("-")[0]).strip().upper(),
                "section": str(body.get("section") or "A").strip().upper(),
                "home_room": str(body.get("homeRoom") or ""),
                "year": max(1, int(body.get("year") or 1)),
                "semester": max(1, int(body.get("semester") or 1)),
                "academic_year": int(body.get("academicYear") or 2026),
                "student_count": max(1, int(body.get("size") or body.get("studentCount") or 45)),
                "sections_list": str(body.get("section") or body.get("sectionsList") or "A"),
                "shared_course_ids": body.get("sharedCourseIds") if isinstance(body.get("sharedCourseIds"), list) else [],
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="institution_id,code",
        )
        created = inserted[0] if inserted else None
        write_audit_log(client, uni_id, auth_user, "create", "group", created["id"] if created else batch_id, f"Saved batch/cohort {code}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Batch saved.", "batch": created}


@router.patch("/api/batches/{batchId}")
async def update_batch(batchId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "batches", batchId, auth_user, "Batch")
        uni_id = existing["institution_id"]
        if is_department_admin(auth_user):
            depts_chk = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
            progs_chk = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
            assert_department_access(auth_user, resolve_batch_department_id(existing, depts_chk, progs_chk), "batches and cohorts")
        patch: Dict[str, Any] = {}
        if "code" in body:
            patch["code"] = str(body["code"]).strip().upper()
        if "name" in body:
            patch["name"] = str(body["name"]).strip()
        if "departmentCode" in body:
            patch["department_code"] = str(body["departmentCode"]).strip().upper()
        if "programId" in body:
            patch["program_id"] = str(body["programId"] or "").strip() or None
        if "departmentId" in body or "departmentCode" in body or "programId" in body or "programCode" in body:
            depts = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
            progs = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
            valid_dept_ids = {d["id"] for d in depts if d.get("id")}
            prog_by_id = {p["id"]: p for p in progs if p.get("id")}
            req_dept = str(body.get("departmentId") or "").strip()
            eff_prog_id = patch.get("program_id", existing.get("program_id"))
            if req_dept and req_dept in valid_dept_ids and eff_prog_id and eff_prog_id in prog_by_id:
                p_dept = str(prog_by_id[eff_prog_id].get("department_id") or "")
                if p_dept and p_dept != req_dept:
                    raise HTTPException(
                        status_code=400,
                        detail={"error": "Selected program does not belong to the selected department."},
                    )
            candidate = {
                "code": patch.get("code", existing.get("code")),
                "department_id": req_dept if req_dept in valid_dept_ids else None,
                "department_code": patch.get("department_code", existing.get("department_code")),
                "program_id": eff_prog_id,
                "program_code": str(body.get("programCode") or "").strip().upper(),
            }
            patch["department_id"] = req_dept if req_dept in valid_dept_ids else (resolve_batch_department_id(candidate, depts, progs) or None)
            if is_department_admin(auth_user):
                assert_department_access(auth_user, patch["department_id"], "batches and cohorts")
            if "programCode" in body and "programId" not in body:
                matched_p = resolve_program_for_batch(candidate, progs, patch["department_id"] or "")
                if matched_p:
                    patch["program_id"] = matched_p["id"]
        if "termId" in body:
            sems = client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, select="id")
            patch["term_id"] = sanitize_term_id(body["termId"], {s["id"] for s in sems if s.get("id")})
        if "batchCode" in body:
            patch["batch_code"] = str(body["batchCode"]).strip().upper()
        if "section" in body:
            patch["section"] = str(body["section"]).strip().upper()
            patch["sections_list"] = patch["section"]
        if "homeRoom" in body:
            patch["home_room"] = str(body["homeRoom"] or "")
        if "year" in body:
            patch["year"] = max(1, int(body["year"]))
        if "semester" in body:
            patch["semester"] = max(1, int(body["semester"]))
        if "size" in body or "studentCount" in body:
            patch["student_count"] = max(1, int(body.get("size") or body.get("studentCount") or 45))
        if "sharedCourseIds" in body and isinstance(body["sharedCourseIds"], list):
            patch["shared_course_ids"] = body["sharedCourseIds"]

        updated = client.update("batches", {"id": f"eq.{batchId}"}, patch) if patch else [existing]
        write_audit_log(client, uni_id, auth_user, "update", "group", batchId, f"Updated batch {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Batch updated.", "batch": updated[0] if updated else existing}


@router.delete("/api/batches/{batchId}")
def delete_batch(batchId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "batches", batchId, auth_user, "Batch")
        uni_id = existing["institution_id"]
        if is_department_admin(auth_user):
            depts_chk = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
            progs_chk = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
            assert_department_access(auth_user, resolve_batch_department_id(existing, depts_chk, progs_chk), "batches and cohorts")
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if any(str(e.get("batch_id") or "") == batchId for e in pub_entries):
            raise HTTPException(
                status_code=409,
                detail={"error": f"Cannot delete cohort '{existing.get('code')}' while it has classes in an active published timetable."},
            )
        client.delete("batches", {"id": f"eq.{batchId}"})
        write_audit_log(client, uni_id, auth_user, "delete", "group", batchId, f"Deleted batch {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Batch deleted."}


# ============================================================================
# COURSES
# ============================================================================

@router.get("/api/courses")
def list_courses(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = client.select("courses", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc")
        sessions = client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"})
        depts = client.select("departments", filters={"institution_id": f"eq.{uni_id}"}, select="id,code")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    dept_code_by_id = {d["id"]: d["code"] for d in depts}
    sess_by_course: Dict[str, Dict[str, Any]] = {}
    for s in sessions:
        if s["course_id"] not in sess_by_course:
            sess_by_course[s["course_id"]] = s

    enriched = []
    for r in rows:
        sess = sess_by_course.get(r["id"], {})
        lec_hrs = int(r.get("lecture_hours_per_week") or 0)
        lab_hrs = int(r.get("lab_hours_per_week") or 0)
        lec_cr = int(r.get("lecture_credit_hours") if r.get("lecture_credit_hours") is not None else lec_hrs)
        lab_cr = int(r.get("lab_credit_hours") if r.get("lab_credit_hours") is not None else (round(lab_hrs / 3) if lab_hrs > 0 else 0))
        ct = str(r.get("course_type") or "").lower()
        if ct not in ("lecture", "lab", "lecture_lab"):
            ct = "lecture_lab" if (lec_cr > 0 and lab_cr > 0) else ("lab" if lab_cr > 0 else "lecture")
        is_lab = ct == "lab"
        ctype = sess.get("session_type") or ("Lab" if is_lab else "Theory")
        enriched.append(
            {
                **r,
                "university_id": r["institution_id"],
                "department_code": dept_code_by_id.get(r.get("department_id") or "", "BSCS"),
                "batch_id": r.get("assigned_batch_id") or sess.get("batch_id"),
                "instructor_id": r.get("assigned_instructor_id") or sess.get("instructor_id"),
                "lab_engineer_id": r.get("assigned_lab_engineer_id") or sess.get("lab_engineer_id"),
                "course_type": ct,
                "lecture_credit_hours": lec_cr,
                "lab_credit_hours": lab_cr,
                "lab_session_mode": r.get("lab_session_mode") or "continuous",
                "type": ctype,
                "hours_per_week": lec_cr + (lab_cr * 3),
                "student_count": sess.get("expected_students") or 60,
                "required_room_type": r.get("required_room_type") or sess.get("required_room_type") or ("lab" if is_lab else "lecture"),
                "required_equipment": r.get("required_equipment") or [],
                "is_elective": bool(r.get("is_elective", not r.get("is_compulsory", True))),
                "elective_pool_name": r.get("elective_pool_name") or "",
            }
        )
    return {"courses": enriched}


@router.post("/api/courses", status_code=201)
async def create_course(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    code = str(body.get("code") or "").strip().upper()
    title = str(body.get("title") or body.get("name") or "").strip()
    dept_id_input = str(body.get("departmentId") or "").strip()
    dept_code = str(body.get("departmentCode") or "BSCS").strip().upper()
    prog_id_input = str(body.get("programId") or "").strip() or None
    batch_id = str(body.get("assignedBatchId") or body.get("batchId") or "").strip() or None
    instructor_id = str(body.get("assignedInstructorId") or body.get("instructorId") or "").strip() or None
    lab_engineer_id = str(body.get("assignedLabEngineerId") or body.get("labEngineerId") or "").strip() or None

    raw_ct = str(body.get("courseType") or body.get("type") or "lecture").strip().lower()
    if raw_ct in ("theory", "lecture"):
        course_type = "lecture"
    elif raw_ct == "lab":
        course_type = "lab"
    elif raw_ct in ("lecture_lab", "lecture+lab", "both"):
        course_type = "lecture_lab"
    else:
        course_type = "lecture"

    if "lectureCredits" in body or "labCredits" in body:
        lec_cr = max(0, int(body.get("lectureCredits") or 0))
        lab_cr = max(0, int(body.get("labCredits") or 0))
    else:
        cr = max(1, int(body.get("creditHours") or (1 if course_type == "lab" else 3)))
        if course_type == "lab":
            lec_cr, lab_cr = 0, cr
        elif course_type == "lecture_lab":
            lec_cr = max(1, cr - 1)
            lab_cr = 1
        else:
            lec_cr, lab_cr = cr, 0

    if lec_cr > 0 and lab_cr > 0:
        course_type = "lecture_lab"
    elif lab_cr > 0 and lec_cr == 0:
        course_type = "lab"
    else:
        course_type = "lecture"

    lec_hours = int(body.get("lectureHours") or lec_cr)
    lab_hours = int(body.get("labHours") or (lab_cr * 3))
    total_credits = max(1, lec_cr + lab_cr)
    student_count = int(body.get("studentCount") or 60)
    raw_room_type = str(body.get("requiredRoomType") or ("lab" if course_type == "lab" else "lecture")).strip().lower()
    req_room_type = "lab" if "lab" in raw_room_type else ("seminar" if "seminar" in raw_room_type else "lecture")
    req_eq = body.get("requiredEquipment") or []
    lab_mode = str(body.get("labSessionMode") or "continuous")
    is_elective = bool(body.get("isElective", False))
    is_compulsory = not is_elective if "isElective" in body else bool(body.get("isCompulsory", True))

    if not code or not title:
        raise HTTPException(status_code=400, detail={"error": "Course code and title are required."})

    req_id = str(body.get("id") or "").strip() or None
    course_id = req_id or f"crs-{uuid.uuid4().hex[:8]}"
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        if req_id:
            existing_c = client.select_one("courses", filters={"id": f"eq.{req_id}", "institution_id": f"eq.{uni_id}"})
            if existing_c:
                assert_department_access(auth_user, existing_c.get("department_id"), "courses")
        _assert_no_duplicate_on_create(
            client,
            "courses",
            uni_id,
            req_id,
            {"code": f"eq.{code}"},
            f"A course with code '{code}' already exists in this university.",
        )
        resolved_dept_id = dept_id_input or None
        if not resolved_dept_id:
            dept = client.select_one(
                "departments",
                filters={"institution_id": f"eq.{uni_id}", "code": f"ilike.{dept_code}"},
                select="id",
            )
            resolved_dept_id = dept["id"] if dept else None

        resolved_prog_id = prog_id_input
        if resolved_prog_id:
            prog_row = client.select_one(
                "academic_programs",
                filters={"id": f"eq.{resolved_prog_id}", "institution_id": f"eq.{uni_id}"},
                select="id,department_id",
            )
            if not prog_row:
                resolved_prog_id = None
            elif not resolved_dept_id and prog_row.get("department_id"):
                resolved_dept_id = prog_row["department_id"]

        if is_department_admin(auth_user):
            if not resolved_dept_id:
                auth_depts = get_authorized_department_ids(auth_user)
                resolved_dept_id = auth_depts[0] if auth_depts else None
            assert_department_access(auth_user, resolved_dept_id, "courses")

        course_row = {
            "id": course_id,
            "institution_id": uni_id,
            "department_id": resolved_dept_id,
            "program_id": resolved_prog_id,
            "code": code,
            "title": title,
            "credit_hours": total_credits,
            "lecture_hours_per_week": lec_hours,
            "lab_hours_per_week": lab_hours,
            "course_type": course_type,
            "lecture_credit_hours": lec_cr,
            "lab_credit_hours": lab_cr,
            "assigned_instructor_id": instructor_id,
            "assigned_lab_engineer_id": lab_engineer_id,
            "assigned_batch_id": batch_id,
            "semester_number": int(body["semester"]) if body.get("semester") else None,
            "lab_session_mode": lab_mode,
            "sub_department": str(body.get("subDepartment") or "") or None,
            "is_compulsory": is_compulsory,
            "is_elective": is_elective,
            "elective_pool_name": str(body.get("electivePoolName") or "") or None,
            "required_room_type": req_room_type,
            "required_equipment": req_eq,
            "created_at": current_iso,
        }
        inserted_courses = client.insert("courses", course_row, upsert=True, on_conflict="institution_id,code")
        created = inserted_courses[0] if inserted_courses else None
        actual_course_id = created["id"] if created else course_id

        # Auto-create course_sessions only when a valid batch_id is explicitly provided
        if batch_id and bool(body.get("autoCreateSessions", True)):
            batch_exists = client.select_one("batches", filters={"id": f"eq.{batch_id}", "institution_id": f"eq.{uni_id}"}, select="id,student_count")
            if batch_exists:
                eff_students = max(1, int(body.get("studentCount") or batch_exists.get("student_count") or student_count))
                sessions_to_save: List[Dict[str, Any]] = []
                if lec_cr > 0:
                    sessions_to_save.append(
                        {
                            "id": f"sec-{actual_course_id}-a-lec",
                            "institution_id": uni_id,
                            "course_id": actual_course_id,
                            "instructor_id": instructor_id,
                            "batch_id": batch_id,
                            "section_code": str(body.get("sectionCode") or "A"),
                            "session_type": "Theory",
                            "component_type": "lecture",
                            "sessions_per_week": max(1, min(6, lec_cr)),
                            "duration_minutes": 50,
                            "expected_students": eff_students,
                            "required_room_type": "seminar" if req_room_type == "seminar" else "lecture",
                            "required_equipment": req_eq,
                            "created_at": current_iso,
                        }
                    )
                if lab_cr > 0:
                    sessions_to_save.append(
                        {
                            "id": f"sec-{actual_course_id}-a-lab",
                            "institution_id": uni_id,
                            "course_id": actual_course_id,
                            "instructor_id": instructor_id,
                            "lab_engineer_id": lab_engineer_id or instructor_id,
                            "batch_id": batch_id,
                            "section_code": str(body.get("sectionCode") or "A"),
                            "session_type": "Lab",
                            "component_type": "lab",
                            "sessions_per_week": max(1, min(6, lab_cr)),
                            "duration_minutes": 180,
                            "expected_students": eff_students,
                            "required_room_type": "lab",
                            "is_atomic_session": True,
                            "span_slots": 3,
                            "required_equipment": req_eq,
                            "created_at": current_iso,
                        }
                    )
                for sess_row in sessions_to_save:
                    client.insert("course_sessions", sess_row, upsert=True, on_conflict="id")

        write_audit_log(client, uni_id, auth_user, "create", "course", actual_course_id, f"Saved course {code} ({title})")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Course saved.", "course": created}


@router.patch("/api/courses/{courseId}")
async def update_course(courseId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "courses", courseId, auth_user, "Course")
        assert_department_access(auth_user, existing.get("department_id"), "courses")
        patch: Dict[str, Any] = {}
        if "code" in body:
            patch["code"] = str(body["code"]).strip().upper()
        if "title" in body:
            patch["title"] = str(body["title"]).strip()
        if "departmentId" in body:
            assert_department_access(auth_user, body["departmentId"], "courses")
            patch["department_id"] = body["departmentId"] or None
        if "programId" in body:
            patch["program_id"] = body["programId"] or None
        if "subDepartment" in body:
            patch["sub_department"] = str(body["subDepartment"] or "") or None
        if "courseType" in body:
            patch["course_type"] = str(body["courseType"])
        if "creditHours" in body:
            patch["credit_hours"] = max(1, int(body["creditHours"]))
        if "lectureCredits" in body:
            patch["lecture_credit_hours"] = max(0, int(body["lectureCredits"]))
            patch["lecture_hours_per_week"] = max(0, int(body.get("lectureHours", body["lectureCredits"])))
        if "labCredits" in body:
            patch["lab_credit_hours"] = max(0, int(body["labCredits"]))
            patch["lab_hours_per_week"] = max(0, int(body.get("labHours", int(body["labCredits"]) * 3)))
        if "requiredRoomType" in body:
            patch["required_room_type"] = str(body["requiredRoomType"])
        if "assignedInstructorId" in body:
            patch["assigned_instructor_id"] = body["assignedInstructorId"] or None
        if "assignedLabEngineerId" in body:
            patch["assigned_lab_engineer_id"] = body["assignedLabEngineerId"] or None
        if "assignedBatchId" in body:
            patch["assigned_batch_id"] = body["assignedBatchId"] or None
        if "semester" in body:
            patch["semester_number"] = int(body["semester"]) if body["semester"] else None
        if "labSessionMode" in body:
            patch["lab_session_mode"] = str(body["labSessionMode"])
        if "isElective" in body:
            patch["is_elective"] = bool(body["isElective"])
            patch["is_compulsory"] = not bool(body["isElective"])
        if "electivePoolName" in body:
            patch["elective_pool_name"] = str(body["electivePoolName"] or "") or None

        updated = client.update("courses", {"id": f"eq.{courseId}"}, patch) if patch else [existing]
        write_audit_log(client, existing["institution_id"], auth_user, "update", "course", courseId, f"Updated course {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Course updated.", "course": updated[0] if updated else existing}


@router.delete("/api/courses/{courseId}")
def delete_course(courseId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "courses", courseId, auth_user, "Course")
        assert_department_access(auth_user, existing.get("department_id"), "courses")
        uni_id = existing["institution_id"]
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if pub_entries:
            course_sessions = client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}", "course_id": f"eq.{courseId}"}, select="id")
            cs_ids = {str(s["id"]) for s in course_sessions if s.get("id")}
            c_code = str(existing.get("code") or "").strip().upper()
            if any(
                str(e.get("course_session_id") or "") in cs_ids
                or (c_code and str(e.get("course_code") or "").strip().upper() == c_code)
                for e in pub_entries
            ):
                raise HTTPException(
                    status_code=409,
                    detail={"error": f"Cannot delete course '{existing.get('code')}' while it is scheduled in an active published timetable."},
                )
        client.delete("courses", {"id": f"eq.{courseId}"})
        write_audit_log(client, uni_id, auth_user, "delete", "course", courseId, f"Deleted course {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Course deleted."}


# ============================================================================
# INSTRUCTORS & AVAILABILITY
# ============================================================================

@router.get("/api/instructors")
def list_instructors(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, order="name.asc")
        depts = client.select("departments", filters={"institution_id": f"eq.{uni_id}"}, select="id,code")
        prefs = client.select("instructor_preferences", filters={"institution_id": f"eq.{uni_id}"})
        avails = client.select("instructor_availability", filters={"institution_id": f"eq.{uni_id}"})
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    dept_by_id = {d["id"]: d["code"] for d in depts}
    pref_by_inst = {p["instructor_id"]: p for p in prefs}
    unavail_by_inst: Dict[str, List[str]] = defaultdict(list)
    for a in avails:
        if not a.get("is_available", True):
            unavail_by_inst[a["instructor_id"]].append(f"{a['day_of_week']}-{a['start_time']}")

    enriched = []
    for r in rows:
        pref = pref_by_inst.get(r["id"], {})
        specs = r.get("specializations") or []
        enriched.append(
            {
                **r,
                "university_id": r["institution_id"],
                "department_code": dept_by_id.get(r.get("department_id") or "", "BSCS"),
                "specialization": specs[0] if specs else "",
                "staffRole": r.get("staff_role") or "faculty",
                "staffCode": r.get("staff_code") or "",
                "isActive": bool(r.get("is_active", True)),
                "subDepartment": r.get("sub_department") or "",
                "qualifiedCourseIds": safe_json_loads(r.get("qualified_course_ids"), []),
                "max_lectures_per_day": r.get("max_daily_classes", 3),
                "unavailable_slots": unavail_by_inst.get(r["id"], []),
                "preferred_slots": pref.get("preferred_days") or [],
            }
        )
    return {"instructors": enriched}


@router.post("/api/instructors", status_code=201)
async def create_instructor(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    name = str(body.get("name") or "").strip()
    dept_id_input = str(body.get("departmentId") or "").strip()
    dept_code = str(body.get("departmentCode") or "BSCS").strip().upper()
    if not name:
        raise HTTPException(status_code=400, detail={"error": "Instructor name is required."})

    req_id = str(body.get("id") or "").strip() or None
    inst_id = req_id or f"inst-{uuid.uuid4().hex[:8]}"
    explicit_email = str(body.get("email") or "").strip().lower()
    email = explicit_email or f"{inst_id}@smartgrid.edu"
    spec_raw = body.get("specializations") or body.get("specialization")
    if isinstance(spec_raw, list):
        specializations = [str(s) for s in spec_raw if s]
    elif isinstance(spec_raw, str) and spec_raw.strip():
        specializations = [spec_raw.strip()]
    else:
        specializations = []

    staff_role = "lab_engineer" if str(body.get("staffRole") or "").strip().lower() == "lab_engineer" else "faculty"
    qual_ids = body.get("qualifiedCourseIds") if isinstance(body.get("qualifiedCourseIds"), list) else []

    client = require_supabase_client()
    try:
        if req_id:
            existing_inst = client.select_one("instructors", filters={"id": f"eq.{req_id}", "institution_id": f"eq.{uni_id}"})
            if existing_inst:
                assert_department_access(auth_user, existing_inst.get("department_id"), "instructors")
        if explicit_email:
            _assert_no_duplicate_on_create(
                client,
                "instructors",
                uni_id,
                req_id,
                {"email": f"eq.{explicit_email}"},
                f"An instructor with email '{explicit_email}' already exists in this university.",
            )
        resolved_dept_id = dept_id_input or None
        if not resolved_dept_id:
            dept = client.select_one(
                "departments",
                filters={"institution_id": f"eq.{uni_id}", "code": f"ilike.{dept_code}"},
                select="id",
            )
            resolved_dept_id = dept["id"] if dept else None

        if is_department_admin(auth_user):
            if not resolved_dept_id:
                auth_depts = get_authorized_department_ids(auth_user)
                resolved_dept_id = auth_depts[0] if auth_depts else None
            assert_department_access(auth_user, resolved_dept_id, "instructors")

        inserted = client.insert(
            "instructors",
            {
                "id": inst_id,
                "institution_id": uni_id,
                "user_id": body.get("userId"),
                "department_id": resolved_dept_id,
                "name": name,
                "email": email,
                "designation": body.get("title") or body.get("designation") or "Professor",
                "staff_role": staff_role,
                "staff_code": str(body.get("staffCode") or "").strip() or None,
                "is_active": bool(body.get("isActive", True)),
                "sub_department": str(body.get("subDepartment") or "") or None,
                "qualified_course_ids": qual_ids,
                "specializations": specializations,
                "max_weekly_hours": int(body.get("maxWeeklyHours") or 15),
                "max_daily_classes": int(body.get("maxConsecutiveHours") or body.get("maxDailyClasses") or body.get("maxLecturesPerDay") or 3),
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="institution_id,email",
        )
        created = inserted[0] if inserted else None
        actual_inst_id = created["id"] if created else inst_id

        if isinstance(body.get("preferredDays"), list):
            client.insert(
                "instructor_preferences",
                {
                    "institution_id": uni_id,
                    "instructor_id": actual_inst_id,
                    "preferred_days": body["preferredDays"],
                    "avoid_back_to_back_more_than": int(body.get("maxConsecutiveHours") or 2),
                    "updated_at": now_iso(),
                },
                upsert=True,
                on_conflict="instructor_id",
            )
        if isinstance(body.get("unavailableSlots"), list) and body["unavailableSlots"]:
            _sync_instructor_availability(client, uni_id, actual_inst_id, body["unavailableSlots"])

        write_audit_log(client, uni_id, auth_user, "create", "instructor", actual_inst_id, f"Saved instructor {name}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Instructor saved.", "instructor": created}


@router.patch("/api/instructors/{instId}")
async def update_instructor(instId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "instructors", instId, auth_user, "Instructor")
        assert_department_access(auth_user, existing.get("department_id"), "instructors")
        uni_id = existing["institution_id"]
        patch: Dict[str, Any] = {}
        if "name" in body:
            patch["name"] = str(body["name"]).strip()
        if "email" in body:
            patch["email"] = str(body["email"]).strip().lower()
        if "departmentId" in body:
            assert_department_access(auth_user, body["departmentId"], "instructors")
            patch["department_id"] = body["departmentId"] or None
        if "subDepartment" in body:
            patch["sub_department"] = str(body["subDepartment"] or "") or None
        if "staffRole" in body:
            patch["staff_role"] = "lab_engineer" if body["staffRole"] == "lab_engineer" else "faculty"
        if "staffCode" in body:
            patch["staff_code"] = str(body["staffCode"] or "").strip() or None
        if "isActive" in body:
            patch["is_active"] = bool(body["isActive"])
        if "title" in body or "designation" in body:
            patch["designation"] = str(body.get("title") or body.get("designation") or "Professor")
        if "maxWeeklyHours" in body:
            patch["max_weekly_hours"] = max(1, int(body["maxWeeklyHours"]))
        if "maxConsecutiveHours" in body or "maxDailyClasses" in body:
            patch["max_daily_classes"] = max(1, int(body.get("maxConsecutiveHours") or body.get("maxDailyClasses") or 3))
        if "qualifiedCourseIds" in body and isinstance(body["qualifiedCourseIds"], list):
            patch["qualified_course_ids"] = body["qualifiedCourseIds"]

        updated = client.update("instructors", {"id": f"eq.{instId}"}, patch) if patch else [existing]
        if isinstance(body.get("unavailableSlots"), list):
            _sync_instructor_availability(client, uni_id, instId, body["unavailableSlots"])
        if isinstance(body.get("preferredDays"), list):
            client.insert(
                "instructor_preferences",
                {
                    "institution_id": uni_id,
                    "instructor_id": instId,
                    "preferred_days": body["preferredDays"],
                    "avoid_back_to_back_more_than": int(body.get("maxConsecutiveHours") or existing.get("max_daily_classes") or 2),
                    "updated_at": now_iso(),
                },
                upsert=True,
                on_conflict="instructor_id",
            )
        write_audit_log(client, uni_id, auth_user, "update", "instructor", instId, f"Updated instructor {existing.get('name')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Instructor updated.", "instructor": updated[0] if updated else existing}


@router.put("/api/instructors/{instId}/availability")
async def replace_instructor_availability(instId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=[*DEPARTMENT_SCOPED_MANAGER_ROLES, *FACULTY_ROLES])
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "instructors", instId, auth_user, "Instructor")
        role = str(auth_user.get("role") or "").lower()
        if role in FACULTY_ROLES and existing.get("user_id") != auth_user.get("userId"):
            raise HTTPException(status_code=403, detail={"error": "Faculty members can only update their own availability."})
        assert_department_access(auth_user, existing.get("department_id"), "instructor availability")
        slots = body.get("unavailableSlots")
        if not isinstance(slots, list):
            raise HTTPException(status_code=400, detail={"error": "unavailableSlots array is required."})
        _sync_instructor_availability(client, existing["institution_id"], instId, slots)
        write_audit_log(client, existing["institution_id"], auth_user, "update", "instructor", instId, f"Updated availability matrix ({len(slots)} blocked slots)")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Instructor availability updated.", "unavailableCount": len(slots)}


@router.delete("/api/instructors/{instId}")
def delete_instructor(instId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "instructors", instId, auth_user, "Instructor")
        assert_department_access(auth_user, existing.get("department_id"), "instructors")
        uni_id = existing["institution_id"]
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if any(
            str(e.get("instructor_id") or "") == instId or str(e.get("lab_engineer_id") or "") == instId
            for e in pub_entries
        ):
            raise HTTPException(
                status_code=409,
                detail={"error": f"Cannot delete instructor '{existing.get('name')}' while assigned to classes in an active published timetable."},
            )
        client.delete("instructors", {"id": f"eq.{instId}"})
        write_audit_log(client, uni_id, auth_user, "delete", "instructor", instId, f"Deleted instructor {existing.get('name')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Instructor deleted."}


# ============================================================================
# CLASSROOMS & LABORATORIES
# ============================================================================

@router.get("/api/classrooms")
def list_classrooms(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        classrooms = client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, order="name.asc")
        labs = client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, order="name.asc")
        equip = client.select("room_equipment_capacities", filters={"institution_id": f"eq.{uni_id}"})
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    equip_by_room: Dict[str, List[str]] = defaultdict(list)
    for eq in equip:
        eq_room_id = eq.get("classroom_id") or eq.get("laboratory_id") or eq.get("room_id")
        if eq_room_id and eq.get("equipment_name"):
            equip_by_room[str(eq_room_id)].append(eq["equipment_name"])

    combined: List[Dict[str, Any]] = []
    for r in classrooms:
        combined.append(
            {
                **r,
                "university_id": r["institution_id"],
                "type": r.get("room_type") or "lecture",
                "equipment": equip_by_room.get(r["id"], ["Projector"]),
                "unavailable_slots": [],
            }
        )
    for lab in labs:
        combined.append(
            {
                **lab,
                "university_id": lab["institution_id"],
                "floor": 1,
                "type": "lab",
                "room_type": "lab",
                "equipment": lab.get("equipment") or equip_by_room.get(lab["id"], ["Workstations"]),
                "unavailable_slots": [],
            }
        )
    return {"classrooms": combined}


@router.post("/api/classrooms", status_code=201)
async def create_classroom(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    name = str(body.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail={"error": "Classroom name is required."})

    req_id = str(body.get("id") or "").strip() or None
    room_id = req_id or f"room-{uuid.uuid4().hex[:8]}"
    code = str(body.get("code") or name.split(" ")[0] or room_id).strip().upper()
    raw_type = str(body.get("type") or body.get("roomType") or "lecture").strip().lower()
    equipment = [str(e) for e in (body.get("equipment") or []) if e]
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        target_tbl = "laboratories" if "lab" in raw_type else "classrooms"
        _assert_no_duplicate_on_create(
            client,
            target_tbl,
            uni_id,
            req_id,
            {"code": f"eq.{code}"},
            f"A room/laboratory with code '{code}' already exists in this university.",
        )
        buildings = safe_select_optional(client, "buildings", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        valid_building_ids = {b["id"] for b in buildings if b.get("id")}
        clean_building_id = sanitize_building_id(body.get("buildingId"), uni_id, valid_building_ids)

        if "lab" in raw_type:
            lab_row = {
                "id": room_id,
                "institution_id": uni_id,
                "building_id": clean_building_id,
                "code": code,
                "name": name,
                "building": body.get("building") or "Engineering Lab Complex",
                "capacity": int(body.get("capacity") or 40),
                "lab_category": body.get("labCategory") or "Computing",
                "assigned_lab_engineer_id": body.get("assignedLabEngineerId") or None,
                "equipment": equipment,
                "is_accessible": bool(body.get("isAccessible", True)),
                "is_available": bool(body.get("isAvailable", True)),
                "created_at": current_iso,
            }
            inserted = client.insert("laboratories", lab_row, upsert=True, on_conflict="institution_id,code")
            room_kind = "laboratory"
        else:
            room_type = (
                "auditorium" if "auditorium" in raw_type
                else ("seminar" if ("seminar" in raw_type or ("studio" in raw_type and not client.has_column("classrooms", "building_id"))) else ("studio" if "studio" in raw_type else "lecture"))
            )
            inserted = client.insert(
                "classrooms",
                {
                    "id": room_id,
                    "institution_id": uni_id,
                    "building_id": clean_building_id,
                    "code": code,
                    "name": name,
                    "building": body.get("building") or "Main Academic Block",
                    "floor": int(body.get("floor") or 1),
                    "capacity": int(body.get("capacity") or 60),
                    "room_type": room_type,
                    "is_accessible": bool(body.get("isAccessible", True)),
                    "is_available": bool(body.get("isAvailable", True)),
                    "created_at": current_iso,
                },
                upsert=True,
                on_conflict="institution_id,code",
            )
            room_kind = "classroom"

        created = inserted[0] if inserted else None
        actual_id = created["id"] if created else room_id
        if equipment:
            client.delete("room_equipment_capacities", {"institution_id": f"eq.{uni_id}", "room_id": f"eq.{actual_id}"})
            client.insert(
                "room_equipment_capacities",
                [
                    {
                        "institution_id": uni_id,
                        "classroom_id": actual_id if room_kind == "classroom" else None,
                        "laboratory_id": actual_id if room_kind == "laboratory" else None,
                        "room_id": actual_id,
                        "room_kind": room_kind,
                        "equipment_name": item,
                        "quantity": 1,
                        "has_projector": "projector" in item.lower(),
                        "has_smartboard": "smartboard" in item.lower(),
                        "has_high_performance_pcs": any("workstation" in x.lower() or "cluster" in x.lower() for x in equipment),
                    }
                    for item in equipment
                ],
            )
        write_audit_log(client, uni_id, auth_user, "create", "room", actual_id, f"Saved {room_kind} {code} ({name})")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Classroom saved.", "classroom": created}


@router.patch("/api/classrooms/{roomId}")
async def update_classroom(roomId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        table = "classrooms"
        existing = client.select_one("classrooms", filters={"id": f"eq.{roomId}"})
        if not existing:
            table = "laboratories"
            existing = client.select_one("laboratories", filters={"id": f"eq.{roomId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Room not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))

        uni_id = existing["institution_id"]
        patch: Dict[str, Any] = {}
        if "code" in body:
            patch["code"] = str(body["code"]).strip().upper()
        if "name" in body:
            patch["name"] = str(body["name"]).strip()
        if "capacity" in body:
            patch["capacity"] = max(1, int(body["capacity"]))
        if "building" in body:
            patch["building"] = str(body["building"])
        if "buildingId" in body:
            buildings = safe_select_optional(client, "buildings", filters={"institution_id": f"eq.{uni_id}"}, select="id")
            patch["building_id"] = sanitize_building_id(body["buildingId"], uni_id, {b["id"] for b in buildings if b.get("id")})
        if "isAvailable" in body:
            patch["is_available"] = bool(body["isAvailable"])
        if "isAccessible" in body:
            patch["is_accessible"] = bool(body["isAccessible"])
        if table == "classrooms" and ("type" in body or "roomType" in body):
            rt = str(body.get("type") or body.get("roomType") or "lecture").lower()
            if rt in ("lecture", "seminar", "auditorium", "studio"):
                patch["room_type"] = rt
        if table == "laboratories" and "assignedLabEngineerId" in body:
            patch["assigned_lab_engineer_id"] = body["assignedLabEngineerId"] or None
        if table == "laboratories" and isinstance(body.get("equipment"), list):
            patch["equipment"] = body["equipment"]

        updated = client.update(table, {"id": f"eq.{roomId}"}, patch) if patch else [existing]
        if isinstance(body.get("equipment"), list):
            room_kind = "laboratory" if table == "laboratories" else "classroom"
            client.delete("room_equipment_capacities", {"institution_id": f"eq.{uni_id}", "room_id": f"eq.{roomId}"})
            if body["equipment"]:
                client.insert(
                    "room_equipment_capacities",
                    [
                        {
                            "institution_id": uni_id,
                            "classroom_id": roomId if room_kind == "classroom" else None,
                            "laboratory_id": roomId if room_kind == "laboratory" else None,
                            "room_id": roomId,
                            "room_kind": room_kind,
                            "equipment_name": str(item),
                            "quantity": 1,
                        }
                        for item in body["equipment"]
                    ],
                )
        write_audit_log(client, existing["institution_id"], auth_user, "update", "room", roomId, f"Updated room {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Room updated.", "classroom": updated[0] if updated else existing}


@router.delete("/api/classrooms/{roomId}")
def delete_classroom(roomId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        table = "classrooms"
        existing = client.select_one("classrooms", filters={"id": f"eq.{roomId}"})
        if not existing:
            table = "laboratories"
            existing = client.select_one("laboratories", filters={"id": f"eq.{roomId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Room not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))

        uni_id = existing["institution_id"]
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if any(
            str(e.get("classroom_id") or "") == roomId
            or str(e.get("laboratory_id") or "") == roomId
            or str(e.get("room_id") or "") == roomId
            for e in pub_entries
        ):
            raise HTTPException(
                status_code=409,
                detail={"error": f"Cannot delete room '{existing.get('code')}' while it is assigned to an active published timetable."},
            )

        client.delete("room_equipment_capacities", {"institution_id": f"eq.{uni_id}", "room_id": f"eq.{roomId}"})
        client.delete(table, {"id": f"eq.{roomId}"})
        write_audit_log(client, uni_id, auth_user, "delete", "room", roomId, f"Deleted room {existing.get('code')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Room deleted."}


# ============================================================================
# COURSE SESSIONS (SCHEDULING SECTIONS)
# ============================================================================

@router.get("/api/sections")
def list_sections(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"sections": rows}


@router.post("/api/sections", status_code=201)
async def create_section(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    course_id = str(body.get("courseId") or "").strip()
    batch_id = str(body.get("studentGroupId") or body.get("batchId") or "").strip()
    if not course_id or not batch_id:
        raise HTTPException(status_code=400, detail={"error": "courseId and studentGroupId (batchId) are required."})

    sec_id = str(body.get("id") or f"sec-{uuid.uuid4().hex[:8]}")
    raw_type = str(body.get("sessionType") or "Lecture").strip()
    is_lab = raw_type.lower() == "lab" or str(body.get("componentType") or "").lower() == "lab"
    sess_type = "Lab" if is_lab else ("Tutorial" if raw_type.lower() == "tutorial" else "Theory")
    comp_type = "lab" if is_lab else ("tutorial" if sess_type == "Tutorial" else "lecture")

    client = require_supabase_client()
    try:
        course_row = _fetch_owned_row(client, "courses", course_id, auth_user, "Course")
        batch_row = _fetch_owned_row(client, "batches", batch_id, auth_user, "Batch")
        if is_department_admin(auth_user):
            depts_chk = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
            progs_chk = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
            assert_department_access(auth_user, course_row.get("department_id"), "course sections")
            assert_department_access(auth_user, resolve_batch_department_id(batch_row, depts_chk, progs_chk), "course sections")
        sems = client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        clean_term_id = sanitize_term_id(body.get("termId"), {s["id"] for s in sems if s.get("id")})
        inserted = client.insert(
            "course_sessions",
            {
                "id": sec_id,
                "institution_id": uni_id,
                "term_id": clean_term_id,
                "program_id": body.get("programId") or None,
                "course_id": course_id,
                "instructor_id": body.get("instructorId") or None,
                "lab_engineer_id": body.get("labEngineerId") or None,
                "assigned_lab_id": body.get("assignedLabId") or None,
                "batch_id": batch_id,
                "section_code": str(body.get("sectionNumber") or body.get("sectionCode") or "A"),
                "session_type": sess_type,
                "component_type": comp_type,
                "lab_split_allowed": bool(body.get("labSplitAllowed", False)),
                "sessions_per_week": max(1, min(6, int(body.get("sessionsPerWeek") or (1 if is_lab else 3)))),
                "duration_minutes": max(30, min(300, int(body.get("durationMinutes") or (180 if is_lab else 50)))),
                "expected_students": max(1, int(body.get("expectedEnrollment") or body.get("expectedStudents") or 50)),
                "required_room_type": "lab" if is_lab else "lecture",
                "shared_group_ids": body.get("sharedGroupIds") if isinstance(body.get("sharedGroupIds"), list) else [],
                "is_atomic_session": bool(body.get("isAtomicSession", is_lab)),
                "span_slots": max(1, int(body.get("spanSlots") or (3 if is_lab else 1))),
                "assigned_slot_json": body.get("assignedSlot") or None,
                "is_locked": bool(body.get("isLocked", False)),
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="id",
        )
        created = inserted[0] if inserted else None
        write_audit_log(client, uni_id, auth_user, "create", "section", sec_id, f"Saved section {sec_id} ({sess_type})")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Section saved.", "section": created}


@router.patch("/api/sections/{sectionId}/slot")
async def update_section_slot(sectionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    canonical_sec_id = strip_synthetic_session_suffix(sectionId)
    try:
        existing = _fetch_owned_row(client, "course_sessions", canonical_sec_id, auth_user, "Section")
        uni_id = existing["institution_id"]
        if is_department_admin(auth_user):
            c_row = client.select_one("courses", filters={"id": f"eq.{existing.get('course_id')}"}) or {}
            assert_department_access(auth_user, c_row.get("department_id"), "course sections")
        if bool(existing.get("is_locked", False)) and not bool(body.get("unlock") or body.get("force")):
            raise HTTPException(status_code=422, detail={"error": "Cannot modify a locked section slot without unlocking it first."})
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if any(str(e.get("course_session_id") or "") == canonical_sec_id for e in pub_entries):
            raise HTTPException(
                status_code=409,
                detail={"error": "This section belongs to an active published timetable version. Edit slots via the timetable version editor."},
            )
        slot = body.get("assignedSlot") or body.get("slot")
        if slot is None:
            raise HTTPException(status_code=400, detail={"error": "assignedSlot object is required."})
        patch = {
            "assigned_day": str(slot.get("day") or "")[:3] or None,
            "assigned_start_time": str(slot.get("startTime24") or slot.get("timeSlot") or "") or None,
            "assigned_room_id": str(slot.get("roomId") or "") or None,
            "assigned_slot_json": slot,
        }
        updated = client.update("course_sessions", {"id": f"eq.{canonical_sec_id}"}, patch)
        write_audit_log(client, uni_id, auth_user, "update", "section", canonical_sec_id, f"Updated slot for section {canonical_sec_id}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Section slot updated.", "section": updated[0] if updated else existing}


@router.patch("/api/sections/{sectionId}/lock")
async def toggle_section_lock(sectionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    canonical_sec_id = strip_synthetic_session_suffix(sectionId)
    try:
        existing = _fetch_owned_row(client, "course_sessions", canonical_sec_id, auth_user, "Section")
        if is_department_admin(auth_user):
            c_row = client.select_one("courses", filters={"id": f"eq.{existing.get('course_id')}"}) or {}
            assert_department_access(auth_user, c_row.get("department_id"), "course sections")
        next_locked = bool(body["isLocked"]) if "isLocked" in body else (not bool(existing.get("is_locked", False)))
        updated = client.update("course_sessions", {"id": f"eq.{canonical_sec_id}"}, {"is_locked": next_locked})
        write_audit_log(client, existing["institution_id"], auth_user, "update", "section", canonical_sec_id, f"{'Locked' if next_locked else 'Unlocked'} section {canonical_sec_id}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Section lock state updated.", "isLocked": next_locked, "section": updated[0] if updated else existing}


@router.post("/api/sections/swap")
async def swap_section_slots(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    sec_a_id = strip_synthetic_session_suffix(body.get("sectionAId"))
    sec_b_id = strip_synthetic_session_suffix(body.get("sectionBId"))
    if not sec_a_id or not sec_b_id:
        raise HTTPException(status_code=400, detail={"error": "sectionAId and sectionBId are required."})
    client = require_supabase_client()
    try:
        sec_a = _fetch_owned_row(client, "course_sessions", sec_a_id, auth_user, "Section A")
        sec_b = _fetch_owned_row(client, "course_sessions", sec_b_id, auth_user, "Section B")
        uni_id = sec_a["institution_id"]
        if is_department_admin(auth_user):
            for s_row in (sec_a, sec_b):
                c_row = client.select_one("courses", filters={"id": f"eq.{s_row.get('course_id')}"}) or {}
                assert_department_access(auth_user, c_row.get("department_id"), "course sections")
        if (bool(sec_a.get("is_locked")) or bool(sec_b.get("is_locked"))) and not bool(body.get("unlock") or body.get("force")):
            raise HTTPException(status_code=422, detail={"error": "Cannot swap locked sections without unlocking them first."})
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if any(str(e.get("course_session_id") or "") in (sec_a_id, sec_b_id) for e in pub_entries):
            raise HTTPException(
                status_code=409,
                detail={"error": "Sections belonging to an active published timetable must be edited via the timetable version editor."},
            )
        slot_a = sec_a.get("assigned_slot_json")
        slot_b = sec_b.get("assigned_slot_json")
        client.update("course_sessions", {"id": f"eq.{sec_a_id}"}, {
            "assigned_day": sec_b.get("assigned_day"),
            "assigned_start_time": sec_b.get("assigned_start_time"),
            "assigned_room_id": sec_b.get("assigned_room_id"),
            "assigned_slot_json": slot_b,
        })
        client.update("course_sessions", {"id": f"eq.{sec_b_id}"}, {
            "assigned_day": sec_a.get("assigned_day"),
            "assigned_start_time": sec_a.get("assigned_start_time"),
            "assigned_room_id": sec_a.get("assigned_room_id"),
            "assigned_slot_json": slot_a,
        })
        write_audit_log(client, uni_id, auth_user, "update", "section", sec_a_id, f"Swapped slots between {sec_a_id} and {sec_b_id}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Section slots swapped in Supabase."}


@router.post("/api/sections/auto-generate")
async def auto_generate_sections(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    raw_term_id = body.get("termId")
    client = require_supabase_client()
    now = now_iso()

    try:
        sems = client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        term_id = sanitize_term_id(raw_term_id, {s["id"] for s in sems if s.get("id")})
        courses = client.select("courses", filters={"institution_id": f"eq.{uni_id}"})
        batches = client.select("batches", filters={"institution_id": f"eq.{uni_id}"})
        departments = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
        programs = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
        instructors = client.select("instructors", filters={"institution_id": f"eq.{uni_id}"})
        existing_sessions = client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"})
        enrollments = client.select("course_enrollments", filters={"institution_id": f"eq.{uni_id}"})

        if is_department_admin(auth_user):
            auth_dept_ids = set(get_authorized_department_ids(auth_user))
            if not auth_dept_ids:
                raise HTTPException(status_code=403, detail={"error": "No authorized department assigned."})
            courses = [c for c in courses if str(c.get("department_id") or "") in auth_dept_ids]
            batches = [b for b in batches if resolve_batch_department_id(b, departments, programs) in auth_dept_ids]

        if term_id:
            batches = [b for b in batches if not b.get("term_id") or str(b.get("term_id")) == term_id]

        if not courses or not batches:
            return {"message": "Need at least one course and one batch to generate sections.", "createdCount": 0}

        enrolled_by_course: Dict[str, List[str]] = {}
        for enr in enrollments:
            cid = str(enr.get("course_id") or "")
            bid = str(enr.get("batch_id") or "")
            if cid and bid:
                enrolled_by_course.setdefault(cid, []).append(bid)

        existing_keys = {
            (s.get("course_id"), s.get("batch_id"), str(s.get("component_type") or "lecture"))
            for s in existing_sessions
        }

        to_insert: List[Dict[str, Any]] = []
        for c in courses:
            target_batches = resolve_matching_batches_for_course(
                c,
                batches,
                departments,
                programs,
                enrolled_batch_ids=enrolled_by_course.get(c["id"]),
            )
            if not target_batches:
                continue
            lec_cr = int(c.get("lecture_credit_hours") or 0)
            lab_cr = int(c.get("lab_credit_hours") or 0)
            if lec_cr == 0 and lab_cr == 0:
                lec_cr = max(1, int(c.get("credit_hours") or 3))

            explicit_inst = c.get("assigned_instructor_id") or None
            explicit_eng = c.get("assigned_lab_engineer_id") or None

            for batch_obj in target_batches:
                target_batch_id = batch_obj["id"]
                exp_students = max(1, int(batch_obj.get("student_count") or 45))
                sec_code = str(batch_obj.get("section") or "A")

                if lec_cr > 0 and (c["id"], target_batch_id, "lecture") not in existing_keys:
                    to_insert.append(
                        {
                            "id": f"sec-{uuid.uuid4().hex[:8]}",
                            "institution_id": uni_id,
                            "term_id": term_id,
                            "program_id": batch_obj.get("program_id") or None,
                            "course_id": c["id"],
                            "instructor_id": explicit_inst,
                            "batch_id": target_batch_id,
                            "section_code": sec_code,
                            "session_type": "Theory",
                            "component_type": "lecture",
                            "sessions_per_week": max(1, min(6, lec_cr)),
                            "duration_minutes": 50,
                            "expected_students": exp_students,
                            "required_room_type": c.get("required_room_type") or "lecture",
                            "assignment_status": "assigned" if explicit_inst else "unassigned",
                            "created_at": now,
                        }
                    )
                    existing_keys.add((c["id"], target_batch_id, "lecture"))
                if lab_cr > 0 and (c["id"], target_batch_id, "lab") not in existing_keys:
                    to_insert.append(
                        {
                            "id": f"sec-{uuid.uuid4().hex[:8]}",
                            "institution_id": uni_id,
                            "term_id": term_id,
                            "program_id": batch_obj.get("program_id") or None,
                            "course_id": c["id"],
                            "instructor_id": explicit_inst,
                            "lab_engineer_id": explicit_eng,
                            "batch_id": target_batch_id,
                            "section_code": sec_code,
                            "session_type": "Lab",
                            "component_type": "lab",
                            "sessions_per_week": max(1, min(6, lab_cr)),
                            "duration_minutes": 180,
                            "expected_students": exp_students,
                            "required_room_type": "lab",
                            "is_atomic_session": True,
                            "span_slots": 3,
                            "assignment_status": "partial" if explicit_eng else "unassigned",
                            "created_at": now,
                        }
                    )
                    existing_keys.add((c["id"], target_batch_id, "lab"))

        if to_insert:
            client.insert("course_sessions", to_insert)
            write_audit_log(client, uni_id, auth_user, "create", "section", "auto-gen", f"Auto-generated {len(to_insert)} course sections")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": f"Auto-generated {len(to_insert)} section(s).", "createdCount": len(to_insert), "sections": to_insert}


@router.delete("/api/sections/{sectionId}")
def delete_section(sectionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "course_sessions", sectionId, auth_user, "Section")
        uni_id = existing["institution_id"]
        if is_department_admin(auth_user):
            c_row = client.select_one("courses", filters={"id": f"eq.{existing.get('course_id')}"}) or {}
            assert_department_access(auth_user, c_row.get("department_id"), "course sections")
        _, pub_entries = _load_published_timetable_entries(client, uni_id)
        if any(str(e.get("course_session_id") or "") == sectionId for e in pub_entries):
            raise HTTPException(
                status_code=409,
                detail={"error": f"Cannot delete section '{sectionId}' while it belongs to an active published timetable."},
            )
        client.delete("course_sessions", {"id": f"eq.{sectionId}"})
        write_audit_log(client, uni_id, auth_user, "delete", "section", sectionId, f"Deleted section {sectionId}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Section deleted."}


# ============================================================================
# SCHEDULING CONSTRAINTS
# ============================================================================

@router.get("/api/constraints")
def list_constraints(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = client.select("scheduling_constraints", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"constraints": rows}


@router.post("/api/constraints", status_code=201)
async def create_constraint(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    name = str(body.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail={"error": "Constraint name is required."})
    const_id = str(body.get("id") or f"const-{uuid.uuid4().hex[:8]}")
    kind = "hard" if str(body.get("kind") or "soft").lower() == "hard" else "soft"
    raw_cat = str(body.get("category") or ("hard" if kind == "hard" else "soft_student")).strip().lower()
    cat_map = {
        "instructor": "soft_instructor",
        "room": "soft_room",
        "facility": "soft_room",
        "student": "soft_student",
        "temporal": "soft_student",
    }
    raw_cat = cat_map.get(raw_cat, raw_cat)
    if raw_cat not in ("hard", "soft_student", "soft_instructor", "soft_room", "soft_fairness"):
        raw_cat = "hard" if kind == "hard" else "soft_student"
    client = require_supabase_client()
    try:
        inserted = client.insert(
            "scheduling_constraints",
            {
                "id": const_id,
                "institution_id": uni_id,
                "code": str(body.get("code") or const_id.upper()),
                "name": name,
                "description": str(body.get("description") or ""),
                "kind": kind,
                "category": raw_cat,
                "weight": float(body.get("weight") or 50.0),
                "is_enabled": bool(body.get("enabled", body.get("isEnabled", True))),
                "parameters": body.get("parameters") if isinstance(body.get("parameters"), dict) else {},
                "created_at": now_iso(),
            },
            upsert=True,
            on_conflict="id",
        )
        created = inserted[0] if inserted else None
        write_audit_log(client, uni_id, auth_user, "create", "constraint", const_id, f"Saved constraint {name}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Constraint saved.", "constraint": created}


@router.patch("/api/constraints/{constraintId}")
async def update_constraint(constraintId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "scheduling_constraints", constraintId, auth_user, "Constraint")
        patch: Dict[str, Any] = {}
        if "enabled" in body or "isEnabled" in body:
            patch["is_enabled"] = bool(body.get("enabled", body.get("isEnabled")))
        if "weight" in body:
            patch["weight"] = float(body["weight"])
        if "name" in body:
            patch["name"] = str(body["name"]).strip()
        if "description" in body:
            patch["description"] = str(body["description"])
        updated = client.update("scheduling_constraints", {"id": f"eq.{constraintId}"}, patch) if patch else [existing]
        write_audit_log(client, existing["institution_id"], auth_user, "update", "constraint", constraintId, f"Updated constraint {existing.get('name')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Constraint updated.", "constraint": updated[0] if updated else existing}


@router.delete("/api/constraints/{constraintId}")
def delete_constraint(constraintId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = _fetch_owned_row(client, "scheduling_constraints", constraintId, auth_user, "Constraint")
        client.delete("scheduling_constraints", {"id": f"eq.{constraintId}"})
        write_audit_log(client, existing["institution_id"], auth_user, "delete", "constraint", constraintId, f"Deleted constraint {existing.get('name')}")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Constraint deleted."}


# ============================================================================
# AUDIT LOGS & STUDENTS
# ============================================================================

@router.get("/api/audit-logs")
def list_audit_logs(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        rows = safe_select_optional(client, "audit_logs", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.desc", limit=100)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"auditLogs": rows}


@router.post("/api/audit-logs", status_code=201)
async def append_audit_log(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    client = require_supabase_client()
    try:
        write_audit_log(
            client,
            uni_id,
            auth_user,
            str(body.get("action") or "update"),
            str(body.get("entityType") or "scenario"),
            str(body.get("entityId") or uni_id),
            str(body.get("summary") or "Activity recorded"),
            body.get("previousValue"),
            body.get("newValue"),
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Audit log recorded."}


@router.get("/api/students")
def list_students(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    batch_id = get_query_param(request, "batchId", "")
    client = require_supabase_client()

    filters: Dict[str, str] = {"institution_id": f"eq.{uni_id}", "role": "in.(student,br)"}
    if batch_id:
        filters["batch_id"] = f"eq.{batch_id}"

    try:
        rows = client.select(
            "users",
            filters=filters,
            select="id,name,email,role,batch_id,registration_number,section,is_active,created_at",
            order="name.asc",
        )
        if is_department_admin(auth_user):
            auth_depts = set(get_authorized_department_ids(auth_user))
            depts = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
            progs = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
            batches = client.select("batches", filters={"institution_id": f"eq.{uni_id}"})
            allowed_batch_ids = {
                b["id"]
                for b in batches
                if b.get("id") and resolve_batch_department_id(b, depts, progs) in auth_depts
            }
            rows = [r for r in rows if str(r.get("batch_id") or "") in allowed_batch_ids]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"students": rows}
