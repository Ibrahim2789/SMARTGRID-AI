"""Adaptive Tabu Search rescheduling disruption & proposal endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

import json
import re
import uuid
from typing import Any, Dict, List, Optional, Set, Tuple

from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    ADMIN_ROLES,
    CATALOG_MANAGER_ROLES,
    FACULTY_ROLES,
    assert_institution_access,
    get_query_param,
    load_university_optimization_inputs,
    normalize_generation_scope,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    safe_select_optional,
    scoped_uni_id,
    write_audit_log,
)
from app.optimization.rescheduler import generate_rescheduling_proposal
from app.routers.optimization import _build_timetable_entries
from app.routers.timetables import (
    _archive_overlapping_published_versions,
    _generate_and_store_validation_report,
    _sync_sections_from_version_entries,
    find_cross_scope_published_conflicts,
    load_version_generation_scope,
    scopes_overlap,
)
from app.services.notifications import (
    create_targeted_notifications,
    resolve_admin_user_ids,
    resolve_instructor_user_ids,
    resolve_student_user_ids_for_batches,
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

_META_PATTERN = re.compile(r"\n?<!--SG_META:(\{.*?\})-->$", re.DOTALL)


def _encode_disruption_description(human_desc: str, meta: Dict[str, Any]) -> str:
    clean_meta = {k: v for k, v in (meta or {}).items() if v is not None and v != ""}
    base = _decode_disruption_description(human_desc)[0].strip()
    if not clean_meta:
        return base
    return f"{base}\n<!--SG_META:{json.dumps(clean_meta, separators=(',', ':'))}-->"


def _decode_disruption_description(raw_desc: Optional[str]) -> Tuple[str, Dict[str, Any]]:
    text = str(raw_desc or "")
    match = _META_PATTERN.search(text)
    if not match:
        return text.strip(), {}
    clean_text = _META_PATTERN.sub("", text).strip()
    try:
        parsed = json.loads(match.group(1))
        return clean_text, parsed if isinstance(parsed, dict) else {}
    except Exception:
        return clean_text, {}


def _enrich_disruption_row(row: Dict[str, Any]) -> Dict[str, Any]:
    clean_desc, meta = _decode_disruption_description(row.get("description"))
    return {
        **row,
        "description": clean_desc,
        "title": meta.get("title") or row.get("disruption_type"),
        "termId": meta.get("termId"),
        "departmentId": meta.get("departmentId"),
        "batchId": meta.get("batchId"),
        "sectionCode": meta.get("sectionCode"),
        "affectedSessionId": meta.get("affectedSessionId"),
        "affectedDate": meta.get("affectedDate"),
        "resourceLabel": meta.get("resourceLabel"),
        "timetableVersionId": meta.get("timetableVersionId"),
        "dismissedReason": meta.get("dismissedReason"),
        "reviewedBy": meta.get("reviewedBy"),
        "reviewedAt": meta.get("reviewedAt"),
        "affectedPublishedSessionsCount": meta.get("affectedPublishedSessionsCount"),
    }


def _entries_rows_to_canonical(entries_rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    canonical: List[Dict[str, Any]] = []
    for e in entries_rows:
        sec_id = str(e.get("course_session_id") or "").strip()
        m_idx = int(e.get("meeting_index")) if e.get("meeting_index") is not None else 0
        m_code = str(e.get("meeting_code") or "").strip() or (f"{sec_id}__m{m_idx}" if sec_id else str(e.get("id") or ""))
        canonical.append(
            {
                "id": e.get("id"),
                "sessionId": m_code,
                "sectionId": sec_id,
                "meetingIndex": m_idx,
                "meetingCode": m_code,
                "courseCode": e.get("course_code"),
                "courseTitle": e.get("course_title"),
                "batchId": e.get("batch_id"),
                "sectionCode": e.get("section_code"),
                "instructorId": e.get("instructor_id"),
                "labEngineerId": e.get("lab_engineer_id"),
                "roomId": e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id"),
                "day": e.get("day_of_week"),
                "startTime": e.get("start_time"),
                "endTime": e.get("end_time"),
                "durationMinutes": e.get("duration_minutes"),
                "sessionType": e.get("session_type"),
                "componentType": e.get("component_type"),
                "departmentId": e.get("department_id"),
                "isLocked": bool(e.get("is_locked", False)),
            }
        )
    return canonical


def _load_baseline_timetable_for_rescheduling(
    client: Any,
    uni_id: str,
    requested_version_id: Optional[str],
    scope_body: Dict[str, Any],
) -> Tuple[Dict[str, Any], Dict[str, Any], List[Dict[str, Any]]]:
    """Resolves authoritative published (or explicitly targeted) timetable version and its DB entries."""
    base_ver: Optional[Dict[str, Any]] = None
    if requested_version_id:
        base_ver = client.select_one(
            "timetable_versions",
            filters={"id": f"eq.{requested_version_id}", "institution_id": f"eq.{uni_id}"},
        )
        if not base_ver:
            raise HTTPException(
                status_code=404,
                detail={"error": f"Baseline timetable version '{requested_version_id}' not found in institution {uni_id}."},
            )
    else:
        published_versions = client.select(
            "timetable_versions",
            filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
            order="published_at.desc,created_at.desc",
        )
        req_term = str(
            (scope_body.get("scope") or {}).get("primaryTermId")
            or scope_body.get("termId")
            or ""
        ).strip()
        req_dept = str(
            (scope_body.get("scope") or {}).get("departmentId")
            or scope_body.get("departmentId")
            or ""
        ).strip()

        for v in published_versions:
            v_scope, _ = load_version_generation_scope(client, uni_id, v)
            if req_term and v.get("semester_id") and str(v["semester_id"]) != req_term:
                continue
            if req_dept and v_scope.get("mode") == "department_wise" and str(v_scope.get("departmentId") or "") != req_dept:
                continue
            base_ver = v
            break
        if not base_ver and published_versions:
            base_ver = published_versions[0]

    if not base_ver:
        raise HTTPException(
            status_code=422,
            detail={
                "error": (
                    "No active published timetable exists for this university/term scope. "
                    "Generate and publish a timetable before running adaptive rescheduling."
                )
            },
        )

    inferred_scope, _ = load_version_generation_scope(client, uni_id, base_ver)
    entries_rows = client.select(
        "timetable_entries",
        filters={"timetable_version_id": f"eq.{base_ver['id']}"},
        order="day_of_week.asc,start_time.asc",
    )
    if entries_rows:
        return base_ver, inferred_scope, _entries_rows_to_canonical(entries_rows)

    latest_run = client.select_one(
        "optimization_runs",
        filters={"timetable_version_id": f"eq.{base_ver['id']}", "institution_id": f"eq.{uni_id}"},
        select="assignments_snapshot",
        order="created_at.desc",
    )
    snap = latest_run.get("assignments_snapshot") if latest_run else None
    if isinstance(snap, (dict, list)) and snap:
        return base_ver, inferred_scope, snap

    raise HTTPException(
        status_code=422,
        detail={
            "error": f"Baseline timetable version '{base_ver.get('name')}' contains no scheduled entries to reschedule."
        },
    )


def _count_affected_published_entries(
    canonical_entries: List[Dict[str, Any]],
    disruption_type: str,
    affected_resource_id: str,
    affected_days: List[str],
    affected_start_times: List[str],
    affected_session_id: Optional[str] = None,
) -> int:
    day_set = {str(d).strip()[:3].capitalize() for d in affected_days if str(d).strip()}
    time_set = {str(t).strip()[:5] for t in affected_start_times if str(t).strip()}
    target_sid = str(affected_session_id or "").strip()
    count = 0
    for ent in canonical_entries:
        e_day = str(ent.get("day") or "")[:3].capitalize()
        e_time = str(ent.get("startTime") or "")[:5]
        e_sec = str(ent.get("sectionId") or "")
        e_sid = str(ent.get("sessionId") or "")
        e_room = str(ent.get("roomId") or "")
        e_staff = {str(x) for x in (ent.get("instructorId"), ent.get("labEngineerId")) if x}
        day_ok = (not day_set) or (e_day in day_set)
        time_ok = (not time_set) or (e_time in time_set)

        if target_sid and target_sid in (e_sid, e_sec):
            count += 1
            continue
        if disruption_type in ("instructor_unavailable", "lab_engineer_unavailable"):
            if affected_resource_id in e_staff and day_ok and time_ok:
                count += 1
        elif disruption_type in ("room_unavailable", "lab_unavailable", "capacity_or_equipment_changed"):
            if affected_resource_id and e_room == affected_resource_id and day_ok and time_ok:
                count += 1
        elif disruption_type in ("forced_course_move", "admin_slot_adjustment"):
            if (not affected_resource_id or affected_resource_id in (e_sec, e_sid, str(ent.get("courseCode") or ""))) and day_ok and time_ok:
                count += 1
        elif disruption_type == "operating_hours_changed":
            if day_ok and time_ok:
                count += 1
    return count


def _resolve_caller_ownership(
    client: Any,
    uni_id: str,
    auth_user: Dict[str, Any],
    disruption_type: str,
    affected_resource_id: str,
    batch_id: Optional[str],
    affected_session_id: Optional[str],
    inputs: Dict[str, Any],
) -> None:
    role = str(auth_user.get("role") or "").lower()
    if role in {r.lower() for r in CATALOG_MANAGER_ROLES}:
        return

    user_id = str(auth_user.get("userId") or "")
    user_email = str(auth_user.get("email") or "").strip().lower()

    if role in {r.lower() for r in FACULTY_ROLES}:
        if disruption_type not in ("instructor_unavailable", "lab_engineer_unavailable"):
            raise HTTPException(
                status_code=403,
                detail={"error": "Faculty and lab engineers may only report personal unavailability disruptions."},
            )
        own_inst_ids = {
            str(i.get("id"))
            for i in (inputs.get("instructors") or [])
            if (i.get("userId") and str(i.get("userId")) == user_id)
            or (i.get("user_id") and str(i.get("user_id")) == user_id)
            or (user_email and str(i.get("email") or "").strip().lower() == user_email)
        }
        if not own_inst_ids or affected_resource_id not in own_inst_ids:
            raise HTTPException(
                status_code=403,
                detail={"error": "Faculty members can only report unavailability for their own teaching profile."},
            )
        return

    if role == "br":
        user_row = client.select_one("users", filters={"id": f"eq.{user_id}"}, select="batch_id") or {}
        br_rows = safe_select_optional(
            client,
            "br_assignments",
            filters={"user_id": f"eq.{user_id}", "is_active": "eq.true"},
            select="batch_id",
        )
        own_batches = {
            str(b)
            for b in ([user_row.get("batch_id")] + [r.get("batch_id") for r in br_rows])
            if b
        }
        if disruption_type in ("operating_hours_changed", "room_unavailable", "lab_unavailable"):
            raise HTTPException(
                status_code=403,
                detail={"error": "Batch Representatives can only report batch-level course or session disruptions."},
            )
        target_batches: Set[str] = set()
        if batch_id:
            target_batches.add(str(batch_id))
        if affected_session_id or affected_resource_id:
            for s in inputs.get("sections") or []:
                if str(s.get("id")) in (affected_session_id, affected_resource_id) or str(s.get("courseId")) == affected_resource_id:
                    sg = str(s.get("studentGroupId") or s.get("batchId") or "")
                    if sg:
                        target_batches.add(sg)
        if not own_batches or (target_batches and not (target_batches & own_batches)) or (not target_batches and not batch_id):
            raise HTTPException(
                status_code=403,
                detail={"error": "Batch Representatives can only report disruptions affecting their own assigned batch."},
            )


def _check_duplicate_active_disruption(
    client: Any,
    uni_id: str,
    disruption_type: str,
    affected_resource_id: str,
    affected_days: List[str],
    affected_start_times: List[str],
    term_id: Optional[str],
) -> None:
    active_rows = client.select(
        "disruptions",
        filters={"institution_id": f"eq.{uni_id}"},
        order="created_at.desc",
        limit=100,
    )
    req_days = {str(d).strip()[:3].capitalize() for d in affected_days if str(d).strip()}
    req_times = {str(t).strip()[:5] for t in affected_start_times if str(t).strip()}

    for row in active_rows:
        if str(row.get("status") or "").lower() not in ("open", "proposal_generated"):
            continue
        if str(row.get("disruption_type") or "") != disruption_type:
            continue
        if str(row.get("affected_resource_id") or "") != str(affected_resource_id or ""):
            continue
        _, meta = _decode_disruption_description(row.get("description"))
        row_term = str(meta.get("termId") or "").strip()
        if term_id and row_term and row_term != term_id:
            continue
        row_days = {str(d).strip()[:3].capitalize() for d in (row.get("affected_days") or []) if str(d).strip()}
        row_times = {str(t).strip()[:5] for t in (row.get("affected_start_times") or []) if str(t).strip()}
        days_overlap = (not req_days) or (not row_days) or bool(req_days & row_days)
        times_overlap = (not req_times) or (not row_times) or bool(req_times & row_times)
        if days_overlap and times_overlap:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": (
                        f"An active disruption ({row['id']}) already exists for this resource on overlapping days/slots. "
                        "Dismiss or resolve the existing disruption first."
                    ),
                    "duplicateDisruptionId": row["id"],
                },
            )


def _resolve_resource_label(
    disruption_type: str,
    affected_resource_id: str,
    inputs: Dict[str, Any],
) -> str:
    if not affected_resource_id:
        return "University Schedule Policy"
    if disruption_type in ("instructor_unavailable", "lab_engineer_unavailable"):
        for i in inputs.get("instructors") or []:
            if str(i.get("id")) == affected_resource_id:
                return str(i.get("name") or affected_resource_id)
    if disruption_type in ("room_unavailable", "lab_unavailable", "capacity_or_equipment_changed"):
        for r in inputs.get("rooms_raw") or []:
            if str(r.get("id") or r.get("code")) == affected_resource_id:
                code = str(r.get("code") or "")
                name = str(r.get("name") or "")
                return f"{code} · {name}".strip(" ·") or affected_resource_id
    for c in inputs.get("courses") or []:
        if str(c.get("id")) == affected_resource_id or str(c.get("code")) == affected_resource_id:
            return f"{c.get('code')} · {c.get('title') or ''}".strip(" ·")
    for s in inputs.get("sections") or []:
        if str(s.get("id")) == affected_resource_id:
            return f"{s.get('courseCode') or s.get('courseId')} (Sec {s.get('sectionCode') or 'A'})"
    return affected_resource_id


def _is_proposal_stale(
    client: Any,
    uni_id: str,
    prop: Dict[str, Any],
) -> Tuple[bool, Optional[str]]:
    base_ver_id = str(prop.get("base_timetable_version_id") or "").strip()
    prop_created = str(prop.get("created_at") or "")
    published_versions = client.select(
        "timetable_versions",
        filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
        order="published_at.desc,created_at.desc",
    )
    if not base_ver_id:
        if published_versions and prop_created:
            for pv in published_versions:
                pv_ts = str(pv.get("published_at") or pv.get("created_at") or "")
                if pv_ts and pv_ts > prop_created:
                    return True, f"A newer timetable ('{pv.get('name')}') was published after this proposal was generated."
        return False, None

    base_ver = client.select_one("timetable_versions", filters={"id": f"eq.{base_ver_id}"})
    if not base_ver:
        return True, "The baseline timetable version for this proposal no longer exists."
    if str(base_ver.get("status") or "").lower() != "published":
        return True, f"Baseline timetable '{base_ver.get('name')}' is no longer the active published timetable (status: {base_ver.get('status')})."

    base_scope, _ = load_version_generation_scope(client, uni_id, base_ver)
    for pv in published_versions:
        if pv["id"] == base_ver_id:
            continue
        pv_scope, _ = load_version_generation_scope(client, uni_id, pv)
        if scopes_overlap(base_scope, pv_scope):
            pv_ts = str(pv.get("published_at") or pv.get("created_at") or "")
            if pv_ts and prop_created and pv_ts > prop_created:
                return True, f"Overlapping timetable '{pv.get('name')}' was published after this proposal was created."
    return False, None


@router.post("/api/rescheduling/disruptions")
async def report_disruption_and_reschedule(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(
        request,
        allowed_roles=[*CATALOG_MANAGER_ROLES, *FACULTY_ROLES, "br"],
    )
    body = await parse_json_body(request)
    uni_id = scoped_uni_id(auth_user, str(body.get("universityId") or ""))

    raw_type = str(body.get("type") or body.get("disruptionType") or "instructor_unavailable").strip()
    disruption_type = raw_type if raw_type in ALLOWED_DISRUPTION_TYPES else "admin_slot_adjustment"
    title = str(body.get("title") or f"Disruption: {disruption_type.replace('_', ' ').title()}").strip()
    raw_desc = str(
        body.get("description") or body.get("reason") or "Schedule disruption reported for operational review."
    ).strip()
    human_description = f"{title}: {raw_desc}" if title and title not in raw_desc else raw_desc

    report_only = bool(body.get("reportOnly", False))
    role_lower = str(auth_user.get("role") or "").lower()
    if role_lower not in {r.lower() for r in CATALOG_MANAGER_ROLES} and "reportOnly" not in body:
        # Non-managers log disruptions as 'open' for admin review unless explicitly requesting repair preview
        report_only = True

    client = require_supabase_client()
    timetable_version_id = str(body.get("timetableVersionId") or "").strip() or None
    term_id = str(body.get("termId") or "").strip() or None
    department_id = str(body.get("departmentId") or "").strip() or None
    batch_id = str(body.get("batchId") or "").strip() or None
    section_code = str(body.get("sectionCode") or "").strip() or None
    affected_session_id = str(body.get("affectedSessionId") or body.get("sessionId") or "").strip() or None
    affected_date = str(body.get("affectedDate") or "").strip() or None
    preserve_rooms = bool(body.get("preserveRooms", False))

    scope_body = dict(body)
    if not scope_body.get("scope") and (term_id or department_id or batch_id):
        scope_body["scope"] = {
            "mode": "department_wise" if department_id else ("custom_cohorts" if batch_id else "whole_university"),
            **({"primaryTermId": term_id, "termIds": [term_id]} if term_id else {}),
            **({"departmentId": department_id} if department_id else {}),
            **({"batchIds": [batch_id]} if batch_id else {}),
        }

    affected_resource_id = str(
        body.get("affectedResourceId")
        or body.get("instructorId")
        or body.get("roomId")
        or body.get("courseId")
        or affected_session_id
        or ""
    ).strip()

    try:
        inputs = load_university_optimization_inputs(
            uni_id,
            scope_body,
            client=client,
            allow_payload_overrides=False,
            exclude_version_id=timetable_version_id,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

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

    _resolve_caller_ownership(
        client,
        uni_id,
        auth_user,
        disruption_type,
        affected_resource_id,
        batch_id,
        affected_session_id,
        inputs,
    )

    raw_days = body.get("affectedDays")
    if not raw_days:
        raw_days = [body["day"]] if body.get("day") else list(inputs["time_config"].working_days[:1] or ["Mon"])
    affected_days = [str(d).strip()[:3].capitalize() for d in raw_days if str(d).strip()]

    raw_times = body.get("affectedStartTimes") or body.get("slots")
    if not raw_times:
        raw_times = list(inputs["time_config"].generate_daily_lecture_slots())
    affected_start_times = [str(s).strip() for s in raw_times if str(s).strip()]

    try:
        _check_duplicate_active_disruption(
            client,
            uni_id,
            disruption_type,
            affected_resource_id,
            affected_days,
            affected_start_times,
            term_id,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    resource_label = _resolve_resource_label(disruption_type, affected_resource_id, inputs)
    disruption_id = f"disr-{uuid.uuid4().hex[:8]}"
    current_iso = now_iso()

    # Always resolve authoritative published baseline unless caller is ONLY reporting without baseline yet
    base_ver: Optional[Dict[str, Any]] = None
    inferred_scope: Dict[str, Any] = {}
    current_assignments: Any = None
    affected_published_count = 0

    try:
        base_ver, inferred_scope, current_assignments = _load_baseline_timetable_for_rescheduling(
            client,
            uni_id,
            timetable_version_id,
            scope_body,
        )
        timetable_version_id = base_ver["id"]
        if isinstance(current_assignments, list):
            affected_published_count = _count_affected_published_entries(
                current_assignments,
                disruption_type,
                affected_resource_id,
                affected_days,
                affected_start_times,
                affected_session_id,
            )
        if not scope_body.get("scope"):
            scope_body["scope"] = inferred_scope
            inputs = load_university_optimization_inputs(
                uni_id,
                scope_body,
                client=client,
                allow_payload_overrides=False,
                exclude_version_id=timetable_version_id,
            )
    except HTTPException as base_err:
        if not report_only:
            raise base_err
        # Allow pure disruption logging even before a timetable is published

    disr_meta = {
        "title": title,
        "termId": term_id or (base_ver.get("semester_id") if base_ver else None),
        "departmentId": department_id,
        "batchId": batch_id,
        "sectionCode": section_code,
        "affectedSessionId": affected_session_id,
        "affectedDate": affected_date,
        "resourceLabel": resource_label,
        "timetableVersionId": timetable_version_id,
        "affectedPublishedSessionsCount": affected_published_count,
    }
    encoded_desc = _encode_disruption_description(human_description, disr_meta)

    if report_only:
        try:
            client.insert(
                "disruptions",
                {
                    "id": disruption_id,
                    "institution_id": uni_id,
                    "disruption_type": disruption_type,
                    "affected_resource_id": affected_resource_id,
                    "affected_days": [str(d) for d in affected_days],
                    "affected_start_times": [str(s) for s in affected_start_times],
                    "description": encoded_desc,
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
                "disruption",
                disruption_id,
                f"Logged schedule disruption ({disruption_type}) for {resource_label}",
            )
            if affected_published_count > 0 or base_ver:
                admin_ids = resolve_admin_user_ids(client, uni_id)
                targets = [(uid, None) for uid in admin_ids] or [(None, "admin")]
                create_targeted_notifications(
                    client,
                    uni_id,
                    targets,
                    title=f"Disruption Reported: {resource_label}",
                    message=(
                        f"{auth_user.get('name') or 'User'} reported {disruption_type.replace('_', ' ')} "
                        f"on {', '.join(affected_days)} affecting {affected_published_count} published session(s)."
                    ),
                    notification_type="disruption_alert",
                    created_at=current_iso,
                    exclude_user_id=auth_user.get("userId"),
                )
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)

        return {
            "disruptionId": disruption_id,
            "proposalId": None,
            "status": "open",
            "timetableVersionId": timetable_version_id,
            "affectedPublishedSessionsCount": affected_published_count,
            "resourceLabel": resource_label,
            "message": "Disruption reported and queued for administrator review.",
        }

    hp = body.get("hyperparameters") if isinstance(body.get("hyperparameters"), dict) else {}
    proposal_result = generate_rescheduling_proposal(
        disruption_type=disruption_type,
        affected_resource_id=affected_resource_id,
        affected_days=affected_days,
        affected_start_times=affected_start_times,
        reason=human_description,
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
        student_preferences=inputs.get("student_preferences"),
        instructor_preferences=inputs.get("instructor_preferences"),
        affected_session_id=affected_session_id,
        preserve_rooms=preserve_rooms,
    )

    proposal_id = f"prop-{uuid.uuid4().hex[:8]}"
    try:
        client.insert(
            "disruptions",
            {
                "id": disruption_id,
                "institution_id": uni_id,
                "disruption_type": disruption_type,
                "affected_resource_id": affected_resource_id,
                "affected_days": [str(d) for d in affected_days],
                "affected_start_times": [str(s) for s in affected_start_times],
                "description": encoded_desc,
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
                "changes_detail": proposal_result.get("comparisonRows") or proposal_result["changes"],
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
                "actor_name": auth_user.get("name") or "Administrator",
                "notes": human_description,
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
            f"Reported disruption ({disruption_type}) on {resource_label} and generated Tabu Search proposal {proposal_id}",
        )
        if int(proposal_result.get("affectedSessionsCount") or 0) > 0:
            admin_ids = resolve_admin_user_ids(client, uni_id)
            targets = [(uid, None) for uid in admin_ids] or [(None, "admin")]
            create_targeted_notifications(
                client,
                uni_id,
                targets,
                title=f"Disruption Repair Ready: {resource_label}",
                message=(
                    f"Tabu Search generated proposal {proposal_id} affecting {proposal_result['affectedSessionsCount']} session(s) "
                    f"({proposal_result['changedSessionsCount']} change(s), {proposal_result['stabilityPercentage']}% stability)."
                ),
                notification_type="disruption_alert",
                created_at=current_iso,
                exclude_user_id=auth_user.get("userId"),
            )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "disruptionId": disruption_id,
        "proposalId": proposal_id,
        "timetableVersionId": timetable_version_id,
        "status": "pending_approval",
        "resourceLabel": resource_label,
        **proposal_result,
    }


@router.post("/api/rescheduling/disruptions/{disruptionId}/reschedule")
async def generate_proposal_for_disruption(disruptionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    client = require_supabase_client()
    current_iso = now_iso()

    try:
        disr = client.select_one("disruptions", filters={"id": f"eq.{disruptionId}"})
        if not disr:
            raise HTTPException(status_code=404, detail={"error": "Disruption not found."})
        assert_institution_access(auth_user, disr.get("institution_id"))
        uni_id = str(disr["institution_id"])
        status_lower = str(disr.get("status") or "").lower()
        if status_lower in ("resolved", "dismissed"):
            raise HTTPException(
                status_code=409,
                detail={"error": f"Cannot generate proposal for disruption '{disruptionId}' because its status is '{status_lower}'."},
            )

        clean_desc, meta = _decode_disruption_description(disr.get("description"))
        req_ver_id = str(body.get("timetableVersionId") or meta.get("timetableVersionId") or "").strip() or None
        scope_body: Dict[str, Any] = dict(body)
        if not scope_body.get("scope") and (meta.get("termId") or meta.get("departmentId") or meta.get("batchId")):
            scope_body["scope"] = {
                "mode": "department_wise" if meta.get("departmentId") else ("custom_cohorts" if meta.get("batchId") else "whole_university"),
                **({"primaryTermId": meta["termId"], "termIds": [meta["termId"]]} if meta.get("termId") else {}),
                **({"departmentId": meta["departmentId"]} if meta.get("departmentId") else {}),
                **({"batchIds": [meta["batchId"]]} if meta.get("batchId") else {}),
            }

        base_ver, inferred_scope, current_assignments = _load_baseline_timetable_for_rescheduling(
            client,
            uni_id,
            req_ver_id,
            scope_body,
        )
        scope_body["scope"] = scope_body.get("scope") or inferred_scope
        inputs = load_university_optimization_inputs(
            uni_id,
            scope_body,
            client=client,
            allow_payload_overrides=False,
            exclude_version_id=base_ver["id"],
        )

        hp = body.get("hyperparameters") if isinstance(body.get("hyperparameters"), dict) else {}
        proposal_result = generate_rescheduling_proposal(
            disruption_type=str(disr.get("disruption_type") or "admin_slot_adjustment"),
            affected_resource_id=str(disr.get("affected_resource_id") or ""),
            affected_days=list(disr.get("affected_days") or []),
            affected_start_times=list(disr.get("affected_start_times") or []),
            reason=clean_desc,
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
            student_preferences=inputs.get("student_preferences"),
            instructor_preferences=inputs.get("instructor_preferences"),
            affected_session_id=str(body.get("affectedSessionId") or meta.get("affectedSessionId") or "").strip() or None,
            preserve_rooms=bool(body.get("preserveRooms", False)),
        )

        # Supersede earlier pending proposals for this disruption cleanly
        existing_props = client.select(
            "rescheduling_proposals",
            filters={"disruption_id": f"eq.{disruptionId}", "status": "eq.pending_approval"},
            select="id",
        )
        for old_p in existing_props:
            client.update(
                "rescheduling_proposals",
                {"id": f"eq.{old_p['id']}"},
                {
                    "status": "rejected",
                    "reviewed_by": auth_user.get("userId"),
                    "review_notes": "Superseded by regenerated Tabu Search proposal.",
                    "updated_at": current_iso,
                },
            )
            client.insert(
                "rescheduling_history",
                {
                    "institution_id": uni_id,
                    "proposal_id": old_p["id"],
                    "action": "rejected",
                    "actor_user_id": auth_user.get("userId"),
                    "actor_name": auth_user.get("name") or "Administrator",
                    "notes": "Superseded by newly regenerated proposal.",
                    "created_at": current_iso,
                },
            )

        proposal_id = f"prop-{uuid.uuid4().hex[:8]}"
        client.insert(
            "rescheduling_proposals",
            {
                "id": proposal_id,
                "institution_id": uni_id,
                "disruption_id": disruptionId,
                "base_timetable_version_id": base_ver["id"],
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
                "changes_detail": proposal_result.get("comparisonRows") or proposal_result["changes"],
                "original_assignments": current_assignments,
                "proposed_assignments": proposal_result["proposedAssignments"],
                "created_at": current_iso,
                "updated_at": current_iso,
            },
        )
        client.update(
            "disruptions",
            {"id": f"eq.{disruptionId}"},
            {"status": "proposal_generated", "updated_at": current_iso},
        )
        client.insert(
            "rescheduling_history",
            {
                "institution_id": uni_id,
                "proposal_id": proposal_id,
                "action": "created",
                "actor_user_id": auth_user.get("userId"),
                "actor_name": auth_user.get("name") or "Administrator",
                "notes": f"Generated repair proposal from baseline version {base_ver['id']}",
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
        "timetableVersionId": base_ver["id"],
        "status": "pending_approval",
        **proposal_result,
    }


@router.patch("/api/rescheduling/disruptions/{disruptionId}/dismiss")
async def dismiss_disruption(disruptionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)
    reason_note = str(body.get("reason") or body.get("reviewNotes") or "Dismissed by administrator.").strip()
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        disr = client.select_one("disruptions", filters={"id": f"eq.{disruptionId}"})
        if not disr:
            raise HTTPException(status_code=404, detail={"error": "Disruption not found."})
        assert_institution_access(auth_user, disr.get("institution_id"))
        uni_id = str(disr["institution_id"])
        if str(disr.get("status") or "").lower() == "resolved":
            raise HTTPException(status_code=409, detail={"error": "Resolved disruptions cannot be dismissed."})

        clean_desc, meta = _decode_disruption_description(disr.get("description"))
        meta.update(
            {
                "dismissedReason": reason_note,
                "reviewedBy": auth_user.get("name") or auth_user.get("userId"),
                "reviewedAt": current_iso,
            }
        )
        client.update(
            "disruptions",
            {"id": f"eq.{disruptionId}"},
            {
                "status": "dismissed",
                "description": _encode_disruption_description(clean_desc, meta),
                "updated_at": current_iso,
            },
        )

        # Close out any pending_approval proposals belonging to this dismissed disruption
        pending_props = client.select(
            "rescheduling_proposals",
            filters={"disruption_id": f"eq.{disruptionId}", "status": "eq.pending_approval"},
            select="id",
        )
        for p in pending_props:
            client.update(
                "rescheduling_proposals",
                {"id": f"eq.{p['id']}"},
                {
                    "status": "rejected",
                    "reviewed_by": auth_user.get("userId"),
                    "review_notes": f"Closed when disruption was dismissed: {reason_note}",
                    "updated_at": current_iso,
                },
            )
            client.insert(
                "rescheduling_history",
                {
                    "institution_id": uni_id,
                    "proposal_id": p["id"],
                    "action": "rejected",
                    "actor_user_id": auth_user.get("userId"),
                    "actor_name": auth_user.get("name") or "Administrator",
                    "notes": f"Disruption dismissed: {reason_note}",
                    "created_at": current_iso,
                },
            )

        write_audit_log(
            client,
            uni_id,
            auth_user,
            "dismiss",
            "disruption",
            disruptionId,
            f"Dismissed disruption {disruptionId}: {reason_note}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Disruption dismissed.", "disruptionId": disruptionId, "status": "dismissed"}


@router.get("/api/rescheduling/disruptions")
def list_disruptions(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    term_id = get_query_param(request, "termId", "").strip()
    dept_id = get_query_param(request, "departmentId", "").strip()
    status_filter = get_query_param(request, "status", "").strip().lower()
    client = require_supabase_client()
    try:
        raw_rows = client.select(
            "disruptions",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=100,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    enriched = [_enrich_disruption_row(r) for r in raw_rows]
    if term_id:
        enriched = [r for r in enriched if not r.get("termId") or r.get("termId") == term_id]
    if dept_id and dept_id != "all":
        enriched = [r for r in enriched if not r.get("departmentId") or r.get("departmentId") == dept_id]
    if status_filter and status_filter != "all":
        enriched = [r for r in enriched if str(r.get("status") or "").lower() == status_filter]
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
            limit=60,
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
        proposals = client.select(
            "rescheduling_proposals",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=40,
        )
        disruptions = client.select(
            "disruptions",
            filters={"institution_id": f"eq.{uni_id}"},
        )
        versions = client.select(
            "timetable_versions",
            filters={"institution_id": f"eq.{uni_id}"},
            select="id,name,status,published_at,created_at,semester_id",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    disr_by_id = {d["id"]: _enrich_disruption_row(d) for d in disruptions}
    ver_by_id = {v["id"]: v for v in versions}
    latest_published_ts = max(
        (str(v.get("published_at") or v.get("created_at") or "") for v in versions if str(v.get("status") or "").lower() == "published"),
        default="",
    )

    enriched = []
    for p in proposals:
        d = disr_by_id.get(p.get("disruption_id") or "", {})
        base_v = ver_by_id.get(p.get("base_timetable_version_id") or "")
        is_stale = False
        stale_reason = None
        if str(p.get("status") or "") == "pending_approval":
            if p.get("base_timetable_version_id") and (not base_v or str(base_v.get("status") or "").lower() != "published"):
                is_stale = True
                stale_reason = "Baseline timetable version is no longer published."
            elif latest_published_ts and str(p.get("created_at") or "") < latest_published_ts:
                is_stale = True
                stale_reason = "A newer timetable has been published since this proposal was generated."

        raw_detail = p.get("changes_detail") or []
        comparison_rows = raw_detail if isinstance(raw_detail, list) else []
        changed_only = [
            c for c in comparison_rows
            if isinstance(c, dict) and c.get("changeType") not in ("unchanged",)
        ]
        blocking = [
            str(c.get("reason") or "")
            for c in comparison_rows
            if isinstance(c, dict) and c.get("changeType") in ("unplaced", "invalid") and c.get("reason")
        ]
        remaining_hard = int(p.get("remaining_hard_violations") or 0)
        unplaced_cnt = sum(1 for c in comparison_rows if isinstance(c, dict) and c.get("changeType") == "unplaced")
        feasible = remaining_hard == 0 and unplaced_cnt == 0

        enriched.append(
            {
                **p,
                "university_id": p["institution_id"],
                "disruption_event_id": p.get("disruption_id"),
                "timetable_version_id": p.get("base_timetable_version_id"),
                "base_version_name": base_v.get("name") if base_v else None,
                "disruption_type": d.get("disruption_type"),
                "disruption_title": d.get("title") or d.get("disruption_type"),
                "disruption_description": d.get("description"),
                "resource_label": d.get("resourceLabel"),
                "stability_score": p.get("stability_percentage", 100.0),
                "new_fitness_score": p.get("proposed_quality_score", 0.0),
                "moved_classes_count": p.get("changed_sessions_count", 0),
                "changes": changed_only,
                "comparisonRows": comparison_rows,
                "feasible": feasible,
                "blockingConstraints": blocking,
                "infeasibleReason": blocking[0] if (not feasible and blocking) else (f"{remaining_hard} hard violation(s) remain." if not feasible else None),
                "isStale": is_stale,
                "staleReason": stale_reason,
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
        assert_institution_access(auth_user, prop.get("institution_id"))
        uni_id = str(prop["institution_id"])

        disr_row = (
            client.select_one("disruptions", filters={"id": f"eq.{prop['disruption_id']}"})
            if prop.get("disruption_id")
            else None
        )
        disr = _enrich_disruption_row(disr_row) if disr_row else {}
        base_ver = (
            client.select_one("timetable_versions", filters={"id": f"eq.{prop['base_timetable_version_id']}"})
            if prop.get("base_timetable_version_id")
            else None
        )
        history_rows = client.select(
            "rescheduling_history",
            filters={"proposal_id": f"eq.{proposalId}"},
            order="created_at.asc",
        )
        is_stale, stale_reason = _is_proposal_stale(client, uni_id, prop)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    raw_detail = prop.get("changes_detail") or []
    comparison_rows = raw_detail if isinstance(raw_detail, list) else []
    changed_rows = [c for c in comparison_rows if isinstance(c, dict) and c.get("changeType") in ("moved", "room_changed", "moved_and_room_changed")]
    unplaced_rows = [c for c in comparison_rows if isinstance(c, dict) and c.get("changeType") == "unplaced"]
    invalid_rows = [c for c in comparison_rows if isinstance(c, dict) and c.get("changeType") == "invalid"]
    blocking = [str(c.get("reason") or "") for c in (unplaced_rows + invalid_rows) if c.get("reason")]
    remaining_hard = int(prop.get("remaining_hard_violations") or 0)
    feasible = remaining_hard == 0 and len(unplaced_rows) == 0

    return {
        "proposal": {
            **prop,
            "disruption": disr,
            "baseVersionName": base_ver.get("name") if base_ver else None,
            "baseVersionStatus": base_ver.get("status") if base_ver else None,
            "isStale": is_stale,
            "staleReason": stale_reason,
            "feasible": feasible,
            "infeasibleReason": blocking[0] if (not feasible and blocking) else (f"{remaining_hard} hard violation(s) remain." if not feasible else None),
            "blockingConstraints": blocking,
            "comparisonRows": comparison_rows,
            "summary": {
                "affectedSessions": int(prop.get("affected_sessions_count") or 0),
                "changedSessions": int(prop.get("changed_sessions_count") or len(changed_rows)),
                "unchangedSessions": int(prop.get("unchanged_sessions_count") or 0),
                "movedSlots": sum(1 for c in comparison_rows if c.get("changeType") in ("moved", "moved_and_room_changed")),
                "roomChanges": sum(1 for c in comparison_rows if c.get("changeType") in ("room_changed", "moved_and_room_changed")),
                "unplacedSessions": len(unplaced_rows),
                "invalidSessions": len(invalid_rows),
                "stabilityPercentage": float(prop.get("stability_percentage") or 100.0),
                "originalQualityScore": float(prop.get("original_quality_score") or 0.0),
                "proposedQualityScore": float(prop.get("proposed_quality_score") or 0.0),
            },
            "history": history_rows,
        }
    }


@router.post("/api/rescheduling/proposals/{proposalId}/approve")
async def approve_rescheduling_proposal(proposalId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)
    review_notes = str(body.get("reviewNotes") or body.get("notes") or "").strip() or None
    current_iso = now_iso()
    client = require_supabase_client()

    new_tt_id = f"ttv-resched-{uuid.uuid4().hex[:6]}"
    created_draft = False
    archived_versions: List[Dict[str, Any]] = []

    def _cleanup_on_failure() -> None:
        if archived_versions:
            for av in archived_versions:
                try:
                    client.update(
                        "timetable_versions",
                        {"id": f"eq.{av['id']}"},
                        {"status": "published", "updated_at": now_iso()},
                    )
                except Exception:
                    pass
        if created_draft:
            for tbl, flt in (
                ("optimization_runs", {"timetable_version_id": f"eq.{new_tt_id}"}),
                ("timetable_validation_reports", {"timetable_version_id": f"eq.{new_tt_id}"}),
                ("timetable_entries", {"timetable_version_id": f"eq.{new_tt_id}"}),
                ("timetable_versions", {"id": f"eq.{new_tt_id}"}),
            ):
                try:
                    client.delete(tbl, flt)
                except Exception:
                    pass

    try:
        prop = client.select_one("rescheduling_proposals", filters={"id": f"eq.{proposalId}"})
        if not prop:
            raise HTTPException(status_code=404, detail={"error": "Rescheduling proposal not found."})
        assert_institution_access(auth_user, prop.get("institution_id"))
        uni_id = str(prop["institution_id"])

        prop_status = str(prop.get("status") or "").lower()
        if prop_status != "pending_approval":
            raise HTTPException(
                status_code=409,
                detail={"error": f"Proposal '{proposalId}' has already been {prop_status} and cannot be approved again."},
            )

        is_stale, stale_reason = _is_proposal_stale(client, uni_id, prop)
        if is_stale:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": stale_reason or "Proposal is stale against the currently published timetable. Regenerate it before approving.",
                    "isStale": True,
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

        raw_detail = prop.get("changes_detail") or []
        if isinstance(raw_detail, list) and any(isinstance(c, dict) and c.get("changeType") == "unplaced" for c in raw_detail):
            raise HTTPException(
                status_code=422,
                detail={"error": f"Cannot approve rescheduling proposal {proposalId}: one or more affected sessions remain unplaced."},
            )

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
            target_scope = normalize_generation_scope(
                university_id=uni_id,
                body={},
                inst_row=inst_row,
                db_departments=db_departments,
                db_batches=db_batches,
                db_semesters=db_semesters,
                db_programs=db_programs,
                allow_empty_batches=True,
            )

        target_semester_id = (base_ver or {}).get("semester_id") or target_scope.get("primaryTermId")
        proposed_assign = prop.get("proposed_assignments")
        entries: List[Dict[str, Any]] = []

        if isinstance(proposed_assign, dict) and proposed_assign:
            inputs = load_university_optimization_inputs(
                uni_id,
                {"scope": target_scope},
                client=client,
                allow_payload_overrides=False,
                exclude_version_id=base_ver_id,
            )
            valid_session_ids = {s["id"] for s in client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"}, select="id")}
            valid_classroom_ids = {r["id"] for r in client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, select="id")}
            valid_lab_ids = {l["id"] for l in client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, select="id")}
            valid_batch_ids = {b["id"] for b in client.select("batches", filters={"institution_id": f"eq.{uni_id}"}, select="id")}
            valid_instructor_ids = {i["id"] for i in client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, select="id")}
            valid_dept_ids = {d["id"] for d in client.select("departments", filters={"institution_id": f"eq.{uni_id}"}, select="id")}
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

        if not entries:
            raise HTTPException(
                status_code=422,
                detail={"error": f"Cannot approve rescheduling proposal {proposalId}: proposal contains zero valid timetable entries."},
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
        created_draft = True
        client.insert("timetable_entries", entries)
        validation_row = _generate_and_store_validation_report(client, uni_id, new_tt_id)

        val_status = str(validation_row.get("validation_status") or "").upper()
        val_hard = int(validation_row.get("total_hard_violations") or 0)
        val_unsched = int(validation_row.get("total_unscheduled_sessions") or 0)
        if val_status in ("INVALID", "INCOMPLETE", "VALIDATION FAILED") or val_hard > 0 or val_unsched > 0:
            _cleanup_on_failure()
            created_draft = False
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

        # Track published versions before archiving so we can restore them if promotion fails midway
        pre_published = client.select(
            "timetable_versions",
            filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
            select="id,semester_id,name",
        )
        _archive_overlapping_published_versions(client, uni_id, new_tt_id, target_scope, current_iso)
        post_published_ids = {
            v["id"]
            for v in client.select(
                "timetable_versions",
                filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
                select="id",
            )
        }
        archived_versions = [v for v in pre_published if v["id"] not in post_published_ids]

        client.update(
            "timetable_versions",
            {"id": f"eq.{new_tt_id}"},
            {
                "status": "published",
                "approved_by": auth_user.get("userId"),
                "published_at": current_iso,
                "updated_at": current_iso,
            },
        )
        _sync_sections_from_version_entries(client, uni_id, entries)
        client.update(
            "rescheduling_proposals",
            {"id": f"eq.{proposalId}"},
            {
                "status": "approved",
                "reviewed_by": auth_user.get("userId"),
                "review_notes": review_notes,
                "updated_at": current_iso,
            },
        )
        if prop.get("disruption_id"):
            client.update(
                "disruptions",
                {"id": f"eq.{prop['disruption_id']}"},
                {"status": "resolved", "updated_at": current_iso},
            )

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

        client.insert(
            "rescheduling_history",
            {
                "institution_id": uni_id,
                "proposal_id": proposalId,
                "action": "published",
                "actor_user_id": auth_user.get("userId"),
                "actor_name": auth_user.get("name") or "Administrator",
                "notes": review_notes or f"Approved proposal and published timetable version {new_tt_id}",
                "created_at": current_iso,
            },
        )

        # Targeted notifications to affected instructors, affected batches (students/BRs), and admins
        changes_rows = [
            c for c in (prop.get("changes_detail") or [])
            if isinstance(c, dict) and c.get("changeType") not in ("unchanged",)
        ]
        affected_inst_ids = {
            str(x)
            for c in changes_rows
            for x in (c.get("instructorId"), c.get("affectedInstructorId"), c.get("labEngineerId"))
            if x
        }
        affected_batch_ids = {str(c.get("batchId")) for c in changes_rows if c.get("batchId")}
        course_labels = sorted({str(c.get("courseCode") or "") for c in changes_rows if c.get("courseCode")})
        course_summary = ", ".join(course_labels[:4]) + ("..." if len(course_labels) > 4 else "")

        staff_uids = resolve_instructor_user_ids(client, uni_id, affected_inst_ids)
        student_uids = resolve_student_user_ids_for_batches(client, uni_id, affected_batch_ids)
        admin_uids = resolve_admin_user_ids(client, uni_id)

        msg = (
            f"Adaptive rescheduling updated {len(changes_rows)} session(s)"
            f"{f' ({course_summary})' if course_summary else ''} while preserving "
            f"{prop.get('stability_percentage', 100)}% schedule stability."
        )
        recipients: List[Tuple[Optional[str], Optional[str]]] = [
            *((uid, None) for uid in staff_uids),
            *((uid, None) for uid in student_uids),
            *((uid, None) for uid in admin_uids),
        ]
        if recipients:
            create_targeted_notifications(
                client,
                uni_id,
                recipients,
                title="Timetable Disruption Update Published",
                message=msg,
                notification_type="timetable_update",
                created_at=current_iso,
                exclude_user_id=auth_user.get("userId"),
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
    except HTTPException:
        _cleanup_on_failure()
        raise
    except SupabaseQueryError as err:
        _cleanup_on_failure()
        raise_supabase_http_error(err)
    except Exception:
        _cleanup_on_failure()
        raise

    return {
        "message": "Rescheduling proposal approved and published.",
        "timetableVersionId": new_tt_id,
        "proposalId": proposalId,
    }


@router.post("/api/rescheduling/proposals/{proposalId}/reject")
async def reject_rescheduling_proposal(proposalId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    body = await parse_json_body(request)
    review_notes = str(body.get("reviewNotes") or body.get("notes") or "Proposal rejected by administrator.").strip()
    current_iso = now_iso()
    client = require_supabase_client()
    try:
        prop = client.select_one("rescheduling_proposals", filters={"id": f"eq.{proposalId}"})
        if not prop:
            raise HTTPException(status_code=404, detail={"error": "Rescheduling proposal not found."})
        assert_institution_access(auth_user, prop.get("institution_id"))
        prop_status = str(prop.get("status") or "").lower()
        if prop_status != "pending_approval":
            raise HTTPException(
                status_code=409,
                detail={"error": f"Proposal '{proposalId}' is already '{prop_status}'."},
            )

        client.update(
            "rescheduling_proposals",
            {"id": f"eq.{proposalId}"},
            {
                "status": "rejected",
                "reviewed_by": auth_user.get("userId"),
                "review_notes": review_notes,
                "updated_at": current_iso,
            },
        )
        client.insert(
            "rescheduling_history",
            {
                "institution_id": prop["institution_id"],
                "proposal_id": proposalId,
                "action": "rejected",
                "actor_user_id": auth_user.get("userId"),
                "actor_name": auth_user.get("name") or "Administrator",
                "notes": review_notes,
                "created_at": current_iso,
            },
        )
        write_audit_log(
            client,
            prop["institution_id"],
            auth_user,
            "reject",
            "scenario",
            proposalId,
            f"Rejected rescheduling proposal {proposalId}: {review_notes}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Rescheduling proposal rejected.", "proposalId": proposalId}
