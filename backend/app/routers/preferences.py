"""Student and instructor scheduling preference endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

import re
import uuid
from typing import Any, Dict, List, Optional

from app.database.http_pool import run_parallel
from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    CATALOG_MANAGER_ROLES,
    FACULTY_ROLES,
    assert_institution_access,
    get_query_param,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    safe_json_loads,
    write_audit_log,
)
from app.routers.catalog import _sync_instructor_availability
from database import now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["preferences"])

_VALID_DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
_TIME_RE = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def _normalize_day_code(raw: Any) -> Optional[str]:
    val = str(raw or "").strip()[:3].capitalize()
    return val if val in _VALID_DAYS else None


def _normalize_days_list(raw: Any) -> Optional[List[str]]:
    if raw is None:
        return None
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail={"error": "preferredDays must be an array of day codes."})
    out: List[str] = []
    for item in raw:
        d = _normalize_day_code(item)
        if not d:
            raise HTTPException(status_code=400, detail={"error": f"Invalid day code '{item}' in preferredDays."})
        if d not in out:
            out.append(d)
    return out


def _normalize_time_window(raw: Any, allow_none: bool = False) -> Optional[str]:
    if raw is None or str(raw).strip() == "":
        return None if allow_none else "balanced"
    val = str(raw).strip().lower()
    if val in ("neutral", "none", "no_preference"):
        return None if allow_none else "balanced"
    if val in ("morning", "midday", "afternoon", "balanced"):
        return val
    if "08" in val or "09" in val or "10" in val or "11" in val:
        return "morning"
    if "12" in val or "13" in val:
        return "midday"
    if "14" in val or "15" in val or "16" in val:
        return "afternoon"
    return None if allow_none else "balanced"


def _normalize_lab_window(raw: Any) -> Optional[str]:
    if raw is None:
        return None
    val = str(raw).strip().lower()
    if not val or val in ("neutral", "none", "no_preference"):
        return None
    if val in ("morning", "afternoon", "continuous_block"):
        return val
    if "continuous" in val or "3" in val:
        return "continuous_block"
    if "morning" in val:
        return "morning"
    if "afternoon" in val:
        return "afternoon"
    return None


def _normalize_break_pref(raw: Any) -> Optional[str]:
    if raw is None:
        return None
    val = str(raw).strip().lower()
    if not val or val in ("neutral", "none", "no_preference"):
        return None
    if val in ("compact", "balanced"):
        return val
    if "compact" in val or "minimal" in val:
        return "compact"
    if "balanced" in val or "break" in val:
        return "balanced"
    return None


def _parse_optional_bool(raw: Any) -> Optional[bool]:
    if raw is None or raw == "":
        return None
    if isinstance(raw, bool):
        return raw
    s = str(raw).strip().lower()
    if s in ("true", "1", "yes"):
        return True
    if s in ("false", "0", "no"):
        return False
    return None


def _parse_hhmm(raw: Any, label: str) -> str:
    val = str(raw or "").strip()
    m = _TIME_RE.match(val)
    if not m:
        raise HTTPException(status_code=400, detail={"error": f"{label} must be in HH:MM 24-hour format (got '{val}')."})
    hh, mm = int(m.group(1)), int(m.group(2))
    return f"{hh:02d}:{mm:02d}"


def _build_student_pref_response(row: Dict[str, Any], requested_term_id: str = "") -> Dict[str, Any]:
    ui = safe_json_loads(row.get("ui_preferences"), {})
    if not isinstance(ui, dict):
        ui = {}
    by_term = ui.get("byTerm") if isinstance(ui.get("byTerm"), dict) else {}
    term_key = requested_term_id.strip() or str(ui.get("activeTermId") or "").strip()
    term_slice = by_term.get(term_key) if term_key and isinstance(by_term.get(term_key), dict) else None

    if term_slice is not None:
        has_prefs = bool(term_slice.get("hasPreferences"))
        src = term_slice
    elif requested_term_id.strip() and by_term:
        # Strict term isolation: requested term has no saved preferences yet -> stay neutral
        has_prefs = False
        src = {}
    else:
        has_prefs = bool(ui.get("hasPreferences", False))
        src = ui if has_prefs else {}

    eff_window = src.get("preferredTimeWindow") if has_prefs else None
    eff_avoid_early = src.get("avoidEarly8am") if has_prefs else None
    eff_avoid_late = src.get("avoidLateAfter4pm") if has_prefs else None
    eff_compact = src.get("preferCompactSchedule") if has_prefs else None
    eff_gap = src.get("maxAcceptableGapMinutes") if has_prefs else None
    eff_daily = src.get("maxDailyLectures") if has_prefs else None
    eff_lab = src.get("preferredLabWindow") if has_prefs else None
    eff_days = src.get("preferredDays") if has_prefs else None
    eff_free = src.get("preferredFreeDay") if has_prefs else None
    eff_break = src.get("breakSchedulePreference") if has_prefs else None
    eff_suggestion = str(src.get("generalSuggestion") or "") if has_prefs else ""

    return {
        **row,
        "student_user_id": row["user_id"],
        "termId": term_key or src.get("termId") or None,
        "sectionCode": src.get("sectionCode") or row.get("section_code") or None,
        "hasPreferences": has_prefs,
        "preferred_time_window": eff_window,
        "preferredTimeWindow": eff_window,
        "avoid_early_8am": eff_avoid_early,
        "avoid_early_morning": eff_avoid_early,
        "avoidEarlyMorning": eff_avoid_early,
        "avoid_late_after_4pm": eff_avoid_late,
        "avoid_late_evening": eff_avoid_late,
        "avoidLateAfternoon": eff_avoid_late,
        "prefer_compact_schedule": eff_compact,
        "preferCompactSchedule": eff_compact,
        "max_acceptable_gap_minutes": eff_gap,
        "maxAcceptableGapMinutes": eff_gap,
        "max_daily_lectures": eff_daily,
        "maxDailyLectures": eff_daily,
        "preferred_lab_window": eff_lab,
        "preferredLabWindow": eff_lab,
        "preferred_days": eff_days,
        "preferredDays": eff_days,
        "preferred_free_day": eff_free,
        "preferredFreeDay": eff_free,
        "break_schedule_preference": eff_break,
        "breakSchedulePreference": eff_break,
        "generalSuggestion": eff_suggestion,
        "general_suggestion": eff_suggestion,
        "preferenceHistory": ui.get("history") if isinstance(ui.get("history"), list) else [],
        "uiPreferences": ui,
    }


@router.get("/api/preferences/student")
def get_student_preferences(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = auth_user.get("institutionId") or ""
    role = str(auth_user.get("role") or "").lower()
    term_id = get_query_param(request, "termId", "").strip()
    client = require_supabase_client()
    try:
        if role in CATALOG_MANAGER_ROLES:
            rows = client.select("student_preferences", filters={"institution_id": f"eq.{uni_id}"})
        else:
            rows = client.select(
                "student_preferences",
                filters={"institution_id": f"eq.{uni_id}", "user_id": f"eq.{auth_user.get('userId')}"},
            )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    enriched = [_build_student_pref_response(r, requested_term_id=term_id) for r in rows]
    return {"preferences": enriched}


@router.post("/api/preferences/student")
async def save_student_preference(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=["student", "br", *CATALOG_MANAGER_ROLES])
    body = await parse_json_body(request)
    uni_id = auth_user.get("institutionId") or ""
    role = str(auth_user.get("role") or "").lower()
    auth_uid = str(auth_user.get("userId") or "").strip()
    requested_student_uid = str(body.get("studentUserId") or "").strip()
    if requested_student_uid and requested_student_uid != auth_uid and role not in CATALOG_MANAGER_ROLES:
        raise HTTPException(
            status_code=403,
            detail={"error": "Students can only view or modify their own scheduling preferences."},
        )
    student_id = requested_student_uid if (role in CATALOG_MANAGER_ROLES and requested_student_uid) else auth_uid

    batch_id = body.get("batchId") or auth_user.get("batchId")
    section_code = str(body.get("sectionCode") or auth_user.get("section") or "").strip() or None
    term_id = str(body.get("termId") or "").strip()
    term_key = term_id or "default"
    clear_prefs = bool(body.get("clearPreferences"))
    current_iso = now_iso()

    if clear_prefs:
        window = None
        avoid_early = None
        avoid_late = None
        prefer_compact = None
        max_gap_min = None
        max_daily = None
        lab_window = None
        pref_days = None
        free_day = None
        break_pref = None
        general_suggestion = ""
    else:
        window = _normalize_time_window(body.get("preferredTimeWindow") or body.get("preferredStartWindow"), allow_none=True)
        avoid_early = _parse_optional_bool(body.get("avoidEarlyMorning", body.get("avoidEarly8am")))
        avoid_late = _parse_optional_bool(body.get("avoidLateAfternoon", body.get("avoidLateAfter4pm", body.get("avoidLateEvening"))))
        prefer_compact = _parse_optional_bool(body.get("preferCompactSchedule"))

        raw_gap = body.get("maxAcceptableGapMinutes")
        if raw_gap is not None and raw_gap != "":
            max_gap_min = int(raw_gap)
            if max_gap_min < 0 or max_gap_min > 300:
                raise HTTPException(status_code=400, detail={"error": "maxAcceptableGapMinutes must be between 0 and 300."})
        elif body.get("maxAcceptableIdleGaps") not in (None, ""):
            max_gap_min = max(0, min(300, int(body["maxAcceptableIdleGaps"]) * 60))
        else:
            max_gap_min = None

        raw_daily = body.get("maxDailyLectures")
        if raw_daily is not None and raw_daily != "":
            max_daily = int(raw_daily)
            if max_daily < 1 or max_daily > 12:
                raise HTTPException(status_code=400, detail={"error": "maxDailyLectures must be between 1 and 12."})
        else:
            max_daily = None

        lab_window = _normalize_lab_window(body.get("preferredLabWindow"))
        pref_days = _normalize_days_list(body.get("preferredDays"))
        raw_free = body.get("preferredFreeDay")
        if raw_free is not None and str(raw_free).strip() != "" and str(raw_free).strip().lower() not in ("none", "neutral"):
            free_day = _normalize_day_code(raw_free)
            if not free_day:
                raise HTTPException(status_code=400, detail={"error": f"Invalid preferredFreeDay '{raw_free}'."})
        else:
            free_day = None

        break_pref = _normalize_break_pref(body.get("breakSchedulePreference", body.get("breakPreference")))
        general_suggestion = str(body.get("generalSuggestion") or "").strip()[:500]

    has_structured_prefs = any(
        val is not None
        for val in (window, avoid_early, avoid_late, prefer_compact, max_gap_min, max_daily, lab_window, free_day, break_pref)
    ) or bool(pref_days) or bool(general_suggestion)

    raw_ui = body.get("uiPreferences") if isinstance(body.get("uiPreferences"), dict) else {}
    safe_ui_toggles: Dict[str, Any] = {
        k: v
        for k, v in raw_ui.items()
        if k in ("defaultTimetableView", "showInstructorNames", "showRoomCodes", "highlightLabSessions", "votingDeadlineAlerts")
    }

    client = require_supabase_client()
    try:
        preflight_tasks: Dict[str, Any] = {
            "existing": lambda: client.select_one(
                "student_preferences",
                filters={"institution_id": f"eq.{uni_id}", "user_id": f"eq.{student_id}"},
            )
        }
        if batch_id:
            preflight_tasks["batch"] = lambda: client.select_one(
                "batches", filters={"id": f"eq.{batch_id}"}, select="id,institution_id"
            )
        if term_id:
            preflight_tasks["term"] = lambda: client.select_one(
                "semesters", filters={"id": f"eq.{term_id}", "institution_id": f"eq.{uni_id}"}, select="id"
            )
        preflight = run_parallel(preflight_tasks)

        if batch_id:
            b_row = preflight.get("batch")
            if not b_row:
                raise HTTPException(status_code=404, detail={"error": f"Batch '{batch_id}' not found."})
            assert_institution_access(auth_user, b_row.get("institution_id"))

        if term_id and not preflight.get("term"):
            raise HTTPException(status_code=400, detail={"error": f"Term '{term_id}' does not belong to this institution."})

        existing = preflight.get("existing")
        prev_ui = safe_json_loads((existing or {}).get("ui_preferences"), {})
        if not isinstance(prev_ui, dict):
            prev_ui = {}

        prev_by_term = dict(prev_ui.get("byTerm") or {}) if isinstance(prev_ui.get("byTerm"), dict) else {}
        prev_history = list(prev_ui.get("history") or []) if isinstance(prev_ui.get("history"), list) else []

        term_entry = {
            "termId": term_id or None,
            "batchId": batch_id,
            "sectionCode": section_code,
            "hasPreferences": False if clear_prefs else has_structured_prefs,
            "preferredTimeWindow": window,
            "avoidEarly8am": avoid_early,
            "avoidLateAfter4pm": avoid_late,
            "preferCompactSchedule": prefer_compact,
            "maxAcceptableGapMinutes": max_gap_min,
            "maxDailyLectures": max_daily,
            "preferredLabWindow": lab_window,
            "preferredDays": pref_days,
            "preferredFreeDay": free_day,
            "breakSchedulePreference": break_pref,
            "generalSuggestion": general_suggestion,
            "updatedAt": current_iso,
        }
        prev_by_term[term_key] = term_entry

        summary_parts: List[str] = []
        if clear_prefs:
            summary_parts.append("Reset preferences to neutral")
        else:
            if window:
                summary_parts.append(f"Window: {window}")
            if free_day:
                summary_parts.append(f"Free day: {free_day}")
            if break_pref:
                summary_parts.append(f"Density: {break_pref}")
            if lab_window:
                summary_parts.append(f"Labs: {lab_window}")
            if avoid_early is True:
                summary_parts.append("Avoid early 8am")
            if avoid_late is True:
                summary_parts.append("Avoid late >4pm")
            if general_suggestion:
                summary_parts.append("Advisory note saved")

        prev_history.insert(
            0,
            {
                "termId": term_id or None,
                "savedAt": current_iso,
                "cleared": clear_prefs,
                "summary": " · ".join(summary_parts) if summary_parts else "Display preferences saved (neutral scheduling)",
            },
        )
        merged_ui = {
            **prev_ui,
            **safe_ui_toggles,
            "activeTermId": term_id or prev_ui.get("activeTermId"),
            "hasPreferences": False if clear_prefs else has_structured_prefs,
            "preferredTimeWindow": window,
            "avoidEarly8am": avoid_early,
            "avoidLateAfter4pm": avoid_late,
            "preferCompactSchedule": prefer_compact,
            "maxAcceptableGapMinutes": max_gap_min,
            "maxDailyLectures": max_daily,
            "preferredLabWindow": lab_window,
            "preferredDays": pref_days,
            "preferredFreeDay": free_day,
            "breakSchedulePreference": break_pref,
            "generalSuggestion": general_suggestion,
            "byTerm": prev_by_term,
            "history": prev_history[:12],
        }

        # Top-level schema columns require non-null booleans/ints; true neutral flags live inside ui_preferences & byTerm
        inserted = client.insert(
            "student_preferences",
            {
                "institution_id": uni_id,
                "user_id": student_id,
                "batch_id": batch_id,
                "preferred_time_window": window or "balanced",
                "avoid_early_8am": bool(avoid_early) if avoid_early is not None else False,
                "avoid_late_after_4pm": bool(avoid_late) if avoid_late is not None else False,
                "max_acceptable_gap_minutes": max(0, max_gap_min) if max_gap_min is not None else 60,
                "max_daily_lectures": max(1, max_daily) if max_daily is not None else 4,
                "preferred_free_day": free_day,
                "ui_preferences": merged_ui,
                "updated_at": current_iso,
            },
            upsert=True,
            on_conflict="institution_id,user_id",
        )
        saved = inserted[0] if inserted else {
            "institution_id": uni_id,
            "user_id": student_id,
            "batch_id": batch_id,
            "ui_preferences": merged_ui,
            "updated_at": current_iso,
        }
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": "Student scheduling preferences cleared to neutral." if clear_prefs else "Student scheduling preferences saved.",
        "preference": _build_student_pref_response(saved, requested_term_id=term_id),
    }


@router.get("/api/preferences/instructor")
def get_instructor_preferences(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = auth_user.get("institutionId") or ""
    role = str(auth_user.get("role") or "").lower()
    user_id = auth_user.get("userId")
    client = require_supabase_client()
    try:
        fetched = run_parallel(
            {
                "rows": lambda: client.select("instructor_preferences", filters={"institution_id": f"eq.{uni_id}"}),
                "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}),
                "avails": lambda: client.select("instructor_availability", filters={"institution_id": f"eq.{uni_id}"}),
            }
        )
        rows = fetched["rows"]
        instructors = fetched["instructors"]
        avails = fetched["avails"]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    inst_by_id = {i["id"]: i for i in instructors}
    pref_by_inst = {r["instructor_id"]: r for r in rows}
    unavail_by_inst: Dict[str, List[Dict[str, str]]] = {}
    for a in avails:
        if not a.get("is_available", True):
            iid = str(a.get("instructor_id") or "")
            unavail_by_inst.setdefault(iid, []).append(
                {
                    "day": str(a.get("day_of_week") or "Mon"),
                    "startTime": str(a.get("start_time") or "09:00"),
                    "endTime": str(a.get("end_time") or a.get("start_time") or "09:50"),
                    "timeSlot": f"{a.get('start_time') or '09:00'} – {a.get('end_time') or a.get('start_time') or '09:50'}",
                    "reason": str(a.get("reason") or "Unavailable"),
                    "token": f"{a.get('day_of_week')}-{a.get('start_time')}",
                }
            )

    target_instructors: List[Dict[str, Any]]
    if role in FACULTY_ROLES:
        my_inst = next(
            (
                i
                for i in instructors
                if i.get("user_id") == user_id
                or str(i.get("email") or "").lower() == str(auth_user.get("email") or "").lower()
            ),
            None,
        )
        target_instructors = [my_inst] if my_inst else []
    else:
        target_instructors = [i for i in instructors if i["id"] in pref_by_inst or i["id"] in unavail_by_inst]

    enriched = []
    for ins in target_instructors:
        iid = ins["id"]
        r = pref_by_inst.get(iid)
        unavail_objs = unavail_by_inst.get(iid, [])
        unavail_tokens = [u["token"] for u in unavail_objs]
        enriched.append(
            {
                **(r or {}),
                "institution_id": uni_id,
                "instructor_id": iid,
                "hasSavedPreferences": r is not None,
                "preferred_days": (r.get("preferred_days") if r else None) or ["Mon", "Tue", "Wed", "Thu", "Fri"],
                "preferred_start_time": (r.get("preferred_start_time") if r else None) or "09:00",
                "preferred_end_time": (r.get("preferred_end_time") if r else None) or "17:00",
                "avoid_back_to_back_more_than": (r.get("avoid_back_to_back_more_than") if r else None) or 2,
                "max_consecutive_hours": (r.get("avoid_back_to_back_more_than") if r else None) or 2,
                "max_weekly_hours": (r.get("max_weekly_hours") if r else None) or ins.get("max_weekly_hours") or 14,
                "max_daily_classes": ins.get("max_daily_classes") or 3,
                "prefer_compact_schedule": bool(r.get("prefer_compact_schedule", True)) if r else True,
                "notes": (r.get("notes") if r else "") or "",
                "unavailable_slots": unavail_tokens,
                "unavailableSlotItems": unavail_objs,
            }
        )
    return {"preferences": enriched}


@router.post("/api/preferences/instructor")
async def save_instructor_preference(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=[*FACULTY_ROLES, *CATALOG_MANAGER_ROLES])
    body = await parse_json_body(request)
    uni_id = auth_user.get("institutionId") or ""
    role = str(auth_user.get("role") or "").lower()
    user_id = str(auth_user.get("userId") or "").strip()
    user_email = str(auth_user.get("email") or "").strip().lower()
    requested_inst_id = str(body.get("instructorId") or "").strip()
    current_iso = now_iso()

    pref_days = _normalize_days_list(body.get("preferredDays"))
    if pref_days is None:
        pref_days = ["Mon", "Tue", "Wed", "Thu", "Fri"]
    elif len(pref_days) == 0:
        raise HTTPException(status_code=400, detail={"error": "Select at least one preferred teaching day."})

    avoid_early = bool(body.get("avoidEarlyMorning"))
    avoid_late = bool(body.get("avoidLateAfternoon"))
    pref_start = _parse_hhmm(body.get("preferredStartTime") or ("10:00" if avoid_early else "09:00"), "preferredStartTime")
    pref_end = _parse_hhmm(body.get("preferredEndTime") or ("15:00" if avoid_late else "17:00"), "preferredEndTime")
    if pref_start >= pref_end:
        raise HTTPException(status_code=400, detail={"error": "Preferred start time must be earlier than preferred end time."})

    raw_consec = body.get("avoidBackToBackMoreThan") or body.get("maxConsecutiveHours") or 2
    max_consec = int(raw_consec)
    if max_consec < 1 or max_consec > 10:
        raise HTTPException(status_code=400, detail={"error": "maxConsecutiveHours must be between 1 and 10."})

    raw_daily = body.get("maxDailyClasses")
    max_daily: Optional[int] = None
    if raw_daily is not None and raw_daily != "":
        max_daily = int(raw_daily)
        if max_daily < 1 or max_daily > 12:
            raise HTTPException(status_code=400, detail={"error": "maxDailyClasses must be between 1 and 12."})

    client = require_supabase_client()
    try:
        inst_row = None
        if requested_inst_id:
            inst_row = client.select_one(
                "instructors",
                filters={"institution_id": f"eq.{uni_id}", "or": f"(id.eq.{requested_inst_id},user_id.eq.{requested_inst_id})"},
            )
            if inst_row:
                assert_institution_access(auth_user, inst_row.get("institution_id"))
        elif role in FACULTY_ROLES:
            if user_email:
                matches = client.select(
                    "instructors",
                    filters={"institution_id": f"eq.{uni_id}", "or": f"(user_id.eq.{user_id},email.ilike.{user_email})"},
                )
                inst_row = next((m for m in matches if m.get("user_id") == user_id), None) or (matches[0] if matches else None)
            else:
                inst_row = client.select_one(
                    "instructors",
                    filters={"institution_id": f"eq.{uni_id}", "user_id": f"eq.{user_id}"},
                )
            if inst_row and not inst_row.get("user_id"):
                client.update("instructors", {"id": f"eq.{inst_row['id']}"}, {"user_id": user_id})

        if role in FACULTY_ROLES:
            if inst_row:
                inst_uid = str(inst_row.get("user_id") or "").strip()
                inst_email = str(inst_row.get("email") or "").strip().lower()
                if (inst_uid and inst_uid != user_id) or (not inst_uid and inst_email and user_email and inst_email != user_email):
                    raise HTTPException(
                        status_code=403,
                        detail={"error": "Faculty members can only modify their own instructor preferences."},
                    )
            else:
                new_inst_id = f"inst-fac-{uuid.uuid4().hex[:8]}"
                init_weekly = int(body.get("maxWeeklyHours") or 14)
                if init_weekly < 1 or init_weekly > 45:
                    raise HTTPException(status_code=400, detail={"error": "maxWeeklyHours must be between 1 and 45."})
                inserted_inst = client.insert(
                    "instructors",
                    {
                        "id": new_inst_id,
                        "user_id": user_id,
                        "institution_id": uni_id,
                        "name": auth_user.get("name") or "Faculty Member",
                        "email": user_email or f"{new_inst_id}@university.edu",
                        "designation": "Faculty Member",
                        "staff_role": "faculty",
                        "max_weekly_hours": init_weekly,
                        "max_daily_classes": max_daily or 3,
                        "created_at": current_iso,
                    },
                )
                inst_row = inserted_inst[0]

        if not inst_row:
            raise HTTPException(
                status_code=404,
                detail={"error": f"Instructor profile '{requested_inst_id}' not found in this university."},
            )

        instructor_id = inst_row["id"]
        max_weekly = int(body.get("maxWeeklyHours") if body.get("maxWeeklyHours") not in (None, "") else (inst_row.get("max_weekly_hours") or 14))
        if max_weekly < 1 or max_weekly > 45:
            raise HTTPException(status_code=400, detail={"error": "maxWeeklyHours must be between 1 and 45."})

        notes_clean = str(body.get("notes") or "").strip()[:500]
        prefer_compact = bool(body.get("preferCompactSchedule", True))

        unavail_slots: Optional[List[Any]] = body.get("unavailableSlots") if isinstance(body.get("unavailableSlots"), list) else None
        if unavail_slots is not None:
            for item in unavail_slots:
                if isinstance(item, dict):
                    d = _normalize_day_code(item.get("day"))
                    if not d:
                        raise HTTPException(status_code=400, detail={"error": f"Invalid unavailable slot day '{item.get('day')}'."})
                elif isinstance(item, str) and "-" in item:
                    d = _normalize_day_code(item.split("-", 1)[0])
                    if not d:
                        raise HTTPException(status_code=400, detail={"error": f"Invalid unavailable slot token '{item}'."})
                else:
                    raise HTTPException(status_code=400, detail={"error": "Invalid unavailableSlots item format."})

        # Only update preference/capacity limits on instructor row; never alter course/section assignments
        inst_patch: Dict[str, Any] = {"max_weekly_hours": max_weekly}
        if max_daily is not None:
            inst_patch["max_daily_classes"] = max_daily

        write_tasks: Dict[str, Any] = {
            "inst_upd": lambda: client.update("instructors", {"id": f"eq.{instructor_id}"}, inst_patch),
            "pref_ins": lambda: client.insert(
                "instructor_preferences",
                {
                    "institution_id": uni_id,
                    "instructor_id": instructor_id,
                    "preferred_days": pref_days,
                    "preferred_start_time": pref_start,
                    "preferred_end_time": pref_end,
                    "avoid_back_to_back_more_than": max_consec,
                    "max_weekly_hours": max_weekly,
                    "prefer_compact_schedule": prefer_compact,
                    "notes": notes_clean,
                    "updated_at": current_iso,
                },
                upsert=True,
                on_conflict="instructor_id",
            ),
        }
        if unavail_slots is not None:
            write_tasks["avail_sync"] = lambda: _sync_instructor_availability(client, uni_id, instructor_id, unavail_slots)
        write_res = run_parallel(write_tasks)
        inserted = write_res.get("pref_ins") or []
        saved = inserted[0] if inserted else None

        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "instructor",
            instructor_id,
            f"Updated preferences & workload caps for instructor {inst_row.get('name', instructor_id)}",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": "Instructor scheduling preferences saved.",
        "preference": {
            **(saved or {}),
            "instructor_id": instructor_id,
            "max_consecutive_hours": max_consec,
            "max_daily_classes": max_daily or inst_row.get("max_daily_classes") or 3,
            "hasSavedPreferences": True,
        },
        "instructorId": instructor_id,
    }
