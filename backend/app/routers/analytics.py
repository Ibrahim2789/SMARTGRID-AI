"""Role-scoped Analytics overview and user notifications endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple

from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    CATALOG_MANAGER_ROLES,
    FACULTY_ROLES,
    assert_institution_access,
    get_query_param,
    raise_supabase_http_error,
    require_auth_user,
    resolve_batch_department_id,
    safe_json_loads,
    safe_select_optional,
    scoped_uni_id,
)
from app.optimization.constraints import TimeSlotConfig, parse_time_to_minutes
from app.optimization.fitness import _subtract_intervals
from app.routers.rescheduling import _decode_disruption_description
from app.routers.timetables import load_version_generation_scope
from fastapi_compat import APIRouter, HTTPException, Request

router = APIRouter(tags=["analytics"])


def _build_time_config_from_inst(inst: Dict[str, Any]) -> TimeSlotConfig:
    raw_days = inst.get("working_days") or "Mon,Tue,Wed,Thu,Fri"
    working_days = [d.strip() for d in str(raw_days).split(",") if d.strip()] or ["Mon", "Tue", "Wed", "Thu", "Fri"]
    custom_breaks = safe_json_loads(inst.get("custom_breaks"), [])
    return TimeSlotConfig.from_dict(
        {
            "workingDays": working_days,
            "periodLengthMinutes": int(inst.get("period_length_minutes") or 50),
            "dayStartTime": str(inst.get("day_start_time") or "09:00"),
            "dayEndTime": str(inst.get("day_end_time") or "17:00"),
            "shortBreakEnabled": bool(inst.get("short_break_enabled", True)),
            "shortBreakMinutes": int(inst.get("short_break_minutes") if inst.get("short_break_minutes") is not None else 10),
            "includeBreakAfterLastSlot": bool(inst.get("include_break_after_last_slot", False)),
            "middayBreakEnabled": bool(inst.get("midday_break_enabled", True)),
            "middayBreakMode": str(inst.get("midday_break_mode") or "fixed"),
            "middayBreakStart": str(inst.get("midday_break_start") or "13:00"),
            "middayBreakDuration": int(inst.get("midday_break_duration") or 60),
            "labDurationMinutes": int(inst.get("lab_duration_minutes") or 180),
            "labSplitAllowed": bool(inst.get("lab_split_allowed", False)),
            "fridayEnabled": bool(inst.get("friday_enabled", "Fri" in working_days)),
            "fridayMode": str(inst.get("friday_mode") or "jummah_break"),
            "fridayStartTime": inst.get("friday_start_time"),
            "fridayEndTime": inst.get("friday_end_time"),
            "fridayBreakStart": str(inst.get("friday_break_start") or "13:00"),
            "fridayBreakEnd": str(inst.get("friday_break_end") or "14:30"),
            "fridayClosingTime": str(inst.get("friday_closing_time") or "13:00"),
            "fridayCompressionScope": str(inst.get("friday_compression_scope") or "none"),
            "fridayPeriodLength": int(inst.get("friday_period_length") or 45),
            "fridayShortBreak": int(inst.get("friday_short_break") if inst.get("friday_short_break") is not None else 5),
            "breaks": custom_breaks if isinstance(custom_breaks, list) else [],
        }
    )


def _entry_start_end_mins(entry: Dict[str, Any]) -> Optional[Tuple[int, int]]:
    st_raw = str(entry.get("start_time") or "").strip()
    if not st_raw:
        return None
    try:
        st_m = parse_time_to_minutes(st_raw)
    except Exception:
        return None
    dur = int(entry.get("duration_minutes") or 0)
    if dur <= 0 and entry.get("end_time"):
        try:
            en_m = parse_time_to_minutes(str(entry["end_time"]))
            if en_m > st_m:
                return st_m, en_m
        except Exception:
            pass
    return st_m, st_m + (dur if dur > 0 else 50)


def _compute_consecutive_streak_hours(
    day_entries: List[Dict[str, Any]],
    short_break_mins: int,
) -> float:
    intervals: List[Tuple[int, int]] = []
    for e in day_entries:
        iv = _entry_start_end_mins(e)
        if iv:
            intervals.append(iv)
    if not intervals:
        return 0.0
    intervals.sort(key=lambda x: x[0])
    max_span_mins = intervals[0][1] - intervals[0][0]
    run_start, run_end = intervals[0]
    tol = max(10, int(short_break_mins) + 5)
    for st_m, en_m in intervals[1:]:
        if st_m <= run_end + tol:
            run_end = max(run_end, en_m)
        else:
            max_span_mins = max(max_span_mins, run_end - run_start)
            run_start, run_end = st_m, en_m
    max_span_mins = max(max_span_mins, run_end - run_start)
    return round(max_span_mins / 60.0, 2)


@router.get("/api/analytics/overview")
def get_analytics_overview(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    term_id = get_query_param(request, "termId", "").strip()
    dept_id = get_query_param(request, "departmentId", "").strip()
    requested_version_id = get_query_param(request, "timetableVersionId", "").strip()

    role = str(auth_user.get("role") or "").lower()
    is_manager = role in {r.lower() for r in CATALOG_MANAGER_ROLES}
    is_faculty = role in {r.lower() for r in FACULTY_ROLES}
    is_student_or_br = role in ("student", "br")

    client = require_supabase_client()

    try:
        inst = client.select_one("institutions", filters={"id": f"eq.{uni_id}"})
        if not inst:
            raise HTTPException(status_code=404, detail={"error": "Institution not found."})

        time_config = _build_time_config_from_inst(inst)
        all_versions = client.select(
            "timetable_versions",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=60,
        )
        departments = client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
        programs = client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
        batches = client.select("batches", filters={"institution_id": f"eq.{uni_id}"})
        instructors = client.select("instructors", filters={"institution_id": f"eq.{uni_id}"})
        classrooms = client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"})
        laboratories = client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"})
        courses = client.select("courses", filters={"institution_id": f"eq.{uni_id}"})
        course_sessions = client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"})
        disruptions_rows = client.select(
            "disruptions",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=100,
        )
        proposals_rows = client.select(
            "rescheduling_proposals",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=50,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    # Resolve target published versions (or specific version requested by admin)
    published_versions = [v for v in all_versions if str(v.get("status") or "").lower() == "published"]
    draft_versions = [v for v in all_versions if str(v.get("status") or "").lower() == "draft"]
    archived_versions = [v for v in all_versions if str(v.get("status") or "").lower() == "archived"]

    target_versions: List[Dict[str, Any]] = []
    if requested_version_id:
        match_v = next((v for v in all_versions if v["id"] == requested_version_id), None)
        if not match_v:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        if not is_manager and str(match_v.get("status") or "").lower() != "published":
            raise HTTPException(status_code=403, detail={"error": "Only published timetables are visible for your role."})
        target_versions = [match_v]
    else:
        for v in published_versions:
            if term_id and v.get("semester_id") and str(v["semester_id"]) != term_id:
                continue
            if dept_id and dept_id != "all":
                v_scope, _ = load_version_generation_scope(client, uni_id, v)
                if v_scope.get("mode") == "department_wise" and str(v_scope.get("departmentId") or "") != dept_id:
                    continue
            target_versions.append(v)

    published_entries: List[Dict[str, Any]] = []
    val_reports: List[Dict[str, Any]] = []
    if target_versions:
        v_ids_csv = ",".join(v["id"] for v in target_versions)
        try:
            published_entries = client.select(
                "timetable_entries",
                filters={"timetable_version_id": f"in.({v_ids_csv})"},
            )
            val_reports = safe_select_optional(
                client,
                "timetable_validation_reports",
                filters={"timetable_version_id": f"in.({v_ids_csv})"},
            )
        except SupabaseQueryError as err:
            raise_supabase_http_error(err)

    batch_dept_by_id: Dict[str, str] = {
        b["id"]: resolve_batch_department_id(b, departments, programs)
        for b in batches
        if b.get("id")
    }
    dept_name_by_id = {d["id"]: d.get("name") or d.get("code") or d["id"] for d in departments if d.get("id")}
    dept_code_by_id = {d["id"]: d.get("code") or d["id"] for d in departments if d.get("id")}

    # =========================================================
    # FACULTY-SCOPED ANALYTICS
    # =========================================================
    if is_faculty and not is_manager:
        user_id = str(auth_user.get("userId") or "")
        user_email = str(auth_user.get("email") or "").strip().lower()
        my_inst = next(
            (
                i
                for i in instructors
                if (i.get("user_id") and str(i.get("user_id")) == user_id)
                or (user_email and str(i.get("email") or "").strip().lower() == user_email)
            ),
            None,
        )
        my_inst_id = str(my_inst["id"]) if my_inst else ""
        my_entries = [
            e
            for e in published_entries
            if my_inst_id
            and (str(e.get("instructor_id") or "") == my_inst_id or str(e.get("lab_engineer_id") or "") == my_inst_id)
        ]

        room_lookup = {
            **{c["id"]: c for c in classrooms if c.get("id")},
            **{l["id"]: l for l in laboratories if l.get("id")},
        }
        daily_map: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        assigned_rooms_map: Dict[str, Dict[str, Any]] = {}
        courses_set: Set[str] = set()
        total_mins = 0

        for e in my_entries:
            day = str(e.get("day_of_week") or "")[:3]
            iv = _entry_start_end_mins(e)
            dur = (iv[1] - iv[0]) if iv else int(e.get("duration_minutes") or 50)
            total_mins += dur
            if day:
                daily_map[day].append(e)
            if e.get("course_code"):
                courses_set.add(str(e["course_code"]))
            rm_id = str(e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id") or "")
            if rm_id:
                rm_obj = room_lookup.get(rm_id, {})
                bucket = assigned_rooms_map.setdefault(
                    rm_id,
                    {
                        "roomId": rm_id,
                        "roomCode": rm_obj.get("code") or rm_id,
                        "roomName": rm_obj.get("name") or rm_obj.get("code") or rm_id,
                        "sessionsCount": 0,
                    },
                )
                bucket["sessionsCount"] += 1

        daily_dist = []
        max_daily_hrs = 0.0
        max_consec_hrs = 0.0
        for d in time_config.working_days:
            d_entries = daily_map.get(d, [])
            d_mins = sum((_entry_start_end_mins(x)[1] - _entry_start_end_mins(x)[0]) if _entry_start_end_mins(x) else int(x.get("duration_minutes") or 50) for x in d_entries)
            d_hrs = round(d_mins / 60.0, 2)
            max_daily_hrs = max(max_daily_hrs, d_hrs)
            c_hrs = _compute_consecutive_streak_hours(d_entries, time_config.short_break_minutes)
            max_consec_hrs = max(max_consec_hrs, c_hrs)
            daily_dist.append({"day": d, "hours": d_hrs, "sessionsCount": len(d_entries)})

        my_disruptions = [
            {
                "id": d["id"],
                "type": d.get("disruption_type"),
                "status": d.get("status"),
                "days": d.get("affected_days") or [],
                "description": _decode_disruption_description(d.get("description"))[0],
                "createdAt": d.get("created_at"),
            }
            for d in disruptions_rows
            if my_inst_id and (
                str(d.get("affected_resource_id") or "") == my_inst_id
                or str(d.get("reported_by") or "") == user_id
            )
        ]

        recent_changes: List[Dict[str, Any]] = []
        for p in proposals_rows:
            if str(p.get("status") or "").lower() not in ("approved", "published"):
                continue
            for c in (p.get("changes_detail") or []):
                if not isinstance(c, dict) or c.get("changeType") == "unchanged":
                    continue
                if my_inst_id and my_inst_id in (c.get("instructorId"), c.get("affectedInstructorId"), c.get("labEngineerId")):
                    recent_changes.append(
                        {
                            "proposalId": p["id"],
                            "courseCode": c.get("courseCode"),
                            "sectionCode": c.get("sectionCode"),
                            "changeType": c.get("changeType"),
                            "before": c.get("before"),
                            "after": c.get("after"),
                            "updatedAt": p.get("updated_at") or p.get("created_at"),
                        }
                    )

        weekly_hours = round(total_mins / 60.0, 2)
        max_weekly = float(my_inst.get("max_hours_per_week") or 18) if my_inst else 18.0
        return {
            "universityId": uni_id,
            "roleScope": "faculty",
            "facultyMetrics": {
                "instructorId": my_inst_id or None,
                "instructorName": my_inst.get("name") if my_inst else auth_user.get("name"),
                "weeklyHours": weekly_hours,
                "maxWeeklyHours": max_weekly,
                "utilizationPct": round((weekly_hours / max_weekly) * 100.0, 1) if max_weekly > 0 else 0.0,
                "assignedCoursesCount": len(courses_set),
                "scheduledSessionsCount": len(my_entries),
                "maxDailyHours": max_daily_hrs,
                "maxConsecutiveHours": max_consec_hrs,
                "dailyHoursDistribution": daily_dist,
                "assignedRooms": sorted(assigned_rooms_map.values(), key=lambda r: -r["sessionsCount"]),
                "affectingDisruptions": my_disruptions[:10],
                "recentScheduleChanges": recent_changes[:15],
            },
        }

    # =========================================================
    # STUDENT / BR-SCOPED ANALYTICS
    # =========================================================
    if is_student_or_br and not is_manager:
        user_id = str(auth_user.get("userId") or "")
        user_email = str(auth_user.get("email") or "").strip().lower()
        user_row = client.select_one("users", filters={"id": f"eq.{user_id}"}, select="batch_id,section") or {}
        st_row = None
        st_matches = safe_select_optional(
            client,
            "students",
            filters={"institution_id": f"eq.{uni_id}", "user_id": f"eq.{user_id}"},
            select="batch_id,section",
        )
        if st_matches:
            st_row = st_matches[0]
        elif user_email:
            st_matches = safe_select_optional(
                client,
                "students",
                filters={"institution_id": f"eq.{uni_id}", "email": f"eq.{user_email}"},
                select="batch_id,section",
            )
            st_row = st_matches[0] if st_matches else None

        my_batch_id = str(
            auth_user.get("batchId")
            or (st_row or {}).get("batch_id")
            or user_row.get("batch_id")
            or ""
        ).strip()
        my_section = str(
            auth_user.get("section")
            or (st_row or {}).get("section")
            or user_row.get("section")
            or ""
        ).strip().upper()
        my_batch_obj = next((b for b in batches if b["id"] == my_batch_id), None)

        my_entries = [
            e
            for e in published_entries
            if my_batch_id
            and str(e.get("batch_id") or "") == my_batch_id
            and (not my_section or not e.get("section_code") or str(e.get("section_code")).strip().upper() == my_section)
        ]

        day_entries_map: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        total_mins = 0
        lecture_count = 0
        lab_count = 0
        early_count = 0
        late_count = 0
        my_course_codes: Set[str] = set()
        my_room_ids: Set[str] = set()
        my_staff_ids: Set[str] = set()

        for e in my_entries:
            d = str(e.get("day_of_week") or "")[:3]
            iv = _entry_start_end_mins(e)
            dur = (iv[1] - iv[0]) if iv else int(e.get("duration_minutes") or 50)
            total_mins += dur
            if d:
                day_entries_map[d].append(e)
            if str(e.get("component_type") or "").lower() == "lab" or str(e.get("session_type") or "").lower() == "lab":
                lab_count += 1
            else:
                lecture_count += 1
            if iv:
                if iv[0] < 9 * 60:
                    early_count += 1
                if iv[1] > 16 * 60 + 15:
                    late_count += 1
            if e.get("course_code"):
                my_course_codes.add(str(e["course_code"]))
            rm_id = str(e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id") or "")
            if rm_id:
                my_room_ids.add(rm_id)
            if e.get("instructor_id"):
                my_staff_ids.add(str(e["instructor_id"]))
            if e.get("lab_engineer_id"):
                my_staff_ids.add(str(e["lab_engineer_id"]))

        # Compute real student idle gaps minus official breaks & short transition buffer
        total_idle_gap_mins = 0
        daily_density = []
        for d in time_config.working_days:
            d_list = day_entries_map.get(d, [])
            ivs = sorted([iv for iv in (_entry_start_end_mins(x) for x in d_list) if iv], key=lambda x: x[0])
            breaks_for_day = time_config.get_break_intervals(d)
            d_mins = sum(en - st for st, en in ivs)
            for idx in range(len(ivs) - 1):
                cur_en = ivs[idx][1]
                next_st = ivs[idx + 1][0]
                if next_st <= cur_en:
                    continue
                unblocked = _subtract_intervals(cur_en, next_st, breaks_for_day)
                for seg_s, seg_e in unblocked:
                    gap = seg_e - seg_s
                    if gap > time_config.short_break_minutes:
                        total_idle_gap_mins += (gap - time_config.short_break_minutes)
            daily_density.append({"day": d, "classesCount": len(d_list), "hours": round(d_mins / 60.0, 2)})

        recent_changes = []
        for p in proposals_rows:
            if str(p.get("status") or "").lower() not in ("approved", "published"):
                continue
            for c in (p.get("changes_detail") or []):
                if not isinstance(c, dict) or c.get("changeType") == "unchanged":
                    continue
                if my_batch_id and str(c.get("batchId") or "") == my_batch_id:
                    recent_changes.append(
                        {
                            "proposalId": p["id"],
                            "courseCode": c.get("courseCode"),
                            "sectionCode": c.get("sectionCode"),
                            "changeType": c.get("changeType"),
                            "before": c.get("before"),
                            "after": c.get("after"),
                            "updatedAt": p.get("updated_at") or p.get("created_at"),
                        }
                    )

        active_disruptions_cnt = 0
        for d in disruptions_rows:
            if str(d.get("status") or "").lower() not in ("open", "proposal_generated"):
                continue
            res_id = str(d.get("affected_resource_id") or "")
            _, d_meta = _decode_disruption_description(d.get("description"))
            if (
                (my_batch_id and d_meta.get("batchId") == my_batch_id)
                or (res_id and (res_id in my_staff_ids or res_id in my_room_ids or res_id in my_course_codes))
            ):
                active_disruptions_cnt += 1

        return {
            "universityId": uni_id,
            "roleScope": role,
            "studentMetrics": {
                "batchId": my_batch_id or None,
                "batchCode": my_batch_obj.get("code") if my_batch_obj else None,
                "sectionCode": my_section or None,
                "weeklyScheduledHours": round(total_mins / 60.0, 2),
                "scheduledSessionsCount": len(my_entries),
                "lectureCount": lecture_count,
                "labCount": lab_count,
                "totalIdleGapMinutes": total_idle_gap_mins,
                "earlyClassesCount": early_count,
                "lateClassesCount": late_count,
                "dailyDensity": daily_density,
                "recentApprovedChanges": recent_changes[:15],
                "activeDisruptionsCount": active_disruptions_cnt,
            },
        }

    # =========================================================
    # ADMIN / TIMETABLE MANAGER ANALYTICS
    # =========================================================
    scoped_batches = [
        b
        for b in batches
        if not dept_id or dept_id == "all" or batch_dept_by_id.get(b["id"]) == dept_id
    ]
    scoped_batch_ids = {b["id"] for b in scoped_batches if b.get("id")}
    scoped_course_ids = {
        c["id"]
        for c in courses
        if c.get("id") and (not dept_id or dept_id == "all" or str(c.get("department_id") or "") == dept_id)
    }

    scoped_entries = [
        e
        for e in published_entries
        if not dept_id
        or dept_id == "all"
        or str(e.get("department_id") or "") == dept_id
        or str(e.get("batch_id") or "") in scoped_batch_ids
    ]

    # Session coverage directly from validation reports + scoped course_sessions
    scoped_sessions_db = [
        s
        for s in course_sessions
        if (not term_id or not s.get("term_id") or str(s.get("term_id")) == term_id)
        and (
            not dept_id
            or dept_id == "all"
            or str(s.get("batch_id") or "") in scoped_batch_ids
            or str(s.get("course_id") or "") in scoped_course_ids
        )
    ]
    expected_from_db = sum(max(1, int(s.get("sessions_per_week") or 1)) for s in scoped_sessions_db)

    if val_reports and (not dept_id or dept_id == "all"):
        req_sessions = sum(int(r.get("total_required_sessions") or 0) for r in val_reports)
        sched_sessions = sum(int(r.get("total_scheduled_sessions") or 0) for r in val_reports)
        unsched_sessions = sum(int(r.get("total_unscheduled_sessions") or 0) for r in val_reports)
    else:
        req_sessions = expected_from_db
        sched_sessions = len(scoped_entries)
        unsched_sessions = max(0, req_sessions - sched_sessions) if req_sessions > 0 else 0

    completion_pct = round(min(100.0, (sched_sessions / req_sessions) * 100.0), 2) if req_sessions > 0 else 0.0

    # Real facility utilization (separate classrooms & laboratories, zero fake floor)
    weekly_avail_mins = sum(
        sum(sl.duration_minutes for sl in time_config.get_day_slots(d))
        for d in time_config.working_days
    )
    weekly_avail_mins = max(1, weekly_avail_mins)

    occupied_mins_by_room: Dict[str, int] = defaultdict(int)
    sessions_count_by_room: Dict[str, int] = defaultdict(int)
    for e in scoped_entries:
        rm_id = str(e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id") or "").strip()
        if not rm_id:
            continue
        iv = _entry_start_end_mins(e)
        dur = (iv[1] - iv[0]) if iv else int(e.get("duration_minutes") or 50)
        occupied_mins_by_room[rm_id] += max(0, dur)
        sessions_count_by_room[rm_id] += 1

    room_breakdown: List[Dict[str, Any]] = []
    classroom_pcts: List[float] = []
    lab_pcts: List[float] = []
    unused_rooms_count = 0

    for c in classrooms:
        rid = str(c["id"])
        occ = occupied_mins_by_room.get(rid, 0)
        pct = round(min(100.0, (occ / weekly_avail_mins) * 100.0), 1)
        classroom_pcts.append(pct)
        if occ == 0:
            unused_rooms_count += 1
        room_breakdown.append(
            {
                "id": rid,
                "code": c.get("code") or rid,
                "name": c.get("name") or c.get("code") or rid,
                "type": "classroom",
                "departmentId": c.get("department_id"),
                "scheduledSessions": sessions_count_by_room.get(rid, 0),
                "scheduledHours": round(occ / 60.0, 2),
                "utilizationPct": pct,
            }
        )

    for lab in laboratories:
        lid = str(lab["id"])
        occ = occupied_mins_by_room.get(lid, 0)
        pct = round(min(100.0, (occ / weekly_avail_mins) * 100.0), 1)
        lab_pcts.append(pct)
        if occ == 0:
            unused_rooms_count += 1
        room_breakdown.append(
            {
                "id": lid,
                "code": lab.get("code") or lid,
                "name": lab.get("name") or lab.get("code") or lid,
                "type": "laboratory",
                "departmentId": lab.get("department_id"),
                "scheduledSessions": sessions_count_by_room.get(lid, 0),
                "scheduledHours": round(occ / 60.0, 2),
                "utilizationPct": pct,
            }
        )

    classroom_util_pct = round(sum(classroom_pcts) / len(classroom_pcts), 1) if classroom_pcts else 0.0
    lab_util_pct = round(sum(lab_pcts) / len(lab_pcts), 1) if lab_pcts else 0.0
    all_pcts = classroom_pcts + lab_pcts
    overall_room_util_pct = round(sum(all_pcts) / len(all_pcts), 1) if all_pcts else 0.0

    # Instructor workload distribution from published entries + assignment readiness fallback
    inst_mins: Dict[str, int] = defaultdict(int)
    inst_sessions: Dict[str, int] = defaultdict(int)
    inst_courses: Dict[str, Set[str]] = defaultdict(set)
    for e in scoped_entries:
        iv = _entry_start_end_mins(e)
        dur = (iv[1] - iv[0]) if iv else int(e.get("duration_minutes") or 50)
        for st_id in {str(e.get("instructor_id") or "").strip(), str(e.get("lab_engineer_id") or "").strip()}:
            if st_id:
                inst_mins[st_id] += dur
                inst_sessions[st_id] += 1
                if e.get("course_code"):
                    inst_courses[st_id].add(str(e["course_code"]))

    assignment_readiness: Dict[str, Any] = {}
    staff_workload_summary: List[Dict[str, Any]] = []
    overloaded_count = 0
    idle_staff_count = 0

    try:
        from app.services.assignment_validation import (
            build_assignment_workspace_payload,
            load_institution_assignment_context,
        )

        ctx = load_institution_assignment_context(client, uni_id)
        ws = build_assignment_workspace_payload(ctx)
        assignment_readiness = ws.get("summary") or {}
        for s in ws.get("staffDirectory") or []:
            sid = str(s["id"])
            pub_hrs = round(inst_mins.get(sid, 0) / 60.0, 2)
            eff_hrs = pub_hrs if target_versions else float(s.get("currentWeeklyHours") or 0)
            max_hrs = float(s.get("maxWeeklyHours") or 18)
            util = round((eff_hrs / max_hrs) * 100.0, 1) if max_hrs > 0 else 0.0
            if eff_hrs > max_hrs:
                overloaded_count += 1
            if eff_hrs == 0:
                idle_staff_count += 1
            staff_workload_summary.append(
                {
                    "id": sid,
                    "name": s["name"],
                    "staffRole": s["staffRole"],
                    "departmentCode": s["departmentCode"],
                    "currentWeeklyHours": eff_hrs,
                    "assignedWeeklyHours": s["currentWeeklyHours"],
                    "maxWeeklyHours": max_hrs,
                    "utilizationPct": util,
                    "assignedCoursesCount": len(inst_courses.get(sid, set())) if target_versions else s["assignedCoursesCount"],
                    "scheduledSessionsCount": inst_sessions.get(sid, 0),
                }
            )
    except Exception:
        for i in instructors:
            iid = str(i.get("id") or "")
            if not iid:
                continue
            hrs = round(inst_mins.get(iid, 0) / 60.0, 2)
            max_h = float(i.get("max_hours_per_week") or 18)
            if hrs > max_h:
                overloaded_count += 1
            if hrs == 0:
                idle_staff_count += 1
            staff_workload_summary.append(
                {
                    "id": iid,
                    "name": i.get("name") or iid,
                    "staffRole": i.get("staff_role") or "lecturer",
                    "departmentCode": dept_code_by_id.get(str(i.get("department_id") or ""), ""),
                    "currentWeeklyHours": hrs,
                    "maxWeeklyHours": max_h,
                    "utilizationPct": round((hrs / max_h) * 100.0, 1) if max_h > 0 else 0.0,
                    "assignedCoursesCount": len(inst_courses.get(iid, set())),
                    "scheduledSessionsCount": inst_sessions.get(iid, 0),
                }
            )

    avg_weekly_hours = (
        round(sum(s["currentWeeklyHours"] for s in staff_workload_summary) / len(staff_workload_summary), 2)
        if staff_workload_summary
        else 0.0
    )

    # Latest optimization run & scores linked to active published version (or latest overall for reference)
    latest_run = None
    latest_score_row = None
    try:
        if target_versions:
            latest_run = client.select_one(
                "optimization_runs",
                filters={"timetable_version_id": f"eq.{target_versions[0]['id']}", "institution_id": f"eq.{uni_id}"},
                order="created_at.desc",
            )
        if not latest_run:
            latest_run = client.select_one(
                "optimization_runs",
                filters={"institution_id": f"eq.{uni_id}"},
                order="created_at.desc",
            )
        if latest_run:
            latest_score_row = client.select_one(
                "optimization_scores",
                filters={"optimization_run_id": f"eq.{latest_run['id']}"},
                order="created_at.desc",
            )
        inst_polls = client.select("polls", filters={"institution_id": f"eq.{uni_id}"}, select="id")
        total_votes = (
            client.count("poll_votes", filters={"poll_id": f"in.({','.join(p['id'] for p in inst_polls)})"})
            if inst_polls
            else 0
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    params = (latest_run.get("parameters") if latest_run and isinstance(latest_run.get("parameters"), dict) else {}) or {}
    summary_metrics = params.get("summaryMetrics") or {}
    hist = params.get("fitnessHistory") or []

    pub_sat_scores = [float(v.get("student_satisfaction_score") or 0) for v in target_versions]
    pub_fair_scores = [float(v.get("fairness_score") or 0) for v in target_versions]
    raw_sat = (
        round(sum(pub_sat_scores) / len(pub_sat_scores), 2)
        if pub_sat_scores
        else float((latest_score_row or {}).get("student_satisfaction_score") or summary_metrics.get("studentSatisfaction") or 0.0)
    )
    if req_sessions > 0 and unsched_sessions > 0:
        raw_sat = round(min(raw_sat, completion_pct), 2)

    fairness_val = (
        round(sum(pub_fair_scores) / len(pub_fair_scores), 2)
        if pub_fair_scores
        else float((latest_score_row or {}).get("fairness_score") or summary_metrics.get("fairnessScore") or 0.0)
    )
    worst_batch_val = float(
        (latest_score_row or {}).get("least_satisfied_batch_score")
        or summary_metrics.get("leastSatisfiedBatchScore")
        or summary_metrics.get("worstBatchSatisfaction")
        or 0.0
    )
    hard_violations_total = (
        sum(int(r.get("total_hard_violations") or 0) for r in val_reports)
        if val_reports
        else sum(int(v.get("hard_violations_count") or 0) for v in target_versions)
    )

    # Disruption & rescheduling operational summary
    disr_counts = {"open": 0, "proposal_generated": 0, "resolved": 0, "dismissed": 0}
    for d in disruptions_rows:
        st = str(d.get("status") or "open").lower()
        disr_counts[st] = disr_counts.get(st, 0) + 1

    prop_counts = {"pending_approval": 0, "approved": 0, "rejected": 0, "published": 0}
    total_rescheduled_sessions = 0
    for p in proposals_rows:
        pst = str(p.get("status") or "").lower()
        prop_counts[pst] = prop_counts.get(pst, 0) + 1
        if pst in ("approved", "published"):
            total_rescheduled_sessions += int(p.get("changed_sessions_count") or 0)

    # Department breakdown
    dept_entries_count: Dict[str, int] = defaultdict(int)
    dept_batches_count: Dict[str, int] = defaultdict(int)
    for b in batches:
        did = batch_dept_by_id.get(b["id"])
        if did:
            dept_batches_count[did] += 1
    for e in published_entries:
        did = str(e.get("department_id") or "") or batch_dept_by_id.get(str(e.get("batch_id") or ""), "")
        if did:
            dept_entries_count[did] += 1
    department_breakdown = [
        {
            "departmentId": d["id"],
            "departmentCode": d.get("code") or d["id"],
            "departmentName": dept_name_by_id.get(d["id"], d["id"]),
            "batchesCount": dept_batches_count.get(d["id"], 0),
            "publishedSessionsCount": dept_entries_count.get(d["id"], 0),
        }
        for d in departments
        if d.get("id") and (not dept_id or dept_id == "all" or d["id"] == dept_id)
    ]

    return {
        "universityId": uni_id,
        "roleScope": "department_admin" if (dept_id and dept_id != "all") else "admin",
        "filtersApplied": {
            "termId": term_id or None,
            "departmentId": dept_id if (dept_id and dept_id != "all") else None,
            "timetableVersionId": requested_version_id or (target_versions[0]["id"] if len(target_versions) == 1 else None),
        },
        "versionCounts": {
            "published": len(published_versions),
            "draft": len(draft_versions),
            "archived": len(archived_versions),
            "total": len(all_versions),
        },
        "activePublishedVersions": [
            {
                "id": v["id"],
                "name": v.get("name"),
                "semesterId": v.get("semester_id"),
                "publishedAt": v.get("published_at"),
                "overallFitnessScore": float(v.get("overall_fitness_score") or 0),
                "hardViolationsCount": int(v.get("hard_violations_count") or 0),
            }
            for v in target_versions
        ],
        "sessionCoverage": {
            "requiredSessions": req_sessions,
            "scheduledSessions": sched_sessions,
            "unscheduledSessions": unsched_sessions,
            "completionPct": completion_pct,
        },
        "facilityUtilization": {
            "classroomUtilizationPct": classroom_util_pct,
            "labUtilizationPct": lab_util_pct,
            "overallUtilizationPct": overall_room_util_pct,
            "unusedRoomsCount": unused_rooms_count,
            "weeklyAvailableMinutes": weekly_avail_mins,
            "rooms": sorted(room_breakdown, key=lambda r: -r["utilizationPct"]),
        },
        "instructorWorkload": {
            "avgWeeklyHours": avg_weekly_hours,
            "overloadedCount": overloaded_count,
            "idleCount": idle_staff_count,
            "totalStaff": len(staff_workload_summary),
        },
        "batchQuality": {
            "satisfactionPct": raw_sat,
            "fairnessScore": fairness_val,
            "worstBatchScore": worst_batch_val,
            "hardViolations": hard_violations_total,
            "softPenalties": summary_metrics.get("softPenaltyBreakdown") or {},
            "batchSatisfactionBreakdown": (latest_score_row or {}).get("batch_satisfaction_breakdown") or summary_metrics.get("batchSatisfactionByBatch") or {},
        },
        "disruptionStats": {
            "openCount": disr_counts["open"],
            "proposalGeneratedCount": disr_counts["proposal_generated"],
            "resolvedCount": disr_counts["resolved"],
            "dismissedCount": disr_counts["dismissed"],
            "pendingProposalsCount": prop_counts["pending_approval"],
            "approvedProposalsCount": prop_counts["approved"] + prop_counts["published"],
            "rejectedProposalsCount": prop_counts["rejected"],
            "totalRescheduledSessions": total_rescheduled_sessions,
        },
        "departmentBreakdown": department_breakdown,
        "catalogSummary": {
            "batches": len(scoped_batches),
            "courses": len(scoped_course_ids) if (dept_id and dept_id != "all") else len(courses),
            "classrooms": len(classrooms),
            "laboratories": len(laboratories),
            "roomsTotal": len(classrooms) + len(laboratories),
            "instructors": len(instructors),
            "studentVotesCast": total_votes,
        },
        "assignmentReadiness": assignment_readiness,
        "staffWorkloadSummary": staff_workload_summary,
        "latestOptimizationRun": {
            "id": latest_run["id"] if latest_run else None,
            "timetableVersionId": latest_run.get("timetable_version_id") if latest_run else None,
            "algorithmPipeline": latest_run["algorithm"] if latest_run else None,
            "dsaturInitialFitness": hist[0] if hist else summary_metrics.get("totalScore"),
            "gaBestFitness": hist[-1] if hist else summary_metrics.get("totalScore"),
            "saFinalFitness": summary_metrics.get("totalScore"),
            "hardConstraintViolations": latest_run["hard_constraint_violations"] if latest_run else hard_violations_total,
            "executionTimeMs": latest_run["execution_time_ms"] if latest_run else 0,
            "metrics": summary_metrics,
        },
    }


@router.get("/api/notifications")
def list_notifications(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = auth_user.get("institutionId") or ""
    user_id = auth_user.get("userId")
    role = str(auth_user.get("role") or "").lower()
    client = require_supabase_client()

    try:
        all_rows = client.select(
            "notifications",
            filters={"institution_id": f"eq.{uni_id}"},
            order="created_at.desc",
            limit=80,
        )
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    filtered = [
        r
        for r in all_rows
        if (r.get("recipient_user_id") is None or r.get("recipient_user_id") == user_id)
        and (r.get("recipient_role") is None or str(r.get("recipient_role") or "").lower() == role)
    ]
    unread_count = sum(1 for r in filtered if not r.get("is_read"))
    return {"notifications": filtered, "unreadCount": unread_count}


@router.patch("/api/notifications/read-all")
def mark_all_notifications_read(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = auth_user.get("institutionId") or ""
    user_id = auth_user.get("userId")
    role = str(auth_user.get("role") or "").lower()
    client = require_supabase_client()

    try:
        all_rows = client.select(
            "notifications",
            filters={"institution_id": f"eq.{uni_id}", "is_read": "eq.false"},
            limit=100,
        )
        updated_count = 0
        for r in all_rows:
            rec_u = r.get("recipient_user_id")
            rec_r = r.get("recipient_role")
            if (rec_u is None or rec_u == user_id) and (rec_r is None or str(rec_r).lower() == role):
                client.update("notifications", {"id": f"eq.{r['id']}"}, {"is_read": True})
                updated_count += 1
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"message": f"Marked {updated_count} notification(s) as read.", "updatedCount": updated_count}


@router.patch("/api/notifications/{notificationId}/read")
def mark_notification_read(notificationId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    client = require_supabase_client()
    try:
        existing = client.select_one("notifications", filters={"id": f"eq.{notificationId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Notification not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        rec_user = existing.get("recipient_user_id")
        if rec_user and rec_user != auth_user.get("userId"):
            raise HTTPException(
                status_code=403,
                detail={"error": "Access denied: Notification belongs to another user."},
            )
        client.update("notifications", {"id": f"eq.{notificationId}"}, {"is_read": True})
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)
    return {"message": "Notification marked as read."}
