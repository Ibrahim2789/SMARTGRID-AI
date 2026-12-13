"""Hybrid AI Optimization (DSatur + GA + SA) and Validation endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta
from typing import Any, Dict, List, Tuple

from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    CATALOG_MANAGER_ROLES,
    DEPARTMENT_SCOPED_MANAGER_ROLES,
    enforce_department_scope_on_generation,
    get_query_param,
    load_university_optimization_inputs,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    require_scheduling_ready_institution,
    safe_insert_optional,
    safe_select_optional,
    sanitize_term_id,
    scoped_uni_id,
    strip_synthetic_session_suffix,
    write_audit_log,
)
from app.optimization.constraints import expand_sections_to_sessions, normalize_rooms_input
from app.optimization.evaluation import compare_optimization_algorithms
from app.optimization.fitness import _coerce_slot_dict
from app.optimization.preference_aggregator import evaluate_poll_preference_fulfillment
from app.optimization.scheduler import run_hybrid_timetable_pipeline
from app.optimization.validator import validate_timetable_assignments
from app.services.assignment_validation import validate_sections_for_optimization
from .timetables import _generate_and_store_validation_report
from database import now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["optimization"])

ALLOWED_ALGORITHMS = {"dsatur_only", "ga_only", "ga_sa", "hybrid_dsatur_ga_sa", "tabu_reschedule"}


def _compute_end_time(start_hhmm: str, duration_minutes: int) -> str:
    try:
        dt = datetime.strptime(start_hhmm, "%H:%M") + timedelta(minutes=duration_minutes)
        return dt.strftime("%H:%M")
    except Exception:
        return start_hhmm


def _resolve_typed_room_ids(
    raw_room_id: Any,
    is_lab: bool,
    valid_classroom_ids: set[str] | None = None,
    valid_lab_ids: set[str] | None = None,
) -> tuple[str | None, str | None, str | None]:
    r_id = str(raw_room_id or "").strip()
    if not r_id:
        return None, None, None
    c_set = valid_classroom_ids or set()
    l_set = valid_lab_ids or set()
    if c_set or l_set:
        if is_lab:
            if r_id in l_set:
                return None, r_id, r_id
            if r_id in c_set:
                return r_id, None, r_id
        else:
            if r_id in c_set:
                return r_id, None, r_id
            if r_id in l_set:
                return None, r_id, r_id
        return None, None, None
    if r_id == "room-lh-101":
        return None, None, None
    return (None, r_id, r_id) if is_lab else (r_id, None, r_id)


def _resolve_meeting_index(
    raw_id: Any,
    explicit_idx: Any,
    used_indices_by_key: Dict[str, set[int]],
    canonical_key: str,
) -> int:
    idx: int | None = None
    if explicit_idx is not None and str(explicit_idx).strip() != "":
        try:
            idx = max(0, int(explicit_idx))
        except (TypeError, ValueError):
            idx = None
    if idx is None and raw_id:
        m = re.search(r"(?:__m|_m)(\d+)$", str(raw_id).strip())
        if m:
            idx = max(0, int(m.group(1)))
    used = used_indices_by_key.setdefault(canonical_key, set())
    if idx is None or idx in used:
        candidate = 0 if idx is None else idx
        while candidate in used:
            candidate += 1
        idx = candidate
    used.add(idx)
    return idx


def _build_timetable_entries(
    uni_id: str,
    version_id: str,
    assignments: Dict[str, Dict[str, Any]],
    sections: List[Dict[str, Any]],
    courses: List[Dict[str, Any]],
    period_len: int,
    lab_len: int,
    valid_session_ids: set[str] | None = None,
    valid_classroom_ids: set[str] | None = None,
    valid_lab_ids: set[str] | None = None,
    valid_batch_ids: set[str] | None = None,
    valid_instructor_ids: set[str] | None = None,
    valid_dept_ids: set[str] | None = None,
) -> List[Dict[str, Any]]:
    sec_by_id = {str(s.get("id")): s for s in sections}
    course_by_id = {str(c.get("id")): c for c in courses}
    rows: List[Dict[str, Any]] = []
    used_indices_by_key: Dict[str, set[int]] = {}

    for sec_id, assign in assignments.items():
        if not isinstance(assign, dict):
            continue
        raw_sec_id = str(sec_id).strip()
        canonical_sec_id = strip_synthetic_session_suffix(raw_sec_id)
        sec = sec_by_id.get(raw_sec_id) or sec_by_id.get(canonical_sec_id) or {}
        crs = course_by_id.get(str(sec.get("courseId") or ""), {})
        stype = str(sec.get("sessionType") or crs.get("type") or "Theory")
        raw_comp = str(sec.get("componentType") or crs.get("courseType") or "").lower()
        is_ext = "extended" in stype.lower() or raw_comp == "extended_lecture"
        is_lab = (not is_ext) and (stype.lower() == "lab" or raw_comp == "lab")
        dur = int(assign.get("durationMinutes") or (180 if is_ext else (lab_len if is_lab else period_len)))
        raw_room = assign.get("roomId")
        course_code = str(sec.get("courseCode") or crs.get("code") or canonical_sec_id or raw_sec_id)
        course_title = str(crs.get("title") or course_code)

        persisted_cs_id = (
            canonical_sec_id
            if canonical_sec_id and (valid_session_ids is None or canonical_sec_id in valid_session_ids)
            else None
        )
        raw_batch_id = sec.get("studentGroupId")
        eg_id_legacy = str(sec.get("electiveGroupId") or sec.get("elective_group_id") or "").strip()
        if eg_id_legacy or str(raw_batch_id or "").startswith("eg::"):
            batch_id = None
        else:
            batch_id = raw_batch_id
            if valid_batch_ids is not None and batch_id not in valid_batch_ids:
                batch_id = None
        inst_id = sec.get("instructorId")
        if valid_instructor_ids is not None and inst_id not in valid_instructor_ids:
            inst_id = None
        eng_id = sec.get("labEngineerId")
        if valid_instructor_ids is not None and eng_id not in valid_instructor_ids:
            eng_id = None
        dept_id = sec.get("departmentId") or crs.get("departmentId")
        if valid_dept_ids is not None and dept_id not in valid_dept_ids:
            dept_id = None

        meetings = assign.get("meetings") if isinstance(assign.get("meetings"), list) and assign["meetings"] else [
            {"day": assign.get("day"), "startTime": assign.get("startTime"), "durationMinutes": dur, "roomId": raw_room},
            {"day": assign.get("secondDay"), "startTime": assign.get("secondStartTime"), "durationMinutes": dur, "roomId": raw_room},
            {"day": assign.get("thirdDay"), "startTime": assign.get("thirdStartTime"), "durationMinutes": dur, "roomId": raw_room},
        ]
        for mt in meetings:
            day = mt.get("day")
            start_t = mt.get("startTime")
            if not day or not start_t:
                continue
            m_dur = int(mt.get("durationMinutes") or dur)
            c_id, l_id, resolved_room_id = _resolve_typed_room_ids(
                mt.get("roomId") or raw_room,
                is_lab=is_lab,
                valid_classroom_ids=valid_classroom_ids,
                valid_lab_ids=valid_lab_ids,
            )
            m_key = persisted_cs_id or f"{course_code}::{sec.get('sectionCode') or 'A'}::{'extended_lecture' if is_ext else ('lab' if is_lab else 'lecture')}"
            m_idx = _resolve_meeting_index(raw_sec_id, mt.get("meetingIndex"), used_indices_by_key, m_key)
            rows.append(
                {
                    "institution_id": uni_id,
                    "timetable_version_id": version_id,
                    "course_session_id": persisted_cs_id,
                    "meeting_index": m_idx,
                    "meeting_code": f"{canonical_sec_id}__m{m_idx}" if canonical_sec_id else raw_sec_id,
                    "course_code": course_code,
                    "course_title": course_title,
                    "batch_id": batch_id,
                    "section_code": str(sec.get("sectionCode") or "A"),
                    "instructor_id": inst_id,
                    "lab_engineer_id": None if is_ext else eng_id,
                    "classroom_id": c_id,
                    "laboratory_id": l_id,
                    "room_id": resolved_room_id,
                    "day_of_week": str(day)[:3],
                    "start_time": str(start_t),
                    "end_time": _compute_end_time(str(start_t), m_dur),
                    "duration_minutes": m_dur,
                    "session_type": "Extended Lecture" if is_ext else stype,
                    "component_type": "extended_lecture" if is_ext else ("lab" if is_lab else "lecture"),
                    "department_id": dept_id,
                    "slot_source": "regular",
                    "is_locked": False,
                }
            )
    return rows


def _build_timetable_entries_from_canonical(
    uni_id: str,
    version_id: str,
    canonical_entries: List[Dict[str, Any]],
    valid_session_ids: set[str] | None = None,
    valid_classroom_ids: set[str] | None = None,
    valid_lab_ids: set[str] | None = None,
    valid_batch_ids: set[str] | None = None,
    valid_instructor_ids: set[str] | None = None,
    valid_dept_ids: set[str] | None = None,
    course_dept_by_code: Dict[str, str] | None = None,
    valid_eg_ids: set[str] | None = None,
    include_eg_col: bool = False,
    include_eg_name_col: bool = False,
    eg_name_by_id: Dict[str, str] | None = None,
) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    used_indices_by_key: Dict[str, set[int]] = {}

    for e in canonical_entries:
        raw_id = str(e.get("sessionId") or e.get("sectionId") or "").strip()
        raw_section_ref = str(e.get("sectionId") or raw_id).strip()
        canonical_sec_id = strip_synthetic_session_suffix(raw_section_ref)
        persisted_cs_id = (
            canonical_sec_id
            if canonical_sec_id and (valid_session_ids is None or canonical_sec_id in valid_session_ids)
            else None
        )

        comp_type = str(e.get("componentType") or "lecture").lower()
        sess_type = str(e.get("sessionType") or "Theory")
        is_ext = (
            comp_type == "extended_lecture"
            or "extended" in sess_type.lower()
            or bool(e.get("isExtendedLecture"))
        )
        is_lab = (not is_ext) and (comp_type == "lab" or sess_type.lower() == "lab")
        if is_ext:
            sess_type = "Extended Lecture"
            comp_type = "extended_lecture"
        c_id, l_id, resolved_room_id = _resolve_typed_room_ids(
            e.get("roomId"),
            is_lab=is_lab,
            valid_classroom_ids=valid_classroom_ids,
            valid_lab_ids=valid_lab_ids,
        )

        raw_batch_id = e.get("batchId") or None
        raw_eg_id = str(e.get("electiveGroupId") or "").strip()
        if not raw_eg_id and str(raw_batch_id or "").startswith("eg::"):
            raw_eg_id = str(raw_batch_id)[4:].strip()
        if raw_eg_id and valid_eg_ids is not None and raw_eg_id not in valid_eg_ids:
            raw_eg_id = ""
        eg_id = raw_eg_id or None

        if eg_id or str(raw_batch_id or "").startswith("eg::"):
            batch_id = None
        else:
            batch_id = raw_batch_id
            if valid_batch_ids is not None and batch_id not in valid_batch_ids:
                batch_id = None

        inst_id = e.get("instructorId") or None
        if valid_instructor_ids is not None and inst_id not in valid_instructor_ids:
            inst_id = None
        eng_id = e.get("labEngineerId") or None
        if valid_instructor_ids is not None and eng_id not in valid_instructor_ids:
            eng_id = None

        c_code = str(e.get("courseCode") or "")
        dept_id = e.get("departmentId") or (course_dept_by_code or {}).get(c_code.upper()) or None
        if valid_dept_ids is not None and dept_id not in valid_dept_ids:
            dept_id = None

        m_key = persisted_cs_id or f"{c_code}::{e.get('sectionCode') or 'A'}::{comp_type}"
        m_idx = _resolve_meeting_index(raw_id or raw_section_ref, e.get("meetingIndex"), used_indices_by_key, m_key)
        m_code = raw_id or (f"{canonical_sec_id}__m{m_idx}" if canonical_sec_id else None)

        row_dict: Dict[str, Any] = {
            "institution_id": uni_id,
            "timetable_version_id": version_id,
            "course_session_id": persisted_cs_id,
            "meeting_index": m_idx,
            "meeting_code": m_code,
            "course_code": c_code,
            "course_title": str(e.get("courseTitle") or ""),
            "batch_id": batch_id,
            "section_code": str(e.get("sectionCode") or "A"),
            "instructor_id": inst_id,
            "lab_engineer_id": None if is_ext else eng_id,
            "classroom_id": c_id,
            "laboratory_id": l_id,
            "room_id": resolved_room_id,
            "day_of_week": str(e.get("day") or "Mon")[:3],
            "start_time": str(e.get("startTime") or "09:00"),
            "end_time": str(e.get("endTime") or _compute_end_time(str(e.get("startTime") or "09:00"), int(e.get("durationMinutes") or 50))),
            "duration_minutes": int(e.get("durationMinutes") or 50),
            "session_type": sess_type,
            "component_type": comp_type if comp_type in ("lecture", "lab", "tutorial", "extended_lecture") else ("lab" if is_lab else "lecture"),
            "department_id": dept_id,
            "slot_source": str(e.get("slotSource") or "regular"),
            "is_locked": bool(e.get("isLocked", False)),
        }
        if include_eg_col:
            row_dict["elective_group_id"] = eg_id
        if include_eg_name_col:
            row_dict["elective_group_name"] = (
                str(e.get("electiveGroupName") or (eg_name_by_id or {}).get(eg_id or "") or e.get("electiveGroupCode") or "") or None
                if eg_id
                else None
            )
        rows.append(row_dict)
    return rows


def _evaluate_scoped_optimization_readiness(
    client: Any,
    uni_id: str,
    auth_user: Dict[str, Any],
    body: Dict[str, Any],
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    scoped_body = enforce_department_scope_on_generation(
        auth_user, dict(body or {}), client=client, uni_id=uni_id
    )
    inputs = load_university_optimization_inputs(
        uni_id, scoped_body, client=client, allow_payload_overrides=False
    )
    scope = dict(inputs.get("scope") or {})
    sections = inputs.get("sections") or []
    if not sections:
        readiness = {
            "ready": False,
            "totalOfferings": 0,
            "readyCount": 0,
            "notReadyCount": 0,
            "blockerCount": 1,
            "missingInstructorCount": 0,
            "missingLabEngineerCount": 0,
            "invalidCount": 1,
            "blockers": [
                {
                    "sectionId": "",
                    "offeringKey": "scope::empty",
                    "courseId": "",
                    "courseCode": "SCOPE",
                    "courseTitle": "Generation Scope",
                    "batchId": "",
                    "batchCode": "",
                    "cohortCode": "",
                    "programCode": "",
                    "sectionCode": str(scope.get("mode") or "Scope"),
                    "sectionLabel": "Selected Scope & Terms",
                    "componentType": "scope",
                    "missingAssignment": "Course Offerings",
                    "reason": "No schedulable course offerings were found for the selected generation scope and academic term.",
                    "code": "no_offerings_in_scope",
                }
            ],
        }
        return inputs, readiness

    readiness = validate_sections_for_optimization(
        uni_id=uni_id,
        sections=sections,
        courses=inputs["courses"],
        rooms_raw=inputs["rooms_raw"],
        instructors=inputs["instructors"],
        student_groups=inputs.get("student_groups"),
    )
    return inputs, readiness


@router.post("/api/optimization/readiness")
async def get_optimization_readiness(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    client = require_supabase_client()
    inputs, readiness = _evaluate_scoped_optimization_readiness(
        client, uni_id, auth_user, body
    )
    return {
        "universityId": uni_id,
        "scope": dict(inputs.get("scope") or {}),
        **readiness,
    }


@router.post("/api/optimization/run")
async def run_optimization(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))

    client = require_supabase_client()
    require_scheduling_ready_institution(client, uni_id)
    body = enforce_department_scope_on_generation(auth_user, body, client=client, uni_id=uni_id)

    inputs, readiness = _evaluate_scoped_optimization_readiness(
        client, uni_id, auth_user, body
    )
    scope = dict(inputs.get("scope") or {})
    cross_locks = dict(inputs.get("cross_scope_locks") or {})

    if not inputs.get("sections"):
        raise HTTPException(
            status_code=422,
            detail={
                "error": "No schedulable course offerings were found for the selected generation scope and academic term.",
                "readiness": readiness,
                "scope": scope,
            },
        )

    if not readiness["ready"]:
        raise HTTPException(
            status_code=422,
            detail={
                "error": (
                    f"Cannot generate timetable: {readiness['blockerCount']} offering blocker(s) "
                    "have missing or invalid instructor, lab engineer, or laboratory assignments."
                ),
                "readiness": readiness,
                "scope": scope,
            },
        )

    hyperparams = body.get("hyperparameters") or {}
    objective_weights = body.get("weights") or {}
    requested_algo = str(body.get("algorithm") or "hybrid_dsatur_ga_sa").strip()
    algorithm = requested_algo if requested_algo in ALLOWED_ALGORITHMS else "hybrid_dsatur_ga_sa"

    seed_val = int(body.get("seed") or 42)
    pipeline_result = run_hybrid_timetable_pipeline(
        sections=inputs["sections"],
        courses=inputs["courses"],
        rooms_raw=inputs["rooms_raw"],
        student_groups=inputs["student_groups"],
        instructors=inputs["instructors"],
        time_config=inputs["time_config"],
        weights=inputs["weights"],
        algorithm=algorithm,
        student_preferences=inputs["student_preferences"],
        instructor_preferences=inputs["instructor_preferences"],
        unavailable_instructor_slots=inputs["unavailable_instructor_slots"],
        unavailable_room_slots=inputs["unavailable_room_slots"],
        seed=seed_val,
        constraints_config=inputs.get("constraints_config"),
        hyperparameters=hyperparams,
        current_assignments=body.get("currentAssignments"),
    )

    run_id = f"opt-{uuid.uuid4().hex[:8]}"
    version_id = f"ttv-{uuid.uuid4().hex[:8]}"
    current_iso = now_iso()

    fb = pipeline_result["fitness"]
    hist = pipeline_result.get("fitnessHistory") or [fb["totalScore"]]
    hard_violations = int(pipeline_result["hardConstraintViolations"])
    unplaced_sessions = list(pipeline_result.get("unplacedSessions") or [])
    unplaced_count = int(pipeline_result.get("unplacedCount") or len(unplaced_sessions) or 0)
    is_feasible = bool(pipeline_result.get("feasible")) and hard_violations == 0 and len(unplaced_sessions) == 0
    if not is_feasible:
        val_rep = pipeline_result.get("validationReport") or {}
        val_violations = val_rep.get("violations") if isinstance(val_rep, dict) else []
        hard_msgs = [
            str(v.get("message") or v.get("type") or "")
            for v in (val_violations or [])
            if isinstance(v, dict) and str(v.get("severity") or "hard").lower() == "hard"
        ]
        unplaced_diags = list(pipeline_result.get("unplacedDiagnostics") or [])
        first_diag = (
            str(unplaced_diags[0].get("summary") or unplaced_diags[0].get("courseCode") or "")
            if unplaced_diags and isinstance(unplaced_diags[0], dict)
            else ""
        )
        detail_msg = (
            f"Optimization failed hard-constraint validation: {hard_violations} hard conflict(s)"
            + (f" and {len(unplaced_sessions)} unplaced session(s)" if unplaced_sessions else "")
            + (f" ({hard_msgs[0]})" if hard_msgs else (f" ({first_diag})" if first_diag else "."))
        )
        raise HTTPException(
            status_code=422,
            detail={
                "error": detail_msg,
                "hardViolations": hard_violations,
                "unplacedCount": len(unplaced_sessions) or unplaced_count,
                "validationReport": val_rep,
                "unplacedDiagnostics": unplaced_diags,
                "scope": scope,
            },
        )
    version_status = "draft"
    exec_ms = float(pipeline_result["executionTimeMs"])
    version_name = body.get("versionName") or f"Hybrid AI Schedule ({current_iso[:10]})"

    voting_traceability = list(inputs.get("voting_traceability") or [])
    if voting_traceability:
        voting_traceability = evaluate_poll_preference_fulfillment(
            pipeline_result.get("entries") or [],
            sessions=[],
            time_config=inputs["time_config"],
            traceability_items=voting_traceability,
        )
    voting_config = dict(inputs.get("voting_config") or {})
    cross_lock_summary = {
        "lockedVersionIds": list(cross_locks.get("locked_version_ids") or []),
        "lockedEntryCount": int(cross_locks.get("locked_entry_count") or 0),
    }

    client = require_supabase_client()
    created_version = False
    created_session_ids: List[str] = []

    def _rollback_run_artifacts() -> None:
        for table, f_map in (
            ("timetable_validation_reports", {"timetable_version_id": f"eq.{version_id}"}),
            ("optimization_poll_traceability", {"timetable_version_id": f"eq.{version_id}"}),
            ("optimization_scores", {"optimization_run_id": f"eq.{run_id}"}),
            ("optimization_runs", {"id": f"eq.{run_id}"}),
            ("timetable_entries", {"timetable_version_id": f"eq.{version_id}"}),
            ("timetable_versions", {"id": f"eq.{version_id}"}),
        ):
            if not created_version:
                continue
            try:
                client.delete(table, f_map)
            except Exception:
                pass
        for sid in created_session_ids:
            try:
                client.delete("course_sessions", {"id": f"eq.{sid}", "institution_id": f"eq.{uni_id}"})
            except Exception:
                pass

    try:
        # 1. Load valid FK sets before persisting version, canonical sessions, and entries
        existing_courses = client.select("courses", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,department_id,required_room_type")
        existing_batches = client.select("batches", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        existing_instructors = client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        existing_classrooms = client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        existing_labs = client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        existing_depts = client.select("departments", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        existing_progs = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        existing_terms = client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        existing_elective_groups = safe_select_optional(
            client,
            "elective_groups",
            filters={"institution_id": f"eq.{uni_id}"},
            select="id,name,group_code",
        )
        existing_sessions = client.select(
            "course_sessions",
            filters={"institution_id": f"eq.{uni_id}"},
            select="id,institution_id,course_id,batch_id,section_code,session_type,component_type,sessions_per_week,duration_minutes,expected_students,required_room_type,instructor_id,lab_engineer_id",
        )
        valid_course_ids = {c["id"] for c in existing_courses}
        course_req_room = {c["id"]: c.get("required_room_type") or "lecture" for c in existing_courses}
        course_dept_by_code = {
            str(c.get("code") or "").upper(): str(c.get("department_id") or "")
            for c in existing_courses
            if c.get("code") and c.get("department_id")
        }
        valid_batch_ids = {b["id"] for b in existing_batches}
        valid_eg_ids = {eg["id"] for eg in existing_elective_groups if eg.get("id")}
        eg_name_by_id = {eg["id"]: str(eg.get("name") or eg.get("group_code") or "") for eg in existing_elective_groups if eg.get("id")}
        has_cs_eg_col = client.has_column("course_sessions", "elective_group_id")
        has_te_eg_col = client.has_column("timetable_entries", "elective_group_id")
        has_te_eg_name_col = client.has_column("timetable_entries", "elective_group_name")
        valid_instructor_ids = {i["id"] for i in existing_instructors}
        valid_classroom_ids = {r["id"] for r in existing_classrooms}
        valid_lab_ids = {l["id"] for l in existing_labs}
        valid_dept_ids = {d["id"] for d in existing_depts}
        valid_program_ids = {p["id"] for p in existing_progs}
        valid_term_ids = {t["id"] for t in existing_terms}
        existing_sessions_by_id = {s["id"]: s for s in existing_sessions}

        version_semester_id = sanitize_term_id(scope.get("primaryTermId"), valid_term_ids)

        # 2. Insert timetable_versions FIRST (always as draft for administrative review)
        client.insert(
            "timetable_versions",
            {
                "id": version_id,
                "institution_id": uni_id,
                "semester_id": version_semester_id,
                "name": version_name,
                "version_number": "1.0.0",
                "status": "draft",
                "algorithm_used": algorithm,
                "hard_violations_count": hard_violations,
                "overall_fitness_score": float(fb["totalScore"]),
                "student_satisfaction_score": float(fb["studentSatisfaction"]),
                "instructor_satisfaction_score": float(fb["instructorSatisfaction"]),
                "room_utilization_score": float(fb["roomUtilization"]),
                "fairness_score": float(fb["fairnessScore"]),
                "created_by": auth_user.get("userId"),
                "published_at": None,
                "created_at": current_iso,
            },
        )
        created_version = True

        # 3. Persist genuinely new canonical course_sessions FIRST so timetable_entries.course_session_id FK resolves cleanly.
        # Do NOT overwrite existing course_sessions assigned_* slots on draft generation; live slots update on publish/restore.
        insert_session_rows: List[Dict[str, Any]] = []
        seen_sec_ids: set[str] = set()
        for sec in inputs.get("sections") or []:
            raw_sec_id = str(sec.get("id") or "").strip()
            sec_id = strip_synthetic_session_suffix(raw_sec_id)
            if not raw_sec_id or raw_sec_id != sec_id or sec_id in seen_sec_ids:
                continue
            seen_sec_ids.add(sec_id)
            if sec_id in existing_sessions_by_id:
                continue

            c_id = str(sec.get("courseId") or sec.get("course_id") or "")
            eg_id = str(sec.get("electiveGroupId") or sec.get("elective_group_id") or "").strip()
            raw_b_id = str(sec.get("studentGroupId") or sec.get("batchId") or sec.get("batch_id") or "")
            if not eg_id and raw_b_id.startswith("eg::"):
                eg_id = raw_b_id[4:].strip()
            is_eg = bool(eg_id and eg_id in valid_eg_ids)
            b_id = None if (is_eg or raw_b_id.startswith("eg::")) else raw_b_id
            if c_id in valid_course_ids and (is_eg or (b_id and b_id in valid_batch_ids)):
                s_type_raw = str(sec.get("sessionType") or sec.get("session_type") or "Theory").strip()
                raw_comp = str(sec.get("componentType") or "").lower()
                is_ext = "extended" in s_type_raw.lower() or raw_comp == "extended_lecture"
                is_lab = (not is_ext) and (s_type_raw.lower() == "lab" or raw_comp == "lab")
                sess_type = "Extended Lecture" if is_ext else ("Lab" if is_lab else ("Tutorial" if s_type_raw.lower() == "tutorial" else "Theory"))
                comp_type = "extended_lecture" if is_ext else ("lab" if is_lab else ("tutorial" if sess_type == "Tutorial" else "lecture"))
                raw_req_room = str(sec.get("requiredRoomType") or course_req_room.get(c_id) or ("lab" if is_lab else "lecture")).lower()
                req_room = "lab" if is_lab else ("seminar" if raw_req_room == "seminar" else "lecture")
                inst_id = sec.get("instructorId") or sec.get("instructor_id")
                lab_eng_id = None if not is_lab else (sec.get("labEngineerId") or sec.get("lab_engineer_id"))
                assigned_lab_id = None if not is_lab else (sec.get("assignedLabId") or sec.get("assigned_lab_id"))
                prog_id = sec.get("programId")
                dur_min = max(30, min(300, int(sec.get("durationMinutes") or (180 if (is_lab or is_ext) else 50))))
                spw_val = max(1, min(12, int(sec.get("sessionsPerWeek") or 1)))
                exp_stu = max(1, int(sec.get("enrollment") or sec.get("expectedEnrollment") or 45))
                new_row = {
                    "id": sec_id,
                    "institution_id": uni_id,
                    "term_id": sanitize_term_id(sec.get("termId") or scope.get("primaryTermId"), valid_term_ids),
                    "program_id": prog_id if prog_id in valid_program_ids else None,
                    "course_id": c_id,
                    "instructor_id": inst_id if inst_id in valid_instructor_ids else None,
                    "lab_engineer_id": lab_eng_id if lab_eng_id in valid_instructor_ids else None,
                    "assigned_lab_id": assigned_lab_id if assigned_lab_id in valid_lab_ids else None,
                    "batch_id": b_id,
                    "shared_group_ids": sec.get("sharedGroupIds") if isinstance(sec.get("sharedGroupIds"), list) else [],
                    "section_code": str(sec.get("sectionCode") or sec.get("sectionNumber") or "A"),
                    "session_type": sess_type,
                    "component_type": comp_type,
                    "is_atomic_session": bool(sec.get("isAtomicSession", False if is_ext else is_lab)),
                    "span_slots": max(1, int(sec.get("spanSlots") or (round(dur_min / 60) if (is_lab or is_ext) else 1))),
                    "sessions_per_week": spw_val,
                    "duration_minutes": dur_min,
                    "expected_students": exp_stu,
                    "required_room_type": req_room,
                    "assignment_status": "assigned" if ((inst_id if not is_lab else lab_eng_id) in valid_instructor_ids) else "unassigned",
                    "is_locked": bool(sec.get("isLocked", False)),
                    "created_at": current_iso,
                }
                if is_eg and has_cs_eg_col:
                    new_row["elective_group_id"] = eg_id
                insert_session_rows.append(new_row)
                existing_sessions_by_id[sec_id] = new_row
        if insert_session_rows:
            client.insert("course_sessions", insert_session_rows, upsert=True, on_conflict="id")
            created_session_ids = [str(r["id"]) for r in insert_session_rows if r.get("id")]

        # 4. Insert normalized timetable_entries with canonical course_session_id FK, meeting_index, and typed room FKs
        entries = _build_timetable_entries_from_canonical(
            uni_id=uni_id,
            version_id=version_id,
            canonical_entries=pipeline_result.get("entries") or [],
            valid_session_ids=set(existing_sessions_by_id.keys()),
            valid_classroom_ids=valid_classroom_ids,
            valid_lab_ids=valid_lab_ids,
            valid_batch_ids=valid_batch_ids,
            valid_instructor_ids=valid_instructor_ids,
            valid_dept_ids=valid_dept_ids,
            course_dept_by_code=course_dept_by_code,
            valid_eg_ids=valid_eg_ids,
            include_eg_col=has_te_eg_col,
            include_eg_name_col=has_te_eg_name_col,
            eg_name_by_id=eg_name_by_id,
        )
        if not entries and (pipeline_result.get("assignments") or {}):
            entries = _build_timetable_entries(
                uni_id=uni_id,
                version_id=version_id,
                assignments=pipeline_result["assignments"],
                sections=inputs.get("sections") or [],
                courses=inputs.get("courses") or [],
                valid_session_ids=set(existing_sessions_by_id.keys()),
                valid_classroom_ids=valid_classroom_ids,
                valid_lab_ids=valid_lab_ids,
                valid_batch_ids=valid_batch_ids,
                valid_instructor_ids=valid_instructor_ids,
                valid_dept_ids=valid_dept_ids,
            )
        if entries:
            client.insert("timetable_entries", entries)

        # 5. Insert optimization_runs with canonical scope & cross-scope lock metadata
        db_run_status = "completed" if (is_feasible or not getattr(client, "has_column", lambda t, c: True)("timetable_entries", "slot_source")) else "needs_review"
        snapshot_data = (
            pipeline_result["assignments"]
            if len(entries) > 400
            else (pipeline_result.get("entries") or pipeline_result["assignments"])
        )
        client.insert(
            "optimization_runs",
            {
                "id": run_id,
                "institution_id": uni_id,
                "timetable_version_id": version_id,
                "algorithm": algorithm,
                "status": db_run_status,
                "total_sessions": int(pipeline_result.get("totalSessions") or len(inputs["sections"])),
                "placed_sessions": int(pipeline_result.get("placedSessions") or len(pipeline_result["assignments"])),
                "hard_constraint_violations": hard_violations,
                "execution_time_ms": exec_ms,
                "parameters": {
                    "runStatus": "completed" if is_feasible else "needs_review",
                    "scope": scope,
                    "crossScopeLocks": cross_lock_summary,
                    "hyperparameters": hyperparams,
                    "objectiveWeights": objective_weights,
                    "fitnessHistory": hist,
                    "summaryMetrics": fb,
                    "timeConfig": pipeline_result.get("timeConfig"),
                    "preValidation": pipeline_result.get("preValidation"),
                    "algorithmExecution": pipeline_result.get("algorithmExecution"),
                    "unplacedDiagnostics": pipeline_result.get("unplacedDiagnostics"),
                    "softPenaltyTotal": pipeline_result.get("softPenaltyTotal"),
                    "softPenaltyBreakdown": pipeline_result.get("softPenaltyBreakdown"),
                    "votingConfig": voting_config,
                    "votingTraceability": voting_traceability,
                },
                "assignments_snapshot": snapshot_data,
                "created_by": auth_user.get("userId"),
                "created_at": current_iso,
            },
        )

        # 6. Insert optimization_scores
        batch_breakdown = fb.get("batchSatisfactionByBatch") or fb.get("batchBreakdown") or {}
        least_batch = fb.get("leastSatisfiedBatchScore") or (min(batch_breakdown.values()) if batch_breakdown else float(fb["studentSatisfaction"]))
        client.insert(
            "optimization_scores",
            {
                "institution_id": uni_id,
                "optimization_run_id": run_id,
                "total_fitness_score": float(fb["totalScore"]),
                "student_satisfaction_score": float(fb["studentSatisfaction"]),
                "instructor_satisfaction_score": float(fb["instructorSatisfaction"]),
                "compactness_score": float(fb["compactnessScore"]),
                "student_gap_penalty": float(fb.get("studentGapMinutesAvg", fb.get("studentGapPenalty", 0.0))),
                "workload_balance_score": float(fb.get("workloadBalanceScore", fb.get("workloadBalance", 0.0))),
                "fairness_score": float(fb["fairnessScore"]),
                "least_satisfied_batch_score": float(least_batch),
                "room_utilization_score": float(fb["roomUtilization"]),
                "batch_satisfaction_breakdown": batch_breakdown,
                "created_at": current_iso,
            },
        )

        # 7. Persist optimization_poll_traceability rows if any voting polls influenced this run
        if voting_traceability:
            trace_cols = client.get_table_columns("optimization_poll_traceability") if hasattr(client, "get_table_columns") else None
            trace_rows = []
            for tr in voting_traceability:
                row_t: Dict[str, Any] = {
                    "id": f"opt-trace-{uuid.uuid4().hex[:10]}",
                    "institution_id": uni_id,
                    "optimization_run_id": run_id,
                    "timetable_version_id": version_id,
                    "poll_id": tr.get("pollId"),
                    "batch_id": tr.get("batchId"),
                    "poll_category": tr.get("pollCategory"),
                    "winning_option": tr.get("winningOption"),
                    "win_percentage": float(tr.get("winPercentage") or 0.0),
                    "participation_percentage": float(tr.get("participationPercentage") or 0.0),
                    "preference_strength": float(tr.get("preferenceStrength") or 0.0),
                    "normalized_weight": float(tr.get("normalizedWeight") or 0.0),
                    "low_participation_flag": bool(tr.get("isLowParticipation", False)),
                    "created_at": current_iso,
                }
                optional_t = {
                    "academic_batch_id": tr.get("academicBatchId"),
                    "selected_preference_key": tr.get("selectedPreferenceKey"),
                    "fulfillment_status": tr.get("fulfillmentStatus"),
                    "fulfillment_score": tr.get("fulfillmentScore"),
                    "hard_constraint_blocked": bool(tr.get("hardConstraintBlocked", False)),
                    "fulfillment_reason": tr.get("fulfillmentReason"),
                }
                for col_k, col_v in optional_t.items():
                    if trace_cols is None or col_k in trace_cols:
                        row_t[col_k] = col_v
                trace_rows.append(row_t)
            safe_insert_optional(client, "optimization_poll_traceability", trace_rows)

        write_audit_log(
            client,
            uni_id,
            auth_user,
            "generate",
            "scenario",
            version_id,
            f"Generated {algorithm} schedule '{version_name}' ({hard_violations} hard violations)",
        )
        _generate_and_store_validation_report(client, uni_id, version_id)
    except SupabaseQueryError as err:
        _rollback_run_artifacts()
        raise_supabase_http_error(err)
    except HTTPException:
        _rollback_run_artifacts()
        raise
    except Exception:
        _rollback_run_artifacts()
        raise

    return {
        "runId": run_id,
        "timetableVersionId": version_id,
        "status": version_status,
        "scope": scope,
        "crossScopeLocks": cross_lock_summary,
        "votingConfig": voting_config,
        "votingTraceability": voting_traceability,
        **pipeline_result,
    }


@router.post("/api/optimization/validate")
async def validate_timetable_endpoint(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    version_id = str(body.get("versionId") or "").strip() or None
    has_simulation_catalog = any(
        isinstance(body.get(k), list) and len(body.get(k) or []) > 0
        for k in ("courses", "sections", "classrooms", "studentGroups", "instructors")
    )
    is_simulation = (not version_id) and (
        bool(body.get("simulationMode")) or (isinstance(body.get("assignments"), dict) and has_simulation_catalog)
    )
    validation_mode = "simulation" if is_simulation else "persisted_version"
    client = require_supabase_client()
    if not is_simulation:
        body = enforce_department_scope_on_generation(auth_user, body, client=client, uni_id=uni_id)

    inputs = load_university_optimization_inputs(
        uni_id,
        body,
        client=client,
        allow_payload_overrides=is_simulation,
        exclude_version_id=version_id,
    )
    norm_rooms = normalize_rooms_input(inputs["rooms_raw"])
    sessions = expand_sections_to_sessions(
        courses=inputs["courses"],
        sections=inputs["sections"],
        rooms=norm_rooms,
        instructors=inputs["instructors"],
        time_config=inputs["time_config"],
    )

    candidate_assignments = body.get("assignments") or {}
    report = validate_timetable_assignments(
        candidate_assignments,
        sessions,
        norm_rooms,
        inputs["time_config"],
        instructors=inputs["instructors"],
        unavailable_instructor_slots=_coerce_slot_dict(inputs["unavailable_instructor_slots"]),
        unavailable_room_slots=_coerce_slot_dict(inputs["unavailable_room_slots"]),
        constraints_config=inputs.get("constraints_config"),
    )
    return {
        "valid": report.is_valid,
        "validationMode": validation_mode,
        "scope": inputs.get("scope"),
        "validationReport": report.to_dict(),
    }


@router.post("/api/optimization/compare")
async def compare_optimization(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))
    has_simulation_catalog = any(
        isinstance(body.get(k), list) and len(body.get(k) or []) > 0
        for k in ("courses", "sections", "classrooms", "studentGroups", "instructors")
    )
    is_simulation = bool(body.get("simulationMode")) or has_simulation_catalog
    client = require_supabase_client()
    if not is_simulation:
        require_scheduling_ready_institution(client, uni_id)
    body = enforce_department_scope_on_generation(auth_user, body, client=client, uni_id=uni_id)
    inputs = load_university_optimization_inputs(
        uni_id,
        body,
        client=client,
        allow_payload_overrides=is_simulation,
    )

    comparison = compare_optimization_algorithms(
        sections=inputs["sections"],
        courses=inputs["courses"],
        rooms_raw=inputs["rooms_raw"],
        student_groups=inputs["student_groups"],
        time_config=inputs["time_config"],
        weights=inputs["weights"],
        instructors=inputs["instructors"],
        student_preferences=inputs["student_preferences"],
        instructor_preferences=inputs["instructor_preferences"],
        unavailable_instructor_slots=inputs["unavailable_instructor_slots"],
        unavailable_room_slots=inputs["unavailable_room_slots"],
        seed=int(body.get("seed") or 42),
        constraints_config=inputs.get("constraints_config"),
        hyperparameters=body.get("hyperparameters"),
    )
    comparison["evaluationMode"] = "simulation" if is_simulation else "authoritative"
    comparison["scope"] = inputs.get("scope")
    return comparison


@router.get("/api/optimization/runs")
def list_optimization_runs(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        runs = client.select(
            "optimization_runs",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=25,
        )
        scores = client.select(
            "optimization_scores",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=100,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    enriched_runs = []
    for r in runs:
        params = r.get("parameters") if isinstance(r.get("parameters"), dict) else {}
        hist = params.get("fitnessHistory") or []
        summary = params.get("summaryMetrics") or {}
        enriched_runs.append(
            {
                **r,
                "university_id": r["institution_id"],
                "algorithm_pipeline": r["algorithm"],
                "hyperparameters": params.get("hyperparameters") or {},
                "objective_weights": params.get("objectiveWeights") or {},
                "convergence_history": hist,
                "summary_metrics": summary,
                "dsatur_initial_fitness": hist[0] if hist else summary.get("totalScore"),
                "ga_best_fitness": hist[-1] if hist else summary.get("totalScore"),
                "sa_final_fitness": summary.get("totalScore"),
            }
        )

    return {"runs": enriched_runs, "scores": scores}
