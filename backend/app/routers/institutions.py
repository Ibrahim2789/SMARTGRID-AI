"""Multi-university institution, workspace relational hydration, and settings endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

import re
import time
import uuid
from collections import defaultdict
from typing import Any, Dict, List, Optional, Set

from app.core.supabase_auth import (
    SupabaseAuthError,
    is_supabase_auth_required,
    supabase_admin_delete_user,
    supabase_sign_in_with_password,
)
from app.database.http_pool import run_parallel
from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    ADMIN_ROLES,
    CATALOG_MANAGER_ROLES,
    DEPARTMENT_SCOPED_MANAGER_ROLES,
    ONBOARDING_STAGES,
    SYSTEM_META_KEYS,
    build_component_instructor_resolver,
    compute_onboarding_status,
    get_bearer_token,
    get_header,
    get_institution_meta,
    get_institution_row_cached,
    get_query_param,
    get_user_auth_context,
    insert_public_user_profile,
    invalidate_institution_cache,
    is_institution_active,
    normalize_system_role,
    parse_json_body,
    provision_supabase_auth_user_for_profile,
    raise_supabase_http_error,
    require_auth_user,
    require_supabase_auth_ready,
    require_verified_supabase_user,
    resolve_batch_department_id,
    resolve_program_for_batch,
    resolve_session_or_entry_instructor_id,
    safe_delete_optional,
    safe_insert_optional,
    safe_json_loads,
    safe_select_optional,
    scoped_uni_id,
    update_institution_meta,
    write_audit_log,
)
from app.services.elective_groups_service import _elective_course_profile
from database import hash_password, now_iso
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["institutions"])


def _build_time_structure_from_inst(
    inst: Dict[str, Any],
    inst_meta: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    from app.optimization.constraints import normalize_extended_lecture_durations

    raw_days = inst.get("working_days") or "Mon,Tue,Wed,Thu,Fri"
    working_days = [d.strip() for d in str(raw_days).split(",") if d.strip()]
    if not working_days:
        working_days = ["Mon", "Tue", "Wed", "Thu", "Fri"]
    custom_breaks = safe_json_loads(inst.get("custom_breaks"), [])
    if not isinstance(custom_breaks, list) or not custom_breaks:
        mid_start = str(inst.get("midday_break_start") or "13:00")
        mid_dur = int(inst.get("midday_break_duration") or 60)
        try:
            hh, mm = [int(x) for x in mid_start.split(":")[:2]]
            end_tot = hh * 60 + mm + mid_dur
            mid_end = f"{end_tot // 60:02d}:{end_tot % 60:02d}"
        except Exception:
            mid_end = "14:00"
        custom_breaks = [
            {
                "id": "brk-lunch",
                "name": "Midday Break & Prayer Interval",
                "startTime": mid_start,
                "endTime": mid_end,
                "days": ["Mon", "Tue", "Wed", "Thu"],
            }
        ]
    meta_ts = (
        inst_meta.get("timeStructure")
        if isinstance(inst_meta, dict) and isinstance(inst_meta.get("timeStructure"), dict)
        else {}
    )
    ext_split_raw = inst.get("extended_lecture_split_allowed")
    if ext_split_raw is None:
        ext_split_raw = meta_ts.get("extendedLectureSplitAllowed", False)
    ext_split_allowed = bool(ext_split_raw)
    ext_durs_raw = inst.get("extended_lecture_session_durations")
    if ext_durs_raw is None:
        ext_durs_raw = meta_ts.get("extendedLectureSessionDurations")
    ext_durations = normalize_extended_lecture_durations(ext_durs_raw, split_allowed=ext_split_allowed)
    return {
        "id": f"ts-{inst.get('id', 'default')}",
        "name": f"{inst.get('name', 'University')} Master Schedule Grid",
        "workingDays": working_days,
        "periodLengthMinutes": int(inst.get("period_length_minutes") or 50),
        "dayStartTime": str(inst.get("day_start_time") or "09:00"),
        "dayEndTime": str(inst.get("day_end_time") or "17:00"),
        "periods": [],
        "breaks": custom_breaks,
        "shortBreakEnabled": bool(inst.get("short_break_enabled", True)),
        "shortBreakMinutes": int(inst.get("short_break_minutes") if inst.get("short_break_minutes") is not None else 10),
        "includeBreakAfterLastSlot": bool(inst.get("include_break_after_last_slot", False)),
        "middayBreakEnabled": bool(inst.get("midday_break_enabled", True)),
        "middayBreakMode": str(inst.get("midday_break_mode") or "fixed"),
        "middayBreakStartTime": str(inst.get("midday_break_start") or "13:00"),
        "middayBreakDurationMinutes": int(inst.get("midday_break_duration") or 60),
        "labDurationMinutes": int(inst.get("lab_duration_minutes") or 180),
        "labSplitAllowed": bool(inst.get("lab_split_allowed", False)),
        "extendedLectureSplitAllowed": ext_split_allowed,
        "extendedLectureSessionDurations": ext_durations,
        "fridayEnabled": bool(inst.get("friday_enabled", "Fri" in working_days)),
        "fridayMode": str(inst.get("friday_mode") or "jummah_break"),
        "fridayStartTime": inst.get("friday_start_time") or str(inst.get("day_start_time") or "09:00"),
        "fridayEndTime": inst.get("friday_end_time") or str(inst.get("day_end_time") or "17:00"),
        "fridayBreakStartTime": str(inst.get("friday_break_start") or "13:00"),
        "fridayBreakEndTime": str(inst.get("friday_break_end") or "14:30"),
        "fridayClosingTime": str(inst.get("friday_closing_time") or "13:00"),
        "fridayCompressionScope": str(inst.get("friday_compression_scope") or "after_jummah"),
        "fridayPeriodLengthMinutes": int(inst.get("friday_period_length") or 45),
        "fridayShortBreakMinutes": int(inst.get("friday_short_break") if inst.get("friday_short_break") is not None else 5),
        "fridayAllowedBatches": safe_json_loads(inst.get("friday_allowed_batches"), []),
        "fridayAllowedDepartments": safe_json_loads(inst.get("friday_allowed_departments"), []),
        "fridayAfternoonShiftEnabled": bool(inst.get("friday_afternoon_shift_enabled", True)),
        "fridayAfternoonStartTime": str(inst.get("friday_afternoon_start_time") or inst.get("friday_break_end") or "14:30"),
    }


def _hhmm_to_12h(hhmm: str) -> str:
    try:
        hh, mm = [int(x) for x in str(hhmm).split(":")[:2]]
        suffix = "PM" if hh >= 12 else "AM"
        h12 = 12 if (hh % 12) == 0 else (hh % 12)
        return f"{h12}:{mm:02d} {suffix}"
    except Exception:
        return str(hhmm)


def _format_entry_time_slot(start_hhmm: str, end_hhmm: str) -> str:
    try:
        sh, sm = [int(x) for x in str(start_hhmm).split(":")[:2]]
        eh, em = [int(x) for x in str(end_hhmm).split(":")[:2]]
        s_suf = "PM" if sh >= 12 else "AM"
        e_suf = "PM" if eh >= 12 else "AM"
        sh12 = 12 if (sh % 12) == 0 else (sh % 12)
        eh12 = 12 if (eh % 12) == 0 else (eh % 12)
        if s_suf == e_suf:
            return f"{sh12}:{sm:02d} – {eh12}:{em:02d} {e_suf}"
        return f"{sh12}:{sm:02d} {s_suf} – {eh12}:{em:02d} {e_suf}"
    except Exception:
        return f"{start_hhmm} – {end_hhmm}"


def _build_workspace_payload(
    client: Any,
    inst_id: str,
    auth_user: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    wave1 = run_parallel(
        {
            "inst": lambda: client.select_one("institutions", filters={"id": f"eq.{inst_id}"}),
            "campuses": lambda: safe_select_optional(client, "campuses", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.asc"),
            "buildings": lambda: safe_select_optional(client, "buildings", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.asc"),
            "semesters": lambda: client.select("semesters", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.asc"),
            "departments": lambda: client.select("departments", filters={"institution_id": f"eq.{inst_id}"}, order="code.asc"),
            "programs": lambda: client.select("academic_programs", filters={"institution_id": f"eq.{inst_id}"}, order="code.asc"),
            "classrooms": lambda: client.select("classrooms", filters={"institution_id": f"eq.{inst_id}"}, order="code.asc"),
            "laboratories": lambda: client.select("laboratories", filters={"institution_id": f"eq.{inst_id}"}, order="code.asc"),
            "room_equip": lambda: client.select("room_equipment_capacities", filters={"institution_id": f"eq.{inst_id}"}),
            "courses": lambda: client.select("courses", filters={"institution_id": f"eq.{inst_id}"}, order="code.asc"),
            "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{inst_id}"}, order="name.asc"),
            "inst_avails": lambda: client.select("instructor_availability", filters={"institution_id": f"eq.{inst_id}"}),
            "inst_prefs": lambda: client.select("instructor_preferences", filters={"institution_id": f"eq.{inst_id}"}),
            "meta": lambda: get_institution_meta(client, inst_id),
            "academic_batches": lambda: safe_select_optional(client, "academic_batches", filters={"institution_id": f"eq.{inst_id}"}, order="batch_code.asc"),
            "batches": lambda: client.select("batches", filters={"institution_id": f"eq.{inst_id}"}, order="code.asc"),
            "all_users": lambda: safe_select_optional(client, "users", filters={"institution_id": f"eq.{inst_id}"}, select="id,batch_id,role,is_active"),
            "student_records": lambda: safe_select_optional(client, "students", filters={"institution_id": f"eq.{inst_id}"}, select="id,user_id,batch_id"),
            "enrollments": lambda: safe_select_optional(client, "course_enrollments", filters={"institution_id": f"eq.{inst_id}"}),
            "elective_groups": lambda: safe_select_optional(client, "elective_groups", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.asc"),
            "elective_group_members": lambda: safe_select_optional(client, "elective_group_members", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.asc"),
            "sessions": lambda: client.select("course_sessions", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.asc"),
            "constraints": lambda: client.select("scheduling_constraints", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.asc"),
            "versions": lambda: client.select("timetable_versions", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.desc,id.desc", limit=20),
            "published_versions": lambda: client.select("timetable_versions", filters={"institution_id": f"eq.{inst_id}", "status": "eq.published"}, order="created_at.desc,id.desc", limit=5),
            "opt_runs": lambda: client.select("optimization_runs", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.desc", limit=25),
            "proposals": lambda: client.select("rescheduling_proposals", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.desc", limit=25),
            "sched_proposals": lambda: safe_select_optional(client, "schedule_proposals", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.desc", limit=50),
            "audit_logs": lambda: safe_select_optional(client, "audit_logs", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.desc", limit=100),
            "import_history": lambda: safe_select_optional(client, "import_history", filters={"institution_id": f"eq.{inst_id}"}, order="created_at.desc", limit=30),
        }
    )

    inst = wave1["inst"]
    if not inst:
        raise HTTPException(status_code=404, detail={"error": "Institution not found."})

    campuses = wave1["campuses"]
    buildings = wave1["buildings"]
    semesters = wave1["semesters"]
    departments = wave1["departments"]
    programs = wave1["programs"]
    classrooms = wave1["classrooms"]
    laboratories = wave1["laboratories"]
    room_equip = wave1["room_equip"]
    courses = wave1["courses"]
    instructors = wave1["instructors"]
    inst_avails = wave1["inst_avails"]
    inst_prefs = wave1["inst_prefs"]
    meta = wave1["meta"]
    academic_batches_rows = wave1["academic_batches"]
    batches = wave1["batches"]
    all_users = wave1["all_users"]
    student_users = [u for u in all_users if normalize_system_role(u.get("role")) in ("student", "br")]
    student_records = wave1["student_records"]
    enrollments = wave1["enrollments"]
    elective_groups_rows = wave1["elective_groups"]
    elective_members_rows = wave1["elective_group_members"]
    sessions = wave1["sessions"]
    constraints = wave1["constraints"]
    versions = list(wave1["versions"] or [])
    seen_ver_ids = {v["id"] for v in versions if isinstance(v, dict) and v.get("id")}
    for pv in wave1.get("published_versions") or []:
        if isinstance(pv, dict) and pv.get("id") and pv["id"] not in seen_ver_ids:
            versions.append(pv)
            seen_ver_ids.add(pv["id"])
    opt_runs = wave1["opt_runs"]
    proposals = wave1["proposals"]
    sched_proposals = wave1["sched_proposals"]
    audit_logs = wave1["audit_logs"]
    import_history = wave1["import_history"]

    wave2_tasks: Dict[str, Any] = {}
    for idx, v in enumerate(versions):
        vid = v.get("id")
        if vid:
            wave2_tasks[f"entries_{idx}"] = (
                lambda v_id=vid: client.select(
                    "timetable_entries",
                    filters={"timetable_version_id": f"eq.{v_id}"},
                    order="meeting_index.asc,id.asc",
                )
            )
    if not sched_proposals:
        wave2_tasks["fb_rows"] = lambda: client.select(
            "feedback",
            filters={"institution_id": f"eq.{inst_id}", "category": "eq.schedule_proposal"},
            order="created_at.desc",
            limit=50,
        )
    wave2 = run_parallel(wave2_tasks) if wave2_tasks else {}

    if not sched_proposals:
        for fb in wave2.get("fb_rows", []):
            parsed = safe_json_loads(fb.get("comment"), None)
            if isinstance(parsed, dict) and parsed.get("title"):
                sched_proposals.append(
                    {
                        "id": parsed.get("id") or fb["id"],
                        "title": parsed.get("title"),
                        "category": parsed.get("category") or "General",
                        "description": parsed.get("description") or "",
                        "target_slot": parsed.get("targetSlot") or "",
                        "submitted_by": parsed.get("submittedBy") or "Campus Community",
                        "created_at": parsed.get("createdAt") or fb.get("created_at"),
                        "status": parsed.get("status") or "Open",
                        "votes_approve": parsed.get("votesApprove") or 0,
                        "votes_revise": parsed.get("votesRevise") or 0,
                        "voters": parsed.get("voters") or {},
                    }
                )

    entries_by_ver: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for idx in range(len(versions)):
        for e in wave2.get(f"entries_{idx}", []):
            entries_by_ver[e["timetable_version_id"]].append(e)

    equip_by_room: Dict[str, List[str]] = defaultdict(list)
    for eq in room_equip:
        eq_room_id = eq.get("classroom_id") or eq.get("laboratory_id") or eq.get("room_id")
        if eq_room_id and eq.get("equipment_name"):
            equip_by_room[str(eq_room_id)].append(eq["equipment_name"])

    bld_by_name = {str(b.get("name") or "").lower(): b["id"] for b in buildings}
    bld_by_code = {str(b.get("code") or "").lower(): b["id"] for b in buildings}
    dept_by_id = {d["id"]: d for d in departments}
    dept_by_code = {str(d.get("code") or "").upper(): d for d in departments}
    prog_by_dept: Dict[str, str] = {}
    for p in programs:
        if p.get("department_id") and p["department_id"] not in prog_by_dept:
            prog_by_dept[p["department_id"]] = p["id"]

    mapped_campuses = [
        {
            "id": c["id"],
            "name": c["name"],
            "code": c["code"],
            "address": c.get("address") or "",
        }
        for c in campuses
    ]
    if not mapped_campuses:
        mapped_campuses = [
            {
                "id": f"camp-{inst_id}",
                "name": inst.get("campus_name") or "Main Campus",
                "code": inst.get("campus_code") or "MAIN",
                "address": inst.get("campus_name") or "Main Campus",
            }
        ]
    default_campus_id = mapped_campuses[0]["id"]

    mapped_buildings = [
        {
            "id": b["id"],
            "campusId": b.get("campus_id") or default_campus_id,
            "name": b["name"],
            "code": b["code"],
            "floors": int(b.get("floors") or 1),
        }
        for b in buildings
    ]
    default_bld_id = mapped_buildings[0]["id"] if mapped_buildings else ""

    mapped_terms = [
        {
            "id": s["id"],
            "name": s["name"],
            "code": s["code"],
            "academicYear": s.get("academic_year") or inst.get("academic_year") or "2026–2027",
            "startDate": str(s.get("start_date") or "2026-09-01"),
            "endDate": str(s.get("end_date") or "2026-12-20"),
            "status": s.get("status") or ("active" if s.get("is_active", True) else "archived"),
            "weeksCount": int(s.get("weeks_count") or 16),
            "departmentIds": safe_json_loads(s.get("department_ids"), []),
        }
        for s in semesters
    ]

    mapped_depts = [
        {
            "id": d["id"],
            "name": d["name"],
            "code": d["code"],
            "school": d.get("school") or d.get("faculty_name") or "Engineering & Computing",
            "colorHex": d.get("color_hex") or "#171717",
            "subDepartments": safe_json_loads(d.get("sub_departments"), []),
        }
        for d in departments
    ]

    mapped_programs = [
        {
            "id": p["id"],
            "departmentId": p.get("department_id") or "",
            "name": p["name"],
            "code": p["code"],
            "degreeLevel": (
                "Undergraduate"
                if p.get("degree_level") in ("BS", "BE", "Associate", "Diploma", "Undergraduate")
                else ("Postgraduate" if p.get("degree_level") in ("PhD", "Postgraduate") else "Graduate")
            ),
            "totalSemesters": int(p.get("total_semesters") or 8),
        }
        for p in programs
    ]

    mapped_rooms: List[Dict[str, Any]] = []
    for r in classrooms:
        b_name = str(r.get("building") or "").lower()
        mapped_rooms.append(
            {
                "id": r["id"],
                "buildingId": r.get("building_id") or bld_by_name.get(b_name) or bld_by_code.get(b_name) or default_bld_id,
                "code": r["code"],
                "name": r["name"],
                "building": r.get("building") or "Main Academic Block",
                "floor": int(r.get("floor") or 1),
                "capacity": int(r.get("capacity") or 60),
                "type": r.get("room_type") or "lecture",
                "equipment": equip_by_room.get(r["id"]) or ["Projector"],
                "isAccessible": bool(r.get("is_accessible", True)),
                "isAvailable": bool(r.get("is_available", True)),
            }
        )
    for l in laboratories:
        b_name = str(l.get("building") or "").lower()
        l_eq = l.get("equipment") if isinstance(l.get("equipment"), list) and l.get("equipment") else equip_by_room.get(l["id"], ["Workstations"])
        mapped_rooms.append(
            {
                "id": l["id"],
                "buildingId": l.get("building_id") or bld_by_name.get(b_name) or bld_by_code.get(b_name) or default_bld_id,
                "code": l["code"],
                "name": l["name"],
                "building": l.get("building") or "Engineering Lab Complex",
                "floor": 1,
                "capacity": int(l.get("capacity") or 40),
                "type": "lab",
                "equipment": l_eq,
                "isAccessible": bool(l.get("is_accessible", True)),
                "isAvailable": bool(l.get("is_available", True)),
                "assignedLabEngineerId": l.get("assigned_lab_engineer_id") or undefined_to_none(),
            }
        )

    avail_by_inst: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for a in inst_avails:
        if not a.get("is_available", True):
            avail_by_inst[a["instructor_id"]].append(
                {
                    "day": a["day_of_week"],
                    "timeSlot": f"{a['start_time']} - {a['end_time']}",
                    "reason": a.get("reason") or "Unavailable",
                }
            )
    pref_by_inst = {p["instructor_id"]: p for p in inst_prefs}

    mapped_instructors = []
    for ins in instructors:
        pref = pref_by_inst.get(ins["id"], {})
        mapped_instructors.append(
            {
                "id": ins["id"],
                "departmentId": ins.get("department_id") or "",
                "subDepartment": ins.get("sub_department") or "",
                "staffRole": ins.get("staff_role") or "faculty",
                "staffCode": ins.get("staff_code") or "",
                "isActive": bool(ins.get("is_active", True)),
                "qualifiedCourseIds": safe_json_loads(ins.get("qualified_course_ids"), []),
                "name": ins["name"],
                "email": ins.get("email") or "",
                "title": ins.get("designation") or "Assistant Professor",
                "maxWeeklyHours": int(pref.get("max_weekly_hours") or ins.get("max_weekly_hours") or 50),
                "maxConsecutiveHours": int(pref.get("avoid_back_to_back_more_than") or ins.get("max_daily_classes") or 3),
                "maxDailyClasses": int(ins.get("max_daily_classes") or 3),
                "preferredDays": pref.get("preferred_days") or ["Mon", "Tue", "Wed", "Thu", "Fri"],
                "preferredStartTime": pref.get("preferred_start_time") or "09:00",
                "preferredEndTime": pref.get("preferred_end_time") or "17:00",
                "preferCompactSchedule": bool(pref.get("prefer_compact_schedule", True)),
                "notes": pref.get("notes") or "",
                "unavailableSlots": avail_by_inst.get(ins["id"], []),
                "userId": ins.get("user_id"),
            }
        )

    sessions_by_course: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for s in sessions:
        if s.get("course_id"):
            sessions_by_course[s["course_id"]].append(s)

    enrolled_by_course: Dict[str, List[str]] = defaultdict(list)
    for enr in enrollments:
        cid = str(enr.get("course_id") or "")
        bid = str(enr.get("batch_id") or "")
        if cid and bid and bid not in enrolled_by_course[cid]:
            enrolled_by_course[cid].append(bid)

    mapped_courses = []
    for c in courses:
        c_sessions = sessions_by_course.get(c["id"], [])
        first_lec = next((s for s in c_sessions if str(s.get("session_type") or "").lower() != "lab"), None)
        first_lab = next((s for s in c_sessions if str(s.get("session_type") or "").lower() == "lab"), None)
        lec_h = int(c.get("lecture_hours_per_week") if c.get("lecture_hours_per_week") is not None else (c.get("lecture_credit_hours") or 0))
        lab_h = int(c.get("lab_hours_per_week") if c.get("lab_hours_per_week") is not None else ((c.get("lab_credit_hours") or 0) * 3))
        lec_cr = int(c.get("lecture_credit_hours") if c.get("lecture_credit_hours") is not None else lec_h)
        lab_cr = int(c.get("lab_credit_hours") if c.get("lab_credit_hours") is not None else (round(lab_h / 3) if lab_h else 0))
        raw_ct = str(c.get("course_type") or "").strip().lower()
        if raw_ct in ("lecture", "lab", "lecture_lab", "extended_lecture"):
            ct = raw_ct
        elif lec_h > 0 and lab_h > 0:
            ct = "lecture_lab"
        elif lab_h > 0:
            ct = "lab"
        else:
            ct = "lecture"
        mapped_courses.append(
            {
                "id": c["id"],
                "departmentId": c.get("department_id") or "",
                "programId": c.get("program_id") or "",
                "subDepartment": c.get("sub_department") or "",
                "code": c["code"],
                "title": c["title"],
                "courseType": ct,
                "creditHours": int(c.get("credit_hours") or max(1, lec_cr + lab_cr)),
                "lectureCredits": lec_cr,
                "labCredits": lab_cr,
                "weeklyContactHours": lec_h + lab_h,
                "lectureHours": lec_h,
                "labHours": lab_h,
                "requiredRoomType": c.get("required_room_type") or ("lab" if ct == "lab" else "lecture"),
                "assignedInstructorId": c.get("assigned_instructor_id") or "",
                "assignedLabEngineerId": "" if ct == "extended_lecture" else (c.get("assigned_lab_engineer_id") or ""),
                "assignedBatchId": c.get("assigned_batch_id") or "",
                "enrolledBatchIds": enrolled_by_course.get(c["id"], []),
                "semester": c.get("semester_number"),
                "labSessionMode": c.get("lab_session_mode") or "continuous",
                "isElective": bool(c.get("is_elective", not c.get("is_compulsory", True))),
                "electivePoolName": c.get("elective_pool_name") or "",
            }
        )

    active_term_id = mapped_terms[0]["id"] if mapped_terms else ""

    # Compute real enrolled student counts per section (deduplicated across users & students rows)
    section_member_keys: Dict[str, Set[str]] = defaultdict(set)
    for su in student_users:
        if su.get("is_active") is False:
            continue
        bid = str(su.get("batch_id") or "").strip()
        uid = str(su.get("id") or "").strip()
        if bid and uid:
            section_member_keys[bid].add(f"u:{uid}")
    for sr in student_records:
        bid = str(sr.get("batch_id") or "").strip()
        uid = str(sr.get("user_id") or "").strip()
        sid = str(sr.get("id") or "").strip()
        if bid and (uid or sid):
            section_member_keys[bid].add(f"u:{uid}" if uid else f"s:{sid}")

    # Build unified Academic Batches map (University -> Department -> Program -> Batch -> Section)
    mapped_ab_by_id: Dict[str, Dict[str, Any]] = {}
    ab_key_to_id: Dict[tuple[str, str], str] = {}

    def _add_ab_item(row: Dict[str, Any]) -> Optional[str]:
        ab_id = str(row.get("id") or "").strip()
        b_code = str(row.get("batch_code") or row.get("batchCode") or "").strip().upper()
        if not ab_id or not b_code:
            return None
        p_id = str(row.get("program_id") or row.get("programId") or "").strip()
        d_id = str(row.get("department_id") or row.get("departmentId") or "").strip()
        if not d_id and p_id:
            p_match = next((p for p in programs if str(p.get("id") or "") == p_id), None)
            if p_match:
                d_id = str(p_match.get("department_id") or "")
        mapped_ab_by_id[ab_id] = {
            "id": ab_id,
            "departmentId": d_id,
            "programId": p_id,
            "termId": str(row.get("term_id") or row.get("termId") or active_term_id),
            "batchCode": b_code,
            "name": str(row.get("name") or b_code),
            "year": int(row.get("year") or 1),
            "semester": int(row.get("semester") or 1),
            "academicYear": int(row.get("academic_year") or row.get("academicYear") or 2026),
        }
        ab_key_to_id[(p_id, b_code)] = ab_id
        return ab_id

    for ab in academic_batches_rows:
        _add_ab_item(ab)
    for mb in (meta.get("academicBatches") or [] if isinstance(meta.get("academicBatches"), list) else []):
        if isinstance(mb, dict) and str(mb.get("id") or "") not in mapped_ab_by_id:
            _add_ab_item(mb)

    mapped_groups = []
    for b in batches:
        d_code = str(b.get("department_code") or "").upper()
        resolved_dept_id = resolve_batch_department_id(b, departments, programs)
        resolved_prog = resolve_program_for_batch(b, programs, resolved_dept_id)
        prog_id = str(b.get("program_id") or (resolved_prog["id"] if resolved_prog else "") or "")
        b_code = str(b.get("batch_code") or (b["code"].split("-")[0] if "-" in b["code"] else b["code"]) or "").strip().upper()

        ab_id = str(b.get("academic_batch_id") or "").strip()
        if not ab_id or ab_id not in mapped_ab_by_id:
            ab_id = ab_key_to_id.get((prog_id, b_code), "")
        if not ab_id and b_code:
            p_slug = re.sub(r"[^a-z0-9]+", "-", (prog_id or resolved_dept_id or "gen").lower()).strip("-")[:18]
            b_slug = re.sub(r"[^a-z0-9]+", "-", b_code.lower()).strip("-")[:16]
            syn_id = f"abat-{p_slug}-{b_slug}"
            ab_id = _add_ab_item(
                {
                    "id": syn_id,
                    "department_id": resolved_dept_id,
                    "program_id": prog_id,
                    "term_id": b.get("term_id") or active_term_id,
                    "batch_code": b_code,
                    "name": b_code,
                    "year": int(b.get("year") or 1),
                    "semester": int(b.get("semester") or 1),
                    "academic_year": int(b.get("academic_year") or 2026),
                }
            ) or ""

        mapped_groups.append(
            {
                "id": b["id"],
                "programId": prog_id,
                "departmentId": resolved_dept_id,
                "academicBatchId": ab_id,
                "termId": b.get("term_id") or active_term_id,
                "batchCode": b_code,
                "name": b["name"],
                "code": b["code"],
                "year": int(b.get("year") or 1),
                "semester": int(b.get("semester") or 1),
                "section": b.get("section") or b.get("sections_list") or "A",
                "departmentCode": d_code,
                "academicYear": int(b.get("academic_year") or 2026),
                "homeRoom": b.get("home_room") or "",
                "size": int(b.get("student_count") or 60),
                "enrolledStudentCount": len(section_member_keys.get(str(b["id"]), set())),
                "sharedCourseIds": safe_json_loads(b.get("shared_course_ids"), []),
            }
        )

    mapped_academic_batches = sorted(
        mapped_ab_by_id.values(),
        key=lambda x: (str(x.get("batchCode") or ""), str(x.get("programId") or "")),
    )

    # Index elective groups and memberships for sections, scenarios, and role-safe workspace payload
    viewer_role = normalize_system_role((auth_user or {}).get("role")) if auth_user else ""
    viewer_uid = str((auth_user or {}).get("userId") or "").strip()
    is_student_viewer = viewer_role in ("student", "br")
    is_admin_viewer = viewer_role in ("super_admin", "university_admin", "timetable_manager", "department_admin")

    course_by_id_map = {str(c.get("id") or ""): c for c in courses if c.get("id")}
    inst_by_id_map = {str(i.get("id") or ""): i for i in instructors if i.get("id")}
    lab_by_id_map = {str(l.get("id") or ""): l for l in laboratories if l.get("id")}
    batch_by_id_map = {str(b.get("id") or ""): b for b in batches if b.get("id")}
    term_by_id_map = {str(t.get("id") or ""): t for t in semesters if t.get("id")}
    eg_by_id = {str(g.get("id") or ""): g for g in elective_groups_rows if g.get("id")}
    eg_member_ids_by_group: Dict[str, List[str]] = defaultdict(list)
    eg_home_batch_ids_by_group: Dict[str, List[str]] = defaultdict(list)
    eg_students_by_batch: Dict[str, Set[str]] = defaultdict(set)
    eg_source_counts: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for m in elective_members_rows:
        gid = str(m.get("elective_group_id") or "").strip()
        sid = str(m.get("student_id") or "").strip()
        hb = str(m.get("home_batch_id") or "").strip()
        if not gid or not sid:
            continue
        if sid not in eg_member_ids_by_group[gid]:
            eg_member_ids_by_group[gid].append(sid)
        if hb:
            if hb not in eg_home_batch_ids_by_group[gid]:
                eg_home_batch_ids_by_group[gid].append(hb)
            eg_students_by_batch[hb].add(sid)
        hb_label = str((batch_by_id_map.get(hb) or {}).get("code") or "Other")
        eg_source_counts[gid][hb_label] += 1

    eg_source_summary_by_id: Dict[str, str] = {
        gid: ", ".join(f"{lbl} ({cnt})" for lbl, cnt in sorted(counts.items(), key=lambda x: (-x[1], x[0])))
        for gid, counts in eg_source_counts.items()
    }
    session_eg_by_id: Dict[str, str] = {
        str(s.get("id") or ""): str(s.get("elective_group_id") or "").strip()
        for s in sessions
        if s.get("id") and s.get("elective_group_id")
    }

    mapped_elective_groups: List[Dict[str, Any]] = []
    for g in elective_groups_rows:
        gid = str(g.get("id") or "")
        if not gid:
            continue
        m_ids = eg_member_ids_by_group.get(gid, [])
        hb_ids = eg_home_batch_ids_by_group.get(gid, [])
        if is_student_viewer and (not viewer_uid or viewer_uid not in m_ids):
            continue
        crs = course_by_id_map.get(str(g.get("course_id") or ""), {})
        ct, _, _, _, _, req_lab = _elective_course_profile(crs)
        is_ext_c = ct == "extended_lecture"
        g_inst_id = str(g.get("instructor_id") or "").strip() or None
        g_eng_id = None if not req_lab else (str(g.get("lab_engineer_id") or "").strip() or None)
        g_lab_id = None if not req_lab else (str(g.get("assigned_lab_id") or "").strip() or None)
        t_obj = term_by_id_map.get(str(g.get("term_id") or active_term_id), {})
        d_id = str(g.get("department_id") or crs.get("department_id") or "")
        d_obj = dept_by_id.get(d_id, {})
        mapped_elective_groups.append(
            {
                "id": gid,
                "universityId": inst_id,
                "courseId": str(g.get("course_id") or ""),
                "courseCode": str(crs.get("code") or ""),
                "courseTitle": str(crs.get("title") or ""),
                "courseType": ct,
                "requiresLab": req_lab,
                "isExtendedLecture": is_ext_c,
                "termId": str(g.get("term_id") or active_term_id),
                "termName": str(t_obj.get("name") or ""),
                "departmentId": d_id,
                "departmentCode": str(d_obj.get("code") or ""),
                "departmentName": str(d_obj.get("name") or ""),
                "name": str(g.get("name") or ""),
                "groupCode": str(g.get("group_code") or ""),
                "capacity": int(g.get("capacity") or 40),
                "enrolledCount": len(m_ids),
                "sourceSectionsSummary": eg_source_summary_by_id.get(gid, ""),
                "instructorId": g_inst_id,
                "instructorName": str(inst_by_id_map.get(g_inst_id or "", {}).get("name") or ""),
                "labEngineerId": g_eng_id,
                "labEngineerName": str(inst_by_id_map.get(g_eng_id or "", {}).get("name") or ""),
                "assignedLabId": g_lab_id,
                "assignedLabName": str(lab_by_id_map.get(g_lab_id or "", {}).get("name") or ""),
                "isActive": bool(g.get("is_active", True)),
                "enrolledStudentIds": m_ids if is_admin_viewer else ([viewer_uid] if (viewer_uid and viewer_uid in m_ids) else []),
                "enrolledHomeBatchIds": hb_ids if is_admin_viewer else [],
            }
        )

    inst_resolver = build_component_instructor_resolver(courses, sessions, elective_groups_rows)
    mapped_sections = []
    for s in sessions:
        slot_json = safe_json_loads(s.get("assigned_slot_json"), None)
        if not slot_json and s.get("assigned_day") and s.get("assigned_start_time") and s.get("assigned_room_id"):
            slot_json = {
                "day": s["assigned_day"],
                "startTime24": s["assigned_start_time"],
                "timeSlot": s["assigned_start_time"],
                "roomId": s["assigned_room_id"],
                "durationMinutes": int(s.get("duration_minutes") or 50),
                "sessionType": "Lab" if str(s.get("session_type", "")).lower() == "lab" else "Lecture",
                "spanSlots": int(s.get("span_slots") or 1),
            }
        s_is_ext = str(s.get("component_type") or "").lower() == "extended_lecture" or "extended" in str(s.get("session_type") or "").lower()
        s_is_lab = (not s_is_ext) and (str(s.get("session_type") or "").lower() == "lab" or str(s.get("component_type") or "").lower() == "lab")
        s_eg_id = str(s.get("elective_group_id") or "").strip()
        eg_obj = eg_by_id.get(s_eg_id) if s_eg_id else None
        eg_m_ids = eg_member_ids_by_group.get(s_eg_id, []) if s_eg_id else []
        eg_hb_ids = eg_home_batch_ids_by_group.get(s_eg_id, []) if s_eg_id else []
        if is_student_viewer and s_eg_id and (not viewer_uid or viewer_uid not in eg_m_ids):
            # Hide unenrolled elective group sections from student/BR payloads
            continue
        resolved_s_inst = resolve_session_or_entry_instructor_id(s, inst_resolver, term_id=active_term_id)
        sec_payload = {
            "id": s["id"],
            "courseId": s["course_id"],
            "termId": s.get("term_id") or active_term_id,
            "programId": s.get("program_id") or "",
            "sectionNumber": (eg_obj.get("group_code") if eg_obj else None) or s.get("section_code") or "A",
            "expectedEnrollment": max(len(eg_m_ids), int(s.get("expected_students") or 1)) if eg_obj else int(s.get("expected_students") or 60),
            "instructorId": resolved_s_inst,
            "labEngineerId": "" if not s_is_lab else (s.get("lab_engineer_id") or ""),
            "assignedLabId": "" if not s_is_lab else (s.get("assigned_lab_id") or ""),
            "assignmentStatus": s.get("assignment_status") or "unassigned",
            "validationErrors": safe_json_loads(s.get("validation_errors"), []),
            "studentGroupId": f"eg::{s_eg_id}" if eg_obj else (s.get("batch_id") or ""),
            "sharedGroupIds": [] if eg_obj else safe_json_loads(s.get("shared_group_ids"), []),
            "sessionType": "Extended Lecture" if s_is_ext else ("Lab" if s_is_lab else "Lecture"),
            "componentType": s.get("component_type") or ("extended_lecture" if s_is_ext else ("lab" if s_is_lab else "lecture")),
            "isAtomicSession": bool(s.get("is_atomic_session", s_is_lab)),
            "spanSlots": int(s.get("span_slots") or (3 if (s_is_lab or s_is_ext) else 1)),
            "sessionsPerWeek": int(s.get("sessions_per_week") or (1 if (s_is_lab or s_is_ext) else 3)),
            "assignedSlot": slot_json,
            "isLocked": bool(s.get("is_locked", False)),
        }
        if eg_obj:
            sec_payload["electiveGroupId"] = s_eg_id
            sec_payload["electiveGroupName"] = str(eg_obj.get("name") or "")
            sec_payload["electiveGroupCode"] = str(eg_obj.get("group_code") or "")
            sec_payload["enrolledCount"] = len(eg_m_ids)
            sec_payload["expectedStudents"] = max(1, len(eg_m_ids))
            sec_payload["sourceSectionsSummary"] = eg_source_summary_by_id.get(s_eg_id, "")
            sec_payload["enrolledStudentIds"] = eg_m_ids if is_admin_viewer else ([viewer_uid] if (viewer_uid and viewer_uid in eg_m_ids) else [])
            sec_payload["enrolledHomeBatchIds"] = eg_hb_ids if is_admin_viewer else []
        elif is_admin_viewer:
            s_bid = str(s.get("batch_id") or "").strip()
            sec_payload["electiveConflictStudentIds"] = sorted(eg_students_by_batch.get(s_bid, set()))
        mapped_sections.append(sec_payload)

    mapped_constraints = [
        {
            "id": c["id"],
            "code": c.get("code") or c["id"].upper(),
            "name": c["name"],
            "description": c.get("description") or "",
            "kind": c.get("kind") or ("hard" if str(c.get("category", "")).startswith("hard") else "soft"),
            "enabled": bool(c.get("is_enabled", True)),
            "weight": float(c.get("weight") or 1.0),
            "category": (
                c.get("category")
                if c.get("category") in ("instructor", "room", "student", "facility", "temporal")
                else (
                    "instructor" if "instructor" in str(c.get("category", ""))
                    else ("room" if "room" in str(c.get("category", "")) else "student")
                )
            ),
        }
        for c in constraints
    ]

    mapped_scenarios = []
    for v in versions:
        v_id = v["id"]
        v_term_id = str(v.get("semester_id") or active_term_id or "")
        raw_v_entries = entries_by_ver.get(v_id, [])
        v_entries: List[Dict[str, Any]] = []
        assignments: Dict[str, Any] = {}
        for idx, e in enumerate(raw_v_entries):
            e_eg_id = str(e.get("elective_group_id") or session_eg_by_id.get(str(e.get("course_session_id") or "")) or "").strip()
            e_m_ids = eg_member_ids_by_group.get(e_eg_id, []) if e_eg_id else []
            if is_student_viewer and e_eg_id and (not viewer_uid or viewer_uid not in e_m_ids):
                continue
            eg_meta = eg_by_id.get(e_eg_id, {}) if e_eg_id else {}
            resolved_e_inst = resolve_session_or_entry_instructor_id(e, inst_resolver, term_id=v_term_id)
            enriched_e = {
                **e,
                **({"instructor_id": resolved_e_inst} if resolved_e_inst and not e.get("instructor_id") else {}),
                **({
                    "elective_group_id": e_eg_id,
                    "electiveGroupId": e_eg_id,
                    "electiveGroupName": str(e.get("elective_group_name") or eg_meta.get("name") or ""),
                    "electiveGroupCode": str(eg_meta.get("group_code") or e.get("section_code") or ""),
                    "enrolledCount": len(e_m_ids),
                    "sourceSectionsSummary": eg_source_summary_by_id.get(e_eg_id, ""),
                } if e_eg_id else {}),
            }
            v_entries.append(enriched_e)
            sec_id = str(e.get("course_session_id") or f"entry-{idx}")
            is_ext_e = str(e.get("component_type", "")).lower() == "extended_lecture" or "extended" in str(e.get("session_type", "")).lower()
            is_lab = (not is_ext_e) and (str(e.get("session_type", "")).lower() == "lab" or str(e.get("component_type", "")).lower() == "lab")
            dur = int(e.get("duration_minutes") or (180 if (is_lab or is_ext_e) else 50))
            a_item: Dict[str, Any] = {
                "day": e["day_of_week"],
                "timeSlot": _format_entry_time_slot(e["start_time"], e["end_time"]),
                "roomId": e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id") or "",
                "durationMinutes": dur,
                "sessionType": "Extended Lecture" if is_ext_e else ("Lab" if is_lab else "Lecture"),
                "spanSlots": 3 if (is_lab or is_ext_e) else 1,
                "startTime24": e["start_time"],
                "endTime24": e["end_time"],
                "slotSource": e.get("slot_source") or "regular",
                **({"instructorId": resolved_e_inst} if resolved_e_inst else {}),
            }
            if e_eg_id:
                a_item["electiveGroupId"] = e_eg_id
                a_item["electiveGroupName"] = enriched_e["electiveGroupName"]
                a_item["electiveGroupCode"] = enriched_e["electiveGroupCode"]
                a_item["enrolledCount"] = enriched_e["enrolledCount"]
            assignments[sec_id] = a_item
        mapped_scenarios.append(
            {
                "id": v_id,
                "termId": v.get("semester_id") or active_term_id,
                "name": v["name"],
                "version": v.get("version_number") or "1.0.0",
                "status": v.get("status") if v.get("status") in ("draft", "published", "archived") else "draft",
                "createdAt": v["created_at"],
                "updatedAt": v.get("updated_at") or v["created_at"],
                "author": v.get("created_by") or "Registrar",
                "metrics": {
                    "clashCount": int(v.get("hard_violations_count") or 0),
                    "satisfactionScore": float(v.get("student_satisfaction_score") or v.get("overall_fitness_score") or 0),
                    "roomUtilizationPercent": float(v.get("room_utilization_score") or 0),
                    "instructorSatisfaction": float(v.get("instructor_satisfaction_score") or 0),
                    "studentTransitScore": float(v.get("fairness_score") or 0),
                },
                "assignments": assignments,
                "timetableEntries": v_entries,
            }
        )

    mapped_feedback_polls = [
        {
            "id": fp["id"],
            "title": fp["title"],
            "category": fp.get("category") or "General",
            "description": fp["description"],
            "targetSlot": fp.get("target_slot") or "",
            "submittedBy": fp.get("submitted_by") or "Campus Member",
            "createdAt": fp["created_at"],
            "status": fp.get("status") or "Open",
            "votesApprove": int(fp.get("votes_approve") or 0),
            "votesRevise": int(fp.get("votes_revise") or 0),
            "voters": safe_json_loads(fp.get("voters"), {}),
        }
        for fp in sched_proposals
    ]

    mapped_audit = [
        {
            "id": a["id"],
            "timestamp": a["created_at"],
            "userId": a.get("user_id") or "system",
            "userName": a.get("user_name") or "Administrator",
            "action": a["action"],
            "entityType": a["entity_type"],
            "entityId": a["entity_id"],
            "summary": a["summary"],
            "previousValue": a.get("previous_value"),
            "newValue": a.get("new_value"),
        }
        for a in audit_logs
    ]

    inst_active = is_institution_active(client, inst_id, inst_row=inst, meta=meta)
    ob_status = compute_onboarding_status(
        client,
        inst_id,
        inst_row=inst,
        meta=meta,
        preloaded={
            "departments": departments,
            "academic_programs": programs,
            "batches": batches,
            "classrooms": classrooms,
            "laboratories": laboratories,
            "semesters": semesters,
            "instructors": instructors,
            "courses": courses,
            "users": all_users,
        },
    )

    time_structure = _build_time_structure_from_inst(inst, meta)
    profile = {
        "universityId": inst["id"],
        "universityName": inst["name"],
        "universityCode": inst["code"],
        "campusCode": inst.get("campus_code") or mapped_campuses[0]["code"],
        "campusName": inst.get("campus_name") or "Main Campus",
        "accreditation": inst.get("accreditation") or "Accredited University",
        "registrarName": inst.get("registrar_name") or "University Registrar",
        "registrarEmail": inst.get("registrar_email") or "registrar@university.edu",
        "autoConflictSweep": bool(inst.get("auto_conflict_sweep", True)),
        "defaultSessionMinutes": int(inst.get("default_session_minutes") or inst.get("period_length_minutes") or 50),
        "timetableManagementPolicy": inst.get("timetable_management_policy") or "whole_university",
        "activeTermIds": safe_json_loads(inst.get("active_term_ids"), [t["id"] for t in mapped_terms if t["status"] == "active"]),
        "academicYear": inst.get("academic_year") or "2026–2027",
        "currentTerm": inst.get("current_term") or "Fall Semester 2026",
        "isActive": inst_active,
        "onboardingCompleted": ob_status["completed"],
    }

    return {
        "institution": profile,
        "onboardingStatus": ob_status,
        "campuses": mapped_campuses,
        "buildings": mapped_buildings,
        "terms": mapped_terms,
        "departments": mapped_depts,
        "programs": mapped_programs,
        "academicBatches": mapped_academic_batches,
        "rooms": mapped_rooms,
        "courses": mapped_courses,
        "instructors": mapped_instructors,
        "studentGroups": mapped_groups,
        "electiveGroups": mapped_elective_groups,
        "sections": mapped_sections,
        "constraints": mapped_constraints,
        "scenarios": mapped_scenarios,
        "optimizationRuns": opt_runs,
        "reschedulingProposals": proposals,
        "feedbackPolls": mapped_feedback_polls,
        "auditLogs": mapped_audit,
        "importHistory": import_history,
        "timeStructure": time_structure,
        "activeTermIds": profile["activeTermIds"],
        "timetableManagementPolicy": profile["timetableManagementPolicy"],
    }


def undefined_to_none() -> None:
    return None


@router.get("/api/institutions")
def list_institutions(request: Request) -> Dict[str, Any]:
    client = require_supabase_client()
    auth_hdr = get_header(request, "Authorization").strip()
    try:
        if auth_hdr:
            auth_user = require_auth_user(request)
            role = normalize_system_role(auth_user.get("role"))
            user_inst_id = str(auth_user.get("institutionId") or "").strip()
            if role != "super_admin" and user_inst_id:
                rows = client.select(
                    "institutions",
                    filters={"id": f"eq.{user_inst_id}"},
                    order="created_at.asc",
                )
                return {"institutions": rows}
            rows = client.select("institutions", order="created_at.asc")
            return {"institutions": rows}

        # Unauthenticated signup/registration lookup: only active universities with minimal public identifiers
        rows = client.select(
            "institutions",
            order="created_at.asc",
        )
        active_public = [
            {
                "id": r["id"],
                "name": r.get("name"),
                "code": r.get("code"),
                "campus_name": r.get("campus_name"),
                "is_sample": bool(r.get("is_sample")),
            }
            for r in rows
            if is_institution_active(client, r["id"], inst_row=r)
        ]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"institutions": active_public}


def provision_university_for_verified_auth_user(
    client: Any,
    *,
    auth_user_id: Optional[str],
    admin_email: str,
    payload: Dict[str, Any],
    password_hash: Optional[str],
) -> Dict[str, Any]:
    name = str(payload.get("name") or payload.get("universityName") or "").strip()
    code = str(payload.get("code") or payload.get("universityCode") or "").strip()
    campus_name = str(payload.get("campusName") or "Main Campus").strip()
    accreditation = str(payload.get("accreditation") or "Accredited Higher Education Institution").strip()
    admin_name = str(payload.get("adminName") or "University Administrator").strip()
    working_days = payload.get("workingDays") or "Mon,Tue,Wed,Thu,Fri"
    if isinstance(working_days, list):
        working_days = ",".join(str(d) for d in working_days)
    day_start_time = str(payload.get("dayStartTime") or "09:00")
    day_end_time = str(payload.get("dayEndTime") or "17:00")
    period_length_minutes = int(payload.get("periodLengthMinutes") or 50)
    short_break_minutes = int(payload.get("shortBreakMinutes") or 10)
    midday_break_enabled = bool(payload.get("middayBreakEnabled", True))
    midday_break_start = str(payload.get("middayBreakStart") or "13:00")
    midday_break_duration = int(payload.get("middayBreakDuration") or 60)
    lab_duration_minutes = int(payload.get("labDurationMinutes") or 180)

    if not name or not code or not admin_email:
        raise HTTPException(
            status_code=400,
            detail={"error": "University name, code, and administrator email are required."},
        )
    if day_start_time >= day_end_time:
        raise HTTPException(status_code=400, detail={"error": "Day start time must be earlier than day end time."})

    if auth_user_id:
        existing_by_auth = client.select_one("users", filters={"auth_user_id": f"eq.{auth_user_id}"})
        if existing_by_auth:
            raise HTTPException(
                status_code=409,
                detail={"error": "This authenticated account is already associated with a SmartGrid AI workspace."},
            )

    clean_code = code.upper()
    slug = re.sub(r"[^a-z0-9]", "-", clean_code.lower())
    inst_id = f"inst-{slug}-{hex(int(time.time() * 1000))[2:]}"
    admin_id = f"user-admin-{uuid.uuid4().hex[:8]}"
    current_iso = now_iso()

    all_existing_insts = client.select("institutions", select="id,name,code")
    for ex in all_existing_insts:
        if str(ex.get("code") or "").strip().upper() == clean_code:
            raise HTTPException(
                status_code=409,
                detail={"error": f"A university with short code '{clean_code}' is already registered."},
            )
        if str(ex.get("name") or "").strip().lower() == name.lower():
            raise HTTPException(
                status_code=409,
                detail={"error": f"A university named '{name}' is already registered."},
            )

    existing_user = client.select_one("users", filters={"email": f"ilike.{admin_email}"}, select="id")
    if existing_user:
        raise HTTPException(
            status_code=409,
            detail={
                "error": (
                    f"An account with registrar email '{admin_email}' already exists. "
                    "Sign in instead or use a different official email address."
                )
            },
        )

    inst_created = False
    try:
        inst_insert_row: Dict[str, Any] = {
            "id": inst_id,
            "name": name,
            "code": clean_code,
            "campus_code": "MAIN",
            "campus_name": campus_name,
            "accreditation": accreditation,
            "registrar_name": admin_name,
            "registrar_email": admin_email,
            "academic_year": "2026–2027",
            "current_term": "Fall Semester 2026",
            "working_days": working_days,
            "day_start_time": day_start_time,
            "day_end_time": day_end_time,
            "period_length_minutes": period_length_minutes,
            "short_break_minutes": short_break_minutes,
            "midday_break_enabled": midday_break_enabled,
            "midday_break_start": midday_break_start,
            "midday_break_duration": midday_break_duration,
            "lab_duration_minutes": lab_duration_minutes,
            "timezone": "UTC",
            "is_sample": False,
            "is_active": True,
            "onboarding_completed": False,
            "created_at": current_iso,
        }
        if client.has_column("institutions", "extended_lecture_split_allowed"):
            inst_insert_row["extended_lecture_split_allowed"] = False
        if client.has_column("institutions", "extended_lecture_session_durations"):
            inst_insert_row["extended_lecture_session_durations"] = [180]
        client.insert("institutions", inst_insert_row)
        inst_created = True

        admin_user_row: Dict[str, Any] = {
            "id": admin_id,
            "name": admin_name,
            "email": admin_email,
            "password_hash": password_hash,
            "role": "university_admin",
            "gender": "male",
            "batch_id": None,
            "registration_number": None,
            "section": None,
            "is_active": True,
            "must_reset_password": False,
            "credential_hint": None,
            "institution": name,
            "institution_id": inst_id,
            "created_at": current_iso,
        }
        if auth_user_id:
            admin_user_row["auth_user_id"] = auth_user_id

        insert_public_user_profile(client, admin_user_row)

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
        sem_id = f"term-{uuid.uuid4().hex[:8]}"
        client.insert(
            "semesters",
            {
                "id": sem_id,
                "institution_id": inst_id,
                "name": "Fall Semester 2026",
                "code": "FALL-2026",
                "academic_year": "2026–2027",
                "semester_number": 1,
                "start_date": "2026-09-01",
                "end_date": "2026-12-20",
                "is_active": True,
                "status": "active",
                "weeks_count": 16,
                "created_at": current_iso,
            },
        )
        client.update("institutions", {"id": f"eq.{inst_id}"}, {"active_term_ids": [sem_id]})

        update_institution_meta(
            client,
            inst_id,
            lambda meta: {
                **meta,
                "institutionStatus": {"isActive": True, "updatedAt": current_iso},
                "onboardingState": {
                    "completed": False,
                    "currentStep": 4,
                    "academicStructureConfigured": True,
                    "termsReviewed": True,
                    "startedAt": current_iso,
                    "updatedAt": current_iso,
                },
            },
        )
    except Exception:
        if inst_created:
            try:
                client.delete("institutions", {"id": f"eq.{inst_id}"})
            except Exception:
                pass
        raise

    return {
        "inst_id": inst_id,
        "name": name,
        "clean_code": clean_code,
        "admin_id": admin_id,
        "admin_user_row": admin_user_row,
    }


@router.post("/api/institutions/register")
async def register_institution(request: Request) -> Dict[str, Any]:
    body = await parse_json_body(request)
    name = (body.get("name") or "").strip()
    code = (body.get("code") or "").strip()
    admin_name = (body.get("adminName") or "University Administrator").strip()
    admin_email = (body.get("adminEmail") or "").strip().lower()
    admin_password = (body.get("adminPassword") or "").strip()

    client = require_supabase_client()
    auth_user_id: Optional[str] = None
    external_token: Optional[str] = None
    created_server_auth_uid: Optional[str] = None
    pw_hash: Optional[str] = None

    if is_supabase_auth_required():
        require_supabase_auth_ready()
        bearer = get_bearer_token(request)
        if bearer:
            supa_user, external_token = require_verified_supabase_user(request)
            auth_user_id = supa_user["id"]
            admin_email = supa_user["email"]
        else:
            if len(admin_password) < 6:
                raise HTTPException(
                    status_code=400,
                    detail={"error": "Administrator password must be at least 6 characters long."},
                )
            if not name or not code or not admin_email:
                raise HTTPException(
                    status_code=400,
                    detail={"error": "University name, code, admin email, and password are required."},
                )
            created_server_auth_uid = provision_supabase_auth_user_for_profile(
                email=admin_email,
                password=admin_password,
                name=admin_name,
                user_metadata={"name": admin_name},
            )
            auth_user_id = created_server_auth_uid
    else:
        if len(admin_password) < 6:
            raise HTTPException(
                status_code=400,
                detail={"error": "Administrator password must be at least 6 characters long."},
            )
        pw_hash = hash_password(admin_password)

    try:
        prov = provision_university_for_verified_auth_user(
            client,
            auth_user_id=auth_user_id,
            admin_email=admin_email,
            payload=body,
            password_hash=pw_hash,
        )
    except SupabaseQueryError as err:
        if created_server_auth_uid:
            supabase_admin_delete_user(created_server_auth_uid)
        raise_supabase_http_error(err)
    except Exception:
        if created_server_auth_uid:
            supabase_admin_delete_user(created_server_auth_uid)
        raise

    if created_server_auth_uid and not external_token:
        try:
            sign_in_data = supabase_sign_in_with_password(admin_email, admin_password)
            external_token = str(sign_in_data.get("access_token") or "") or None
        except SupabaseAuthError:
            external_token = None

    auth_context = get_user_auth_context(prov["admin_id"], external_token=external_token)
    if not auth_context:
        try:
            client.delete("institutions", {"id": f"eq.{prov['inst_id']}"})
        except Exception:
            pass
        if created_server_auth_uid:
            supabase_admin_delete_user(created_server_auth_uid)
        raise HTTPException(
            status_code=500,
            detail={
                "error": (
                    "University provisioning failed while loading the administrator session. "
                    "Verify SUPABASE_SERVICE_ROLE_KEY is active and users table is readable."
                )
            },
        )
    return {
        "success": True,
        "institutionId": prov["inst_id"],
        "institutionName": prov["name"],
        "institutionCode": prov["clean_code"],
        "user": auth_context,
    }


@router.get("/api/institutions/{id}/onboarding")
def get_institution_onboarding(id: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    uni_id = scoped_uni_id(auth_user, id)
    client = require_supabase_client()
    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"})
        if not inst:
            raise HTTPException(status_code=404, detail={"error": "University not found."})
        status = compute_onboarding_status(client, uni_id, inst_row=inst)
        users = safe_select_optional(client, "users", filters={"institution_id": f"eq.{uni_id}"})
        admins = [
            {
                "id": u["id"],
                "name": u.get("name"),
                "email": u.get("email"),
                "systemRole": normalize_system_role(u.get("role")),
                "isActive": bool(u.get("is_active", True)),
            }
            for u in users
            if normalize_system_role(u.get("role")) in ("admin", "university_admin", "super_admin")
            and bool(u.get("is_active", True))
        ]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "onboarding": status,
        "institution": {
            "id": inst["id"],
            "name": inst.get("name") or "",
            "code": inst.get("code") or "",
            "campusName": inst.get("campus_name") or "Main Campus",
            "accreditation": inst.get("accreditation") or "",
            "academicYear": inst.get("academic_year") or "2026–2027",
            "registrarName": inst.get("registrar_name") or "",
            "registrarEmail": inst.get("registrar_email") or "",
            "timetableManagementPolicy": inst.get("timetable_management_policy") or "whole_university",
        },
        "timeStructure": _build_time_structure_from_inst(inst, get_institution_meta(client, inst["id"])),
        "administrators": admins,
    }


@router.put("/api/institutions/{id}/onboarding/step")
async def save_onboarding_step(id: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    uni_id = scoped_uni_id(auth_user, id)
    body = await parse_json_body(request)

    step_key = str(body.get("stepKey") or "").strip()
    step_index = int(body.get("stepIndex") or 0)
    if not step_key and 1 <= step_index <= len(ONBOARDING_STAGES):
        step_key = ONBOARDING_STAGES[step_index - 1]["key"]
    valid_keys = [s["key"] for s in ONBOARDING_STAGES]
    if step_key not in valid_keys:
        raise HTTPException(status_code=400, detail={"error": f"Unknown onboarding stage '{step_key}'."})
    stage_num = valid_keys.index(step_key) + 1
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    current_iso = now_iso()

    client = require_supabase_client()
    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"})
        if not inst:
            raise HTTPException(status_code=404, detail={"error": "University not found."})

        if step_key == "institutional_info":
            name = str(data.get("universityName") or data.get("name") or inst.get("name") or "").strip()
            code = str(data.get("universityCode") or data.get("code") or inst.get("code") or "").strip().upper()
            campus_name = str(data.get("campusName") or inst.get("campus_name") or "Main Campus").strip()
            accreditation = str(data.get("accreditation") or inst.get("accreditation") or "Higher Education Commission").strip()
            academic_year = str(data.get("academicYear") or inst.get("academic_year") or "2026–2027").strip()
            if len(name) < 3 or len(code) < 2:
                raise HTTPException(status_code=400, detail={"error": "University name and code are required."})
            others = client.select("institutions", select="id,name,code")
            for ex in others:
                if ex["id"] != uni_id and str(ex.get("code") or "").strip().upper() == code:
                    raise HTTPException(status_code=409, detail={"error": f"Short code '{code}' is already in use by another university."})
            client.update(
                "institutions",
                {"id": f"eq.{uni_id}"},
                {
                    "name": name,
                    "code": code,
                    "campus_name": campus_name,
                    "accreditation": accreditation,
                    "academic_year": academic_year,
                },
            )

        elif step_key == "university_admin":
            admin_name = str(data.get("adminName") or "").strip()
            admin_email = str(data.get("adminEmail") or "").strip().lower()
            admin_pw = str(data.get("adminPassword") or "").strip()
            if admin_email:
                if len(admin_name) < 2 or not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", admin_email):
                    raise HTTPException(status_code=400, detail={"error": "Valid administrator name and email are required."})
                existing_user = client.select_one("users", filters={"email": f"ilike.{admin_email}"})
                if existing_user:
                    if existing_user.get("institution_id") != uni_id:
                        raise HTTPException(status_code=409, detail={"error": f"Email '{admin_email}' is registered at another institution."})
                    client.update(
                        "users",
                        {"id": f"eq.{existing_user['id']}"},
                        {"name": admin_name, "role": "university_admin", "is_active": True},
                    )
                else:
                    if admin_pw and len(admin_pw) < 6:
                        raise HTTPException(status_code=400, detail={"error": "Password must be at least 6 characters long."})
                    secret_pw = admin_pw or re.sub(r"[^A-Za-z0-9]", "", uuid.uuid4().hex + uuid.uuid4().hex)[:24]
                    created_auth_uid = provision_supabase_auth_user_for_profile(
                        email=admin_email,
                        password=secret_pw,
                        name=admin_name,
                        user_metadata={"name": admin_name, "institution_id": uni_id},
                    )
                    new_adm_row: Dict[str, Any] = {
                        "id": f"user-admin-{uuid.uuid4().hex[:8]}",
                        "name": admin_name,
                        "email": admin_email,
                        "password_hash": None if created_auth_uid else hash_password(secret_pw),
                        "role": "university_admin",
                        "is_active": True,
                        "must_reset_password": not bool(admin_pw),
                        "credential_hint": None,
                        "institution": inst["name"],
                        "institution_id": uni_id,
                        "created_at": current_iso,
                    }
                    if created_auth_uid:
                        new_adm_row["auth_user_id"] = created_auth_uid
                    try:
                        insert_public_user_profile(client, new_adm_row)
                    except Exception:
                        if created_auth_uid:
                            supabase_admin_delete_user(created_auth_uid)
                        raise
                client.update(
                    "institutions",
                    {"id": f"eq.{uni_id}"},
                    {"registrar_name": admin_name, "registrar_email": admin_email},
                )

        elif step_key == "academic_structure":
            from app.optimization.constraints import canonicalize_working_days, validate_extended_lecture_durations

            friday_enabled = bool(data.get("fridayEnabled", True))
            raw_days = data.get("workingDays") or inst.get("working_days") or "Mon,Tue,Wed,Thu,Fri"
            if isinstance(raw_days, str):
                raw_days = [d.strip() for d in raw_days.split(",") if d.strip()]
            working_days = canonicalize_working_days(raw_days, friday_enabled)
            if not working_days:
                raise HTTPException(status_code=400, detail={"error": "Select at least one working day."})

            day_start = str(data.get("dayStartTime") or inst.get("day_start_time") or "09:00").strip()
            day_end = str(data.get("dayEndTime") or inst.get("day_end_time") or "17:00").strip()
            period_len = int(data.get("periodLengthMinutes") or inst.get("period_length_minutes") or 50)
            short_break = int(data.get("shortBreakMinutes") if "shortBreakMinutes" in data else inst.get("short_break_minutes", 10))
            midday_enabled = bool(data.get("middayBreakEnabled", True))
            midday_start = str(data.get("middayBreakStartTime") or inst.get("midday_break_start") or "13:00").strip()
            midday_dur = int(data.get("middayBreakDurationMinutes") or inst.get("midday_break_duration") or 60)
            lab_dur = int(data.get("labDurationMinutes") or inst.get("lab_duration_minutes") or 180)
            friday_mode = str(data.get("fridayMode") or inst.get("friday_mode") or "jummah_break")
            policy = str(data.get("timetableManagementPolicy") or inst.get("timetable_management_policy") or "whole_university")

            existing_meta = get_institution_meta(client, uni_id)
            meta_ts = existing_meta.get("timeStructure") if isinstance(existing_meta.get("timeStructure"), dict) else {}
            cur_ext_split = inst.get("extended_lecture_split_allowed")
            if cur_ext_split is None:
                cur_ext_split = meta_ts.get("extendedLectureSplitAllowed", False)
            ext_split_allowed = bool(data["extendedLectureSplitAllowed"]) if "extendedLectureSplitAllowed" in data else bool(cur_ext_split)
            raw_ext_durs = (
                data["extendedLectureSessionDurations"]
                if "extendedLectureSessionDurations" in data
                else (inst.get("extended_lecture_session_durations") if inst.get("extended_lecture_session_durations") is not None else meta_ts.get("extendedLectureSessionDurations"))
            )
            try:
                ext_durations = validate_extended_lecture_durations(raw_ext_durs, split_allowed=ext_split_allowed)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail={"error": str(exc)})

            if day_start >= day_end:
                raise HTTPException(status_code=400, detail={"error": "Day start time must be earlier than day end time."})
            if not (20 <= period_len <= 180):
                raise HTTPException(status_code=400, detail={"error": "Lecture period length must be between 20 and 180 minutes."})
            if lab_dur < period_len:
                raise HTTPException(status_code=400, detail={"error": "Lab block duration must be at least one lecture period."})

            acad_patch: Dict[str, Any] = {
                "working_days": ",".join(working_days),
                "day_start_time": day_start,
                "day_end_time": day_end,
                "period_length_minutes": period_len,
                "short_break_minutes": max(0, short_break),
                "midday_break_enabled": midday_enabled,
                "midday_break_start": midday_start,
                "midday_break_duration": max(15, midday_dur) if midday_enabled else 0,
                "lab_duration_minutes": lab_dur,
                "friday_enabled": friday_enabled,
                "friday_mode": friday_mode,
                "timetable_management_policy": policy if policy in ("whole_university", "department_wise") else "whole_university",
            }
            if client.has_column("institutions", "extended_lecture_split_allowed"):
                acad_patch["extended_lecture_split_allowed"] = ext_split_allowed
            if client.has_column("institutions", "extended_lecture_session_durations"):
                acad_patch["extended_lecture_session_durations"] = ext_durations
            client.update("institutions", {"id": f"eq.{uni_id}"}, acad_patch)
            update_institution_meta(
                client,
                uni_id,
                lambda m: {
                    **m,
                    "timeStructure": {
                        **(m.get("timeStructure") if isinstance(m.get("timeStructure"), dict) else {}),
                        "extendedLectureSplitAllowed": ext_split_allowed,
                        "extendedLectureSessionDurations": ext_durations,
                    },
                    "onboardingState": {
                        **(m.get("onboardingState") if isinstance(m.get("onboardingState"), dict) else {}),
                        "academicStructureConfigured": True,
                    },
                },
            )

        elif step_key == "departments":
            items = data.get("departments") if isinstance(data.get("departments"), list) else []
            existing_depts = {
                str(d.get("code") or "").strip().upper(): d
                for d in safe_select_optional(client, "departments", filters={"institution_id": f"eq.{uni_id}"})
            }
            for item in items:
                if not isinstance(item, dict):
                    continue
                d_code = str(item.get("code") or "").strip().upper()
                d_name = str(item.get("name") or "").strip()
                if not d_code or not d_name:
                    continue
                if d_code in existing_depts:
                    client.update("departments", {"id": f"eq.{existing_depts[d_code]['id']}"}, {"name": d_name})
                else:
                    new_id = str(item.get("id") or f"dept-{re.sub(r'[^a-z0-9]', '-', d_code.lower())}-{uuid.uuid4().hex[:6]}")
                    client.insert(
                        "departments",
                        {
                            "id": new_id,
                            "institution_id": uni_id,
                            "code": d_code,
                            "name": d_name,
                            "head_name": str(item.get("headName") or "").strip() or None,
                            "created_at": current_iso,
                        },
                    )
                    existing_depts[d_code] = {"id": new_id, "code": d_code, "name": d_name}

        elif step_key == "programs_cohorts":
            depts = safe_select_optional(client, "departments", filters={"institution_id": f"eq.{uni_id}"})
            dept_by_id = {d["id"]: d for d in depts if d.get("id")}
            dept_by_code = {str(d.get("code") or "").upper(): d for d in depts if d.get("code")}

            prog_items = data.get("programs") if isinstance(data.get("programs"), list) else []
            existing_progs = {
                str(p.get("code") or "").strip().upper(): p
                for p in safe_select_optional(client, "academic_programs", filters={"institution_id": f"eq.{uni_id}"})
            }
            for item in prog_items:
                if not isinstance(item, dict):
                    continue
                p_code = str(item.get("code") or "").strip().upper()
                p_name = str(item.get("name") or "").strip()
                if not p_code or not p_name:
                    continue
                d_id = str(item.get("departmentId") or "").strip()
                if d_id not in dept_by_id:
                    d_code = str(item.get("departmentCode") or "").strip().upper()
                    d_id = str((dept_by_code.get(d_code) or (depts[0] if depts else {})).get("id") or "")
                if p_code in existing_progs:
                    client.update(
                        "academic_programs",
                        {"id": f"eq.{existing_progs[p_code]['id']}"},
                        {"name": p_name, **({"department_id": d_id} if d_id else {})},
                    )
                elif d_id:
                    pid = f"prog-{uuid.uuid4().hex[:8]}"
                    client.insert(
                        "academic_programs",
                        {
                            "id": pid,
                            "institution_id": uni_id,
                            "department_id": d_id,
                            "code": p_code,
                            "name": p_name,
                            "degree_level": str(item.get("degreeLevel") or "BS"),
                            "total_semesters": int(item.get("durationSemesters") or 8),
                            "created_at": current_iso,
                        },
                    )
                    existing_progs[p_code] = {"id": pid, "code": p_code, "department_id": d_id}

            batch_items = data.get("batches") if isinstance(data.get("batches"), list) else []
            existing_batches = {
                str(b.get("code") or "").strip().upper(): b
                for b in safe_select_optional(client, "batches", filters={"institution_id": f"eq.{uni_id}"})
            }
            for item in batch_items:
                if not isinstance(item, dict):
                    continue
                b_code = str(item.get("code") or "").strip().upper()
                b_name = str(item.get("name") or b_code).strip()
                if not b_code:
                    continue
                d_code = str(item.get("departmentCode") or (depts[0]["code"] if depts else "GEN")).strip().upper()
                d_id = str(item.get("departmentId") or (dept_by_code.get(d_code) or {}).get("id") or (depts[0]["id"] if depts else "")).strip() or None
                p_code = str(item.get("programCode") or "").strip().upper()
                p_id = str(item.get("programId") or (existing_progs.get(p_code) or {}).get("id") or "").strip() or None
                payload = {
                    "name": b_name,
                    "department_code": d_code,
                    "department_id": d_id,
                    "program_id": p_id,
                    "year": int(item.get("year") or 1),
                    "semester": int(item.get("semester") or 1),
                    "section": str(item.get("section") or "A").strip().upper(),
                    "student_count": int(item.get("studentCount") or 50),
                }
                if b_code in existing_batches:
                    client.update("batches", {"id": f"eq.{existing_batches[b_code]['id']}"}, payload)
                else:
                    bid = f"batch-{re.sub(r'[^a-z0-9]', '-', b_code.lower())}-{uuid.uuid4().hex[:6]}"
                    client.insert("batches", {"id": bid, "institution_id": uni_id, "code": b_code, **payload, "created_at": current_iso})
                    existing_batches[b_code] = {"id": bid, "code": b_code}

        elif step_key == "rooms_labs":
            room_items = data.get("rooms") if isinstance(data.get("rooms"), list) else []
            existing_cls = {
                str(r.get("code") or "").strip().upper(): r
                for r in safe_select_optional(client, "classrooms", filters={"institution_id": f"eq.{uni_id}"})
            }
            existing_labs = {
                str(l.get("code") or "").strip().upper(): l
                for l in safe_select_optional(client, "laboratories", filters={"institution_id": f"eq.{uni_id}"})
            }
            for item in room_items:
                if not isinstance(item, dict):
                    continue
                r_code = str(item.get("code") or "").strip().upper()
                r_name = str(item.get("name") or r_code).strip()
                r_type = str(item.get("type") or "lecture").strip().lower()
                cap = max(5, int(item.get("capacity") or 40))
                if not r_code:
                    continue
                if "lab" in r_type:
                    if r_code in existing_labs:
                        client.update("laboratories", {"id": f"eq.{existing_labs[r_code]['id']}"}, {"name": r_name, "capacity": cap})
                    else:
                        lid = f"lab-{re.sub(r'[^a-z0-9]', '-', r_code.lower())}-{uuid.uuid4().hex[:6]}"
                        client.insert("laboratories", {"id": lid, "institution_id": uni_id, "code": r_code, "name": r_name, "capacity": cap, "lab_type": "Computing Lab", "is_available": True, "created_at": current_iso})
                        existing_labs[r_code] = {"id": lid}
                else:
                    if r_code in existing_cls:
                        client.update("classrooms", {"id": f"eq.{existing_cls[r_code]['id']}"}, {"name": r_name, "capacity": cap})
                    else:
                        cid = f"room-{re.sub(r'[^a-z0-9]', '-', r_code.lower())}-{uuid.uuid4().hex[:6]}"
                        client.insert("classrooms", {"id": cid, "institution_id": uni_id, "code": r_code, "name": r_name, "capacity": cap, "room_type": "lecture", "is_available": True, "created_at": current_iso})
                        existing_cls[r_code] = {"id": cid}

        elif step_key == "academic_terms":
            term_items = data.get("terms") if isinstance(data.get("terms"), list) else []
            existing_terms = {
                str(t.get("code") or "").strip().upper(): t
                for t in safe_select_optional(client, "semesters", filters={"institution_id": f"eq.{uni_id}"})
            }
            for item in term_items:
                if not isinstance(item, dict):
                    continue
                t_code = str(item.get("code") or "").strip().upper()
                t_name = str(item.get("name") or t_code).strip()
                if not t_code:
                    continue
                t_status = str(item.get("status") or "active").lower()
                payload = {
                    "name": t_name,
                    "academic_year": str(item.get("academicYear") or inst.get("academic_year") or "2026–2027"),
                    "start_date": str(item.get("startDate") or "2026-09-01"),
                    "end_date": str(item.get("endDate") or "2026-12-20"),
                    "is_active": t_status == "active",
                    "status": t_status if t_status in ("active", "draft", "archived") else "active",
                }
                if t_code in existing_terms:
                    client.update("semesters", {"id": f"eq.{existing_terms[t_code]['id']}"}, payload)
                else:
                    tid = f"term-{uuid.uuid4().hex[:8]}"
                    client.insert("semesters", {"id": tid, "institution_id": uni_id, "code": t_code, "semester_number": 1, "weeks_count": 16, **payload, "created_at": current_iso})
            sems_after = safe_select_optional(client, "semesters", filters={"institution_id": f"eq.{uni_id}"})
            active_ids = [s["id"] for s in sems_after if s.get("status") == "active" or s.get("is_active")]
            if active_ids:
                client.update("institutions", {"id": f"eq.{uni_id}"}, {"active_term_ids": active_ids})
            update_institution_meta(
                client,
                uni_id,
                lambda m: {
                    **m,
                    "onboardingState": {
                        **(m.get("onboardingState") if isinstance(m.get("onboardingState"), dict) else {}),
                        "termsReviewed": True,
                    },
                },
            )

        elif step_key == "staff_faculty":
            depts = safe_select_optional(client, "departments", filters={"institution_id": f"eq.{uni_id}"})
            dept_by_code = {str(d.get("code") or "").upper(): d for d in depts if d.get("code")}
            staff_items = data.get("instructors") if isinstance(data.get("instructors"), list) else []
            existing_staff = safe_select_optional(client, "instructors", filters={"institution_id": f"eq.{uni_id}"})
            by_email = {str(i.get("email") or "").strip().lower(): i for i in existing_staff if i.get("email")}
            by_name = {str(i.get("name") or "").strip().lower(): i for i in existing_staff if i.get("name")}
            for item in staff_items:
                if not isinstance(item, dict):
                    continue
                s_name = str(item.get("name") or "").strip()
                s_email = str(item.get("email") or "").strip().lower()
                if not s_name:
                    continue
                d_code = str(item.get("departmentCode") or "").strip().upper()
                d_id = str(item.get("departmentId") or (dept_by_code.get(d_code) or {}).get("id") or (depts[0]["id"] if depts else "")).strip() or None
                match = (by_email.get(s_email) if s_email else None) or by_name.get(s_name.lower())
                role_str = str(item.get("staffRole") or "faculty").lower()
                payload = {
                    "name": s_name,
                    "email": s_email or None,
                    "department_id": d_id,
                    "designation": str(item.get("designation") or ("Lab Engineer" if role_str == "lab_engineer" else "Faculty Member")),
                    "staff_role": role_str if role_str in ("faculty", "lab_engineer") else "faculty",
                    "max_weekly_hours": max(1, min(50, int(item.get("maxWeeklyHours") or 50))),
                    "max_daily_classes": int(item.get("maxDailyClasses") or 4),
                    "is_active": True,
                }
                if match:
                    client.update("instructors", {"id": f"eq.{match['id']}"}, payload)
                else:
                    iid = f"inst-{uuid.uuid4().hex[:8]}"
                    client.insert("instructors", {"id": iid, "institution_id": uni_id, **payload, "created_at": current_iso})
                    if s_email:
                        by_email[s_email] = {"id": iid}
                    by_name[s_name.lower()] = {"id": iid}

        elif step_key == "course_catalog":
            depts = safe_select_optional(client, "departments", filters={"institution_id": f"eq.{uni_id}"})
            dept_by_code = {str(d.get("code") or "").upper(): d for d in depts if d.get("code")}
            course_items = data.get("courses") if isinstance(data.get("courses"), list) else []
            existing_courses = {
                str(c.get("code") or "").strip().upper(): c
                for c in safe_select_optional(client, "courses", filters={"institution_id": f"eq.{uni_id}"})
            }
            for item in course_items:
                if not isinstance(item, dict):
                    continue
                c_code = str(item.get("code") or "").strip().upper()
                c_title = str(item.get("title") or "").strip()
                if not c_code or not c_title:
                    continue
                d_code = str(item.get("departmentCode") or "").strip().upper()
                d_id = str(item.get("departmentId") or (dept_by_code.get(d_code) or {}).get("id") or (depts[0]["id"] if depts else "")).strip() or None
                lec_cr = int(item.get("lectureCredits") if item.get("lectureCredits") is not None else 3)
                lab_cr = int(item.get("labCredits") if item.get("labCredits") is not None else 0)
                ctype = "lecture_lab" if (lec_cr > 0 and lab_cr > 0) else ("lab" if lab_cr > 0 else "lecture")
                payload = {
                    "title": c_title,
                    "department_id": d_id,
                    "credit_hours": max(1, lec_cr + lab_cr),
                    "lecture_credit_hours": lec_cr,
                    "lab_credit_hours": lab_cr,
                    "lecture_hours_per_week": lec_cr,
                    "lab_hours_per_week": lab_cr * 3,
                    "course_type": ctype,
                    "semester_number": int(item.get("semesterNumber") or 1),
                    "is_compulsory": True,
                }
                if c_code in existing_courses:
                    client.update("courses", {"id": f"eq.{existing_courses[c_code]['id']}"}, payload)
                else:
                    cid = f"crs-{re.sub(r'[^a-z0-9]', '-', c_code.lower())}-{uuid.uuid4().hex[:6]}"
                    client.insert("courses", {"id": cid, "institution_id": uni_id, "code": c_code, **payload, "created_at": current_iso})
                    existing_courses[c_code] = {"id": cid, "code": c_code}

        next_step = min(len(ONBOARDING_STAGES), stage_num + 1)
        update_institution_meta(
            client,
            uni_id,
            lambda m: {
                **m,
                "onboardingState": {
                    **(m.get("onboardingState") if isinstance(m.get("onboardingState"), dict) else {}),
                    "currentStep": int(body.get("nextStep") or next_step),
                    "updatedAt": current_iso,
                },
            },
        )
        status = compute_onboarding_status(client, uni_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Saved onboarding stage: {ONBOARDING_STAGES[stage_num - 1]['label']}.",
        "onboarding": status,
    }


@router.post("/api/institutions/{id}/onboarding/complete")
async def complete_institution_onboarding(id: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    uni_id = scoped_uni_id(auth_user, id)
    client = require_supabase_client()
    current_iso = now_iso()

    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"})
        if not inst:
            raise HTTPException(status_code=404, detail={"error": "University not found."})

        status = compute_onboarding_status(client, uni_id, inst_row=inst)
        if not status["readyToComplete"]:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": "Cannot finalize university onboarding because required institutional configuration is still missing.",
                    "missingRequirements": status["missingRequirements"],
                    "onboarding": status,
                },
            )

        try:
            client.update("institutions", {"id": f"eq.{uni_id}"}, {"onboarding_completed": True})
        except SupabaseQueryError:
            pass

        update_institution_meta(
            client,
            uni_id,
            lambda m: {
                **m,
                "onboardingState": {
                    **(m.get("onboardingState") if isinstance(m.get("onboardingState"), dict) else {}),
                    "completed": True,
                    "currentStep": len(ONBOARDING_STAGES),
                    "completedAt": current_iso,
                    "completedBy": auth_user.get("userId"),
                    "updatedAt": current_iso,
                },
            },
        )
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "update",
            "campus",
            uni_id,
            "Completed 10-stage university onboarding and unlocked active operational scheduling",
        )
        invalidate_institution_cache(uni_id)
        final_status = compute_onboarding_status(client, uni_id)
        refreshed_user = get_user_auth_context(auth_user["userId"])
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": f"Onboarding complete for {inst.get('name')}. Operational timetable scheduling is now enabled.",
        "onboarding": final_status,
        "user": refreshed_user,
    }


@router.get("/api/institutions/{id}/workspace")
def get_institution_workspace(id: str, request: Request) -> Dict[str, Any]:
    auth_hdr = get_header(request, "Authorization").strip()
    client = require_supabase_client()
    auth_user: Optional[Dict[str, Any]] = None
    if auth_hdr:
        auth_user = require_auth_user(request)
        user_inst_id = str(auth_user.get("institutionId") or "").strip()
        if normalize_system_role(auth_user.get("role")) != "super_admin" and user_inst_id and id != user_inst_id:
            raise HTTPException(
                status_code=403,
                detail={"error": "Access denied: Cross-institution workspace access is prohibited."},
            )
    else:
        try:
            inst = client.select_one("institutions", filters={"id": f"eq.{id}"}, select="id,is_sample")
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)
        if not inst or not bool(inst.get("is_sample")):
            raise HTTPException(
                status_code=401,
                detail={"error": "Authentication required to access university workspace."},
            )

    try:
        workspace = _build_workspace_payload(client, id, auth_user=auth_user)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"workspace": workspace}


@router.get("/api/institutions/{id}/data")
def get_institution_data(id: str, request: Request) -> Dict[str, Any]:
    auth_hdr = get_header(request, "Authorization").strip()
    client = require_supabase_client()
    auth_user: Optional[Dict[str, Any]] = None
    if auth_hdr:
        auth_user = require_auth_user(request)
        user_inst_id = str(auth_user.get("institutionId") or "").strip()
        if normalize_system_role(auth_user.get("role")) != "super_admin" and user_inst_id and id != user_inst_id:
            raise HTTPException(
                status_code=403,
                detail={"error": "Access denied: Cross-institution data access is prohibited."},
            )
    else:
        try:
            inst = client.select_one("institutions", filters={"id": f"eq.{id}"}, select="id,is_sample")
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)
        if not inst or not bool(inst.get("is_sample")):
            raise HTTPException(
                status_code=401,
                detail={"error": "Authentication required to access university workspace data."},
            )

    try:
        workspace = _build_workspace_payload(client, id, auth_user=auth_user)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"data": workspace}


_BLOCKED_CATALOG_SNAPSHOT_KEYS = {
    "courses",
    "batches",
    "sections",
    "instructors",
    "classrooms",
    "laboratories",
    "rooms",
    "departments",
    "programs",
    "academicPrograms",
    "enrollments",
    "studentGroups",
    "terms",
    "semesters",
    "constraints",
    "scenarios",
    "validationReports",
}


@router.post("/api/institutions/{id}/data")
async def save_institution_data(id: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=CATALOG_MANAGER_ROLES)
    scoped_uni_id(auth_user, id)
    body = await parse_json_body(request)
    data = body.get("data")
    if data is None or not isinstance(data, dict):
        raise HTTPException(status_code=400, detail={"error": "Missing data payload object."})

    # Strip normalized catalog collections and reserved server-side metadata keys
    sanitized_data = {
        k: v for k, v in data.items()
        if k not in _BLOCKED_CATALOG_SNAPSHOT_KEYS and k not in SYSTEM_META_KEYS
    }
    if data and not sanitized_data:
        raise HTTPException(
            status_code=400,
            detail={
                "error": (
                    "Catalog records must be persisted via normalized REST endpoints rather than "
                    "the institution_data snapshot blob."
                )
            },
        )

    client = require_supabase_client()
    try:
        # Merge with existing metadata so institutionStatus, onboardingState, userScopes, authTokens stay intact
        update_institution_meta(
            client,
            id,
            lambda existing: {**existing, **sanitized_data},
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"success": True, "message": "Institutional preferences metadata saved."}


@router.get("/api/universities")
def get_universities(request: Request) -> Dict[str, Any]:
    client = require_supabase_client()
    auth_hdr = get_header(request, "Authorization").strip()
    try:
        if auth_hdr:
            auth_user = require_auth_user(request)
            role = normalize_system_role(auth_user.get("role"))
            user_inst_id = str(auth_user.get("institutionId") or "").strip()
            if role != "super_admin" and user_inst_id:
                rows = client.select("institutions", filters={"id": f"eq.{user_inst_id}"}, order="created_at.asc")
            else:
                rows = client.select("institutions", order="created_at.asc")
            return {"universities": rows}

        all_rows = client.select("institutions", order="created_at.asc")
        active_public = [
            {
                "id": r["id"],
                "name": r.get("name"),
                "code": r.get("code"),
                "campus_name": r.get("campus_name"),
            }
            for r in all_rows
            if is_institution_active(client, r["id"], inst_row=r)
        ]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"universities": active_public}


@router.patch("/api/universities/{universityId}/settings")
async def update_university_settings(universityId: str, request: Request) -> Dict[str, Any]:
    from app.optimization.constraints import canonicalize_working_days, validate_extended_lecture_durations

    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    scoped_uni_id(auth_user, universityId)
    body = await parse_json_body(request)
    client = require_supabase_client()

    try:
        existing = client.select_one("institutions", filters={"id": f"eq.{universityId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "University not found."})

        existing_meta = get_institution_meta(client, universityId)
        meta_ts = existing_meta.get("timeStructure") if isinstance(existing_meta.get("timeStructure"), dict) else {}

        friday_enabled = bool(
            body["fridayEnabled"]
            if "fridayEnabled" in body
            else existing.get("friday_enabled", "Fri" in str(existing.get("working_days", "Fri")))
        )
        raw_days = body.get("workingDays") or existing["working_days"]
        if isinstance(raw_days, str):
            raw_days = [d.strip() for d in raw_days.split(",") if d.strip()]
        working_days_list = canonicalize_working_days(raw_days, friday_enabled)
        if not working_days_list:
            raise HTTPException(status_code=400, detail={"error": "At least one working day is required."})
        working_days = ",".join(working_days_list)

        day_start = str(body.get("dayStartTime") or existing["day_start_time"]).strip()
        day_end = str(body.get("dayEndTime") or existing["day_end_time"]).strip()
        if day_start >= day_end:
            raise HTTPException(status_code=400, detail={"error": "Day start time must be earlier than day end time."})

        period_len = int(body.get("periodLengthMinutes") or existing["period_length_minutes"])
        if not (20 <= period_len <= 180):
            raise HTTPException(status_code=400, detail={"error": "Lecture period duration must be between 20 and 180 minutes."})

        short_break = int(
            body.get("shortBreakMinutes") if "shortBreakMinutes" in body else existing["short_break_minutes"]
        )
        if not (0 <= short_break <= 60):
            raise HTTPException(status_code=400, detail={"error": "Short break minutes must be between 0 and 60."})

        midday_enabled = bool(body.get("middayBreakEnabled", bool(existing["midday_break_enabled"])))
        midday_start = str(body.get("middayBreakStartTime") or body.get("middayBreakStart") or existing["midday_break_start"]).strip()
        midday_dur = int(
            body.get("middayBreakDurationMinutes") or body.get("middayBreakDuration") or existing["midday_break_duration"]
        )
        if midday_enabled and not (15 <= midday_dur <= 180):
            raise HTTPException(status_code=400, detail={"error": "Midday break duration must be between 15 and 180 minutes."})

        lab_dur = int(body.get("labDurationMinutes") or existing["lab_duration_minutes"])
        if lab_dur < period_len or lab_dur > 360:
            raise HTTPException(status_code=400, detail={"error": "Laboratory duration must be between one lecture period and 360 minutes."})

        cur_ext_split = existing.get("extended_lecture_split_allowed")
        if cur_ext_split is None:
            cur_ext_split = meta_ts.get("extendedLectureSplitAllowed", False)
        ext_split_allowed = (
            bool(body["extendedLectureSplitAllowed"])
            if "extendedLectureSplitAllowed" in body
            else bool(cur_ext_split)
        )
        raw_ext_durs = (
            body["extendedLectureSessionDurations"]
            if "extendedLectureSessionDurations" in body
            else (
                existing.get("extended_lecture_session_durations")
                if existing.get("extended_lecture_session_durations") is not None
                else meta_ts.get("extendedLectureSessionDurations")
            )
        )
        try:
            ext_durations = validate_extended_lecture_durations(raw_ext_durs, split_allowed=ext_split_allowed)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail={"error": str(exc)})

        fri_break_start = (
            body.get("fridayBreakStartTime")
            or body.get("fridayBreakStart")
            or existing.get("friday_break_start")
            or "13:00"
        )
        fri_break_end = (
            body.get("fridayBreakEndTime")
            or body.get("fridayBreakEnd")
            or body.get("fridayAfternoonStartTime")
            or existing.get("friday_break_end")
            or "14:30"
        )

        patch: Dict[str, Any] = {
            "working_days": working_days,
            "day_start_time": day_start,
            "day_end_time": day_end,
            "period_length_minutes": period_len,
            "short_break_minutes": short_break,
            "short_break_enabled": bool(body.get("shortBreakEnabled", existing.get("short_break_enabled", True))),
            "include_break_after_last_slot": bool(
                body.get("includeBreakAfterLastSlot", existing.get("include_break_after_last_slot", False))
            ),
            "midday_break_enabled": midday_enabled,
            "midday_break_mode": body.get("middayBreakMode") or existing.get("midday_break_mode") or "fixed",
            "midday_break_start": midday_start,
            "midday_break_duration": midday_dur,
            "lab_duration_minutes": lab_dur,
            "lab_split_allowed": bool(body.get("labSplitAllowed", existing.get("lab_split_allowed", False))),
            "friday_enabled": friday_enabled,
            "friday_mode": body.get("fridayMode") or existing.get("friday_mode") or "jummah_break",
            "friday_start_time": body.get("fridayStartTime") if "fridayStartTime" in body else existing.get("friday_start_time"),
            "friday_end_time": body.get("fridayEndTime") if "fridayEndTime" in body else existing.get("friday_end_time"),
            "friday_break_start": fri_break_start,
            "friday_break_end": fri_break_end,
            "friday_closing_time": body.get("fridayClosingTime") or existing.get("friday_closing_time") or "13:00",
            "friday_compression_scope": body.get("fridayCompressionScope")
            or existing.get("friday_compression_scope")
            or "after_jummah",
            "friday_period_length": int(
                body.get("fridayPeriodLengthMinutes")
                or body.get("fridayPeriodLength")
                or existing.get("friday_period_length")
                or 45
            ),
            "friday_short_break": int(
                body["fridayShortBreakMinutes"]
                if "fridayShortBreakMinutes" in body
                else existing.get("friday_short_break", 5)
            ),
            "friday_allowed_batches": body.get("fridayAllowedBatches")
            if "fridayAllowedBatches" in body
            else (existing.get("friday_allowed_batches") or []),
            "friday_allowed_departments": body.get("fridayAllowedDepartments")
            if "fridayAllowedDepartments" in body
            else (existing.get("friday_allowed_departments") or []),
            "friday_afternoon_shift_enabled": bool(
                body.get("fridayAfternoonShiftEnabled", existing.get("friday_afternoon_shift_enabled", True))
            ),
            "friday_afternoon_start_time": body.get("fridayAfternoonStartTime") or fri_break_end,
        }
        if client.has_column("institutions", "extended_lecture_split_allowed"):
            patch["extended_lecture_split_allowed"] = ext_split_allowed
        if client.has_column("institutions", "extended_lecture_session_durations"):
            patch["extended_lecture_session_durations"] = ext_durations

        if "breaks" in body and isinstance(body["breaks"], list):
            patch["custom_breaks"] = body["breaks"]
        if "universityName" in body and str(body["universityName"]).strip():
            patch["name"] = str(body["universityName"]).strip()
        if "campusCode" in body and str(body["campusCode"]).strip():
            patch["campus_code"] = str(body["campusCode"]).strip().upper()
        if "campusName" in body and str(body["campusName"]).strip():
            patch["campus_name"] = str(body["campusName"]).strip()
        if "accreditation" in body and str(body["accreditation"]).strip():
            patch["accreditation"] = str(body["accreditation"]).strip()
        if "registrarName" in body and str(body["registrarName"]).strip():
            patch["registrar_name"] = str(body["registrarName"]).strip()
        if "registrarEmail" in body and str(body["registrarEmail"]).strip():
            patch["registrar_email"] = str(body["registrarEmail"]).strip().lower()
        if "autoConflictSweep" in body:
            patch["auto_conflict_sweep"] = bool(body["autoConflictSweep"])
        if "defaultSessionMinutes" in body:
            patch["default_session_minutes"] = int(body["defaultSessionMinutes"])
        if "timetableManagementPolicy" in body and body["timetableManagementPolicy"] in ("whole_university", "department_wise"):
            patch["timetable_management_policy"] = body["timetableManagementPolicy"]
        if "activeTermIds" in body and isinstance(body["activeTermIds"], list):
            patch["active_term_ids"] = body["activeTermIds"]

        updated_rows = client.update("institutions", {"id": f"eq.{universityId}"}, patch)
        updated = updated_rows[0] if updated_rows else existing
        invalidate_institution_cache(universityId)
        updated_meta = update_institution_meta(
            client,
            universityId,
            lambda m: {
                **m,
                "timeStructure": {
                    **(m.get("timeStructure") if isinstance(m.get("timeStructure"), dict) else {}),
                    "extendedLectureSplitAllowed": ext_split_allowed,
                    "extendedLectureSessionDurations": ext_durations,
                },
                "onboardingState": {
                    **(m.get("onboardingState") if isinstance(m.get("onboardingState"), dict) else {}),
                    "academicStructureConfigured": True,
                },
            },
        )
        write_audit_log(
            client,
            universityId,
            auth_user,
            "update",
            "time",
            universityId,
            "Updated university profile, scheduling policy, and academic timing parameters",
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": "University scheduling settings updated.",
        "university": updated,
        "timeStructure": _build_time_structure_from_inst(updated, updated_meta),
    }


@router.post("/api/institutions/{id}/reset")
async def reset_institution_workspace(id: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=ADMIN_ROLES)
    uni_id = scoped_uni_id(auth_user, id)
    body = await parse_json_body(request)
    if not bool(body.get("confirmReset")):
        raise HTTPException(
            status_code=400,
            detail={"error": "Explicit confirmation (confirmReset: true) is required before resetting an institution workspace."},
        )
    client = require_supabase_client()

    optional_tables = {
        "timetable_feedback",
        "timetable_validation_reports",
        "optimization_poll_traceability",
        "buildings",
        "campuses",
        "academic_batches",
        "schedule_proposals",
        "audit_logs",
        "import_history",
    }
    tables_to_clear = [
        "timetable_feedback",
        "timetable_validation_reports",
        "optimization_poll_traceability",
        "optimization_scores",
        "timetable_entries",
        "optimization_runs",
        "rescheduling_history",
        "rescheduling_proposals",
        "disruptions",
        "timetable_versions",
        "course_enrollments",
        "course_sessions",
        "scheduling_constraints",
        "courses",
        "batches",
        "academic_batches",
        "instructor_availability",
        "instructor_preferences",
        "instructors",
        "room_equipment_capacities",
        "classrooms",
        "laboratories",
        "academic_programs",
        "departments",
        "semesters",
        "buildings",
        "campuses",
        "schedule_proposals",
        "audit_logs",
    ]
    try:
        for tbl in tables_to_clear:
            if tbl in optional_tables:
                safe_delete_optional(client, tbl, {"institution_id": f"eq.{uni_id}"})
            else:
                client.delete(tbl, {"institution_id": f"eq.{uni_id}"})
        inst_polls = client.select("polls", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        if inst_polls:
            p_filter = f"in.({','.join(p['id'] for p in inst_polls)})"
            client.delete("poll_votes", {"poll_id": p_filter})
            client.delete("poll_options", {"poll_id": p_filter})
        client.delete("polls", {"institution_id": f"eq.{uni_id}"})
        inst_batches = client.select("batches", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        if inst_batches:
            b_filter = f"in.({','.join(b['id'] for b in inst_batches)})"
            client.delete("br_assignments", {"batch_id": b_filter})
        client.delete("notifications", {"institution_id": f"eq.{uni_id}"})
        client.delete("student_preferences", {"institution_id": f"eq.{uni_id}"})
        client.delete("students", {"institution_id": f"eq.{uni_id}"})
        client.delete("feedback", {"institution_id": f"eq.{uni_id}"})
        client.update("institutions", {"id": f"eq.{uni_id}"}, {"active_term_ids": []})
        # Preserve institutionStatus while resetting onboarding state cleanly
        update_institution_meta(
            client,
            uni_id,
            lambda m: {
                "institutionStatus": m.get("institutionStatus") or {"isActive": True},
                "onboardingState": {"completed": False, "currentStep": 3, "updatedAt": now_iso()},
            },
        )
        write_audit_log(
            client,
            uni_id,
            auth_user,
            "delete",
            "scenario",
            uni_id,
            "Reset university catalog, timetables, and constraints in Supabase",
        )
        invalidate_institution_cache(uni_id)
        workspace = _build_workspace_payload(client, uni_id)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": "University workspace cleared in Supabase.", "workspace": workspace}


@router.delete("/api/institutions/{id}")
def delete_institution(id: str, request: Request) -> Dict[str, Any]:
    require_auth_user(request, allowed_roles=ADMIN_ROLES)
    raise HTTPException(
        status_code=403,
        detail={
            "error": (
                "Destructive institution deletion is disabled. Use Super Admin institutional deactivation to suspend "
                "access while preserving all university users, academic structures, and historical timetables."
            )
        },
    )
