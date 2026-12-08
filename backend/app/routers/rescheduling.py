"""Adaptive Tabu Search rescheduling disruption & proposal endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

import uuid
from typing import Any, Dict, Optional

from app.database.http_pool import run_parallel
from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    ADMIN_ROLES,
    CATALOG_MANAGER_ROLES,
    DEPARTMENT_SCOPED_MANAGER_ROLES,
    FACULTY_ROLES,
    assert_department_access,
    assert_institution_access,
    enforce_department_scope_on_generation,
    get_authorized_department_ids,
    get_query_param,
    is_department_admin,
    load_university_optimization_inputs,
    normalize_generation_scope,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    require_scheduling_ready_institution,
    scoped_uni_id,
    write_audit_log,
)
from app.optimization.rescheduler import generate_rescheduling_proposal
from app.optimization.scheduler import run_hybrid_timetable_pipeline
from app.routers.optimization import _build_timetable_entries
from app.routers.timetables import (
    _archive_overlapping_published_versions,
    _generate_and_store_validation_report,
    _sync_sections_from_version_entries,
    find_cross_scope_published_conflicts,
    load_version_generation_scope,
)
from database import now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["rescheduling"])

ALLOWED_DISRUPTION_TYPES = {
    "instructor_unavailable",
    "lab_engineer_unavailable",
    "room_unavailable",
    "lab_unavailable",
    "forced_course_move",
    "operating_hours_changed",
    "capacity_or_equipment_changed",
    "admin_slot_adjustment",
}


@router.post("/api/rescheduling/disruptions")
async def report_disruption_and_reschedule(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(
        request,
        allowed_roles=[*DEPARTMENT_SCOPED_MANAGER_ROLES, *FACULTY_ROLES, "br"],
    )
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))

    raw_type = str(body.get("type") or body.get("disruptionType") or "instructor_unavailable").strip()
    disruption_type = raw_type if raw_type in ALLOWED_DISRUPTION_TYPES else "admin_slot_adjustment"
    title = str(body.get("title") or f"Disruption: {disruption_type}").strip()
    description = str(
        body.get("description") or "Dynamic schedule disruption requiring minimal-change Tabu Search recovery."
    ).strip()
    if title and title not in description:
        full_description = f"{title}: {description}"
    else:
        full_description = description

    client = require_supabase_client()
    require_scheduling_ready_institution(client, uni_id)
    current_assignments = body.get("currentAssignments")
    timetable_version_id = str(body.get("timetableVersionId") or "").strip() or None

    if (not isinstance(current_assignments, (dict, list))) or not current_assignments:
        try:
            latest_run = None
            if timetable_version_id:
                latest_run = client.select_one(
                    "optimization_runs",
                    filters={"timetable_version_id": f"eq.{timetable_version_id}", "institution_id": f"eq.{uni_id}"},
                    select="timetable_version_id,assignments_snapshot",
                    order="created_at.desc",
                )
            if not latest_run:
                latest_run = client.select_one(
                    "optimization_runs",
                    filters={"institution_id": f"eq.{uni_id}"},
                    select="timetable_version_id,assignments_snapshot",
                    order="created_at.desc",
                )
            snap = latest_run.get("assignments_snapshot") if latest_run else None
            if isinstance(snap, (dict, list)) and snap:
                current_assignments = snap
                timetable_version_id = timetable_version_id or latest_run.get("timetable_version_id")
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)

    scope_body = dict(body)
    if scope_body.get("departmentId") and str(scope_body.get("departmentId")) != "ALL" and not scope_body.get("scope"):
        scope_body["scope"] = {"mode": "department_wise", "departmentId": str(scope_body["departmentId"])}
    if timetable_version_id:
        try:
            base_ver = client.select_one("timetable_versions", filters={"id": f"eq.{timetable_version_id}"})
            if not base_ver or str(base_ver.get("institution_id") or "") != uni_id:
                raise HTTPException(status_code=404, detail={"error": "Base timetable version not found in this institution."})
            if not scope_body.get("scope"):
                inferred_scope, _ = load_version_generation_scope(client, uni_id, base_ver)
                if is_department_admin(auth_user):
                    if str(inferred_scope.get("mode") or "") != "department_wise":
                        raise HTTPException(status_code=403, detail={"error": "Department Administrators can only reschedule department-scoped timetable versions."})
                    assert_department_access(auth_user, inferred_scope.get("departmentId"), "rescheduling disruptions")
                scope_body["scope"] = inferred_scope
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)
    scope_body = enforce_department_scope_on_generation(auth_user, scope_body, client=client, uni_id=uni_id)

    inputs = load_university_optimization_inputs(
        uni_id,
        scope_body,
        client=client,
        allow_payload_overrides=False,
        exclude_version_id=timetable_version_id,
    )

    if (not isinstance(current_assignments, (dict, list))) or not current_assignments:
        initial_run = run_hybrid_timetable_pipeline(
            sections=inputs["sections"],
            courses=inputs["courses"],
            rooms_raw=inputs["rooms_raw"],
            student_groups=inputs["student_groups"],
            instructors=inputs["instructors"],
            time_config=inputs["time_config"],
            weights=inputs["weights"],
            unavailable_instructor_slots=inputs["unavailable_instructor_slots"],
            unavailable_room_slots=inputs["unavailable_room_slots"],
            algorithm="hybrid_dsatur_ga_sa",
            constraints_config=inputs.get("constraints_config"),
        )
        current_assignments = initial_run["assignments"]

    affected_resource_id = str(
        body.get("affectedResourceId")
        or body.get("instructorId")
        or body.get("roomId")
        or body.get("courseId")
        or ""
    ).strip()

    valid_inst_ids = {str(i.get("id")) for i in (inputs.get("instructors") or []) if i.get("id")}
    valid_room_ids = {str(r.get("id") or r.get("code")) for r in (inputs.get("rooms_raw") or []) if (r.get("id") or r.get("code"))}
    valid_course_refs = {
        str(x)
        for c in (inputs.get("courses") or [])
        for x in (c.get("id"), c.get("code"))
        if x
    }
    valid_section_refs = {
        str(x)
        for s in (inputs.get("sections") or [])
        for x in (s.get("id"), s.get("courseId"), s.get("courseCode"))
        if x
    }

    if disruption_type in ("instructor_unavailable", "lab_engineer_unavailable"):
        if not affected_resource_id or affected_resource_id not in valid_inst_ids:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": f"Valid affectedResourceId (instructor/lab engineer ID in institution {uni_id}) is required for {disruption_type}.",
                    "disruptionType": disruption_type,
                },
            )
    elif disruption_type in ("room_unavailable", "lab_unavailable"):
        if not affected_resource_id or affected_resource_id not in valid_room_ids:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": f"Valid affectedResourceId (classroom/laboratory ID in institution {uni_id}) is required for {disruption_type}.",
                    "disruptionType": disruption_type,
                },
            )
    elif disruption_type == "forced_course_move":
        if not affected_resource_id or (affected_resource_id not in valid_course_refs and affected_resource_id not in valid_section_refs):
            raise HTTPException(
                status_code=422,
                detail={
                    "error": f"Valid affectedResourceId (course or section ID in institution {uni_id}) is required for {disruption_type}.",
                    "disruptionType": disruption_type,
                },
            )
    elif disruption_type == "capacity_or_equipment_changed":
        if affected_resource_id and affected_resource_id not in valid_room_ids:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": f"Room/laboratory '{affected_resource_id}' not found in institution {uni_id}.",
                    "disruptionType": disruption_type,
                },
            )

    raw_days = body.get("affectedDays")
    if not raw_days:
        raw_days = [body["day"]] if body.get("day") else list(inputs["time_config"].working_days[:1] or ["Mon"])
    affected_days = [str(d).strip()[:3].capitalize() for d in raw_days if str(d).strip()]

    raw_times = body.get("affectedStartTimes") or body.get("slots")
    if not raw_times:
        raw_times = list(inputs["time_config"].generate_daily_lecture_slots())
    affected_start_times = [str(s).strip() for s in raw_times if str(s).strip()]

    disruption_id = f"disr-{uuid.uuid4().hex[:8]}"
    current_iso = now_iso()

    if bool(body.get("reportOnly")):
        try:
            has_sync = getattr(client, "has_column", lambda t, c: True)("timetable_entries", "slot_source")
            db_disruption_type = disruption_type
            if not has_sync:
                if disruption_type == "lab_engineer_unavailable":
                    db_disruption_type = "instructor_unavailable"
                elif disruption_type == "forced_course_move":
                    db_disruption_type = "admin_slot_adjustment"
            client.insert(
                "disruptions",
                {
                    "id": disruption_id,
                    "institution_id": uni_id,
                    "disruption_type": db_disruption_type,
                    "affected_resource_id": affected_resource_id,
                    "affected_days": [str(d) for d in affected_days],
                    "affected_start_times": [str(s) for s in affected_start_times],
                    "description": full_description,
                    "status": "open",
                    "reported_by": auth_user.get("userId"),
                    "created_at": current_iso,
                },
            )
            write_audit_log(
                client,
                uni_id,
                auth_user,
                "create",
                "scenario",
                disruption_id,
                f"Logged schedule disruption ({disruption_type}) in repair queue",
            )
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)

        return {
            "disruptionId": disruption_id,
            "status": "open",
            "message": "Disruption logged in queue for Tabu Search repair.",
        }

    hp = body.get("hyperparameters") if isinstance(body.get("hyperparameters"), dict) else {}
    proposal_result = generate_rescheduling_proposal(
        disruption_type=disruption_type,
        affected_resource_id=affected_resource_id,
        affected_days=affected_days,
        affected_start_times=affected_start_times,
        reason=full_description,
        current_section_assignments=current_assignments,
        sections=inputs["sections"],
        courses=inputs["courses"],
        rooms_raw=inputs["rooms_raw"],
        student_groups=inputs["student_groups"],
        time_config=inputs["time_config"],
        weights=inputs["weights"],
        instructors=inputs["instructors"],
        unavailable_instructor_slots=inputs["unavailable_instructor_slots"],
        unavailable_room_slots=inputs["unavailable_room_slots"],
        max_iterations=max(1, min(100, int(hp.get("tabuIterations") or hp.get("maxIterations") or body.get("maxIterations") or 25))),
        tabu_tenure=max(1, min(30, int(hp.get("tabuTenure") or body.get("tabuTenure") or 7))),
        constraints_config=inputs.get("constraints_config"),
    )

    proposal_id = f"prop-{uuid.uuid4().hex[:8]}"

    try:
        has_sync = getattr(client, "has_column", lambda t, c: True)("timetable_entries", "slot_source")
        db_disruption_type = disruption_type
        if not has_sync:
            if disruption_type == "lab_engineer_unavailable":
                db_disruption_type = "instructor_unavailable"
            elif disruption_type == "forced_course_move":
                db_disruption_type = "admin_slot_adjustment"
        client.insert(
            "disruptions",
            {
                "id": disruption_id,
                "institution_id": uni_id,
                "disruption_type": db_disruption_type,
                "affected_resource_id": affected_resource_id,
                "affected_days": [str(d) for d in affected_days],
                "affected_start_times": [str(s) for s in affected_start_times],
                "description": full_description,
                "status": "proposal_generated",
                "reported_by": auth_user.get("userId"),
                "created_at": current_iso,
            },
        )

        client.insert(
            "rescheduling_proposals",
            {
                "id": proposal_id,
                "institution_id": uni_id,
                "disruption_id": disruption_id,
                "base_timetable_version_id": timetable_version_id,
                "status": "pending_approval",
                "algorithm_used": "tabu_search",
                "affected_sessions_count": int(proposal_result["affectedSessionsCount"]),
                "changed_sessions_count": int(proposal_result["changedSessionsCount"]),
                "unchanged_sessions_count": int(proposal_result["unchangedSessionsCount"]),
                "stability_percentage": float(proposal_result["stabilityPercentage"]),
                "remaining_hard_violations": int(proposal_result["remainingHardViolations"]),
                "original_quality_score": float(proposal_result.get("originalQualityScore") or 0),
                "proposed_quality_score": float(proposal_result["proposedQualityScore"]),
                "repair_execution_time_ms": float(proposal_result["repairExecutionTimeMs"]),
                "changes_detail": proposal_result["changes"],
                "original_assignments": current_assignments,
                "proposed_assignments": proposal_result["proposedAssignments"],
                "created_at": current_iso,
                "updated_at": current_iso,
            },
        )

        client.insert(
            "rescheduling_history",
            {
                "institution_id": uni_id,
                "proposal_id": proposal_id,
                "action": "created",
                "actor_user_id": auth_user.get("userId"),
                "actor_name": auth_user.get("name") or "User",
                "notes": full_description,
                "created_at": current_iso,
            },
        )
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "create",
            "scenario",
            proposal_id,
            f"Reported disruption ({disruption_type}) and generated Tabu Search proposal {proposal_id}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "disruptionId": disruption_id,
        "proposalId": proposal_id,
        "status": "Pending",
        **proposal_result,
    }


def _labels_from_rows(
    instructors: List[Dict[str, Any]],
    classrooms: List[Dict[str, Any]],
    laboratories: List[Dict[str, Any]],
    courses: List[Dict[str, Any]],
) -> Dict[str, str]:
    labels: Dict[str, str] = {}
    for row in instructors:
        rid = str(row.get("id") or "")
        if rid:
            labels[rid] = str(row.get("name") or rid)
    for row in classrooms:
        rid = str(row.get("id") or "")
        if rid:
            code = str(row.get("code") or rid)
            name = str(row.get("name") or "")
            labels[rid] = f"{code} — {name}" if name else code
    for row in laboratories:
        rid = str(row.get("id") or "")
        if rid:
            code = str(row.get("code") or rid)
            name = str(row.get("name") or "")
            labels[rid] = f"{code} — {name}" if name else code
    for row in courses:
        cid = str(row.get("id") or "")
        ccode = str(row.get("code") or "")
        ctitle = str(row.get("title") or "")
        label = f"{ccode} — {ctitle}" if ccode and ctitle else (ccode or ctitle or cid)
        if cid:
            labels[cid] = label
        if ccode:
            labels[ccode] = label
    return labels


def _build_resource_labels(client: Any, uni_id: str) -> Dict[str, str]:
    try:
        fetched = run_parallel(
            {
                "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, select="id,name"),
                "classrooms": lambda: client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
                "laboratories": lambda: client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
                "courses": lambda: client.select("courses", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,title"),
            }
        )
        return _labels_from_rows(
            fetched["instructors"],
            fetched["classrooms"],
            fetched["laboratories"],
            fetched["courses"],
        )
    except Exception:
        return {}


@router.get("/api/rescheduling/disruptions")
def list_disruptions(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    status_filter = get_query_param(request, "status", "").strip()
    client = require_supabase_client()
    try:
        filters: Dict[str, Any] = {"institution_id": f"eq.{uni_id}"}
        if status_filter and status_filter.upper() != "ALL":
            filters["status"] = f"eq.{status_filter}"
        fetched = run_parallel(
            {
                "disruptions": lambda: client.select("disruptions", filters=filters, order="created_at.desc", limit=50),
                "proposals": lambda: client.select("rescheduling_proposals", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.desc", limit=50),
                "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, select="id,name"),
                "classrooms": lambda: client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
                "laboratories": lambda: client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
                "courses": lambda: client.select("courses", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,title"),
            }
        )
        disruptions = fetched["disruptions"]
        proposals = fetched["proposals"]
        labels = _labels_from_rows(
            fetched["instructors"],
            fetched["classrooms"],
            fetched["laboratories"],
            fetched["courses"],
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    prop_by_disr: Dict[str, Dict[str, Any]] = {}
    for p in proposals:
        did = str(p.get("disruption_id") or "")
        if did and did not in prop_by_disr:
            prop_by_disr[did] = p

    enriched = []
    for d in disruptions:
        did = str(d.get("id") or "")
        res_id = str(d.get("affected_resource_id") or "")
        desc = str(d.get("description") or "")
        dismissed_reason = None
        marker = "[Dismissed:"
        if marker in desc:
            after = desc.split(marker, 1)[1]
            dismissed_reason = after.rstrip("]").strip()
        prop = prop_by_disr.get(did)
        enriched.append(
            {
                **d,
                "resourceLabel": labels.get(res_id) or res_id or d.get("disruption_type"),
                "title": d.get("disruption_type"),
                "dismissedReason": dismissed_reason,
                "affectedPublishedSessionsCount": (
                    int(prop.get("affected_sessions_count")) if prop and prop.get("affected_sessions_count") is not None else None
                ),
            }
        )
    return {"disruptions": enriched}


@router.get("/api/rescheduling/history")
def list_rescheduling_history(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        history = client.select(
            "rescheduling_history",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=50,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"history": history}


@router.get("/api/rescheduling/proposals")
def list_rescheduling_proposals(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()

    try:
        fetched = run_parallel(
            {
                "proposals": lambda: client.select("rescheduling_proposals", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.desc", limit=25),
                "disruptions": lambda: client.select("disruptions", filters={"institution_id": f"eq.{uni_id}"}),
                "versions": lambda: client.select("timetable_versions", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.desc", limit=25),
                "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, select="id,name"),
                "classrooms": lambda: client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
                "laboratories": lambda: client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
                "courses": lambda: client.select("courses", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,title"),
            }
        )
        proposals = fetched["proposals"]
        disruptions = fetched["disruptions"]
        versions = fetched["versions"]
        labels = _labels_from_rows(
            fetched["instructors"],
            fetched["classrooms"],
            fetched["laboratories"],
            fetched["courses"],
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    disr_by_id = {d["id"]: d for d in disruptions}
    ver_by_id = {v["id"]: v for v in versions}
    latest_published = next((v for v in versions if str(v.get("status") or "").lower() == "published"), None)
    enriched = []
    for p in proposals:
        d = disr_by_id.get(p.get("disruption_id") or "", {})
        base_ver_id = p.get("base_timetable_version_id")
        base_ver = ver_by_id.get(base_ver_id or "")
        res_id = str(d.get("affected_resource_id") or "")
        is_stale = bool(
            p.get("status") == "pending_approval"
            and base_ver_id
            and latest_published
            and str(latest_published.get("id") or "") != str(base_ver_id)
        )
        enriched.append(
            {
                **p,
                "university_id": p["institution_id"],
                "disruption_event_id": p.get("disruption_id"),
                "timetable_version_id": base_ver_id,
                "base_version_name": base_ver.get("name") if base_ver else None,
                "disruption_type": d.get("disruption_type"),
                "disruption_title": d.get("disruption_type"),
                "disruption_description": d.get("description"),
                "resource_label": labels.get(res_id) or res_id or d.get("disruption_type"),
                "stability_score": p.get("stability_percentage", 100.0),
                "new_fitness_score": p.get("proposed_quality_score", 0.0),
                "moved_classes_count": p.get("changed_sessions_count", 0),
                "feasible": int(p.get("remaining_hard_violations") or 0) == 0,
                "isStale": is_stale,
                "changes": p.get("changes_detail") or [],
                "updatedEntries": p.get("proposed_assignments") or {},
            }
        )
    return {"proposals": enriched}


@router.get("/api/rescheduling/proposals/{proposalId}")
def get_rescheduling_proposal_detail(proposalId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    client = require_supabase_client()
    try:
        prop = client.select_one("rescheduling_proposals", filters={"id": f"eq.{proposalId}"})
        if not prop:
            raise HTTPException(status_code=404, detail={"error": "Rescheduling proposal not found."})
        uni_id = str(prop.get("institution_id") or "")
        assert_institution_access(auth_user, uni_id)

        base_ver_id = prop.get("base_timetable_version_id")
        detail_tasks: Dict[str, Any] = {
            "latest_published": lambda: client.select_one(
                "timetable_versions",
                filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
                order="created_at.desc",
            ),
            "courses": lambda: client.select("courses", filters={"institution_id": f"eq.{uni_id}"}),
            "batches": lambda: client.select("batches", filters={"institution_id": f"eq.{uni_id}"}),
            "sections": lambda: client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"}),
            "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}),
            "classrooms": lambda: client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
            "laboratories": lambda: client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
        }
        if prop.get("disruption_id"):
            detail_tasks["disruption"] = lambda: client.select_one("disruptions", filters={"id": f"eq.{prop['disruption_id']}"})
        if base_ver_id:
            detail_tasks["base_ver"] = lambda: client.select_one("timetable_versions", filters={"id": f"eq.{base_ver_id}"})

        fetched_det = run_parallel(detail_tasks)
        disruption = fetched_det.get("disruption")
        base_ver = fetched_det.get("base_ver")
        latest_published = fetched_det.get("latest_published")
        courses = {c["id"]: c for c in fetched_det["courses"] if c.get("id")}
        batches = {b["id"]: b for b in fetched_det["batches"] if b.get("id")}
        sections = {s["id"]: s for s in fetched_det["sections"] if s.get("id")}
        instructors = {i["id"]: i for i in fetched_det["instructors"] if i.get("id")}
        rooms: Dict[str, str] = {}
        for r in fetched_det["classrooms"]:
            if r.get("id"):
                rooms[r["id"]] = str(r.get("code") or r.get("name") or r["id"])
        for l in fetched_det["laboratories"]:
            if l.get("id"):
                rooms[l["id"]] = str(l.get("code") or l.get("name") or l["id"])
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    is_stale = bool(
        prop.get("status") == "pending_approval"
        and base_ver_id
        and latest_published
        and str(latest_published.get("id") or "") != str(base_ver_id)
    )
    stale_reason = (
        f"Published timetable '{latest_published.get('name') or latest_published.get('id')}' replaced the baseline after this proposal was generated."
        if is_stale and latest_published
        else None
    )

    orig_assign = prop.get("original_assignments") or {}
    prop_assign = prop.get("proposed_assignments") or {}
    changes_detail = prop.get("changes_detail") or []
    changes_by_session: Dict[str, Dict[str, Any]] = {}
    for ch in changes_detail:
        if isinstance(ch, dict):
            key = str(ch.get("sessionId") or ch.get("sectionId") or "")
            if key:
                changes_by_session[key] = ch

    comparison_rows: list[Dict[str, Any]] = []
    moved_slots = 0
    room_changes = 0
    unplaced_sessions = 0

    def _slot_obj(day: Any, st: Any, room_id: Any) -> Optional[Dict[str, Any]]:
        if not day and not st and not room_id:
            return None
        rid = str(room_id or "")
        return {
            "day": str(day or ""),
            "startTime": str(st or ""),
            "roomId": rid,
            "roomCode": rooms.get(rid, rid),
        }

    def _classify_change(before: Optional[Dict[str, Any]], after: Optional[Dict[str, Any]]) -> str:
        if before and not after:
            return "unplaced"
        if not before and after:
            return "moved"
        if not before or not after:
            return "unchanged"
        time_diff = (before.get("day") != after.get("day")) or (before.get("startTime") != after.get("startTime"))
        room_diff = before.get("roomId") != after.get("roomId")
        if time_diff and room_diff:
            return "moved_and_room_changed"
        if time_diff:
            return "moved"
        if room_diff:
            return "room_changed"
        return "unchanged"

    if isinstance(orig_assign, dict) and orig_assign:
        all_sec_ids = list(dict.fromkeys([*orig_assign.keys(), *(prop_assign.keys() if isinstance(prop_assign, dict) else [])]))
        for sec_id in all_sec_ids:
            o_val = orig_assign.get(sec_id) if isinstance(orig_assign, dict) else {}
            p_val = prop_assign.get(sec_id) if isinstance(prop_assign, dict) else {}
            o_val = o_val if isinstance(o_val, dict) else {}
            p_val = p_val if isinstance(p_val, dict) else {}
            sec_meta = sections.get(sec_id) or {}
            course_meta = courses.get(str(sec_meta.get("course_id") or "")) or {}
            batch_meta = batches.get(str(sec_meta.get("batch_id") or "")) or {}
            inst_meta = instructors.get(str(sec_meta.get("instructor_id") or "")) or {}

            o_meetings = o_val.get("meetings") if isinstance(o_val.get("meetings"), list) and o_val.get("meetings") else [o_val]
            p_meetings = p_val.get("meetings") if isinstance(p_val.get("meetings"), list) and p_val.get("meetings") else [p_val]
            max_m = max(len(o_meetings), len(p_meetings), 1)
            for idx in range(max_m):
                om = o_meetings[idx] if idx < len(o_meetings) and isinstance(o_meetings[idx], dict) else {}
                pm = p_meetings[idx] if idx < len(p_meetings) and isinstance(p_meetings[idx], dict) else {}
                sid = str(pm.get("sessionId") or om.get("sessionId") or f"{sec_id}-m{idx}")
                ch = changes_by_session.get(sid) or changes_by_session.get(sec_id) or {}
                before = _slot_obj(
                    (ch.get("before") or {}).get("day") or om.get("day"),
                    (ch.get("before") or {}).get("startTime") or om.get("startTime"),
                    (ch.get("before") or {}).get("roomId") or om.get("roomId"),
                )
                after = _slot_obj(
                    (ch.get("after") or {}).get("day") or pm.get("day"),
                    (ch.get("after") or {}).get("startTime") or pm.get("startTime"),
                    (ch.get("after") or {}).get("roomId") or pm.get("roomId"),
                )
                ctype = _classify_change(before, after)
                if ctype in ("moved", "moved_and_room_changed"):
                    moved_slots += 1
                if ctype in ("room_changed", "moved_and_room_changed"):
                    room_changes += 1
                if ctype == "unplaced":
                    unplaced_sessions += 1
                comparison_rows.append(
                    {
                        "sessionId": sid,
                        "sectionId": sec_id,
                        "courseCode": ch.get("courseCode") or course_meta.get("code") or sec_id,
                        "courseTitle": ch.get("courseTitle") or course_meta.get("title") or "",
                        "batchCode": batch_meta.get("code") or "",
                        "sectionCode": ch.get("sectionCode") or sec_meta.get("section_code") or "A",
                        "sessionType": "Lab" if sec_meta.get("is_lab") else "Theory",
                        "instructorName": inst_meta.get("name") or "",
                        "changeType": ctype,
                        "isAffected": ctype != "unchanged" or sid in changes_by_session,
                        "before": before,
                        "after": after,
                        "reason": ch.get("reason") or (disruption.get("description") if disruption and ctype != "unchanged" else ""),
                    }
                )
    else:
        for idx, ch in enumerate(changes_detail):
            if not isinstance(ch, dict):
                continue
            b = ch.get("before") or {}
            a = ch.get("after") or {}
            before = _slot_obj(b.get("day") or ch.get("oldDay"), b.get("startTime") or ch.get("oldStartTime"), b.get("roomId") or ch.get("oldRoomId"))
            after = _slot_obj(a.get("day") or ch.get("newDay"), a.get("startTime") or ch.get("newStartTime"), a.get("roomId") or ch.get("newRoomId"))
            ctype = _classify_change(before, after)
            if ctype in ("moved", "moved_and_room_changed"):
                moved_slots += 1
            if ctype in ("room_changed", "moved_and_room_changed"):
                room_changes += 1
            if ctype == "unplaced":
                unplaced_sessions += 1
            comparison_rows.append(
                {
                    "sessionId": str(ch.get("sessionId") or ch.get("sectionId") or f"chg-{idx}"),
                    "sectionId": str(ch.get("sectionId") or ""),
                    "courseCode": ch.get("courseCode") or ch.get("sectionId") or "",
                    "courseTitle": ch.get("courseTitle") or "",
                    "sectionCode": ch.get("sectionCode") or "",
                    "changeType": ctype,
                    "isAffected": True,
                    "before": before,
                    "after": after,
                    "reason": ch.get("reason") or "",
                }
            )

    rem_hard = int(prop.get("remaining_hard_violations") or 0)
    feasible = rem_hard == 0 and unplaced_sessions == 0
    return {
        "id": prop["id"],
        "institution_id": uni_id,
        "disruption_id": prop.get("disruption_id"),
        "base_timetable_version_id": base_ver_id,
        "baseVersionName": base_ver.get("name") if base_ver else None,
        "status": prop.get("status", "pending_approval"),
        "review_notes": prop.get("review_notes"),
        "remaining_hard_violations": rem_hard,
        "stability_percentage": float(prop.get("stability_percentage") or 100.0),
        "changed_sessions_count": int(prop.get("changed_sessions_count") or 0),
        "feasible": feasible,
        "infeasibleReason": (
            f"Proposal retains {rem_hard} hard constraint violation(s) or {unplaced_sessions} unplaced session(s)."
            if not feasible
            else None
        ),
        "blockingConstraints": [],
        "isStale": is_stale,
        "staleReason": stale_reason,
        "summary": {
            "stabilityPercentage": float(prop.get("stability_percentage") or 100.0),
            "changedSessions": int(prop.get("changed_sessions_count") or 0),
            "movedSlots": moved_slots,
            "roomChanges": room_changes,
            "unplacedSessions": unplaced_sessions,
            "originalQualityScore": float(prop.get("original_quality_score") or 0.0),
            "proposedQualityScore": float(prop.get("proposed_quality_score") or 0.0),
        },
        "comparisonRows": comparison_rows,
    }


@router.post("/api/rescheduling/disruptions/{disruptionId}/reschedule")
async def reschedule_existing_disruption(disruptionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(
        request,
        allowed_roles=[*DEPARTMENT_SCOPED_MANAGER_ROLES, *FACULTY_ROLES, "br"],
    )
    body = await parse_json_body(request)
    client = require_supabase_client()
    try:
        disr = client.select_one("disruptions", filters={"id": f"eq.{disruptionId}"})
        if not disr:
            raise HTTPException(status_code=404, detail={"error": "Disruption not found."})
        uni_id = str(disr.get("institution_id") or "")
        assert_institution_access(auth_user, uni_id)
        require_scheduling_ready_institution(client, uni_id)

        latest_run = client.select_one(
            "optimization_runs",
            filters={"institution_id": f"eq.{uni_id}"},
            select="timetable_version_id,assignments_snapshot",
            order="created_at.desc",
        )
        current_assignments = (latest_run or {}).get("assignments_snapshot")
        timetable_version_id = (latest_run or {}).get("timetable_version_id")
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    scope_body = enforce_department_scope_on_generation(auth_user, dict(body), client=client, uni_id=uni_id)
    inputs = load_university_optimization_inputs(
        uni_id,
        scope_body,
        client=client,
        allow_payload_overrides=False,
        exclude_version_id=timetable_version_id,
    )
    if (not isinstance(current_assignments, (dict, list))) or not current_assignments:
        initial_run = run_hybrid_timetable_pipeline(
            sections=inputs["sections"],
            courses=inputs["courses"],
            rooms_raw=inputs["rooms_raw"],
            student_groups=inputs["student_groups"],
            instructors=inputs["instructors"],
            time_config=inputs["time_config"],
            weights=inputs["weights"],
            unavailable_instructor_slots=inputs["unavailable_instructor_slots"],
            unavailable_room_slots=inputs["unavailable_room_slots"],
            algorithm="hybrid_dsatur_ga_sa",
            constraints_config=inputs.get("constraints_config"),
        )
        current_assignments = initial_run["assignments"]

    affected_days = [str(d) for d in (disr.get("affected_days") or inputs["time_config"].working_days[:1] or ["Mon"])]
    affected_start_times = [str(s) for s in (disr.get("affected_start_times") or inputs["time_config"].generate_daily_lecture_slots())]
    proposal_result = generate_rescheduling_proposal(
        disruption_type=str(disr.get("disruption_type") or "admin_slot_adjustment"),
        affected_resource_id=str(disr.get("affected_resource_id") or ""),
        affected_days=affected_days,
        affected_start_times=affected_start_times,
        reason=str(disr.get("description") or "Tabu Search rescheduling repair"),
        current_section_assignments=current_assignments,
        sections=inputs["sections"],
        courses=inputs["courses"],
        rooms_raw=inputs["rooms_raw"],
        student_groups=inputs["student_groups"],
        time_config=inputs["time_config"],
        weights=inputs["weights"],
        instructors=inputs["instructors"],
        unavailable_instructor_slots=inputs["unavailable_instructor_slots"],
        unavailable_room_slots=inputs["unavailable_room_slots"],
        constraints_config=inputs.get("constraints_config"),
    )

    proposal_id = f"prop-{uuid.uuid4().hex[:8]}"
    current_iso = now_iso()
    try:
        client.insert(
            "rescheduling_proposals",
            {
                "id": proposal_id,
                "institution_id": uni_id,
                "disruption_id": disruptionId,
                "base_timetable_version_id": timetable_version_id,
                "status": "pending_approval",
                "algorithm_used": "tabu_search",
                "affected_sessions_count": int(proposal_result["affectedSessionsCount"]),
                "changed_sessions_count": int(proposal_result["changedSessionsCount"]),
                "unchanged_sessions_count": int(proposal_result["unchangedSessionsCount"]),
                "stability_percentage": float(proposal_result["stabilityPercentage"]),
                "remaining_hard_violations": int(proposal_result["remainingHardViolations"]),
                "original_quality_score": float(proposal_result.get("originalQualityScore") or 0),
                "proposed_quality_score": float(proposal_result["proposedQualityScore"]),
                "repair_execution_time_ms": float(proposal_result["repairExecutionTimeMs"]),
                "changes_detail": proposal_result["changes"],
                "original_assignments": current_assignments,
                "proposed_assignments": proposal_result["proposedAssignments"],
                "created_at": current_iso,
                "updated_at": current_iso,
            },
        )
        client.update("disruptions", {"id": f"eq.{disruptionId}"}, {"status": "proposal_generated"})
        client.insert(
            "rescheduling_history",
            {
                "institution_id": uni_id,
                "proposal_id": proposal_id,
                "action": "created",
                "actor_user_id": auth_user.get("userId"),
                "actor_name": auth_user.get("name") or "User",
                "notes": str(disr.get("description") or ""),
                "created_at": current_iso,
            },
        )
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "create",
            "scenario",
            proposal_id,
            f"Generated Tabu Search proposal {proposal_id} for disruption {disruptionId}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "disruptionId": disruptionId,
        "proposalId": proposal_id,
        "status": "Pending",
        **proposal_result,
    }


@router.post("/api/rescheduling/disruptions/{disruptionId}/dismiss")
async def dismiss_disruption(disruptionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=[*ADMIN_ROLES, "department_admin"])
    body = await parse_json_body(request)
    reason = str(body.get("reason") or "Dismissed by administrator after review.").strip()
    current_iso = now_iso()
    client = require_supabase_client()
    try:
        disr = client.select_one("disruptions", filters={"id": f"eq.{disruptionId}"})
        if not disr:
            raise HTTPException(status_code=404, detail={"error": "Disruption not found."})
        uni_id = str(disr.get("institution_id") or "")
        assert_institution_access(auth_user, uni_id)

        existing_desc = str(disr.get("description") or "").strip()
        updated_desc = (
            existing_desc
            if "[Dismissed:" in existing_desc
            else f"{existing_desc} [Dismissed: {reason}]".strip()
        )
        client.update(
            "disruptions",
            {"id": f"eq.{disruptionId}"},
            {"status": "dismissed", "description": updated_desc},
        )
        pending_props = client.select(
            "rescheduling_proposals",
            filters={"disruption_id": f"eq.{disruptionId}", "status": "eq.pending_approval"},
        )
        for p in pending_props:
            client.update(
                "rescheduling_proposals",
                {"id": f"eq.{p['id']}"},
                {
                    "status": "rejected",
                    "reviewed_by": auth_user.get("userId"),
                    "review_notes": reason,
                    "updated_at": current_iso,
                },
            )
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "scenario",
            disruptionId,
            f"Dismissed disruption {disruptionId}: {reason}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Disruption dismissed.", "disruptionId": disruptionId}


@router.post("/api/rescheduling/proposals/{proposalId}/approve")
def approve_rescheduling_proposal(proposalId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=[*ADMIN_ROLES, "department_admin"])
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        prop = client.select_one("rescheduling_proposals", filters={"id": f"eq.{proposalId}"})
        if not prop:
            raise HTTPException(status_code=404, detail={"error": "Rescheduling proposal not found."})
        assert_institution_access(auth_user, prop.get("institution_id"))
        uni_id = prop["institution_id"]
        require_scheduling_ready_institution(client, uni_id)

        base_ver_id = str(prop.get("base_timetable_version_id") or "").strip() or None
        base_ver = (
            client.select_one("timetable_versions", filters={"id": f"eq.{base_ver_id}"})
            if base_ver_id
            else None
        )
        if base_ver:
            target_scope, _ = load_version_generation_scope(client, uni_id, base_ver)
        else:
            inst_row = client.select_one("institutions", filters={"id": f"eq.{uni_id}"}) or {}
            db_departments = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
            db_batches = client.select("batches", filters={"institution_id": f"eq.{uni_id}"})
            db_programs = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
            db_semesters = client.select("semesters", filters={"institution_id": f"eq.{uni_id}"})
            scope_in = {}
            if is_department_admin(auth_user):
                auth_depts = get_authorized_department_ids(auth_user)
                if not auth_depts:
                    raise HTTPException(status_code=403, detail={"error": "No authorized department assigned."})
                scope_in = {"mode": "department_wise", "departmentId": auth_depts[0]}
            target_scope = normalize_generation_scope(
                university_id=uni_id,
                body={"scope": scope_in} if scope_in else {},
                inst_row=inst_row,
                db_departments=db_departments,
                db_batches=db_batches,
                db_semesters=db_semesters,
                db_programs=db_programs,
                allow_empty_batches=True,
            )

        if is_department_admin(auth_user):
            if str(target_scope.get("mode") or "") != "department_wise":
                raise HTTPException(status_code=403, detail={"error": "Department Administrators can only approve department-scoped rescheduling proposals."})
            assert_department_access(auth_user, target_scope.get("departmentId"), "rescheduling proposals")

        target_semester_id = (base_ver or {}).get("semester_id") or target_scope.get("primaryTermId")
        new_tt_id = f"ttv-resched-{uuid.uuid4().hex[:6]}"
        proposed_assign = prop.get("proposed_assignments")
        entries: list[Dict[str, Any]] = []

        if isinstance(proposed_assign, dict) and proposed_assign:
            inputs = load_university_optimization_inputs(
                uni_id,
                {"scope": target_scope},
                client=client,
                allow_payload_overrides=False,
                exclude_version_id=base_ver_id,
            )
            id_sets = run_parallel(
                {
                    "sessions": lambda: client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"}, select="id"),
                    "classrooms": lambda: client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, select="id"),
                    "labs": lambda: client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, select="id"),
                    "batches": lambda: client.select("batches", filters={"institution_id": f"eq.{uni_id}"}, select="id"),
                    "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, select="id"),
                    "depts": lambda: client.select("departments", filters={"institution_id": f"eq.{uni_id}"}, select="id"),
                }
            )
            valid_session_ids = {s["id"] for s in id_sets["sessions"]}
            valid_classroom_ids = {r["id"] for r in id_sets["classrooms"]}
            valid_lab_ids = {l["id"] for l in id_sets["labs"]}
            valid_batch_ids = {b["id"] for b in id_sets["batches"]}
            valid_instructor_ids = {i["id"] for i in id_sets["instructors"]}
            valid_dept_ids = {d["id"] for d in id_sets["depts"]}
            entries = _build_timetable_entries(
                uni_id=uni_id,
                version_id=new_tt_id,
                assignments=proposed_assign,
                sections=inputs["sections"],
                courses=inputs["courses"],
                period_len=inputs["time_config"].period_length_minutes,
                lab_len=inputs["time_config"].lab_duration_minutes,
                valid_session_ids=valid_session_ids,
                valid_classroom_ids=valid_classroom_ids,
                valid_lab_ids=valid_lab_ids,
                valid_batch_ids=valid_batch_ids,
                valid_instructor_ids=valid_instructor_ids,
                valid_dept_ids=valid_dept_ids,
            )
            cross_conflicts = find_cross_scope_published_conflicts(
                client,
                uni_id,
                entries,
                target_scope,
                exclude_version_id=base_ver_id,
            )
            if cross_conflicts:
                raise HTTPException(
                    status_code=422,
                    detail={
                        "error": (
                            f"Cannot approve rescheduling proposal {proposalId}: {len(cross_conflicts)} "
                            "cross-scope conflict(s) with another active published timetable."
                        ),
                        "crossScopeConflicts": cross_conflicts,
                    },
                )

        remaining_hard = int(prop.get("remaining_hard_violations") or 0)
        if remaining_hard > 0:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": f"Cannot approve rescheduling proposal {proposalId}: {remaining_hard} remaining hard constraint violation(s).",
                    "remainingHardViolations": remaining_hard,
                },
            )

        if not entries:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": f"Cannot approve rescheduling proposal {proposalId}: proposal contains zero valid timetable entries.",
                },
            )

        # Insert proposed version as draft first and run authoritative validation before archiving/publishing
        client.insert(
            "timetable_versions",
            {
                "id": new_tt_id,
                "institution_id": uni_id,
                "semester_id": target_semester_id,
                "name": f"Adaptive Rescheduled Timetable ({current_iso[:10]})",
                "version_number": "1.1.0",
                "status": "draft",
                "algorithm_used": "tabu_search",
                "hard_violations_count": remaining_hard,
                "overall_fitness_score": float(prop.get("proposed_quality_score") or 0.0),
                "created_by": auth_user.get("userId"),
                "published_at": None,
                "created_at": current_iso,
            },
        )
        client.insert("timetable_entries", entries)
        validation_row = _generate_and_store_validation_report(client, uni_id, new_tt_id)

        val_status = str(validation_row.get("validation_status") or "").upper()
        val_hard = int(validation_row.get("total_hard_violations") or 0)
        val_unsched = int(validation_row.get("total_unscheduled_sessions") or 0)
        if val_status in ("INVALID", "INCOMPLETE") or val_hard > 0 or val_unsched > 0:
            for tbl, flt in (
                ("timetable_validation_reports", {"timetable_version_id": f"eq.{new_tt_id}"}),
                ("timetable_entries", {"timetable_version_id": f"eq.{new_tt_id}"}),
                ("timetable_versions", {"id": f"eq.{new_tt_id}"}),
            ):
                try:
                    client.delete(tbl, flt)
                except Exception:
                    pass
            raise HTTPException(
                status_code=422,
                detail={
                    "error": (
                        f"Cannot publish rescheduling proposal {proposalId}: validation failed with status "
                        f"'{val_status}' ({val_hard} hard violation(s), {val_unsched} unscheduled session(s))."
                    ),
                    "validationStatus": val_status,
                    "hardViolations": val_hard,
                    "unscheduledSessions": val_unsched,
                    "validationReport": validation_row.get("report_data"),
                },
            )

        # Archive ONLY overlapping published timetable versions, then promote verified draft -> published
        _archive_overlapping_published_versions(client, uni_id, new_tt_id, target_scope, current_iso)
        client.update(
            "timetable_versions",
            {"id": f"eq.{new_tt_id}"},
            {
                "status": "published",
                "approved_by": auth_user.get("userId"),
                "published_at": current_iso,
            },
        )
        review_notes = get_query_param(request, "reviewNotes", "").strip() or None
        _sync_sections_from_version_entries(client, uni_id, entries)
        proposal_updates: Dict[str, Any] = {
            "status": "approved",
            "reviewed_by": auth_user.get("userId"),
            "updated_at": current_iso,
        }
        if review_notes:
            proposal_updates["review_notes"] = review_notes
        client.update(
            "rescheduling_proposals",
            {"id": f"eq.{proposalId}"},
            proposal_updates,
        )
        if prop.get("disruption_id"):
            client.update("disruptions", {"id": f"eq.{prop['disruption_id']}"}, {"status": "resolved"})

        if isinstance(proposed_assign, dict) and proposed_assign:
            client.insert(
                "optimization_runs",
                {
                    "id": f"opt-{uuid.uuid4().hex[:8]}",
                    "institution_id": uni_id,
                    "timetable_version_id": new_tt_id,
                    "algorithm": "tabu_reschedule",
                    "status": "completed",
                    "total_sessions": len(proposed_assign),
                    "placed_sessions": len(proposed_assign),
                    "hard_constraint_violations": int(prop.get("remaining_hard_violations") or 0),
                    "execution_time_ms": float(prop.get("repair_execution_time_ms") or 0.0),
                    "parameters": {
                        "scope": target_scope,
                        "stabilityScore": prop.get("stability_percentage", 100.0),
                        "movedClasses": prop.get("changed_sessions_count", 0),
                    },
                    "assignments_snapshot": proposed_assign,
                    "created_by": auth_user.get("userId"),
                    "created_at": current_iso,
                },
            )

        history_row: Dict[str, Any] = {
            "institution_id": uni_id,
            "proposal_id": proposalId,
            "action": "approved",
            "actor_user_id": auth_user.get("userId"),
            "actor_name": auth_user.get("name") or "Administrator",
            "created_at": current_iso,
        }
        if review_notes:
            history_row["notes"] = review_notes
        client.insert("rescheduling_history", history_row)

        changes = prop.get("changes_detail") or []
        client.insert(
            "notifications",
            {
                "institution_id": uni_id,
                "recipient_user_id": None,
                "recipient_role": None,
                "title": "Adaptive Schedule Update Approved",
                "message": (
                    f"Tabu Search adaptive rescheduling updated {len(changes)} session(s) while preserving "
                    f"{prop.get('stability_percentage', 100)}% schedule stability."
                ),
                "notification_type": "timetable_update",
                "is_read": False,
                "created_at": current_iso,
            },
        )
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "publish",
            "scenario",
            new_tt_id,
            f"Approved rescheduling proposal {proposalId} and published {new_tt_id}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": "Rescheduling proposal approved and published.",
        "timetableVersionId": new_tt_id,
        "proposalId": proposalId,
    }


@router.post("/api/rescheduling/proposals/{proposalId}/reject")
def reject_rescheduling_proposal(proposalId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=[*ADMIN_ROLES, "department_admin"])
    current_iso = now_iso()
    client = require_supabase_client()
    try:
        prop = client.select_one("rescheduling_proposals", filters={"id": f"eq.{proposalId}"})
        if not prop:
            raise HTTPException(status_code=404, detail={"error": "Rescheduling proposal not found."})
        assert_institution_access(auth_user, prop.get("institution_id"))
        if is_department_admin(auth_user):
            base_ver_id = str(prop.get("base_timetable_version_id") or "").strip()
            if not base_ver_id:
                raise HTTPException(status_code=403, detail={"error": "Department Administrators can only reject department-scoped proposals."})
            base_ver = client.select_one("timetable_versions", filters={"id": f"eq.{base_ver_id}"})
            if not base_ver:
                raise HTTPException(status_code=403, detail={"error": "Department Administrators cannot reject proposals without a department scope."})
            target_scope, _ = load_version_generation_scope(client, prop["institution_id"], base_ver)
            if str(target_scope.get("mode") or "") != "department_wise":
                raise HTTPException(status_code=403, detail={"error": "Department Administrators cannot reject university-wide proposals."})
            assert_department_access(auth_user, target_scope.get("departmentId"), "rescheduling proposals")

        review_notes = get_query_param(request, "reviewNotes", "").strip() or None
        reject_updates: Dict[str, Any] = {
            "status": "rejected",
            "reviewed_by": auth_user.get("userId"),
            "updated_at": current_iso,
        }
        if review_notes:
            reject_updates["review_notes"] = review_notes
        client.update(
            "rescheduling_proposals",
            {"id": f"eq.{proposalId}"},
            reject_updates,
        )
        reject_history: Dict[str, Any] = {
            "institution_id": prop["institution_id"],
            "proposal_id": proposalId,
            "action": "rejected",
            "actor_user_id": auth_user.get("userId"),
            "actor_name": auth_user.get("name") or "Administrator",
            "created_at": current_iso,
        }
        if review_notes:
            reject_history["notes"] = review_notes
        client.insert("rescheduling_history", reject_history)
        write_audit_log(
            client,
            prop["institution_id"],
            auth_user,
            "update",
            "scenario",
            proposalId,
            f"Rejected rescheduling proposal {proposalId}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Rescheduling proposal rejected.", "proposalId": proposalId}
