"""Super Admin multi-university governance, onboarding oversight, and institution lifecycle endpoints."""

from __future__ import annotations

import re
import time
import uuid
from typing import Any, Dict, List, Optional

from collections import defaultdict
from app.core.supabase_auth import supabase_admin_delete_user
from app.database.http_pool import run_parallel
from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    SUPER_ADMIN_ROLES,
    compute_onboarding_status,
    get_institution_meta,
    insert_public_user_profile,
    invalidate_auth_cache_for_user,
    invalidate_institution_cache,
    is_institution_active,
    normalize_system_role,
    parse_json_body,
    provision_supabase_auth_user_for_profile,
    raise_supabase_http_error,
    require_auth_user,
    safe_insert_optional,
    safe_json_loads,
    safe_select_optional,
    update_institution_meta,
    write_audit_log,
)
from app.routers.auth import issue_user_password_token
from database import hash_password, now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["super_admin"])


def _build_university_summary(
    client: Any,
    inst: Dict[str, Any],
    *,
    meta: Optional[Dict[str, Any]] = None,
    users: Optional[List[Dict[str, Any]]] = None,
    versions: Optional[List[Dict[str, Any]]] = None,
    preloaded_onboarding: Optional[Dict[str, List[Dict[str, Any]]]] = None,
) -> Dict[str, Any]:
    inst_id = inst["id"]
    if meta is None or users is None or versions is None:
        fetched = run_parallel(
            {
                **({"meta": lambda: get_institution_meta(client, inst_id)} if meta is None else {}),
                **({"users": lambda: safe_select_optional(client, "users", filters={"institution_id": f"eq.{inst_id}"})} if users is None else {}),
                **(
                    {
                        "versions": lambda: safe_select_optional(
                            client,
                            "timetable_versions",
                            filters={"institution_id": f"eq.{inst_id}"},
                            select="id,status",
                        )
                    }
                    if versions is None
                    else {}
                ),
            }
        )
        if meta is None:
            meta = fetched["meta"]
        if users is None:
            users = fetched["users"]
        if versions is None:
            versions = fetched["versions"]

    active = is_institution_active(client, inst_id, inst_row=inst, meta=meta)
    ob = compute_onboarding_status(
        client,
        inst_id,
        inst_row=inst,
        meta=meta,
        preloaded=(
            {**(preloaded_onboarding or {}), "users": users}
            if preloaded_onboarding is not None
            else None
        ),
    )

    admins = [
        {
            "id": u["id"],
            "name": u.get("name"),
            "email": u.get("email"),
            "systemRole": normalize_system_role(u.get("role")),
            "isActive": bool(u.get("is_active", True)),
            "mustResetPassword": bool(u.get("must_reset_password")),
            "createdAt": u.get("created_at"),
        }
        for u in users
        if normalize_system_role(u.get("role")) in ("admin", "university_admin", "timetable_manager")
    ]
    published_count = sum(1 for v in versions if v.get("status") == "published")

    return {
        "id": inst_id,
        "name": inst.get("name") or "",
        "code": inst.get("code") or "",
        "campusCode": inst.get("campus_code") or "MAIN",
        "campusName": inst.get("campus_name") or "Main Campus",
        "accreditation": inst.get("accreditation") or "",
        "academicYear": inst.get("academic_year") or "2026–2027",
        "currentTerm": inst.get("current_term") or "",
        "registrarName": inst.get("registrar_name") or "",
        "registrarEmail": inst.get("registrar_email") or "",
        "isActive": active,
        "isSample": bool(inst.get("is_sample")),
        "createdAt": inst.get("created_at"),
        "onboardingCompleted": ob["completed"],
        "onboardingProgress": {
            "completed": ob["completed"],
            "readyToComplete": ob["readyToComplete"],
            "currentStep": ob["currentStep"],
            "completedStepsCount": ob["completedStepsCount"],
            "totalSteps": ob["totalSteps"],
            "missingRequirements": ob["missingRequirements"],
        },
        "counts": {
            **ob["counts"],
            "totalUsers": len(users),
            "activeUsers": sum(1 for u in users if bool(u.get("is_active", True))),
            "students": sum(1 for u in users if normalize_system_role(u.get("role")) == "student"),
            "brs": sum(1 for u in users if normalize_system_role(u.get("role")) == "br"),
            "departmentAdmins": sum(1 for u in users if normalize_system_role(u.get("role")) == "department_admin"),
            "timetableVersions": len(versions),
            "publishedTimetables": published_count,
        },
        "administrators": admins,
    }


def _group_by_inst(rows: List[Dict[str, Any]]) -> Dict[str, List[Dict[str, Any]]]:
    grouped: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for r in rows:
        iid = str(r.get("institution_id") or "").strip()
        if iid:
            grouped[iid].append(r)
    return grouped


@router.get("/api/super-admin/overview")
def get_super_admin_overview(request: Request) -> Dict[str, Any]:
    require_auth_user(request, allowed_roles=SUPER_ADMIN_ROLES)
    client = require_supabase_client()
    try:
        wave = run_parallel(
            {
                "insts": lambda: client.select("institutions", order="created_at.asc"),
                "inst_data": lambda: safe_select_optional(client, "institution_data", select="institution_id,payload"),
                "users": lambda: safe_select_optional(client, "users", select="id,name,email,role,is_active,must_reset_password,created_at,institution_id"),
                "versions": lambda: safe_select_optional(client, "timetable_versions", select="id,status,institution_id"),
                "departments": lambda: safe_select_optional(client, "departments", select="id,institution_id"),
                "academic_programs": lambda: safe_select_optional(client, "academic_programs", select="id,institution_id"),
                "batches": lambda: safe_select_optional(client, "batches", select="id,institution_id"),
                "classrooms": lambda: safe_select_optional(client, "classrooms", select="id,institution_id"),
                "laboratories": lambda: safe_select_optional(client, "laboratories", select="id,institution_id"),
                "semesters": lambda: safe_select_optional(client, "semesters", select="id,status,is_active,institution_id"),
                "instructors": lambda: safe_select_optional(client, "instructors", select="id,institution_id"),
                "courses": lambda: safe_select_optional(client, "courses", select="id,institution_id"),
            }
        )
        insts = wave["insts"]
        meta_by_inst: Dict[str, Dict[str, Any]] = {}
        for row in wave["inst_data"]:
            iid = str(row.get("institution_id") or "").strip()
            if not iid:
                continue
            payload = row.get("payload")
            if isinstance(payload, dict):
                meta_by_inst[iid] = dict(payload)
            else:
                parsed = safe_json_loads(payload, {})
                meta_by_inst[iid] = dict(parsed) if isinstance(parsed, dict) else {}

        users_by_inst = _group_by_inst(wave["users"])
        versions_by_inst = _group_by_inst(wave["versions"])
        depts_by_inst = _group_by_inst(wave["departments"])
        progs_by_inst = _group_by_inst(wave["academic_programs"])
        batches_by_inst = _group_by_inst(wave["batches"])
        rooms_by_inst = _group_by_inst(wave["classrooms"])
        labs_by_inst = _group_by_inst(wave["laboratories"])
        sems_by_inst = _group_by_inst(wave["semesters"])
        instructors_by_inst = _group_by_inst(wave["instructors"])
        courses_by_inst = _group_by_inst(wave["courses"])

        universities = [
            _build_university_summary(
                client,
                inst,
                meta=meta_by_inst.get(inst["id"], {}),
                users=users_by_inst.get(inst["id"], []),
                versions=versions_by_inst.get(inst["id"], []),
                preloaded_onboarding={
                    "departments": depts_by_inst.get(inst["id"], []),
                    "academic_programs": progs_by_inst.get(inst["id"], []),
                    "batches": batches_by_inst.get(inst["id"], []),
                    "classrooms": rooms_by_inst.get(inst["id"], []),
                    "laboratories": labs_by_inst.get(inst["id"], []),
                    "semesters": sems_by_inst.get(inst["id"], []),
                    "instructors": instructors_by_inst.get(inst["id"], []),
                    "courses": courses_by_inst.get(inst["id"], []),
                },
            )
            for inst in insts
        ]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    active_count = sum(1 for u in universities if u["isActive"])
    onboarded_count = sum(1 for u in universities if u["onboardingCompleted"])
    pending_onboarding = sum(1 for u in universities if not u["onboardingCompleted"])
    total_users = sum(u["counts"]["totalUsers"] for u in universities)
    total_departments = sum(u["counts"]["departments"] for u in universities)
    total_courses = sum(u["counts"]["courses"] for u in universities)
    total_published = sum(u["counts"]["publishedTimetables"] for u in universities)

    return {
        "stats": {
            "totalUniversities": len(universities),
            "activeUniversities": active_count,
            "inactiveUniversities": len(universities) - active_count,
            "onboardedUniversities": onboarded_count,
            "pendingOnboardingUniversities": pending_onboarding,
            "totalUsers": total_users,
            "totalDepartments": total_departments,
            "totalCourses": total_courses,
            "totalPublishedTimetables": total_published,
        },
        "universities": universities,
    }


@router.post("/api/super-admin/universities", status_code=201)
async def create_university_as_super_admin(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=SUPER_ADMIN_ROLES)
    body = await parse_json_body(request)

    name = str(body.get("name") or "").strip()
    code = str(body.get("code") or "").strip().upper()
    campus_name = str(body.get("campusName") or "Main Campus").strip()
    accreditation = str(body.get("accreditation") or "Higher Education Commission").strip()
    academic_year = str(body.get("academicYear") or "2026–2027").strip()
    registrar_name = str(body.get("registrarName") or body.get("adminName") or "").strip()
    registrar_email = str(body.get("registrarEmail") or body.get("adminEmail") or "").strip().lower()
    admin_password = str(body.get("adminPassword") or "").strip()

    if len(name) < 3 or len(code) < 2:
        raise HTTPException(
            status_code=400,
            detail={"error": "University name (min 3 chars) and unique code (min 2 chars) are required."},
        )

    client = require_supabase_client()
    try:
        existing_all = client.select("institutions", select="id,name,code")
        for ex in existing_all:
            if str(ex.get("code") or "").strip().upper() == code:
                raise HTTPException(
                    status_code=409,
                    detail={"error": f"A university with code '{code}' is already registered."},
                )
            if str(ex.get("name") or "").strip().lower() == name.lower():
                raise HTTPException(
                    status_code=409,
                    detail={"error": f"A university named '{name}' is already registered."},
                )

        if registrar_email:
            if not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", registrar_email):
                raise HTTPException(status_code=400, detail={"error": "Administrator email address is invalid."})
            existing_user = client.select_one("users", filters={"email": f"ilike.{registrar_email}"}, select="id")
            if existing_user:
                raise HTTPException(
                    status_code=409,
                    detail={"error": f"An account with email '{registrar_email}' already exists."},
                )
            if admin_password and len(admin_password) < 6:
                raise HTTPException(
                    status_code=400,
                    detail={"error": "Initial administrator password must be at least 6 characters long."},
                )

        slug = re.sub(r"[^a-z0-9]", "-", code.lower()).strip("-") or "uni"
        inst_id = f"inst-{slug}-{hex(int(time.time() * 1000))[2:]}"
        current_iso = now_iso()

        client.insert(
            "institutions",
            {
                "id": inst_id,
                "name": name,
                "code": code,
                "campus_code": "MAIN",
                "campus_name": campus_name,
                "accreditation": accreditation,
                "registrar_name": registrar_name or "University Administrator",
                "registrar_email": registrar_email or f"registrar@{slug}.edu",
                "academic_year": academic_year,
                "current_term": "Initial Setup Pending",
                "working_days": "Mon,Tue,Wed,Thu,Fri",
                "day_start_time": "09:00",
                "day_end_time": "17:00",
                "period_length_minutes": 50,
                "short_break_minutes": 10,
                "midday_break_enabled": True,
                "midday_break_start": "13:00",
                "midday_break_duration": 60,
                "lab_duration_minutes": 180,
                "timezone": "UTC",
                "is_sample": False,
                "is_active": True,
                "onboarding_completed": False,
                "created_at": current_iso,
            },
        )

        safe_insert_optional(
            client,
            "campuses",
            {
                "id": f"camp-{uuid.uuid4().hex[:8]}",
                "institution_id": inst_id,
                "name": campus_name,
                "code": "MAIN",
                "address": campus_name,
                "created_at": current_iso,
            },
        )

        created_admin_info = None
        invite_token_info = None
        if registrar_email:
            admin_id = f"user-admin-{uuid.uuid4().hex[:8]}"
            initial_secret = admin_password or re.sub(r"[^A-Za-z0-9]", "", uuid.uuid4().hex + uuid.uuid4().hex)[:24]
            admin_display = registrar_name or f"{code} University Admin"
            created_auth_uid = provision_supabase_auth_user_for_profile(
                email=registrar_email,
                password=initial_secret,
                name=admin_display,
                user_metadata={"name": admin_display, "institution_id": inst_id},
            )
            user_row: Dict[str, Any] = {
                "id": admin_id,
                "name": admin_display,
                "email": registrar_email,
                "password_hash": None if created_auth_uid else hash_password(initial_secret),
                "role": "university_admin",
                "gender": None,
                "batch_id": None,
                "registration_number": None,
                "section": None,
                "is_active": True,
                "must_reset_password": not bool(admin_password),
                "credential_hint": None,
                "institution": name,
                "institution_id": inst_id,
                "created_at": current_iso,
            }
            if created_auth_uid:
                user_row["auth_user_id"] = created_auth_uid
            try:
                insert_public_user_profile(client, user_row)
            except Exception:
                if created_auth_uid:
                    supabase_admin_delete_user(created_auth_uid)
                raise
            created_admin_info = {
                "id": admin_id,
                "name": user_row["name"],
                "email": registrar_email,
                "systemRole": "university_admin",
                "mustResetPassword": user_row["must_reset_password"],
            }
            if not admin_password:
                invite_token_info = issue_user_password_token(client, user_row, purpose="invite", ttl_hours=72)

        update_institution_meta(
            client,
            inst_id,
            lambda meta: {
                **meta,
                "institutionStatus": {"isActive": True, "updatedAt": current_iso, "updatedBy": auth_user.get("userId")},
                "onboardingState": {
                    "completed": False,
                    "currentStep": 3 if registrar_email else 2,
                    "academicStructureConfigured": False,
                    "termsReviewed": False,
                    "startedAt": current_iso,
                    "updatedAt": current_iso,
                },
            },
        )

        write_audit_log(
            client,
            inst_id,
            auth_user,
            "create",
            "campus",
            inst_id,
            f"Super Admin onboarded university '{name}' ({code})",
        )
        created_row = client.select_one("institutions", filters={"id": f"eq.{inst_id}"}) or {"id": inst_id, "name": name, "code": code}
        summary = _build_university_summary(client, created_row)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"University '{name}' ({code}) created.",
        "university": summary,
        "assignedAdmin": created_admin_info,
        "inviteSetup": invite_token_info,
    }


@router.patch("/api/super-admin/universities/{institutionId}")
async def update_university_details(institutionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=SUPER_ADMIN_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()

    try:
        existing = client.select_one("institutions", filters={"id": f"eq.{institutionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "University not found."})

        all_insts = client.select("institutions", select="id,name,code")
        patch: Dict[str, Any] = {}

        if "name" in body and str(body["name"]).strip():
            new_name = str(body["name"]).strip()
            for other in all_insts:
                if other["id"] != institutionId and str(other.get("name") or "").strip().lower() == new_name.lower():
                    raise HTTPException(status_code=409, detail={"error": f"Another university is already named '{new_name}'."})
            patch["name"] = new_name

        if "code" in body and str(body["code"]).strip():
            new_code = str(body["code"]).strip().upper()
            for other in all_insts:
                if other["id"] != institutionId and str(other.get("code") or "").strip().upper() == new_code:
                    raise HTTPException(status_code=409, detail={"error": f"Another university already uses code '{new_code}'."})
            patch["code"] = new_code

        for body_key, db_key in (
            ("campusName", "campus_name"),
            ("campusCode", "campus_code"),
            ("accreditation", "accreditation"),
            ("academicYear", "academic_year"),
            ("registrarName", "registrar_name"),
            ("registrarEmail", "registrar_email"),
        ):
            if body_key in body and body[body_key] is not None:
                val = str(body[body_key]).strip()
                if val:
                    patch[db_key] = val.lower() if body_key == "registrarEmail" else (val.upper() if body_key == "campusCode" else val)

        if not patch:
            raise HTTPException(status_code=400, detail={"error": "No valid university fields provided to update."})

        client.update("institutions", {"id": f"eq.{institutionId}"}, patch)
        if "name" in patch:
            # Keep user display institution label synchronized
            try:
                client.update("users", {"institution_id": f"eq.{institutionId}"}, {"institution": patch["name"]})
            except SupabaseQueryError:
                pass

        write_audit_log(
            client,
            institutionId,
            auth_user,
            "update",
            "campus",
            institutionId,
            f"Super Admin updated institutional details for {patch.get('name') or existing.get('name')}",
        )
        invalidate_institution_cache(institutionId)
        updated_row = client.select_one("institutions", filters={"id": f"eq.{institutionId}"}) or existing
        summary = _build_university_summary(client, updated_row)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "University profile updated.", "university": summary}


@router.patch("/api/super-admin/universities/{institutionId}/status")
async def set_university_active_status(institutionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=SUPER_ADMIN_ROLES)
    body = await parse_json_body(request)
    if "isActive" not in body:
        raise HTTPException(status_code=400, detail={"error": "Boolean field 'isActive' is required."})
    next_active = bool(body["isActive"])
    reason = str(body.get("reason") or "").strip()

    client = require_supabase_client()
    try:
        existing = client.select_one("institutions", filters={"id": f"eq.{institutionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "University not found."})

        # Never allow Super Admin's own home workspace lock-out if they live in it? Super Admin bypasses inactive check,
        # so they can always reactivate any institution without losing access.
        current_iso = now_iso()
        try:
            client.update("institutions", {"id": f"eq.{institutionId}"}, {"is_active": next_active})
        except SupabaseQueryError:
            pass

        update_institution_meta(
            client,
            institutionId,
            lambda meta: {
                **meta,
                "institutionStatus": {
                    "isActive": next_active,
                    "reason": reason or None,
                    "updatedAt": current_iso,
                    "updatedBy": auth_user.get("userId"),
                },
            },
        )

        action_word = "reactivated" if next_active else "deactivated"
        write_audit_log(
            client,
            institutionId,
            auth_user,
            "update",
            "campus",
            institutionId,
            f"Super Admin {action_word} university '{existing.get('name')}' (all academic data & timetables preserved)",
        )
        invalidate_institution_cache(institutionId)
        updated_row = client.select_one("institutions", filters={"id": f"eq.{institutionId}"}) or existing
        summary = _build_university_summary(client, updated_row)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"University '{existing.get('name')}' has been {action_word}. All historical and academic records remain intact.",
        "university": summary,
    }


@router.get("/api/super-admin/universities/{institutionId}/admins")
def list_university_admins(institutionId: str, request: Request) -> Dict[str, Any]:
    require_auth_user(request, allowed_roles=SUPER_ADMIN_ROLES)
    client = require_supabase_client()
    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{institutionId}"})
        if not inst:
            raise HTTPException(status_code=404, detail={"error": "University not found."})
        users = client.select("users", filters={"institution_id": f"eq.{institutionId}"}, order="created_at.desc")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    admins = [
        {
            "id": u["id"],
            "name": u.get("name"),
            "email": u.get("email"),
            "systemRole": normalize_system_role(u.get("role")),
            "isActive": bool(u.get("is_active", True)),
            "mustResetPassword": bool(u.get("must_reset_password")),
            "createdAt": u.get("created_at"),
        }
        for u in users
        if normalize_system_role(u.get("role")) in ("admin", "university_admin", "timetable_manager", "department_admin")
    ]
    return {"institutionId": institutionId, "administrators": admins}


@router.post("/api/super-admin/universities/{institutionId}/admins", status_code=201)
async def assign_university_admin(institutionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=SUPER_ADMIN_ROLES)
    body = await parse_json_body(request)

    name = str(body.get("name") or "").strip()
    email = str(body.get("email") or "").strip().lower()
    password = str(body.get("password") or "").strip()
    req_role = normalize_system_role(body.get("role") or "university_admin")
    if req_role not in ("university_admin", "admin", "timetable_manager"):
        raise HTTPException(
            status_code=400,
            detail={"error": "Super Admin can assign 'university_admin', 'admin', or 'timetable_manager' roles here."},
        )

    if len(name) < 2 or not email or not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", email):
        raise HTTPException(status_code=400, detail={"error": "Valid administrator name and email are required."})
    if password and len(password) < 6:
        raise HTTPException(status_code=400, detail={"error": "Password must be at least 6 characters long."})

    client = require_supabase_client()
    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{institutionId}"})
        if not inst:
            raise HTTPException(status_code=404, detail={"error": "University not found."})

        existing_user = client.select_one("users", filters={"email": f"ilike.{email}"})
        if existing_user:
            raise HTTPException(
                status_code=409,
                detail={"error": f"An account with email '{email}' already exists. Manage existing accounts from Users & Roles."},
            )

        user_id = f"user-admin-{uuid.uuid4().hex[:8]}"
        secret_pw = password or re.sub(r"[^A-Za-z0-9]", "", uuid.uuid4().hex + uuid.uuid4().hex)[:24]
        created_auth_uid = provision_supabase_auth_user_for_profile(
            email=email,
            password=secret_pw,
            name=name,
            user_metadata={"name": name, "institution_id": institutionId},
        )
        user_row: Dict[str, Any] = {
            "id": user_id,
            "name": name,
            "email": email,
            "password_hash": None if created_auth_uid else hash_password(secret_pw),
            "role": req_role,
            "gender": None,
            "batch_id": None,
            "registration_number": None,
            "section": None,
            "is_active": True,
            "must_reset_password": not bool(password),
            "credential_hint": None,
            "institution": inst["name"],
            "institution_id": institutionId,
            "created_at": current_iso,
        }
        if created_auth_uid:
            user_row["auth_user_id"] = created_auth_uid
        try:
            insert_public_user_profile(client, user_row)
        except Exception:
            if created_auth_uid:
                supabase_admin_delete_user(created_auth_uid)
            raise
        invite_info = None if password else issue_user_password_token(client, user_row, purpose="invite", ttl_hours=72)
        write_audit_log(
            client,
            institutionId,
            auth_user,
            "create",
            "user",
            user_id,
            f"Super Admin assigned {req_role} '{name}' ({email}) to {inst['name']}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Assigned administrator '{name}' to {inst['name']}.",
        "administrator": {
            "id": user_id,
            "name": name,
            "email": email,
            "systemRole": req_role,
            "isActive": True,
            "mustResetPassword": user_row["must_reset_password"],
        },
        "inviteSetup": invite_info,
    }
