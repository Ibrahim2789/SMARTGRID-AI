"""Timetable versions listing, publishing, restoring, deleting, and entry editing endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

import re
import uuid
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Dict, List

from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    ADMIN_ROLES,
    CATALOG_MANAGER_ROLES,
    assert_institution_access,
    get_query_param,
    load_university_optimization_inputs,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    safe_insert_optional,
    safe_select_optional,
    scoped_uni_id,
    strip_synthetic_session_suffix,
    write_audit_log,
)
from app.optimization.constraints import (
    expand_sections_to_sessions,
    format_minutes_24h,
    normalize_rooms_input,
    parse_time_to_minutes,
)
from app.optimization.fitness import _coerce_slot_dict
from app.optimization.validator import validate_timetable_assignments
from database import now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["timetables"])


def _strip_split_suffix(sec_id: str) -> str:
    return strip_synthetic_session_suffix(sec_id)


def _normalize_time_24(raw: Any) -> str:
    text = str(raw or "").strip()
    if not text:
        return ""
    if re.fullmatch(r"\d{1,2}:\d{2}", text):
        return format_minutes_24h(parse_time_to_minutes(text))
    # Handle UI labels like "9:00 – 9:50 AM" or "2:00 – 2:50 PM"
    upper = text.upper()
    trailing_meridiem = "PM" if "PM" in upper else ("AM" if "AM" in upper else "")
    first_part = re.split(r"\s*[–—-]\s*", text, maxsplit=1)[0].strip()
    if trailing_meridiem and ("AM" not in first_part.upper() and "PM" not in first_part.upper()):
        first_part = f"{first_part} {trailing_meridiem}"
    m = re.match(r"^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$", first_part, flags=re.IGNORECASE)
    if m:
        hh = int(m.group(1))
        mm = int(m.group(2))
        mer = (m.group(3) or "").upper()
        if mer == "PM" and hh < 12:
            hh += 12
        elif mer == "AM" and hh == 12:
            hh = 0
        return f"{hh:02d}:{mm:02d}"
    return ""


def _compute_end_time(start_hhmm: str, duration_minutes: int) -> str:
    try:
        dt = datetime.strptime(start_hhmm, "%H:%M") + timedelta(minutes=duration_minutes)
        return dt.strftime("%H:%M")
    except Exception:
        return start_hhmm


def _sync_sections_from_version_entries(client: Any, uni_id: str, entries: List[Dict[str, Any]]) -> None:
    if not entries:
        return
    sessions = client.select(
        "course_sessions",
        filters={"institution_id": f"eq.{uni_id}"},
        select="id,is_locked",
    )
    session_ids = {s["id"] for s in sessions}
    seen: set[str] = set()
    for e in entries:
        sec_id = str(e.get("course_session_id") or "")
        if not sec_id or sec_id in seen or sec_id not in session_ids:
            continue
        seen.add(sec_id)
        is_lab = str(e.get("session_type") or "").lower() == "lab" or str(e.get("component_type") or "").lower() == "lab"
        resolved_room = e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id")
        slot_json = {
            "day": e.get("day_of_week"),
            "startTime24": e.get("start_time"),
            "endTime24": e.get("end_time"),
            "timeSlot": e.get("start_time"),
            "roomId": resolved_room,
            "durationMinutes": int(e.get("duration_minutes") or (180 if is_lab else 50)),
            "sessionType": "Lab" if is_lab else "Lecture",
            "spanSlots": 3 if is_lab else 1,
            "slotSource": e.get("slot_source") or "regular",
        }
        client.update(
            "course_sessions",
            {"id": f"eq.{sec_id}", "institution_id": f"eq.{uni_id}"},
            {
                "assigned_day": e.get("day_of_week"),
                "assigned_start_time": e.get("start_time"),
                "assigned_room_id": resolved_room,
                "assigned_slot_json": slot_json,
            },
        )


@router.get("/api/timetables")
def list_timetable_versions(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()

    try:
        versions = client.select(
            "timetable_versions",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=25,
        )
        if not versions:
            return {"timetables": []}

        v_ids = f"in.({','.join(v['id'] for v in versions)})"
        entries_rows = client.select("timetable_entries", filters={"timetable_version_id": v_ids})
        opt_runs = client.select(
            "optimization_runs",
            filters={"timetable_version_id": v_ids},
            select="timetable_version_id,assignments_snapshot",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    entries_by_ver: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for e in entries_rows:
        entries_by_ver[e["timetable_version_id"]].append(e)

    snapshot_by_ver: Dict[str, Any] = {}
    for run in opt_runs:
        if run.get("timetable_version_id") and run.get("assignments_snapshot"):
            snapshot_by_ver[run["timetable_version_id"]] = run["assignments_snapshot"]

    enriched = []
    for v in versions:
        v_id = v["id"]
        entries_payload = snapshot_by_ver.get(v_id) or entries_by_ver.get(v_id, [])
        enriched.append(
            {
                **v,
                "university_id": v["institution_id"],
                "version_name": v["name"],
                "fitness_score": v.get("overall_fitness_score", 0),
                "hard_conflicts_count": v.get("hard_violations_count", 0),
                "entries": entries_payload,
                "timetableEntries": entries_by_ver.get(v_id, []),
                "metrics": {
                    "totalScore": v.get("overall_fitness_score", 0),
                    "studentSatisfaction": v.get("student_satisfaction_score", 0),
                    "instructorSatisfaction": v.get("instructor_satisfaction_score", 0),
                    "roomUtilization": v.get("room_utilization_score", 0),
                    "fairnessScore": v.get("fairness_score", 0),
                },
            }
        )
    return {"timetables": enriched}


@router.post("/api/timetables/{versionId}/publish")
def publish_timetable_version(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        existing = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        target_uni_id = str(existing.get("institution_id") or auth_user.get("institutionId") or "")

        hard_count = int(existing.get("hard_violations_count") or 0)
        if hard_count > 0:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": (
                        f"Cannot publish timetable '{existing['name']}' because it has {hard_count} "
                        "hard constraint violation(s). Resolve all conflicts before publishing."
                    ),
                    "hardViolations": hard_count,
                },
            )

        entries = client.select("timetable_entries", filters={"timetable_version_id": f"eq.{versionId}"})
        if not entries:
            raise HTTPException(
                status_code=422,
                detail={"error": f"Cannot publish timetable '{existing['name']}' because it has no scheduled entries."},
            )

        val_rep = _generate_and_store_validation_report(client, target_uni_id, versionId)
        val_status = str(val_rep.get("validation_status") or "").upper()
        hard_rep = int(val_rep.get("total_hard_violations", 0) or 0)
        unsched_rep = int(val_rep.get("total_unscheduled_sessions", 0) or 0)
        if val_status in ("INVALID", "INCOMPLETE", "VALIDATION FAILED") or hard_rep > 0 or unsched_rep > 0:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": (
                        f"Cannot publish timetable '{existing['name']}': validation status is {val_status} "
                        f"({hard_rep} conflict(s), {unsched_rep} unscheduled session(s))."
                    ),
                    "validationStatus": val_status,
                    "hardViolations": hard_rep,
                    "unscheduledSessions": unsched_rep,
                },
            )

        client.update(
            "timetable_versions",
            {"institution_id": f"eq.{target_uni_id}", "status": "eq.published"},
            {"status": "archived", "updated_at": current_iso},
        )
        updated = client.update(
            "timetable_versions",
            {"id": f"eq.{versionId}"},
            {
                "status": "published",
                "published_at": current_iso,
                "approved_by": auth_user.get("userId"),
                "hard_violations_count": hard_rep,
                "updated_at": current_iso,
            },
        )
        _sync_sections_from_version_entries(client, target_uni_id, entries)

        client.insert(
            "notifications",
            {
                "institution_id": target_uni_id,
                "recipient_user_id": None,
                "recipient_role": None,
                "title": f"Published Timetable: {existing['name']}",
                "message": (
                    f"The official conflict-free timetable ({existing['name']}) has been published "
                    f"with fitness score {existing.get('overall_fitness_score', 0)}."
                ),
                "notification_type": "timetable_published",
                "is_read": False,
                "created_at": current_iso,
            },
        )
        write_audit_log(
            client,
            target_uni_id,
            auth_user,
            "publish",
            "scenario",
            versionId,
            f"Published timetable version '{existing['name']}'",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Timetable version '{existing['name']}' published.",
        "version": updated[0] if updated else existing,
    }


@router.post("/api/timetables/{versionId}/restore")
def restore_timetable_version(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        existing = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        target_uni_id = existing["institution_id"]

        entries = client.select("timetable_entries", filters={"timetable_version_id": f"eq.{versionId}"})
        if not entries:
            raise HTTPException(
                status_code=422,
                detail={"error": f"Cannot restore empty timetable version '{existing['name']}'."},
            )

        val_rep = _generate_and_store_validation_report(client, target_uni_id, versionId)
        val_status = str(val_rep.get("validation_status") or "").upper()
        hard_rep = int(val_rep.get("total_hard_violations", 0) or 0)
        unsched_rep = int(val_rep.get("total_unscheduled_sessions", 0) or 0)
        if val_status in ("INVALID", "INCOMPLETE", "VALIDATION FAILED") or hard_rep > 0 or unsched_rep > 0:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": (
                        f"Cannot restore timetable '{existing['name']}': validation status is {val_status} "
                        f"({hard_rep} conflict(s), {unsched_rep} unscheduled session(s))."
                    ),
                    "validationStatus": val_status,
                    "hardViolations": hard_rep,
                    "unscheduledSessions": unsched_rep,
                },
            )

        client.update(
            "timetable_versions",
            {"institution_id": f"eq.{target_uni_id}", "status": "eq.published"},
            {"status": "archived", "updated_at": current_iso},
        )
        updated = client.update(
            "timetable_versions",
            {"id": f"eq.{versionId}"},
            {
                "status": "published",
                "published_at": current_iso,
                "approved_by": auth_user.get("userId"),
                "hard_violations_count": hard_rep,
                "updated_at": current_iso,
            },
        )
        _sync_sections_from_version_entries(client, target_uni_id, entries)
        write_audit_log(
            client,
            target_uni_id,
            auth_user,
            "restore",
            "scenario",
            versionId,
            f"Restored timetable version '{existing['name']}' to active published schedule",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Timetable version '{existing['name']}' restored and published.",
        "version": updated[0] if updated else existing,
    }


@router.patch("/api/timetables/{versionId}/entries")
async def update_timetable_version_entries(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    body = await parse_json_body(request)
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        existing = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        target_uni_id = existing["institution_id"]

        updates_list: List[Dict[str, Any]] = []
        if isinstance(body.get("updates"), list):
            updates_list = [u for u in body["updates"] if isinstance(u, dict)]
        elif body.get("sectionId") or body.get("entryId"):
            updates_list = [body]

        if not updates_list:
            raise HTTPException(status_code=400, detail={"error": "No entry updates supplied."})

        version_entries = client.select("timetable_entries", filters={"timetable_version_id": f"eq.{versionId}"})
        valid_classroom_ids = {
            r["id"]
            for r in safe_select_optional(client, "classrooms", filters={"institution_id": f"eq.{target_uni_id}"}, select="id")
            if r.get("id")
        }
        valid_lab_ids = {
            l["id"]
            for l in safe_select_optional(client, "laboratories", filters={"institution_id": f"eq.{target_uni_id}"}, select="id")
            if l.get("id")
        }

        for item in updates_list:
            entry_id = str(item.get("entryId") or "").strip()
            raw_sec_id = str(item.get("sectionId") or "").strip()
            sec_id = _strip_split_suffix(raw_sec_id)
            if not sec_id and not entry_id:
                continue

            req_meeting_idx = item.get("meetingIndex")
            if req_meeting_idx is None and raw_sec_id:
                m_match = re.search(r"(?:__m|_m)(\d+)$", raw_sec_id)
                if m_match:
                    req_meeting_idx = int(m_match.group(1))
            elif req_meeting_idx is not None:
                try:
                    req_meeting_idx = int(req_meeting_idx)
                except (TypeError, ValueError):
                    req_meeting_idx = None

            slot = item.get("slot") or item.get("assignedSlot") or {}
            day = str(slot.get("day") or item.get("day") or "")[:3]
            start_24 = (
                _normalize_time_24(slot.get("startTime24"))
                or _normalize_time_24(item.get("startTime24"))
                or _normalize_time_24(slot.get("timeSlot"))
                or _normalize_time_24(item.get("startTime"))
            )
            room_id = str(slot.get("roomId") or item.get("roomId") or "")
            dur = int(slot.get("durationMinutes") or item.get("durationMinutes") or 50)
            end_24 = (
                _normalize_time_24(slot.get("endTime24"))
                or _normalize_time_24(item.get("endTime24"))
                or (_compute_end_time(start_24, dur) if start_24 else "")
            )
            is_locked = item.get("isLocked")

            prev_day = str(item.get("previousDay") or "")[:3]
            prev_start = _normalize_time_24(item.get("previousStartTime"))
            target_entry = None
            if entry_id:
                target_entry = next((e for e in version_entries if str(e.get("id") or "") == entry_id), None)
            if target_entry is None and sec_id and req_meeting_idx is not None:
                target_entry = next(
                    (
                        e for e in version_entries
                        if str(e.get("course_session_id") or "") == sec_id
                        and e.get("meeting_index") is not None
                        and int(e.get("meeting_index")) == req_meeting_idx
                    ),
                    None,
                )
            if target_entry is None and sec_id and prev_day and prev_start:
                target_entry = next(
                    (
                        e for e in version_entries
                        if str(e.get("course_session_id") or "") == sec_id
                        and str(e.get("day_of_week") or "")[:3] == prev_day
                        and _normalize_time_24(e.get("start_time")) == prev_start
                    ),
                    None,
                )

            entry_patch: Dict[str, Any] = {}
            sec_patch: Dict[str, Any] = {}
            if day:
                entry_patch["day_of_week"] = day
                sec_patch["assigned_day"] = day
            if start_24:
                entry_patch["start_time"] = start_24
                sec_patch["assigned_start_time"] = start_24
            if end_24:
                entry_patch["end_time"] = end_24
            if room_id:
                is_lab_entry = bool(
                    target_entry and (
                        str(target_entry.get("component_type") or "").lower() == "lab"
                        or str(target_entry.get("session_type") or "").lower() == "lab"
                    )
                )
                if room_id in valid_lab_ids and (is_lab_entry or room_id not in valid_classroom_ids):
                    entry_patch["laboratory_id"] = room_id
                    entry_patch["classroom_id"] = None
                    entry_patch["room_id"] = room_id
                elif room_id in valid_classroom_ids:
                    entry_patch["classroom_id"] = room_id
                    entry_patch["laboratory_id"] = None
                    entry_patch["room_id"] = room_id
                elif room_id in valid_lab_ids:
                    entry_patch["laboratory_id"] = room_id
                    entry_patch["classroom_id"] = None
                    entry_patch["room_id"] = room_id
                elif not valid_classroom_ids and not valid_lab_ids:
                    entry_patch["room_id"] = room_id
                sec_patch["assigned_room_id"] = room_id
            if slot:
                sec_patch["assigned_slot_json"] = slot
            if is_locked is not None:
                entry_patch["is_locked"] = bool(is_locked)
                sec_patch["is_locked"] = bool(is_locked)

            if entry_patch:
                if target_entry is not None and target_entry.get("id"):
                    client.update(
                        "timetable_entries",
                        {"timetable_version_id": f"eq.{versionId}", "id": f"eq.{target_entry['id']}"},
                        entry_patch,
                    )
                    target_entry.update(entry_patch)
                    if not sec_id:
                        sec_id = str(target_entry.get("course_session_id") or "")
                elif sec_id:
                    client.update(
                        "timetable_entries",
                        {"timetable_version_id": f"eq.{versionId}", "course_session_id": f"eq.{sec_id}"},
                        entry_patch,
                    )

            if sec_patch and sec_id and str(existing.get("status") or "").lower() == "published":
                client.update(
                    "course_sessions",
                    {"id": f"eq.{sec_id}", "institution_id": f"eq.{target_uni_id}"},
                    sec_patch,
                )

        updated_entries = client.select("timetable_entries", filters={"timetable_version_id": f"eq.{versionId}"})

        # Keep optimization_runs.assignments_snapshot synchronized when it holds a list of entries
        try:
            opt_runs = client.select("optimization_runs", filters={"timetable_version_id": f"eq.{versionId}"})
            for run in opt_runs:
                snap = run.get("assignments_snapshot")
                if isinstance(snap, list):
                    canonical_snap = [
                        {
                            "sectionId": e.get("course_session_id"),
                            "meetingIndex": e.get("meeting_index", 0),
                            "meetingCode": e.get("meeting_code"),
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
                            "slotSource": e.get("slot_source"),
                            "isLocked": bool(e.get("is_locked", False)),
                        }
                        for e in updated_entries
                    ]
                    client.update("optimization_runs", {"id": f"eq.{run['id']}"}, {"assignments_snapshot": canonical_snap})
        except SupabaseQueryError:
            pass

        val_rep = _generate_and_store_validation_report(client, target_uni_id, versionId)
        hard_rep = int(val_rep.get("total_hard_violations", existing.get("hard_violations_count") or 0) or 0)
        client.update(
            "timetable_versions",
            {"id": f"eq.{versionId}"},
            {"updated_at": current_iso, "hard_violations_count": hard_rep},
        )
        write_audit_log(
            client,
            target_uni_id,
            auth_user,
            "update",
            "scenario",
            versionId,
            f"Updated {len(updates_list)} schedule entry slot(s) in version '{existing['name']}'",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": "Timetable entries updated in Supabase.",
        "timetableEntries": updated_entries,
        "validationReport": val_rep,
    }


@router.delete("/api/timetables/{versionId}")
def delete_timetable_version(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    client = require_supabase_client()
    try:
        existing = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        target_uni_id = existing["institution_id"]

        client.delete("timetable_entries", {"timetable_version_id": f"eq.{versionId}"})
        client.delete("timetable_versions", {"id": f"eq.{versionId}"})
        write_audit_log(
            client,
            target_uni_id,
            auth_user,
            "delete",
            "scenario",
            versionId,
            f"Deleted timetable version '{existing['name']}'",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": f"Timetable version '{existing['name']}' deleted."}


def _load_validation_reports_from_institution_data(client: Any, uni_id: str) -> List[Dict[str, Any]]:
    try:
        inst_data = client.select_one("institution_data", filters={"institution_id": f"eq.{uni_id}"})
        payload = (inst_data or {}).get("payload")
        if isinstance(payload, dict) and isinstance(payload.get("validationReports"), dict):
            return [dict(r) for r in payload["validationReports"].values() if isinstance(r, dict)]
    except Exception:
        pass
    return []


def _store_validation_report_in_institution_data(client: Any, uni_id: str, version_id: str, db_row: Dict[str, Any]) -> None:
    try:
        inst_data = client.select_one("institution_data", filters={"institution_id": f"eq.{uni_id}"})
        payload = dict((inst_data or {}).get("payload") or {})
        reports_map = dict(payload.get("validationReports") or {})
        existing = reports_map.get(version_id)
        if isinstance(existing, dict) and existing.get("id"):
            db_row["id"] = existing["id"]
        reports_map[version_id] = db_row
        payload["validationReports"] = reports_map
        if inst_data:
            client.update(
                "institution_data",
                {"institution_id": f"eq.{uni_id}"},
                {"payload": payload, "updated_at": db_row.get("validation_timestamp") or now_iso()},
            )
        else:
            client.insert(
                "institution_data",
                {"institution_id": uni_id, "payload": payload, "updated_at": db_row.get("validation_timestamp") or now_iso()},
            )
    except Exception:
        pass


def _generate_and_store_validation_report(client: Any, uni_id: str, version_id: str) -> Dict[str, Any]:
    version_row = client.select_one("timetable_versions", filters={"id": f"eq.{version_id}"})
    if not version_row:
        return {}

    entries = client.select("timetable_entries", filters={"timetable_version_id": f"eq.{version_id}"})
    inputs = load_university_optimization_inputs(uni_id, {}, client=client)
    norm_rooms = normalize_rooms_input(inputs["rooms_raw"])
    sessions = expand_sections_to_sessions(
        courses=inputs["courses"],
        sections=inputs["sections"],
        rooms=norm_rooms,
        instructors=inputs["instructors"],
        time_config=inputs["time_config"],
    )

    entries_by_sid: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for e in entries:
        sid = str(e.get("course_session_id") or "").strip()
        if sid:
            entries_by_sid[sid].append(e)
    for sid_entries in entries_by_sid.values():
        sid_entries.sort(
            key=lambda item: (
                int(item.get("meeting_index")) if item.get("meeting_index") is not None else 9999,
                str(item.get("day_of_week") or ""),
                str(item.get("start_time") or ""),
            )
        )

    sessions_by_section: Dict[str, List[Any]] = defaultdict(list)
    for sess in sessions:
        sessions_by_section[str(sess.section_id)].append(sess)
    for sec_sessions in sessions_by_section.values():
        sec_sessions.sort(key=lambda s: int(getattr(s, "meeting_index", 0)))

    candidate_assignments: Dict[str, Any] = {}
    entry_metadata: Dict[str, Dict[str, Any]] = {}
    for sec_id, sec_sessions in sessions_by_section.items():
        matched_entries = list(entries_by_sid.get(sec_id, []))
        if matched_entries:
            by_m_idx = {
                int(e["meeting_index"]): e
                for e in matched_entries
                if e.get("meeting_index") is not None
            }
            for idx, sess in enumerate(sec_sessions):
                s_idx = int(getattr(sess, "meeting_index", idx))
                e = by_m_idx.get(s_idx) if s_idx in by_m_idx else (matched_entries[idx] if idx < len(matched_entries) else None)
                if e is not None:
                    resolved_room = e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id")
                    candidate_assignments[sess.session_id] = (
                        e.get("day_of_week"),
                        e.get("start_time"),
                        resolved_room,
                    )
                    entry_metadata[sess.session_id] = e
        else:
            for sess in sec_sessions:
                direct = entries_by_sid.get(sess.session_id)
                if direct:
                    e = direct[0]
                    resolved_room = e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id")
                    candidate_assignments[sess.session_id] = (
                        e.get("day_of_week"),
                        e.get("start_time"),
                        resolved_room,
                    )
                    entry_metadata[sess.session_id] = e

    report = validate_timetable_assignments(
        candidate_assignments,
        sessions,
        norm_rooms,
        inputs["time_config"],
        instructors=inputs["instructors"],
        unavailable_instructor_slots=_coerce_slot_dict(inputs["unavailable_instructor_slots"]),
        unavailable_room_slots=_coerce_slot_dict(inputs["unavailable_room_slots"]),
        entry_metadata=entry_metadata,
    )

    total_req = len(sessions) if sessions else len(entries)
    total_sch = len(candidate_assignments) if sessions else len(entries)
    total_unsched = max(0, total_req - total_sch)
    hard_count = report.hard_violation_count

    sec_conf = sum(
        1 for v in report.violations
        if "group" in v.violation_type or "section" in v.violation_type or "same_course" in v.violation_type or "same_day" in v.violation_type
    )
    inst_conf = sum(
        1 for v in report.violations
        if "instructor" in v.violation_type or "staff_metadata" in v.violation_type
    )
    le_conf = sum(1 for v in report.violations if "lab_engineer" in v.violation_type)
    room_conf = sum(
        1 for v in report.violations
        if (
            "room" in v.violation_type
            or "capacity_exceeded" in v.violation_type
            or "missing_required_equipment" in v.violation_type
            or ("lab" in v.violation_type and "lab_engineer" not in v.violation_type)
        )
    )
    dur_conf = sum(
        1 for v in report.violations
        if (
            "duration" in v.violation_type
            or "operating" in v.violation_type
            or "break" in v.violation_type
            or "friday" in v.violation_type
            or "component_type" in v.violation_type
        )
    )

    status = "VALID"
    if total_unsched > 0 or total_req == 0:
        status = "INCOMPLETE"
    elif hard_count > 0:
        status = "INVALID"
    elif len(report.violations) > 0:
        status = "VALID WITH WARNINGS"

    current_iso = now_iso()
    report_id = f"tvr-{uuid.uuid4().hex[:10]}"

    assigned_staff_sessions = sum(
        1 for s in sessions
        if s.instructor_id and (not s.is_lab or s.lab_engineer_id or s.instructor_id)
    )
    credit_fulfillment = {
        "requiredSessions": total_req,
        "scheduledSessions": total_sch,
        "fulfillmentPct": round((100.0 * total_sch / max(1, total_req)), 1),
        "totalCourses": len({s.course_id for s in sessions}),
        **(report.credit_summary or {}),
    }
    staff_integrity = {
        "totalInstructors": len(inputs["instructors"]),
        "assignedSessions": assigned_staff_sessions,
        "unassignedSessions": max(0, len(sessions) - assigned_staff_sessions),
        "scheduledSessions": total_sch,
    }

    report_dict = report.to_dict()
    db_row = {
        "id": report_id,
        "institution_id": uni_id,
        "timetable_version_id": version_id,
        "validation_status": status,
        "total_required_sessions": total_req,
        "total_scheduled_sessions": total_sch,
        "total_unscheduled_sessions": total_unsched,
        "section_conflict_count": sec_conf,
        "instructor_conflict_count": inst_conf,
        "lab_engineer_conflict_count": le_conf,
        "room_conflict_count": room_conf,
        "invalid_duration_count": dur_conf,
        "credit_hour_fulfillment": credit_fulfillment,
        "staff_assignment_integrity": staff_integrity,
        "total_hard_violations": hard_count,
        "total_warnings": len(report.violations),
        "validation_timestamp": current_iso,
        "report_data": report_dict,
        "created_at": current_iso,
    }

    try:
        existing_rep = client.select_one("timetable_validation_reports", filters={"timetable_version_id": f"eq.{version_id}"})
        if existing_rep:
            client.update("timetable_validation_reports", {"id": f"eq.{existing_rep['id']}"}, db_row)
            db_row["id"] = existing_rep["id"]
        else:
            client.insert("timetable_validation_reports", [db_row])
    except SupabaseQueryError:
        _store_validation_report_in_institution_data(client, uni_id, version_id, db_row)

    return db_row


@router.get("/api/timetables/validation-reports")
def list_validation_reports(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        versions = client.select(
            "timetable_versions",
            filters={"institution_id": f"eq.{uni_id}"},
            select="id,name,status,overall_fitness_score,hard_violations_count,created_at",
            order="created_at.desc",
            limit=50,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    try:
        reports = client.select(
            "timetable_validation_reports",
            filters={"institution_id": f"eq.{uni_id}"},
            order="validation_timestamp.desc",
            limit=50,
        )
    except SupabaseQueryError:
        reports = _load_validation_reports_from_institution_data(client, uni_id)

    reported_version_ids = {str(r.get("timetable_version_id") or "") for r in reports}
    for v in versions:
        vid = str(v.get("id") or "")
        if vid and vid not in reported_version_ids:
            try:
                generated = _generate_and_store_validation_report(client, uni_id, vid)
                if generated:
                    reports.append(generated)
                    reported_version_ids.add(vid)
            except Exception:
                pass

    reports.sort(key=lambda r: str(r.get("validation_timestamp") or r.get("created_at") or ""), reverse=True)
    version_map = {v["id"]: v for v in versions}

    enriched = []
    total_gen = len(reports)
    fully_valid = 0
    with_issues = 0
    incomplete = 0
    latest_ts = None

    for r in reports:
        if not latest_ts:
            latest_ts = r.get("validation_timestamp")
        st = r.get("validation_status")
        if st == "VALID":
            fully_valid += 1
        elif st in ("INVALID", "VALID WITH WARNINGS"):
            with_issues += 1
        elif st == "INCOMPLETE":
            incomplete += 1

        v_info = version_map.get(r.get("timetable_version_id")) or {}
        enriched.append({
            **r,
            "versionName": v_info.get("name", "Timetable Version"),
            "versionStatus": v_info.get("status", "draft"),
            "fitnessScore": v_info.get("overall_fitness_score", 0),
        })

    return {
        "reports": enriched,
        "summary": {
            "totalGenerated": total_gen,
            "fullyValid": fully_valid,
            "withIssues": with_issues,
            "incomplete": incomplete,
            "latestTimestamp": latest_ts or now_iso(),
        }
    }


@router.get("/api/timetables/{versionId}/validation")
def get_timetable_validation_report(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        version_row = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not version_row:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, version_row.get("institution_id"))
        inst_id = str(version_row["institution_id"])

        rep = None
        try:
            rep = client.select_one("timetable_validation_reports", filters={"timetable_version_id": f"eq.{versionId}"})
        except SupabaseQueryError:
            fallback_list = _load_validation_reports_from_institution_data(client, inst_id)
            rep = next((r for r in fallback_list if r.get("timetable_version_id") == versionId), None)
        if not rep:
            rep = _generate_and_store_validation_report(client, inst_id, versionId)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"report": rep}


@router.post("/api/timetables/{versionId}/validate")
def run_timetable_validation(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        version_row = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not version_row:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, version_row.get("institution_id"))

        rep = _generate_and_store_validation_report(client, version_row["institution_id"], versionId)
        write_audit_log(
            client,
            version_row["institution_id"],
            auth_user,
            "validate",
            "scenario",
            versionId,
            f"Executed validation check for timetable version '{version_row['name']}' (Status: {rep.get('validation_status')})",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "Validation check completed.", "report": rep}

