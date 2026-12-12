"""
Academic Course, Instructor, Lab Engineer & Laboratory Assignment API Router (Supabase PostgreSQL).

All write routes require CATALOG_MANAGER_ROLES and enforce institution_id isolation.
Faculty / Lab Engineers have read-only access to their own assignments via /api/assignments/my-load.
Students and Batch Representatives (BR) are strictly denied access.
"""

from __future__ import annotations

import threading
import uuid
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import unquote

from app.database.http_pool import run_parallel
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
    safe_json_loads,
    sanitize_term_id,
    scoped_uni_id,
    write_audit_log,
)
from app.services.assignment_validation import (
    _build_offering_groups,
    auto_materialize_resolved_catalog_courses,
    build_assignment_workspace_payload,
    compute_staff_workloads,
    ensure_section_offerings_for_course_batches,
    load_institution_assignment_context,
    materialize_missing_offerings,
    validate_offering_assignment,
)
from app.services.elective_groups_service import delete_elective_group_safely
from database import now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["assignments"])

STAFF_VIEW_ROLES = [*DEPARTMENT_SCOPED_MANAGER_ROLES, *FACULTY_ROLES]


def _resolve_authorized_department_filter(auth_user: Dict[str, Any], requested_dept_id: str) -> str:
    req = str(requested_dept_id or "").strip()
    if not is_department_admin(auth_user):
        return req
    auth_depts = get_authorized_department_ids(auth_user)
    if not auth_depts:
        raise HTTPException(
            status_code=403,
            detail={"error": "Your Department Administrator account has no assigned department."},
        )
    if req and req != "all":
        assert_department_access(auth_user, req, "department assignments")
        return req
    return auth_depts[0]


def _resolve_offering_or_404(
    ctx: Dict[str, Any],
    offering_id: str,
) -> Dict[str, Any]:
    _, lookup = _build_offering_groups(ctx)
    decoded_id = unquote(offering_id)
    target = lookup.get(offering_id) or lookup.get(decoded_id)
    if not target:
        raise HTTPException(
            status_code=404,
            detail={"error": f"Course offering '{decoded_id}' was not found in this university."},
        )
    return target


_ROLLBACK_LOCK = threading.Lock()


def _persist_offering_change(
    client: Any,
    uni_id: str,
    auth_user: Dict[str, Any],
    offering: Dict[str, Any],
    next_inst_id: Optional[str],
    next_eng_id: Optional[str],
    next_lab_id: Optional[str],
    validation: Dict[str, Any],
    set_instructor: bool = True,
    set_lab_engineer: bool = True,
    set_assigned_lab: bool = True,
    rollback_sink: Optional[List[Tuple[str, str, Optional[Dict[str, Any]]]]] = None,
) -> List[Tuple[str, str, Optional[Dict[str, Any]]]]:
    """
    Persist changes for one grouped offering onto its course_sessions rows and return rollback log
    tuples: [(action: 'update'|'insert', session_id, previous_row_or_none)].
    """
    rollback_records: List[Tuple[str, str, Optional[Dict[str, Any]]]] = []
    now = now_iso()
    user_ref = str(auth_user.get("userId") or auth_user.get("email") or "admin")
    lec_rows = offering["lectureRows"]
    lab_rows = offering["labRows"]
    crs = offering["course"]
    batch = offering["batch"]
    hier = offering["hierarchy"]

    write_tasks: List[Any] = []

    def _record_success(rec: Tuple[str, str, Optional[Dict[str, Any]]]) -> None:
        rollback_records.append(rec)
        if rollback_sink is not None:
            with _ROLLBACK_LOCK:
                rollback_sink.append(rec)

    def _queue_patch(rows: List[Dict[str, Any]], patch_fields: Dict[str, Any]) -> None:
        for row in rows:
            sid = str(row["id"])
            snapshot = {k: row.get(k) for k in patch_fields.keys()}

            def _do_update(s: str = sid, p: Dict[str, Any] = dict(patch_fields), snap: Dict[str, Any] = snapshot) -> None:
                client.update("course_sessions", {"id": f"eq.{s}"}, p)
                _record_success(("update", s, snap))

            write_tasks.append(_do_update)

    # Lecture rows update or materialize if course requires lecture/extended_lecture
    if lec_rows and (set_instructor or set_lab_engineer or set_assigned_lab):
        lec_patch: Dict[str, Any] = {
            "assignment_status": validation["status"],
            "validation_errors": validation["errors"],
            "assigned_by": user_ref,
            "assigned_at": now,
        }
        if set_instructor:
            lec_patch["instructor_id"] = next_inst_id or None
        _queue_patch(lec_rows, lec_patch)
    elif not lec_rows and (offering["lectureCredits"] > 0 or offering["courseType"] == "extended_lecture") and set_instructor:
        is_ext = offering["courseType"] == "extended_lecture"
        new_lec_id = f"sec-{uuid.uuid4().hex[:8]}"
        req_rt = str(crs.get("required_room_type") or "lecture").lower()
        new_lec_row = {
            "id": new_lec_id,
            "institution_id": uni_id,
            "term_id": sanitize_term_id(offering.get("termId")),
            "program_id": hier["programId"] or None,
            "course_id": crs["id"],
            "instructor_id": next_inst_id or None,
            "lab_engineer_id": None,
            "batch_id": None if hier.get("isElectiveGroup") else batch["id"],
            "section_code": hier["sectionCode"],
            "session_type": "Extended Lecture" if is_ext else "Theory",
            "component_type": "extended_lecture" if is_ext else "lecture",
            "sessions_per_week": max(1, min(12 if is_ext else 6, offering["lectureCredits"])),
            "duration_minutes": 180 if is_ext else 50,
            "expected_students": max(1, int(batch.get("student_count") or 45)),
            "required_room_type": "seminar" if req_rt == "seminar" else "lecture",
            "is_atomic_session": False,
            "span_slots": 3 if is_ext else 1,
            "assignment_status": validation["status"],
            "validation_errors": validation["errors"],
            "assigned_by": user_ref,
            "assigned_at": now,
            "created_at": now,
        }
        if hier.get("electiveGroupId") and client.has_column("course_sessions", "elective_group_id"):
            new_lec_row["elective_group_id"] = hier["electiveGroupId"]

        def _do_insert_lec(row_data: Dict[str, Any] = new_lec_row, rid: str = new_lec_id) -> None:
            client.insert("course_sessions", row_data)
            _record_success(("insert", rid, None))

        write_tasks.append(_do_insert_lec)

    # Lab rows update or materialize if course requires lab
    # Sync instructor_id onto lab rows when no separate lab-specific instructor is assigned
    # (never overwrite an explicit separate lab instructor, and never conflate with lab_engineer_id).
    cur_lec_inst = (lec_rows[0].get("instructor_id") if lec_rows else None) or None
    cur_lab_inst = (lab_rows[0].get("instructor_id") if lab_rows else None) or None
    should_sync_lab_inst = set_instructor and (not cur_lab_inst or cur_lab_inst == cur_lec_inst)
    if lab_rows and (set_lab_engineer or set_assigned_lab or should_sync_lab_inst):
        lab_patch: Dict[str, Any] = {
            "assignment_status": validation["status"],
            "validation_errors": validation["errors"],
            "assigned_by": user_ref,
            "assigned_at": now,
        }
        if should_sync_lab_inst:
            lab_patch["instructor_id"] = next_inst_id or None
        if set_lab_engineer:
            lab_patch["lab_engineer_id"] = next_eng_id or None
        if set_assigned_lab:
            lab_patch["assigned_lab_id"] = next_lab_id or None
        _queue_patch(lab_rows, lab_patch)
    elif not lab_rows and offering["labCredits"] > 0 and offering["courseType"] != "extended_lecture" and (set_lab_engineer or set_assigned_lab or (set_instructor and offering["lectureCredits"] > 0)):
        new_lab_id = f"sec-{uuid.uuid4().hex[:8]}"
        new_lab_row = {
            "id": new_lab_id,
            "institution_id": uni_id,
            "term_id": sanitize_term_id(offering.get("termId")),
            "program_id": hier["programId"] or None,
            "course_id": crs["id"],
            "instructor_id": (next_inst_id or None) if set_instructor else (cur_lec_inst or None),
            "lab_engineer_id": next_eng_id or None,
            "assigned_lab_id": next_lab_id or None,
            "batch_id": None if hier.get("isElectiveGroup") else batch["id"],
            "section_code": hier["sectionCode"],
            "session_type": "Lab",
            "component_type": "lab",
            "sessions_per_week": max(1, min(6, offering["labCredits"])),
            "duration_minutes": 180,
            "expected_students": max(1, int(batch.get("student_count") or 45)),
            "required_room_type": "lab",
            "is_atomic_session": True,
            "span_slots": 3,
            "assignment_status": validation["status"],
            "validation_errors": validation["errors"],
            "assigned_by": user_ref,
            "assigned_at": now,
            "created_at": now,
        }
        if hier.get("electiveGroupId") and client.has_column("course_sessions", "elective_group_id"):
            new_lab_row["elective_group_id"] = hier["electiveGroupId"]

        def _do_insert_lab(row_data: Dict[str, Any] = new_lab_row, rid: str = new_lab_id) -> None:
            client.insert("course_sessions", row_data)
            _record_success(("insert", rid, None))

        write_tasks.append(_do_insert_lab)

    if write_tasks:
        run_parallel({f"op_{idx}": fn for idx, fn in enumerate(write_tasks)})

    # Keep elective_groups table synchronized if edited via Assignments tab
    eg_id = str(hier.get("electiveGroupId") or "").strip()
    if eg_id and (set_instructor or set_lab_engineer or set_assigned_lab):
        eg_patch: Dict[str, Any] = {"updated_at": now}
        if set_instructor:
            eg_patch["instructor_id"] = next_inst_id or None
        if set_lab_engineer:
            eg_patch["lab_engineer_id"] = next_eng_id or None
        if set_assigned_lab:
            eg_patch["assigned_lab_id"] = next_lab_id or None
        try:
            client.update("elective_groups", {"id": f"eq.{eg_id}", "institution_id": f"eq.{uni_id}"}, eg_patch)
        except Exception:
            pass

    return rollback_records


def _rollback_offering_changes(client: Any, rollback_records: List[Tuple[str, str, Optional[Dict[str, Any]]]]) -> None:
    for action, sid, snapshot in reversed(rollback_records):
        try:
            if action == "update" and snapshot is not None:
                client.update("course_sessions", {"id": f"eq.{sid}"}, snapshot)
            elif action == "insert":
                client.delete("course_sessions", {"id": f"eq.{sid}"})
        except Exception:
            pass


@router.get("/api/assignments/workspace")
def get_assignment_workspace(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    term_id = get_query_param(request, "termId", "")
    department_id = _resolve_authorized_department_filter(auth_user, get_query_param(request, "departmentId", ""))
    cohort_code = get_query_param(request, "cohortCode", "")
    program_id = get_query_param(request, "programId", "")
    section_id = get_query_param(request, "sectionId", "") or get_query_param(request, "batchId", "")
    status_filter = get_query_param(request, "status", "")
    component_type = get_query_param(request, "componentType", "")
    search = get_query_param(request, "search", "")

    client = require_supabase_client()
    try:
        ctx = load_institution_assignment_context(client, uni_id)
        auto_materialize_resolved_catalog_courses(client, uni_id, ctx, term_id=term_id or None)
        payload = build_assignment_workspace_payload(
            ctx,
            term_id=term_id,
            department_id=department_id,
            cohort_code=cohort_code,
            program_id=program_id,
            section_id=section_id,
            status_filter=status_filter,
            component_type=component_type,
            search=search,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"universityId": uni_id, **payload}


@router.post("/api/assignments/sync-offerings")
async def sync_course_offerings(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    term_id = sanitize_term_id(body.get("termId"))
    dept_id = _resolve_authorized_department_filter(auth_user, str(body.get("departmentId") or "")) or None
    course_ids = body.get("courseIds") if isinstance(body.get("courseIds"), list) else None

    client = require_supabase_client()
    try:
        if is_department_admin(auth_user) and course_ids:
            db_courses = client.select("courses", filters={"institution_id": f"eq.{uni_id}"}, select="id,department_id")
            c_dept_map = {str(c.get("id")): c.get("department_id") for c in db_courses if c.get("id")}
            for cid in course_ids:
                assert_department_access(auth_user, c_dept_map.get(str(cid)), "course offerings")
        res = materialize_missing_offerings(
            client,
            uni_id,
            term_id=term_id,
            department_id=dept_id,
            course_ids=course_ids,
        )
        if res["createdCount"] > 0:
            write_audit_log(
                client,
                uni_id,
                auth_user,
                "create",
                "assignment",
                "sync-offerings",
                f"Materialized {res['createdCount']} course offering section component(s) without auto-assigning fake staff",
            )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Synchronized {res['createdCount']} missing section course offering(s).",
        "createdCount": res["createdCount"],
    }


@router.post("/api/assignments/sections/assign")
async def assign_sections_for_course(request: Request) -> Dict[str, Any]:
    """
    Assign or clear an instructor, lab engineer, and/or assigned laboratory across one or multiple
    sections (batches) of a course in an academic term without overwriting untouched roles or sibling sections.
    Automatically materializes missing course_sessions rows for selected sections.
    """
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    course_id = str(body.get("courseId") or "").strip()
    raw_batch_ids = body.get("batchIds") or body.get("sectionIds") or []
    batch_ids = list(dict.fromkeys(str(x).strip() for x in raw_batch_ids if str(x).strip()))
    term_id = sanitize_term_id(body.get("termId"))

    has_inst_key = "instructorId" in body
    has_eng_key = "labEngineerId" in body
    has_lab_key = "assignedLabId" in body

    if not course_id or not batch_ids:
        raise HTTPException(
            status_code=400,
            detail={"error": "courseId and at least one batch/section id are required."},
        )
    if not (has_inst_key or has_eng_key or has_lab_key):
        raise HTTPException(
            status_code=400,
            detail={"error": "Specify instructorId, labEngineerId, or assignedLabId to assign or remove."},
        )

    prop_inst = (str(body.get("instructorId") or "").strip() or None) if has_inst_key else None
    prop_eng = (str(body.get("labEngineerId") or "").strip() or None) if has_eng_key else None
    prop_lab = (str(body.get("assignedLabId") or "").strip() or None) if has_lab_key else None
    allow_override = bool(body.get("allowWorkloadOverride", False))
    confirm_impact = bool(body.get("confirmTimetableImpact", False))

    client = require_supabase_client()
    rollback_log: List[Tuple[str, str, Optional[Dict[str, Any]]]] = []

    try:
        ctx = load_institution_assignment_context(client, uni_id)
        course_row = next((c for c in ctx["courses"] if c.get("id") == course_id), None)
        if not course_row:
            raise HTTPException(status_code=404, detail={"error": "Selected course was not found in this university."})
        assert_department_access(auth_user, course_row.get("department_id"), "course assignments")

        batch_map = {str(b["id"]): b for b in ctx["batches"] if b.get("id")}
        unknown_batches = [bid for bid in batch_ids if bid not in batch_map]
        if unknown_batches:
            raise HTTPException(
                status_code=404,
                detail={"error": f"Unknown section(s) in university: {', '.join(unknown_batches)}"},
            )
        if is_department_admin(auth_user):
            for bid in batch_ids:
                b_dept = resolve_batch_department_id(batch_map[bid], ctx["departments"], ctx["programs"])
                assert_department_access(auth_user, b_dept, "course section assignments")

        ensured = ensure_section_offerings_for_course_batches(
            client,
            uni_id,
            term_id=term_id,
            course_id=course_id,
            batch_ids=batch_ids,
            ctx=ctx,
        )
        for sid in ensured["createdSessionIds"]:
            rollback_log.append(("insert", sid, None))

        working_ctx = ensured["ctx"]
        offerings_raw, lookup = _build_offering_groups(working_ctx)
        targets: List[Dict[str, Any]] = []
        for okey in ensured["offeringKeys"]:
            grp = lookup.get(okey)
            if grp:
                targets.append(grp)

        if not targets:
            raise HTTPException(
                status_code=422,
                detail={"error": "Could not resolve any section offerings for the selected course and sections."},
            )

        from copy import deepcopy

        sim_ctx = deepcopy(working_ctx)
        sim_offerings, sim_lookup = _build_offering_groups(sim_ctx)
        planned: List[Dict[str, Any]] = []

        for grp in targets:
            lec_rows = grp["lectureRows"]
            lab_rows = grp["labRows"]
            cur_inst = (lec_rows[0].get("instructor_id") if lec_rows else None) or None
            cur_eng = (lab_rows[0].get("lab_engineer_id") if lab_rows else None) or None
            cur_lab = (lab_rows[0].get("assigned_lab_id") if lab_rows else None) or None

            is_ext = grp["courseType"] == "extended_lecture"
            req_lec = bool(lec_rows) or grp["lectureCredits"] > 0 or is_ext
            req_lab = (not is_ext) and (bool(lab_rows) or grp["labCredits"] > 0)

            eff_inst = (prop_inst if req_lec else None) if has_inst_key else cur_inst
            eff_eng = (prop_eng if req_lab else None) if has_eng_key else cur_eng
            eff_lab = (prop_lab if req_lab else None) if has_lab_key else cur_lab

            changed_fields: List[str] = []
            if has_inst_key and req_lec and eff_inst != cur_inst:
                changed_fields.append("instructorId")
            if has_eng_key and req_lab and eff_eng != cur_eng:
                changed_fields.append("labEngineerId")
            if has_lab_key and req_lab and eff_lab != cur_lab:
                changed_fields.append("assignedLabId")

            sgrp = sim_lookup.get(grp["offeringKey"])
            if sgrp:
                for r in sgrp["lectureRows"]:
                    r["instructor_id"] = eff_inst
                for r in sgrp["labRows"]:
                    r["lab_engineer_id"] = eff_eng
                    r["assigned_lab_id"] = eff_lab

            planned.append(
                {
                    "grp": grp,
                    "effInst": eff_inst,
                    "effEng": eff_eng,
                    "effLab": eff_lab,
                    "changedFields": changed_fields,
                }
            )

        cum_workloads = compute_staff_workloads(sim_ctx, offerings_raw=sim_offerings)
        invalid_items: List[Dict[str, Any]] = []
        impact_count = 0
        warnings_out: List[Dict[str, Any]] = []

        for pc in planned:
            grp = pc["grp"]
            val = validate_offering_assignment(
                working_ctx,
                grp,
                proposed_instructor_id=pc["effInst"],
                proposed_lab_engineer_id=pc["effEng"],
                proposed_assigned_lab_id=pc["effLab"],
                workloads_by_staff=cum_workloads,
                allow_workload_override=allow_override,
            )
            pc["validation"] = val
            warnings_out.extend(val["warnings"])
            if not val["valid"]:
                invalid_items.append(
                    {
                        "offeringId": grp["offeringKey"],
                        "sectionLabel": grp["hierarchy"]["sectionLabel"],
                        "errors": val["errors"],
                    }
                )
            if pc["changedFields"] and (val["timetableImpact"]["hasPublishedImpact"] or val["timetableImpact"]["hasLockedSlot"]):
                impact_count += 1

        if invalid_items:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": invalid_items[0]["errors"][0]["message"]
                    if invalid_items[0]["errors"]
                    else "Section assignment failed validation.",
                    "invalidTargets": invalid_items,
                },
            )
        if impact_count > 0 and not confirm_impact:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": f"{impact_count} section offering(s) appear in published/locked timetables. Confirm timetable impact before saving.",
                    "requiresConfirmation": True,
                    "publishedImpactCount": impact_count,
                },
            )

        run_parallel(
            {
                f"sec_assign_{idx}": (
                    lambda p=pc: _persist_offering_change(
                        client,
                        uni_id,
                        auth_user,
                        p["grp"],
                        next_inst_id=p["effInst"],
                        next_eng_id=p["effEng"],
                        next_lab_id=p["effLab"],
                        validation=p["validation"],
                        set_instructor=has_inst_key and ("instructorId" in p["changedFields"]),
                        set_lab_engineer=has_eng_key and ("labEngineerId" in p["changedFields"]),
                        set_assigned_lab=has_lab_key and ("assignedLabId" in p["changedFields"]),
                        rollback_sink=rollback_log,
                    )
                )
                for idx, pc in enumerate(planned)
            }
        )

        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "assignment",
            course_id,
            f"Assigned section staff for {course_row.get('code')} across {len(planned)} section(s)",
        )
    except HTTPException:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise
    except SupabaseQueryError as err:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise_supabase_http_error(err)
    except Exception:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise

    return {
        "message": f"Saved assignments for {course_row.get('code')} across {len(planned)} section(s).",
        "updatedCount": len(planned),
        "offeringIds": [pc["grp"]["offeringKey"] for pc in planned],
        "warnings": warnings_out,
    }


@router.post("/api/assignments/validate")
async def validate_offering_dry_run(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    offering_id = str(body.get("offeringId") or "").strip()
    if not offering_id:
        raise HTTPException(status_code=400, detail={"error": "offeringId is required."})

    client = require_supabase_client()
    try:
        ctx = load_institution_assignment_context(client, uni_id)
        offering = _resolve_offering_or_404(ctx, offering_id)
        assert_department_access(auth_user, offering["hierarchy"].get("departmentId"), "course assignments")

        lec_rows = offering["lectureRows"]
        lab_rows = offering["labRows"]
        next_inst = body["instructorId"] if "instructorId" in body else (lec_rows[0].get("instructor_id") if lec_rows else None)
        next_eng = body["labEngineerId"] if "labEngineerId" in body else (lab_rows[0].get("lab_engineer_id") if lab_rows else None)
        next_lab = body["assignedLabId"] if "assignedLabId" in body else (lab_rows[0].get("assigned_lab_id") if lab_rows else None)
        allow_override = bool(body.get("allowWorkloadOverride", False))

        offerings_raw, _ = _build_offering_groups(ctx)
        workloads = compute_staff_workloads(
            ctx,
            offerings_raw=offerings_raw,
            override_offering_key=offering["offeringKey"],
            override_lec_inst_id=next_inst,
            override_lab_eng_id=next_eng,
        )
        val = validate_offering_assignment(
            ctx,
            offering,
            proposed_instructor_id=next_inst,
            proposed_lab_engineer_id=next_eng,
            proposed_assigned_lab_id=next_lab,
            workloads_by_staff=workloads,
            allow_workload_override=allow_override,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "offeringId": offering["offeringKey"],
        **val,
        "updatedWorkloadPreview": {
            "instructor": workloads.get(str(next_inst or "")) if next_inst else None,
            "labEngineer": workloads.get(str(next_eng or "")) if next_eng else None,
        },
    }


@router.put("/api/assignments/offerings/{offeringId}")
async def update_single_offering_assignment(offeringId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    confirm_impact = bool(body.get("confirmTimetableImpact", False))
    allow_override = bool(body.get("allowWorkloadOverride", False))

    client = require_supabase_client()
    try:
        ctx = load_institution_assignment_context(client, uni_id)
        offering = _resolve_offering_or_404(ctx, offeringId)
        assert_department_access(auth_user, offering["hierarchy"].get("departmentId"), "course assignments")
        lec_rows = offering["lectureRows"]
        lab_rows = offering["labRows"]

        prev_inst = (lec_rows[0].get("instructor_id") if lec_rows else None) or None
        prev_eng = (lab_rows[0].get("lab_engineer_id") if lab_rows else None) or None
        prev_lab = (lab_rows[0].get("assigned_lab_id") if lab_rows else None) or None

        has_inst_key = "instructorId" in body
        has_eng_key = "labEngineerId" in body
        has_lab_key = "assignedLabId" in body

        next_inst = (str(body.get("instructorId") or "").strip() or None) if has_inst_key else prev_inst
        next_eng = (str(body.get("labEngineerId") or "").strip() or None) if has_eng_key else prev_eng
        next_lab = (str(body.get("assignedLabId") or "").strip() or None) if has_lab_key else prev_lab

        offerings_raw, _ = _build_offering_groups(ctx)
        workloads = compute_staff_workloads(
            ctx,
            offerings_raw=offerings_raw,
            override_offering_key=offering["offeringKey"],
            override_lec_inst_id=next_inst,
            override_lab_eng_id=next_eng,
        )
        val = validate_offering_assignment(
            ctx,
            offering,
            proposed_instructor_id=next_inst,
            proposed_lab_engineer_id=next_eng,
            proposed_assigned_lab_id=next_lab,
            workloads_by_staff=workloads,
            allow_workload_override=allow_override,
        )

        if not val["valid"]:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": val["errors"][0]["message"] if val["errors"] else "Assignment failed validation.",
                    "validation": val,
                },
            )

        staff_or_lab_changed = (next_inst != prev_inst) or (next_eng != prev_eng) or (next_lab != prev_lab)
        impact = val["timetableImpact"]
        if staff_or_lab_changed and (impact["hasPublishedImpact"] or impact["hasLockedSlot"]) and not confirm_impact:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "This offering is referenced in an active/published or locked timetable. Confirm impact before saving; published timetable versions will remain preserved until regenerated.",
                    "requiresConfirmation": True,
                    "timetableImpact": impact,
                },
            )

        _persist_offering_change(
            client,
            uni_id,
            auth_user,
            offering,
            next_inst_id=next_inst,
            next_eng_id=next_eng,
            next_lab_id=next_lab,
            validation=val,
            set_instructor=has_inst_key,
            set_lab_engineer=has_eng_key,
            set_assigned_lab=has_lab_key,
        )

        crs = offering["course"]
        hier = offering["hierarchy"]
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "assignment",
            offering["offeringKey"],
            f"Updated assignment for {crs.get('code')} ({hier['sectionLabel']})",
            previous_value=f"inst={prev_inst or 'none'},eng={prev_eng or 'none'},lab={prev_lab or 'none'}",
            new_value=f"inst={next_inst or 'none'},eng={next_eng or 'none'},lab={next_lab or 'none'}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": "Course offering assignment saved.",
        "offeringId": offering["offeringKey"],
        "validation": val,
    }


def _evaluate_bulk_plan(
    ctx: Dict[str, Any],
    offering_ids: List[str],
    proposed_inst_id: Optional[str],
    proposed_eng_id: Optional[str],
    proposed_lab_id: Optional[str],
    apply_instructor: bool,
    apply_lab_engineer: bool,
    apply_assigned_lab: bool,
    overwrite_existing: bool,
    allow_workload_override: bool,
) -> Dict[str, Any]:
    offerings_raw, lookup = _build_offering_groups(ctx)
    instructors_by_id = {i["id"]: i for i in ctx["instructors"] if i.get("id")}
    labs_by_id = {l["id"]: l for l in ctx["laboratories"] if l.get("id")}

    seen_keys: set[str] = set()
    targets: List[Dict[str, Any]] = []
    missing_ids: List[str] = []
    for oid in offering_ids:
        grp = lookup.get(oid)
        if not grp:
            missing_ids.append(oid)
            continue
        if grp["offeringKey"] in seen_keys:
            continue
        seen_keys.add(grp["offeringKey"])
        targets.append(grp)

    # First compute per-target effective final staff for cumulative workload simulation
    planned_changes: List[Dict[str, Any]] = []
    overrides_by_key: Dict[str, Tuple[Optional[str], Optional[str]]] = {}

    for grp in targets:
        lec_rows = grp["lectureRows"]
        lab_rows = grp["labRows"]
        cur_inst = (lec_rows[0].get("instructor_id") if lec_rows else None) or None
        cur_eng = (lab_rows[0].get("lab_engineer_id") if lab_rows else None) or None
        cur_lab = (lab_rows[0].get("assigned_lab_id") if lab_rows else None) or None

        req_lec = bool(lec_rows) or grp["lectureCredits"] > 0
        req_lab = bool(lab_rows) or grp["labCredits"] > 0

        eff_inst = cur_inst
        eff_eng = cur_eng
        eff_lab = cur_lab
        will_change_fields: List[str] = []
        will_overwrite_fields: List[str] = []
        skipped_reasons: List[str] = []

        if apply_instructor and req_lec and proposed_inst_id:
            if cur_inst and cur_inst != proposed_inst_id and not overwrite_existing:
                skipped_reasons.append("instructor_already_assigned")
                will_overwrite_fields.append("instructorId")
            else:
                if cur_inst and cur_inst != proposed_inst_id:
                    will_overwrite_fields.append("instructorId")
                if cur_inst != proposed_inst_id:
                    will_change_fields.append("instructorId")
                    eff_inst = proposed_inst_id

        if apply_lab_engineer and req_lab and proposed_eng_id:
            if cur_eng and cur_eng != proposed_eng_id and not overwrite_existing:
                skipped_reasons.append("lab_engineer_already_assigned")
                will_overwrite_fields.append("labEngineerId")
            else:
                if cur_eng and cur_eng != proposed_eng_id:
                    will_overwrite_fields.append("labEngineerId")
                if cur_eng != proposed_eng_id:
                    will_change_fields.append("labEngineerId")
                    eff_eng = proposed_eng_id

        if apply_assigned_lab and req_lab and proposed_lab_id:
            if cur_lab and cur_lab != proposed_lab_id and not overwrite_existing:
                skipped_reasons.append("laboratory_already_assigned")
                will_overwrite_fields.append("assignedLabId")
            else:
                if cur_lab and cur_lab != proposed_lab_id:
                    will_overwrite_fields.append("assignedLabId")
                if cur_lab != proposed_lab_id:
                    will_change_fields.append("assignedLabId")
                    eff_lab = proposed_lab_id

        overrides_by_key[grp["offeringKey"]] = (eff_inst, eff_eng)
        planned_changes.append(
            {
                "grp": grp,
                "curInst": cur_inst,
                "curEng": cur_eng,
                "curLab": cur_lab,
                "effInst": eff_inst,
                "effEng": eff_eng,
                "effLab": eff_lab,
                "willChangeFields": will_change_fields,
                "willOverwriteFields": will_overwrite_fields,
                "skippedReasons": skipped_reasons,
            }
        )

    # Simulate cumulative workloads across ALL modified targets simultaneously
    from copy import deepcopy

    sim_ctx = deepcopy(ctx)
    # Apply hypothetical staff IDs into sim_ctx course_sessions so compute_staff_workloads sums cumulatively
    sim_offering_raw, sim_lookup = _build_offering_groups(sim_ctx)
    for pc in planned_changes:
        okey = pc["grp"]["offeringKey"]
        sgrp = sim_lookup.get(okey)
        if not sgrp:
            continue
        for r in sgrp["lectureRows"]:
            r["instructor_id"] = pc["effInst"]
        for r in sgrp["labRows"]:
            r["lab_engineer_id"] = pc["effEng"]
            r["assigned_lab_id"] = pc["effLab"]
    cumulative_workloads = compute_staff_workloads(sim_ctx, offerings_raw=sim_offering_raw)

    preview_rows: List[Dict[str, Any]] = []
    invalid_targets: List[Dict[str, Any]] = []
    overwrite_targets: List[Dict[str, Any]] = []
    published_impact_targets: List[Dict[str, Any]] = []
    applicable_targets: List[Dict[str, Any]] = []

    for pc in planned_changes:
        grp = pc["grp"]
        val = validate_offering_assignment(
            ctx,
            grp,
            proposed_instructor_id=pc["effInst"],
            proposed_lab_engineer_id=pc["effEng"],
            proposed_assigned_lab_id=pc["effLab"],
            workloads_by_staff=cumulative_workloads,
            allow_workload_override=allow_workload_override,
        )
        crs = grp["course"]
        hier = grp["hierarchy"]
        row_summary = {
            "offeringId": grp["offeringKey"],
            "courseCode": crs["code"],
            "courseTitle": crs["title"],
            "sectionLabel": hier["sectionLabel"],
            "previousInstructorName": instructors_by_id.get(pc["curInst"] or "", {}).get("name") or "",
            "nextInstructorName": instructors_by_id.get(pc["effInst"] or "", {}).get("name") or "",
            "previousLabEngineerName": instructors_by_id.get(pc["curEng"] or "", {}).get("name") or "",
            "nextLabEngineerName": instructors_by_id.get(pc["effEng"] or "", {}).get("name") or "",
            "previousLabName": labs_by_id.get(pc["curLab"] or "", {}).get("code") or "",
            "nextLabName": labs_by_id.get(pc["effLab"] or "", {}).get("code") or "",
            "changedFields": pc["willChangeFields"],
            "overwriteFields": pc["willOverwriteFields"],
            "skippedReasons": pc["skippedReasons"],
            "valid": val["valid"],
            "errors": val["errors"],
            "warnings": val["warnings"],
            "timetableImpact": val["timetableImpact"],
            "_internal": {**pc, "validation": val},
        }
        preview_rows.append(row_summary)

        if pc["willOverwriteFields"]:
            overwrite_targets.append(row_summary)
        if not val["valid"] and pc["willChangeFields"]:
            invalid_targets.append(row_summary)
        if pc["willChangeFields"] and (val["timetableImpact"]["hasPublishedImpact"] or val["timetableImpact"]["hasLockedSlot"]):
            published_impact_targets.append(row_summary)
        if pc["willChangeFields"] and val["valid"]:
            applicable_targets.append(row_summary)

    return {
        "missingIds": missing_ids,
        "previewRows": [{k: v for k, v in r.items() if k != "_internal"} for r in preview_rows],
        "applicableCount": len(applicable_targets),
        "overwriteCount": len(overwrite_targets),
        "invalidCount": len(invalid_targets),
        "publishedImpactCount": len(published_impact_targets),
        "staffWorkloadAfterBulk": {
            sid: cumulative_workloads.get(sid)
            for sid in (proposed_inst_id, proposed_eng_id)
            if sid and sid in cumulative_workloads
        },
        "_internal_rows": preview_rows,
    }


@router.post("/api/assignments/bulk/preview")
async def preview_bulk_assignment(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    offering_ids = body.get("offeringIds") if isinstance(body.get("offeringIds"), list) else []
    if not offering_ids:
        raise HTTPException(status_code=400, detail={"error": "Select at least one course offering."})

    prop_inst = str(body.get("instructorId") or "").strip() or None
    prop_eng = str(body.get("labEngineerId") or "").strip() or None
    prop_lab = str(body.get("assignedLabId") or "").strip() or None
    overwrite_existing = bool(body.get("overwriteExisting", False))
    allow_override = bool(body.get("allowWorkloadOverride", False))

    client = require_supabase_client()
    try:
        ctx = load_institution_assignment_context(client, uni_id)
        if is_department_admin(auth_user):
            _, lookup = _build_offering_groups(ctx)
            for oid in offering_ids:
                grp = lookup.get(str(oid))
                if grp:
                    assert_department_access(auth_user, grp["hierarchy"].get("departmentId"), "course assignments")
        plan = _evaluate_bulk_plan(
            ctx,
            offering_ids=[str(x) for x in offering_ids],
            proposed_inst_id=prop_inst,
            proposed_eng_id=prop_eng,
            proposed_lab_id=prop_lab,
            apply_instructor=bool(prop_inst),
            apply_lab_engineer=bool(prop_eng),
            apply_assigned_lab=bool(prop_lab),
            overwrite_existing=overwrite_existing,
            allow_workload_override=allow_override,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    plan.pop("_internal_rows", None)
    return {"universityId": uni_id, **plan}


@router.post("/api/assignments/bulk/apply")
async def apply_bulk_assignment(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    offering_ids = body.get("offeringIds") if isinstance(body.get("offeringIds"), list) else []
    if not offering_ids:
        raise HTTPException(status_code=400, detail={"error": "offeringIds array is required."})

    prop_inst = str(body.get("instructorId") or "").strip() or None
    prop_eng = str(body.get("labEngineerId") or "").strip() or None
    prop_lab = str(body.get("assignedLabId") or "").strip() or None
    if not prop_inst and not prop_eng and not prop_lab:
        raise HTTPException(status_code=400, detail={"error": "Specify at least one staff member or laboratory to assign."})

    overwrite_existing = bool(body.get("overwriteExisting", False))
    allow_override = bool(body.get("allowWorkloadOverride", False))
    confirm_impact = bool(body.get("confirmTimetableImpact", False))

    client = require_supabase_client()
    rollback_log: List[Tuple[str, str, Optional[Dict[str, Any]]]] = []
    applied_count = 0

    try:
        ctx = load_institution_assignment_context(client, uni_id)
        if is_department_admin(auth_user):
            _, lookup = _build_offering_groups(ctx)
            for oid in offering_ids:
                grp = lookup.get(str(oid))
                if grp:
                    assert_department_access(auth_user, grp["hierarchy"].get("departmentId"), "course assignments")
        plan = _evaluate_bulk_plan(
            ctx,
            offering_ids=[str(x) for x in offering_ids],
            proposed_inst_id=prop_inst,
            proposed_eng_id=prop_eng,
            proposed_lab_id=prop_lab,
            apply_instructor=bool(prop_inst),
            apply_lab_engineer=bool(prop_eng),
            apply_assigned_lab=bool(prop_lab),
            overwrite_existing=overwrite_existing,
            allow_workload_override=allow_override,
        )
        if plan["missingIds"]:
            raise HTTPException(
                status_code=404,
                detail={"error": f"Unknown or cross-institution offerings: {', '.join(plan['missingIds'])}"},
            )
        if plan["invalidCount"] > 0:
            invalid_details = [r for r in plan["previewRows"] if not r["valid"] and r["changedFields"]]
            raise HTTPException(
                status_code=422,
                detail={
                    "error": f"Bulk assignment blocked: {plan['invalidCount']} offering(s) failed validation.",
                    "invalidTargets": invalid_details,
                    "plan": {k: v for k, v in plan.items() if k != "_internal_rows"},
                },
            )
        if plan["publishedImpactCount"] > 0 and not confirm_impact:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": f"{plan['publishedImpactCount']} offering(s) appear in published/locked schedules. Confirm timetable impact before committing.",
                    "requiresConfirmation": True,
                    "publishedImpactCount": plan["publishedImpactCount"],
                },
            )

        changed_rows = [row for row in plan["_internal_rows"] if row["_internal"]["willChangeFields"]]
        if changed_rows:
            run_parallel(
                {
                    f"bulk_{idx}": (
                        lambda r=row: _persist_offering_change(
                            client,
                            uni_id,
                            auth_user,
                            r["_internal"]["grp"],
                            next_inst_id=r["_internal"]["effInst"],
                            next_eng_id=r["_internal"]["effEng"],
                            next_lab_id=r["_internal"]["effLab"],
                            validation=r["_internal"]["validation"],
                            set_instructor="instructorId" in r["_internal"]["willChangeFields"],
                            set_lab_engineer="labEngineerId" in r["_internal"]["willChangeFields"],
                            set_assigned_lab="assignedLabId" in r["_internal"]["willChangeFields"],
                            rollback_sink=rollback_log,
                        )
                    )
                    for idx, row in enumerate(changed_rows)
                }
            )
            applied_count = len(changed_rows)

        write_audit_log(
            client,
            uni_id,
            auth_user,
            "bulk_update",
            "assignment",
            "bulk",
            f"Bulk updated {applied_count} course offering assignment(s)",
        )
    except HTTPException:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise
    except SupabaseQueryError as err:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise_supabase_http_error(err)
    except Exception:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise

    return {
        "message": f"Bulk updated {applied_count} course offering(s).",
        "appliedCount": applied_count,
        "skippedOverwriteCount": plan["overwriteCount"] if not overwrite_existing else 0,
    }


@router.post("/api/assignments/copy-section")
async def copy_section_assignments(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    source_batch_id = str(body.get("sourceSectionId") or body.get("sourceBatchId") or "").strip()
    target_batch_ids = [
        str(x).strip()
        for x in (body.get("targetSectionIds") or body.get("targetBatchIds") or [])
        if str(x).strip() and str(x).strip() != source_batch_id
    ]
    preview_only = bool(body.get("previewOnly", False))
    overwrite_existing = bool(body.get("overwriteExisting", False))
    allow_override = bool(body.get("allowWorkloadOverride", False))
    confirm_impact = bool(body.get("confirmTimetableImpact", False))

    if not source_batch_id or not target_batch_ids:
        raise HTTPException(
            status_code=400,
            detail={"error": "sourceSectionId and at least one targetSectionIds entry are required."},
        )

    client = require_supabase_client()
    rollback_log: List[Tuple[str, str, Optional[Dict[str, Any]]]] = []
    copied_count = 0

    try:
        ctx = load_institution_assignment_context(client, uni_id)
        batch_ids_in_uni = {b["id"] for b in ctx["batches"]}
        if source_batch_id not in batch_ids_in_uni or any(tb not in batch_ids_in_uni for tb in target_batch_ids):
            raise HTTPException(status_code=403, detail={"error": "All source and target sections must belong to this university."})
        if is_department_admin(auth_user):
            b_map = {str(b["id"]): b for b in ctx["batches"] if b.get("id")}
            for bid in [source_batch_id, *target_batch_ids]:
                b_dept = resolve_batch_department_id(b_map[bid], ctx["departments"], ctx["programs"])
                assert_department_access(auth_user, b_dept, "section copy assignments")

        offerings_raw, _ = _build_offering_groups(ctx)
        source_by_course: Dict[str, Dict[str, Any]] = {}
        for grp in offerings_raw:
            if grp["batch"]["id"] == source_batch_id:
                source_by_course[grp["course"]["id"]] = grp

        if not source_by_course:
            raise HTTPException(status_code=400, detail={"error": "Source section has no course offerings to copy."})

        # Pair matching courses on target batches and evaluate cumulative workload + validation
        from copy import deepcopy

        sim_ctx = deepcopy(ctx)
        sim_offerings, _ = _build_offering_groups(sim_ctx)
        planned: List[Dict[str, Any]] = []

        for grp, sim_grp in zip(offerings_raw, sim_offerings):
            if grp["batch"]["id"] not in target_batch_ids:
                continue
            src = source_by_course.get(grp["course"]["id"])
            if not src:
                continue

            src_inst = (src["lectureRows"][0].get("instructor_id") if src["lectureRows"] else None) or None
            src_eng = (src["labRows"][0].get("lab_engineer_id") if src["labRows"] else None) or None
            src_lab = (src["labRows"][0].get("assigned_lab_id") if src["labRows"] else None) or None
            if not src_inst and not src_eng and not src_lab:
                continue

            cur_inst = (grp["lectureRows"][0].get("instructor_id") if grp["lectureRows"] else None) or None
            cur_eng = (grp["labRows"][0].get("lab_engineer_id") if grp["labRows"] else None) or None
            cur_lab = (grp["labRows"][0].get("assigned_lab_id") if grp["labRows"] else None) or None

            eff_inst = cur_inst
            eff_eng = cur_eng
            eff_lab = cur_lab
            overwrites: List[str] = []
            changes: List[str] = []

            if src_inst and (not cur_inst or overwrite_existing):
                if cur_inst and cur_inst != src_inst:
                    overwrites.append("instructorId")
                if cur_inst != src_inst:
                    eff_inst = src_inst
                    changes.append("instructorId")
            elif src_inst and cur_inst != src_inst:
                overwrites.append("instructorId")

            if src_eng and (not cur_eng or overwrite_existing):
                if cur_eng and cur_eng != src_eng:
                    overwrites.append("labEngineerId")
                if cur_eng != src_eng:
                    eff_eng = src_eng
                    changes.append("labEngineerId")
            elif src_eng and cur_eng != src_eng:
                overwrites.append("labEngineerId")

            if src_lab and (not cur_lab or overwrite_existing):
                if cur_lab and cur_lab != src_lab:
                    overwrites.append("assignedLabId")
                if cur_lab != src_lab:
                    eff_lab = src_lab
                    changes.append("assignedLabId")
            elif src_lab and cur_lab != src_lab:
                overwrites.append("assignedLabId")

            for r in sim_grp["lectureRows"]:
                r["instructor_id"] = eff_inst
            for r in sim_grp["labRows"]:
                r["lab_engineer_id"] = eff_eng
                r["assigned_lab_id"] = eff_lab

            planned.append(
                {
                    "grp": grp,
                    "effInst": eff_inst,
                    "effEng": eff_eng,
                    "effLab": eff_lab,
                    "changes": changes,
                    "overwrites": overwrites,
                }
            )

        cum_workloads = compute_staff_workloads(sim_ctx, offerings_raw=sim_offerings)
        preview_items: List[Dict[str, Any]] = []
        invalid_items: List[Dict[str, Any]] = []
        impact_count = 0

        for item in planned:
            val = validate_offering_assignment(
                ctx,
                item["grp"],
                proposed_instructor_id=item["effInst"],
                proposed_lab_engineer_id=item["effEng"],
                proposed_assigned_lab_id=item["effLab"],
                workloads_by_staff=cum_workloads,
                allow_workload_override=allow_override,
            )
            item["validation"] = val
            row_info = {
                "offeringId": item["grp"]["offeringKey"],
                "courseCode": item["grp"]["course"]["code"],
                "sectionLabel": item["grp"]["hierarchy"]["sectionLabel"],
                "changedFields": item["changes"],
                "overwriteFields": item["overwrites"],
                "valid": val["valid"],
                "errors": val["errors"],
                "timetableImpact": val["timetableImpact"],
            }
            preview_items.append(row_info)
            if not val["valid"] and item["changes"]:
                invalid_items.append(row_info)
            if item["changes"] and (val["timetableImpact"]["hasPublishedImpact"] or val["timetableImpact"]["hasLockedSlot"]):
                impact_count += 1

        if preview_only:
            return {
                "previewOnly": True,
                "matchedOfferings": len(preview_items),
                "willApplyCount": sum(1 for i in preview_items if i["changedFields"] and i["valid"]),
                "overwriteCount": sum(1 for i in preview_items if i["overwriteFields"]),
                "invalidCount": len(invalid_items),
                "publishedImpactCount": impact_count,
                "items": preview_items,
            }

        if invalid_items:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": f"Cannot copy section assignments: {len(invalid_items)} target offering(s) failed validation.",
                    "invalidTargets": invalid_items,
                },
            )
        if impact_count > 0 and not confirm_impact:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": f"{impact_count} target offering(s) appear in published/locked schedules. Confirm impact before overwriting.",
                    "requiresConfirmation": True,
                    "publishedImpactCount": impact_count,
                },
            )

        for item in planned:
            if not item["changes"]:
                continue
            changes = _persist_offering_change(
                client,
                uni_id,
                auth_user,
                item["grp"],
                next_inst_id=item["effInst"],
                next_eng_id=item["effEng"],
                next_lab_id=item["effLab"],
                validation=item["validation"],
                set_instructor="instructorId" in item["changes"],
                set_lab_engineer="labEngineerId" in item["changes"],
                set_assigned_lab="assignedLabId" in item["changes"],
            )
            rollback_log.extend(changes)
            copied_count += 1

        if copied_count > 0:
            write_audit_log(
                client,
                uni_id,
                auth_user,
                "copy",
                "assignment",
                source_batch_id,
                f"Copied course assignments from section {source_batch_id} to {len(target_batch_ids)} section(s) ({copied_count} updated)",
            )
    except HTTPException:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise
    except SupabaseQueryError as err:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise_supabase_http_error(err)
    except Exception:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise

    return {
        "message": f"Copied assignments onto {copied_count} course offering(s).",
        "copiedCount": copied_count,
    }


@router.post("/api/assignments/clear")
async def clear_offering_assignments(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    offering_ids = [str(x).strip() for x in (body.get("offeringIds") or ([body.get("offeringId")] if body.get("offeringId") else [])) if x]
    fields = body.get("fields") if isinstance(body.get("fields"), list) else ["instructorId", "labEngineerId", "assignedLabId"]
    confirm_impact = bool(body.get("confirmTimetableImpact", False))

    if not offering_ids:
        raise HTTPException(status_code=400, detail={"error": "offeringId or offeringIds is required."})

    client = require_supabase_client()
    rollback_log: List[Tuple[str, str, Optional[Dict[str, Any]]]] = []
    cleared_count = 0

    try:
        ctx = load_institution_assignment_context(client, uni_id)
        offerings_raw, lookup = _build_offering_groups(ctx)
        targets = []
        seen: set[str] = set()
        for oid in offering_ids:
            grp = lookup.get(oid)
            if grp and grp["offeringKey"] not in seen:
                assert_department_access(auth_user, grp["hierarchy"].get("departmentId"), "course assignments")
                seen.add(grp["offeringKey"])
                targets.append(grp)
        if not targets:
            raise HTTPException(status_code=404, detail={"error": "No matching course offerings found."})

        workloads = compute_staff_workloads(ctx, offerings_raw)
        planned: List[Tuple[Dict[str, Any], Optional[str], Optional[str], Optional[str], Dict[str, Any]]] = []
        impact_count = 0

        for grp in targets:
            cur_inst = (grp["lectureRows"][0].get("instructor_id") if grp["lectureRows"] else None) or None
            cur_eng = (grp["labRows"][0].get("lab_engineer_id") if grp["labRows"] else None) or None
            cur_lab = (grp["labRows"][0].get("assigned_lab_id") if grp["labRows"] else None) or None
            n_inst = None if "instructorId" in fields else cur_inst
            n_eng = None if "labEngineerId" in fields else cur_eng
            n_lab = None if "assignedLabId" in fields else cur_lab
            val = validate_offering_assignment(
                ctx,
                grp,
                proposed_instructor_id=n_inst,
                proposed_lab_engineer_id=n_eng,
                proposed_assigned_lab_id=n_lab,
                workloads_by_staff=workloads,
                allow_workload_override=True,
            )
            if val["timetableImpact"]["hasPublishedImpact"] or val["timetableImpact"]["hasLockedSlot"]:
                impact_count += 1
            planned.append((grp, n_inst, n_eng, n_lab, val))

        if impact_count > 0 and not confirm_impact:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": f"{impact_count} offering(s) belong to published/locked schedules. Confirm clearing before proceeding.",
                    "requiresConfirmation": True,
                    "publishedImpactCount": impact_count,
                },
            )

        for grp, n_inst, n_eng, n_lab, val in planned:
            changes = _persist_offering_change(
                client,
                uni_id,
                auth_user,
                grp,
                next_inst_id=n_inst,
                next_eng_id=n_eng,
                next_lab_id=n_lab,
                validation=val,
                set_instructor="instructorId" in fields,
                set_lab_engineer="labEngineerId" in fields,
                set_assigned_lab="assignedLabId" in fields,
            )
            rollback_log.extend(changes)
            cleared_count += 1

        write_audit_log(
            client,
            uni_id,
            auth_user,
            "clear",
            "assignment",
            ",".join(offering_ids[:3]),
            f"Cleared [{', '.join(fields)}] across {cleared_count} course offering(s)",
        )
    except HTTPException:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise
    except SupabaseQueryError as err:
        if rollback_log:
            _rollback_offering_changes(client, rollback_log)
        raise_supabase_http_error(err)

    return {"message": f"Cleared assignments on {cleared_count} course offering(s).", "clearedCount": cleared_count}


def _delete_offering_assignments_impl(
    client: Any,
    uni_id: str,
    auth_user: Dict[str, Any],
    offering_ids: List[str],
    confirm_impact: bool = False,
) -> Dict[str, Any]:
    ctx = load_institution_assignment_context(client, uni_id)
    _, lookup = _build_offering_groups(ctx)
    targets: List[Dict[str, Any]] = []
    seen: Set[str] = set()
    for raw_oid in offering_ids:
        oid = str(raw_oid or "").strip()
        if not oid:
            continue
        grp = lookup.get(oid) or lookup.get(unquote(oid))
        if grp and grp["offeringKey"] not in seen:
            assert_department_access(auth_user, grp["hierarchy"].get("departmentId"), "course assignments")
            seen.add(grp["offeringKey"])
            targets.append(grp)

    if not targets:
        raise HTTPException(status_code=404, detail={"error": "No matching course offering assignments found."})

    versions_by_id = {str(v["id"]): v for v in (ctx.get("timetable_versions") or []) if v.get("id")}
    published_versions: List[str] = []
    draft_versions: List[Dict[str, Any]] = []
    seen_draft_vids: Set[str] = set()
    draft_entry_ids: List[str] = []
    locked_count = 0

    all_target_session_ids: Set[str] = set()
    regular_targets: List[Dict[str, Any]] = []
    elective_group_ids: List[str] = []

    for grp in targets:
        hier = grp["hierarchy"]
        eg_id = str(hier.get("electiveGroupId") or "").strip()
        if hier.get("isElectiveGroup") and eg_id:
            if eg_id not in elective_group_ids:
                elective_group_ids.append(eg_id)
        else:
            regular_targets.append(grp)

        for r in grp["allRows"]:
            if r.get("id"):
                all_target_session_ids.add(str(r["id"]))
            if r.get("is_locked"):
                locked_count += 1

    for ent in ctx.get("timetable_entries") or []:
        cs_id = str(ent.get("course_session_id") or "").strip()
        if cs_id not in all_target_session_ids:
            continue
        vid = str(ent.get("timetable_version_id") or "")
        v_obj = versions_by_id.get(vid, {})
        v_st = str(v_obj.get("status") or "").lower()
        v_name = str(v_obj.get("name") or vid or "Timetable")
        if v_st in ("published", "approved"):
            if v_name not in published_versions:
                published_versions.append(v_name)
        else:
            if ent.get("id"):
                draft_entry_ids.append(str(ent["id"]))
            if v_st in ("draft", "under_review") and vid and vid not in seen_draft_vids:
                seen_draft_vids.add(vid)
                draft_versions.append({"versionId": vid, "name": v_name, "status": v_st})

    if published_versions:
        raise HTTPException(
            status_code=409,
            detail={
                "error": (
                    "Cannot delete course assignment(s) scheduled in active published timetable(s): "
                    f"{', '.join(published_versions)}. Use Clear Assignment to unassign staff or archive those timetable versions first."
                ),
                "requiresConfirmation": False,
                "publishedVersions": published_versions,
            },
        )

    if (draft_versions or locked_count > 0) and not confirm_impact:
        raise HTTPException(
            status_code=409,
            detail={
                "error": (
                    f"Selected offering assignment(s) appear in {max(1, len(draft_versions))} draft/locked timetable(s). "
                    "Confirm deletion to remove their draft timetable slots and offering assignment records."
                ),
                "requiresConfirmation": True,
                "publishedImpactCount": len(draft_versions) + locked_count,
                "timetableImpact": {
                    "hasPublishedImpact": False,
                    "hasDraftImpact": len(draft_versions) > 0,
                    "hasLockedSlot": locked_count > 0,
                    "affectedEntriesCount": len(draft_entry_ids),
                    "affectedVersions": draft_versions,
                },
            },
        )

    deleted_eg_ids: List[str] = []
    for eg_id in elective_group_ids:
        delete_elective_group_safely(client, uni_id, eg_id, auth_user)
        deleted_eg_ids.append(eg_id)

    regular_session_ids = [
        str(r["id"])
        for grp in regular_targets
        for r in grp["allRows"]
        if r.get("id")
    ]
    regular_session_id_set = set(regular_session_ids)
    regular_draft_entry_ids = [
        str(ent["id"])
        for ent in (ctx.get("timetable_entries") or [])
        if ent.get("id") and str(ent.get("course_session_id") or "").strip() in regular_session_id_set
    ]

    if regular_draft_entry_ids:
        for i in range(0, len(regular_draft_entry_ids), 80):
            chunk = regular_draft_entry_ids[i : i + 80]
            client.delete("timetable_entries", {"id": f"in.({','.join(chunk)})", "institution_id": f"eq.{uni_id}"})

    if regular_session_ids:
        for i in range(0, len(regular_session_ids), 80):
            chunk = regular_session_ids[i : i + 80]
            client.delete("course_sessions", {"id": f"in.({','.join(chunk)})", "institution_id": f"eq.{uni_id}"})

    if regular_targets:
        labels = [
            f"{g['course'].get('code')} ({g['hierarchy'].get('sectionLabel')})"
            for g in regular_targets[:5]
        ]
        suffix = f" +{len(regular_targets) - 5} more" if len(regular_targets) > 5 else ""
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "delete",
            "assignment",
            ",".join(g["offeringKey"] for g in regular_targets[:3]),
            f"Deleted {len(regular_targets)} course offering assignment(s): {', '.join(labels)}{suffix}",
        )

    deleted_count = len(targets)
    return {
        "message": f"Deleted {deleted_count} course offering assignment(s).",
        "deletedCount": deleted_count,
        "deletedSessionIds": regular_session_ids,
        "deletedElectiveGroupIds": deleted_eg_ids,
    }


@router.post("/api/assignments/delete")
async def delete_offering_assignments(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    offering_ids = [
        str(x).strip()
        for x in (body.get("offeringIds") or ([body.get("offeringId")] if body.get("offeringId") else []))
        if str(x or "").strip()
    ]
    confirm_impact = bool(body.get("confirmTimetableImpact", False))
    if not offering_ids:
        raise HTTPException(status_code=400, detail={"error": "offeringId or offeringIds is required."})

    client = require_supabase_client()
    try:
        return _delete_offering_assignments_impl(client, uni_id, auth_user, offering_ids, confirm_impact=confirm_impact)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)


@router.delete("/api/assignments/offerings/{offeringId}")
async def delete_single_offering_assignment(offeringId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or get_query_param(request, "universityId", "")))
    confirm_raw = body.get("confirmTimetableImpact")
    if confirm_raw is None:
        confirm_raw = get_query_param(request, "confirmTimetableImpact", "").lower() in ("1", "true", "yes")
    confirm_impact = bool(confirm_raw)

    client = require_supabase_client()
    try:
        return _delete_offering_assignments_impl(client, uni_id, auth_user, [offeringId], confirm_impact=confirm_impact)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)


@router.get("/api/assignments/workload")
def get_staff_workload_overview(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    department_id = _resolve_authorized_department_filter(auth_user, get_query_param(request, "departmentId", ""))
    staff_role = get_query_param(request, "staffRole", "")
    search = get_query_param(request, "search", "").strip().lower()

    client = require_supabase_client()
    try:
        ctx = load_institution_assignment_context(client, uni_id)
        workloads = compute_staff_workloads(ctx)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    staff = list(workloads.values())
    if department_id and department_id != "all":
        staff = [s for s in staff if s["departmentId"] == department_id]
    if staff_role and staff_role != "all":
        staff = [s for s in staff if s["staffRole"] == staff_role]
    if search:
        staff = [
            s
            for s in staff
            if search in (s.get("name") or "").lower() or search in (s.get("email") or "").lower() or search in str(s.get("staffCode") or "").lower()
        ]

    return {
        "universityId": uni_id,
        "staff": sorted(staff, key=lambda s: (-s["utilizationPct"], s["name"])),
        "totals": {
            "totalStaff": len(staff),
            "activeStaff": sum(1 for s in staff if s["isActive"]),
            "overloadedCount": sum(1 for s in staff if s["currentWeeklyHours"] > s["maxWeeklyHours"]),
            "unassignedStaffCount": sum(1 for s in staff if s["currentWeeklyHours"] == 0),
        },
    }


@router.get("/api/assignments/history")
def get_assignment_history(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        ctx = load_institution_assignment_context(client, uni_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    logs = [
        log
        for log in (ctx.get("audit_logs") or [])
        if log.get("entity_type") in ("assignment", "section", "instructor", "course")
    ]
    return {"universityId": uni_id, "history": logs[:60]}


@router.get("/api/assignments/my-load")
def get_my_staff_assignments(request: Request) -> Dict[str, Any]:
    """Read-only endpoint allowing authenticated Faculty Instructors & Lab Engineers to view ONLY their own assignments."""
    auth_user = require_auth_user(request, allowed_roles=STAFF_VIEW_ROLES)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()

    try:
        ctx = load_institution_assignment_context(client, uni_id)
        user_id = str(auth_user.get("userId") or "")
        user_email = str(auth_user.get("email") or "").strip().lower()
        matched_inst = next(
            (
                i
                for i in ctx["instructors"]
                if (i.get("user_id") and str(i["user_id"]) == user_id)
                or (user_email and str(i.get("email") or "").strip().lower() == user_email)
            ),
            None,
        )
        if not matched_inst:
            return {"universityId": uni_id, "instructor": None, "offerings": [], "workload": None}

        assert_institution_access(auth_user, matched_inst.get("institution_id"))
        workspace = build_assignment_workspace_payload(ctx)
        inst_id = matched_inst["id"]
        my_offerings = [
            o
            for o in workspace["offerings"]
            if o.get("instructorId") == inst_id or o.get("labEngineerId") == inst_id
        ]
        my_workload = next((s for s in workspace["staffDirectory"] if s["id"] == inst_id), None)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "universityId": uni_id,
        "instructor": my_workload,
        "offerings": my_offerings,
    }
