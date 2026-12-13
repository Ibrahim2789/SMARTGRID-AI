"""
Academic Course, Instructor, Lab Engineer & Laboratory Assignment Validation Service.

Provides:
- Canonical Academic Hierarchy Resolution (University -> Department -> Cohort -> Program -> Section)
- Course Offering Materialization (without fake staff auto-substitution)
- Non-double-counted Weekly Staff Workload Calculation
- Full Assignment Validation Engine (eligibility, active status, workload limits, availability,
  published timetable overlap, laboratory capacity/equipment/availability)
- Timetable Version Impact & Conflict Inspection
"""

from __future__ import annotations

import re
import uuid
from collections import defaultdict
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

from app.database.http_pool import run_parallel
from app.deps import (
    get_institution_row_cached,
    resolve_batch_department_id,
    resolve_matching_batches_for_course,
    resolve_program_for_batch,
    safe_json_loads,
    safe_select_optional,
    sanitize_term_id,
)
from app.optimization.constraints import parse_time_to_minutes
from database import now_iso


def strip_lab_suffix(section_code: str) -> str:
    raw = str(section_code or "A").strip() or "A"
    if raw.lower().endswith("-lab"):
        trimmed = raw[:-4].strip()
        return trimmed or "A"
    return raw


def _parse_hhmm_window(time_slot_or_start: str, end_time: Optional[str] = None) -> Tuple[int, int]:
    raw = str(time_slot_or_start or "").strip()
    if end_time:
        s_min = parse_time_to_minutes(raw)
        e_min = parse_time_to_minutes(str(end_time))
        if e_min <= s_min:
            e_min = s_min + 50
        return s_min, e_min
    if "-" in raw and ":" in raw:
        parts = [p.strip() for p in raw.split("-") if p.strip()]
        if len(parts) >= 2:
            s_min = parse_time_to_minutes(parts[0])
            e_min = parse_time_to_minutes(parts[1])
            if e_min <= s_min:
                e_min = s_min + 50
            return s_min, e_min
    s_min = parse_time_to_minutes(raw)
    return s_min, s_min + 50


def _infer_cohort_and_program(
    batch: Dict[str, Any],
    departments: List[Dict[str, Any]],
    programs: List[Dict[str, Any]],
) -> Dict[str, str]:
    dept_id = resolve_batch_department_id(batch, departments, programs)
    dept_by_id = {str(d.get("id") or ""): d for d in departments if d.get("id")}

    code_raw = str(batch.get("code") or batch.get("name") or "").strip()
    parts = [p.strip() for p in code_raw.replace("_", "-").split("-") if p.strip()]
    cohort_code = str(batch.get("batch_code") or (parts[0] if parts else code_raw) or "Cohort").strip()

    prog_id = str(batch.get("program_id") or "").strip()
    matched_prog = resolve_program_for_batch(batch, programs, dept_id)

    dept = dept_by_id.get(dept_id, {})
    inferred_prog_code = str(
        (matched_prog or {}).get("code")
        or batch.get("program_code")
        or (parts[1] if len(parts) >= 3 else "")
        or batch.get("department_code")
        or ""
    ).upper()
    return {
        "departmentId": dept_id,
        "departmentCode": str(dept.get("code") or batch.get("department_code") or "").upper(),
        "departmentName": str(dept.get("name") or dept.get("code") or batch.get("department_code") or "Unassigned Dept"),
        "cohortCode": cohort_code,
        "programId": str((matched_prog or {}).get("id") or prog_id or ""),
        "programCode": inferred_prog_code,
        "programName": str((matched_prog or {}).get("name") or (matched_prog or {}).get("code") or inferred_prog_code or "General Program"),
        "sectionCode": strip_lab_suffix(str(batch.get("section") or (parts[-1] if len(parts) >= 3 else "A"))),
        "sectionLabel": code_raw or cohort_code,
    }


def _course_credit_profile(course: Dict[str, Any]) -> Tuple[str, int, int, int, int]:
    raw_ct = str(course.get("course_type") or course.get("courseType") or "").strip().lower()
    is_ext = raw_ct in ("extended_lecture", "extended lecture", "extended", "ext_lecture")

    lec_cr_raw = course.get("lecture_credit_hours") if course.get("lecture_credit_hours") is not None else course.get("lectureCredits")
    lab_cr_raw = course.get("lab_credit_hours") if course.get("lab_credit_hours") is not None else course.get("labCredits")
    lec_h_raw = int(course.get("lecture_hours_per_week") or course.get("lectureHours") or 0)
    lab_h_raw = int(course.get("lab_hours_per_week") or course.get("labHours") or 0)
    cr_total = int(course.get("credit_hours") or course.get("creditHours") or 0)

    if is_ext:
        lec_cr = max(
            1,
            int(lec_cr_raw)
            if (lec_cr_raw is not None and int(lec_cr_raw) > 0)
            else (cr_total or (round(lec_h_raw / 3) if lec_h_raw > 0 else 1)),
        )
        return "extended_lecture", lec_cr, 0, lec_cr * 3, 0

    if lab_cr_raw is not None:
        lab_cr = max(0, int(lab_cr_raw))
    elif raw_ct == "lab":
        lab_cr = max(1, cr_total or (round(lab_h_raw / 3) if lab_h_raw > 0 else 1))
    elif lab_h_raw > 0:
        lab_cr = max(1, round(lab_h_raw / 3))
    elif raw_ct == "lecture_lab":
        lab_cr = 1
    else:
        lab_cr = 0

    if raw_ct == "lab" and lec_cr_raw is None:
        lec_cr = 0
    elif lec_cr_raw is not None:
        lec_cr = max(0, int(lec_cr_raw))
    elif cr_total > 0:
        lec_cr = max(0, cr_total - lab_cr)
    elif lec_h_raw > 0:
        lec_cr = lec_h_raw
    else:
        lec_cr = 0

    if lec_cr == 0 and lab_cr == 0:
        cr = max(1, cr_total or 3)
        if raw_ct == "lab":
            lab_cr = cr
        else:
            lec_cr = cr

    if raw_ct in ("lecture", "lab", "lecture_lab"):
        ctype = raw_ct
    elif lec_cr > 0 and lab_cr > 0:
        ctype = "lecture_lab"
    elif lab_cr > 0:
        ctype = "lab"
    else:
        ctype = "lecture"

    # Authoritative rule: Lecture 1 CR = 1h/wk, Lab 1 CR = 3h/wk
    lec_hrs = lec_cr
    lab_hrs = lab_cr * 3
    return ctype, lec_cr, lab_cr, lec_hrs, lab_hrs


def _component_hours_from_sessions(
    comp_rows: List[Dict[str, Any]],
    fallback_hours: int,
    is_lab: bool,
) -> float:
    if fallback_hours > 0:
        return float(fallback_hours)
    if not comp_rows:
        return float(fallback_hours)
    total_mins = 0
    total_periods = 0
    is_ext_comp = any(
        str(r.get("component_type") or "").lower() == "extended_lecture"
        or "extended" in str(r.get("session_type") or "").lower()
        for r in comp_rows
    )
    for row in comp_rows:
        spw = max(1, int(row.get("sessions_per_week") or 1))
        dur = max(30, int(row.get("duration_minutes") or (180 if (is_lab or is_ext_comp) else 50)))
        total_periods += spw
        total_mins += spw * dur
    if is_lab or is_ext_comp:
        return round(total_mins / 60.0, 2)
    # Academic standard: a 50-minute lecture period equals 1 academic contact hour
    if all(int(r.get("duration_minutes") or 50) <= 65 for r in comp_rows):
        return float(total_periods)
    return round(total_mins / 60.0, 2)


def _deduplicate_component_rows(
    rows: List[Dict[str, Any]],
    expected_credits: int = 1,
    is_lab: bool = False,
    is_extended: bool = False,
) -> List[Dict[str, Any]]:
    """Collapse stale duplicate course_sessions rows for the same offering component down to canonical row(s)."""
    if len(rows) <= 1:
        return list(rows)
    if is_extended:
        non_lab = [
            r
            for r in rows
            if str(r.get("component_type") or "").lower() != "lab"
            and str(r.get("session_type") or "").lower() != "lab"
        ]
        pool = non_lab if non_lab else list(rows)
    else:
        pool = list(rows)
    if len(pool) <= 1:
        return pool

    exp_cr = max(1, int(expected_credits or 1))
    unit_dur = 180 if (is_lab or is_extended) else 50
    expected_mins = exp_cr * unit_dur
    total_periods = sum(max(1, int(r.get("sessions_per_week") or 1)) for r in pool)
    total_mins = sum(
        max(1, int(r.get("sessions_per_week") or 1)) * max(30, int(r.get("duration_minutes") or unit_dur))
        for r in pool
    )
    if (is_extended or is_lab) and total_mins <= expected_mins:
        return pool
    if (not is_extended and not is_lab) and total_periods <= exp_cr and total_mins <= expected_mins + 15:
        return pool

    target_comp = "extended_lecture" if is_extended else ("lab" if is_lab else "lecture")

    def _pref_key(r: Dict[str, Any]) -> Tuple[int, int, int, int, int, str, str]:
        comp = str(r.get("component_type") or "").lower()
        stype = str(r.get("session_type") or "").lower()
        is_canon = 1 if (comp == target_comp or (is_extended and "extended" in stype)) else 0
        spw = int(r.get("sessions_per_week") or 0)
        exact_spw = 1 if spw == exp_cr else 0
        has_staff = 1 if (
            str(r.get("lab_engineer_id") or "").strip()
            if is_lab
            else str(r.get("instructor_id") or "").strip()
        ) else 0
        has_any_staff = 1 if (str(r.get("instructor_id") or "").strip() or str(r.get("lab_engineer_id") or "").strip()) else 0
        has_slot = 1 if (r.get("assigned_day") and r.get("assigned_start_time")) else 0
        ts = str(r.get("updated_at") or r.get("created_at") or "")
        return (is_canon, has_staff, has_any_staff, exact_spw, has_slot, ts, str(r.get("id") or ""))

    best = dict(max(pool, key=_pref_key))
    if not str(best.get("instructor_id") or "").strip():
        fallback_inst = next(
            (str(r.get("instructor_id") or "").strip() for r in rows if str(r.get("instructor_id") or "").strip()),
            "",
        )
        if fallback_inst:
            best["instructor_id"] = fallback_inst
    if is_lab:
        if not str(best.get("lab_engineer_id") or "").strip():
            fallback_eng = next(
                (str(r.get("lab_engineer_id") or "").strip() for r in rows if str(r.get("lab_engineer_id") or "").strip()),
                "",
            )
            if fallback_eng:
                best["lab_engineer_id"] = fallback_eng
        if not str(best.get("assigned_lab_id") or "").strip():
            fallback_lab = next(
                (str(r.get("assigned_lab_id") or "").strip() for r in rows if str(r.get("assigned_lab_id") or "").strip()),
                "",
            )
            if fallback_lab:
                best["assigned_lab_id"] = fallback_lab
    return [best]


def _deduplicate_extended_lecture_rows(
    rows: List[Dict[str, Any]],
    expected_credits: int = 1,
) -> List[Dict[str, Any]]:
    """Collapse stale duplicate/legacy-lab rows on an extended_lecture offering down to the canonical row(s)."""
    return _deduplicate_component_rows(
        rows,
        expected_credits=expected_credits,
        is_lab=False,
        is_extended=True,
    )


def load_institution_assignment_context(
    client: Any,
    uni_id: str,
) -> Dict[str, Any]:
    """Load all normalized institutional tables needed for assignment management and validation."""
    wave = run_parallel(
        {
            "institution": lambda: get_institution_row_cached(client, uni_id) or {},
            "departments": lambda: client.select("departments", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "programs": lambda: client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "semesters": lambda: client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, order="name.asc"),
            "academic_batches": lambda: safe_select_optional(client, "academic_batches", filters={"institution_id": f"eq.{uni_id}"}),
            "batches": lambda: client.select("batches", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "courses": lambda: client.select("courses", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, order="name.asc"),
            "availability": lambda: client.select("instructor_availability", filters={"institution_id": f"eq.{uni_id}"}),
            "preferences": lambda: client.select("instructor_preferences", filters={"institution_id": f"eq.{uni_id}"}),
            "classrooms": lambda: client.select("classrooms", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "laboratories": lambda: client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "equipment": lambda: client.select("room_equipment_capacities", filters={"institution_id": f"eq.{uni_id}"}),
            "course_sessions": lambda: client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc"),
            "elective_groups": lambda: safe_select_optional(client, "elective_groups", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc"),
            "elective_group_members": lambda: safe_select_optional(client, "elective_group_members", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc"),
            "enrollments": lambda: safe_select_optional(client, "course_enrollments", filters={"institution_id": f"eq.{uni_id}"}),
            "timetable_versions": lambda: safe_select_optional(
                client,
                "timetable_versions",
                filters={"institution_id": f"eq.{uni_id}"},
                order="created_at.desc",
            ),
            "timetable_entries": lambda: safe_select_optional(
                client,
                "timetable_entries",
                filters={"institution_id": f"eq.{uni_id}"},
            ),
            "audit_logs": lambda: safe_select_optional(
                client,
                "audit_logs",
                filters={"institution_id": f"eq.{uni_id}"},
                order="created_at.desc",
                limit=100,
            ),
        }
    )
    return wave


def _build_offering_groups(
    ctx: Dict[str, Any],
) -> Tuple[List[Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """
    Group course_sessions rows by (term_id, course_id, batch_id, base_section_code) into canonical
    Course Offering records linking lecture and lab components together cleanly.
    """
    departments = ctx["departments"]
    programs = ctx["programs"]
    semesters = ctx["semesters"]
    batches = ctx["batches"]
    courses = ctx["courses"]
    course_sessions = ctx["course_sessions"]
    elective_groups = ctx.get("elective_groups") or []
    elective_members = ctx.get("elective_group_members") or []
    versions = ctx["timetable_versions"]
    entries = ctx["timetable_entries"]

    course_by_id = {c["id"]: c for c in courses if c.get("id")}
    batch_by_id = {b["id"]: b for b in batches if b.get("id")}
    dept_by_id = {str(d["id"]): d for d in departments if d.get("id")}
    prog_by_id = {str(p["id"]): p for p in programs if p.get("id")}
    eg_by_id = {str(g["id"]): g for g in elective_groups if g.get("id")}
    members_by_eg: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for m in elective_members:
        gid = str(m.get("elective_group_id") or "").strip()
        if gid:
            members_by_eg[gid].append(m)

    sem_by_id = {s["id"]: s for s in semesters if s.get("id")}
    default_term_id = _resolve_default_term_id(ctx)
    default_term = sem_by_id.get(default_term_id) or (
        semesters[0] if semesters else {"id": "", "name": "Current Term"}
    )
    version_by_id = {v["id"]: v for v in versions if v.get("id")}

    # Index scheduled timetable_entries by course_session_id for active/published impact visibility
    entries_by_session_id: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for e in entries:
        cs_id = str(e.get("course_session_id") or "")
        ver = version_by_id.get(str(e.get("timetable_version_id") or ""))
        if not cs_id or not ver:
            continue
        if ver.get("status") in ("draft", "under_review", "approved", "published"):
            entries_by_session_id[cs_id].append({**e, "_version_status": ver.get("status"), "_version_name": ver.get("name")})

    # Group course_sessions
    grouped: Dict[Tuple[str, str, str, str], Dict[str, Any]] = {}
    session_to_offering_key: Dict[str, Tuple[str, str, str, str]] = {}

    for s in course_sessions:
        c_id = str(s.get("course_id") or "")
        eg_id = str(s.get("elective_group_id") or "").strip()
        b_id = str(s.get("batch_id") or "")
        if not c_id or c_id not in course_by_id:
            continue
        course = course_by_id[c_id]

        if eg_id and eg_id in eg_by_id:
            eg = eg_by_id[eg_id]
            eg_members = members_by_eg.get(eg_id, [])
            enrolled_cnt = len(eg_members)
            exp_stu = max(enrolled_cnt, int(s.get("expected_students") or 1), 1)
            source_counts: Dict[str, int] = defaultdict(int)
            for m in eg_members:
                hb = str(m.get("home_batch_id") or "").strip()
                hb_label = str((batch_by_id.get(hb) or {}).get("code") or "Unassigned")
                source_counts[hb_label] += 1
            source_summary = ", ".join(
                f"{lbl} ({cnt})" for lbl, cnt in sorted(source_counts.items(), key=lambda x: (-x[1], x[0]))
            )
            term_id = str(s.get("term_id") or eg.get("term_id") or default_term.get("id") or "")
            eg_code = str(eg.get("group_code") or s.get("section_code") or "G1")
            eg_name = str(eg.get("name") or eg_code)
            dept_id = str(eg.get("department_id") or course.get("department_id") or "")
            dept_obj = dept_by_id.get(dept_id, {})
            prog_id = str(s.get("program_id") or course.get("program_id") or "")
            prog_obj = prog_by_id.get(prog_id, {})
            syn_bid = f"eg::{eg_id}"
            batch = {
                "id": syn_bid,
                "code": eg_code,
                "name": eg_name,
                "student_count": exp_stu,
                "term_id": term_id,
            }
            hierarchy = {
                "departmentId": dept_id,
                "departmentCode": str(dept_obj.get("code") or "").upper(),
                "departmentName": str(dept_obj.get("name") or dept_obj.get("code") or "Cross-Dept Elective"),
                "cohortCode": "Elective Group",
                "programId": prog_id,
                "programCode": str(prog_obj.get("code") or "ELEC").upper(),
                "programName": str(prog_obj.get("name") or "Elective Group"),
                "sectionCode": eg_code,
                "sectionLabel": f"{eg_name} ({eg_code})",
                "isElectiveGroup": True,
                "electiveGroupId": eg_id,
                "electiveGroupName": eg_name,
                "electiveGroupCode": eg_code,
                "enrolledCount": enrolled_cnt,
                "sourceSectionsSummary": source_summary,
            }
            b_key = syn_bid
            base_sec = eg_code
        else:
            if not b_id or b_id not in batch_by_id:
                continue
            batch = batch_by_id[b_id]
            hierarchy = _infer_cohort_and_program(batch, departments, programs)
            term_id = str(s.get("term_id") or batch.get("term_id") or default_term.get("id") or "")
            base_sec = strip_lab_suffix(str(s.get("section_code") or hierarchy["sectionCode"] or "A"))
            b_key = b_id

        gkey = (term_id, c_id, b_key, base_sec)
        session_to_offering_key[str(s["id"])] = gkey

        if gkey not in grouped:
            ctype, lec_cr, lab_cr, lec_hrs_c, lab_hrs_c = _course_credit_profile(course)
            term_obj = sem_by_id.get(term_id, default_term)
            grouped[gkey] = {
                "offeringKey": f"{term_id}::{c_id}::{b_key}::{base_sec}",
                "course": course,
                "batch": batch,
                "hierarchy": hierarchy,
                "termId": term_id,
                "termName": str(term_obj.get("name") or term_id),
                "courseType": ctype,
                "lectureCredits": lec_cr,
                "labCredits": lab_cr,
                "courseLectureHours": lec_hrs_c,
                "courseLabHours": lab_hrs_c,
                "lectureRows": [],
                "labRows": [],
                "allRows": [],
                "timetableEntries": [],
            }

        bucket = grouped[gkey]
        bucket["allRows"].append(s)
        comp = str(s.get("component_type") or "").lower()
        stype = str(s.get("session_type") or "").lower()
        is_ext_sess = (
            bucket["courseType"] == "extended_lecture"
            or comp == "extended_lecture"
            or "extended" in stype
        )
        if (not is_ext_sess) and (comp == "lab" or stype == "lab"):
            bucket["labRows"].append(s)
        else:
            bucket["lectureRows"].append(s)

        if s["id"] in entries_by_session_id:
            bucket["timetableEntries"].extend(entries_by_session_id[s["id"]])

    # Build normalized list + lookup dictionary supporting both offeringKey and raw course_session.id
    offerings_raw = list(grouped.values())
    lookup_by_any_id: Dict[str, Dict[str, Any]] = {}
    for g in offerings_raw:
        lookup_by_any_id[g["offeringKey"]] = g
        for row in g["allRows"]:
            lookup_by_any_id[str(row["id"])] = g
        if g["courseType"] == "extended_lecture":
            deduped_lec = _deduplicate_extended_lecture_rows(g["lectureRows"], expected_credits=g["lectureCredits"])
            g["lectureRows"] = deduped_lec
            g["labRows"] = []
            g["allRows"] = list(deduped_lec)
        else:
            if g["courseType"] == "lab" and g["lectureCredits"] == 0:
                g["lectureRows"] = []
            elif g["lectureRows"]:
                g["lectureRows"] = _deduplicate_component_rows(
                    g["lectureRows"],
                    expected_credits=max(1, g["lectureCredits"] or 1),
                    is_lab=False,
                )
            if g["courseType"] == "lecture" and g["labCredits"] == 0:
                g["labRows"] = []
            elif g["labRows"]:
                g["labRows"] = _deduplicate_component_rows(
                    g["labRows"],
                    expected_credits=max(1, g["labCredits"] or 1),
                    is_lab=True,
                )
            g["allRows"] = list(g["lectureRows"]) + list(g["labRows"])
        if g["lectureRows"]:
            g["primarySessionId"] = str(g["lectureRows"][0]["id"])
        elif g["labRows"]:
            g["primarySessionId"] = str(g["labRows"][0]["id"])
        else:
            g["primarySessionId"] = g["offeringKey"]

    return offerings_raw, lookup_by_any_id


def compute_staff_workloads(
    ctx: Dict[str, Any],
    offerings_raw: Optional[List[Dict[str, Any]]] = None,
    override_offering_key: Optional[str] = None,
    override_lec_inst_id: Optional[str] = None,
    override_lab_eng_id: Optional[str] = None,
) -> Dict[str, Dict[str, Any]]:
    """
    Calculate non-double-counted weekly hours for every instructor & lab engineer from actual offerings.
    Optionally applies a hypothetical override for one offering (used during dry-run validation).
    """
    if offerings_raw is None:
        offerings_raw, _ = _build_offering_groups(ctx)

    instructors = ctx["instructors"]
    departments = ctx["departments"]
    avails = ctx["availability"]
    entries = ctx["timetable_entries"]
    versions = ctx["timetable_versions"]

    dept_by_id = {d["id"]: d for d in departments if d.get("id")}
    published_ver_ids = {v["id"] for v in versions if v.get("status") in ("published", "approved")}

    unavail_by_staff: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for av in avails:
        if not av.get("is_available", True) and av.get("instructor_id"):
            unavail_by_staff[av["instructor_id"]].append(
                {
                    "day": av["day_of_week"],
                    "startTime": av["start_time"],
                    "endTime": av["end_time"],
                    "reason": av.get("reason") or "Unavailable",
                }
            )

    # Published / approved committed slots per staff member
    committed_slots_by_staff: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for ent in entries:
        if ent.get("timetable_version_id") not in published_ver_ids:
            continue
        slot_payload = {
            "entryId": ent.get("id"),
            "courseSessionId": ent.get("course_session_id"),
            "courseCode": ent.get("course_code"),
            "batchId": ent.get("batch_id"),
            "day": ent.get("day_of_week"),
            "startTime": ent.get("start_time"),
            "endTime": ent.get("end_time"),
            "roomId": ent.get("room_id"),
            "componentType": ent.get("component_type") or "lecture",
        }
        if ent.get("instructor_id"):
            committed_slots_by_staff[str(ent["instructor_id"])].append(slot_payload)
        if ent.get("lab_engineer_id") and ent.get("lab_engineer_id") != ent.get("instructor_id"):
            committed_slots_by_staff[str(ent["lab_engineer_id"])].append(slot_payload)

    # Accumulators keyed by staff_id with deduplication sets per component
    staff_state: Dict[str, Dict[str, Any]] = {}
    for ins in instructors:
        d_obj = dept_by_id.get(ins.get("department_id") or "", {})
        max_w = max(1, int(ins.get("max_weekly_hours") or 50))
        staff_state[ins["id"]] = {
            "id": ins["id"],
            "staffCode": ins.get("staff_code") or ins["id"][-6:].upper(),
            "name": ins.get("name") or "",
            "email": ins.get("email") or "",
            "departmentId": ins.get("department_id") or "",
            "departmentCode": d_obj.get("code") or "",
            "departmentName": d_obj.get("name") or "",
            "designation": ins.get("designation") or "Faculty",
            "staffRole": ins.get("staff_role") or "faculty",
            "isActive": bool(ins.get("is_active", True)),
            "qualifiedCourseIds": safe_json_loads(ins.get("qualified_course_ids"), []),
            "specializations": ins.get("specializations") or [],
            "maxWeeklyHours": max_w,
            "maxDailyClasses": int(ins.get("max_daily_classes") or 4),
            "currentLectureHours": 0.0,
            "currentLabHours": 0.0,
            "currentWeeklyHours": 0.0,
            "remainingCapacityHours": float(max_w),
            "utilizationPct": 0.0,
            "assignedCoursesCount": 0,
            "assignedSections": [],
            "assignedOfferings": [],
            "unavailableSlots": unavail_by_staff.get(ins["id"], []),
            "committedPublishedSlots": committed_slots_by_staff.get(ins["id"], []),
            "_seen_lec_keys": set(),
            "_seen_lab_keys": set(),
            "_seen_courses": set(),
            "_seen_sections": set(),
        }

    for grp in offerings_raw:
        okey = grp["offeringKey"]
        crs = grp["course"]
        batch = grp["batch"]
        hier = grp["hierarchy"]
        lec_rows = grp["lectureRows"]
        lab_rows = grp["labRows"]

        is_target = override_offering_key is not None and okey == override_offering_key

        # Lecture staff & hours
        if lec_rows:
            eff_inst_id = (
                (override_lec_inst_id or None)
                if is_target
                else (lec_rows[0].get("instructor_id") or None)
            )
            if eff_inst_id and eff_inst_id in staff_state:
                shared = sorted({str(x) for x in safe_json_loads(lec_rows[0].get("shared_group_ids"), []) if x})
                if hier.get("electiveGroupId"):
                    group_sig = f"eg:{hier['electiveGroupId']}"
                elif shared:
                    group_sig = f"shared:{','.join(shared)}"
                else:
                    group_sig = f"batch:{batch['id']}:{hier['sectionCode']}"
                dedup_key = (grp["termId"], crs["id"], group_sig, "lecture")
                if dedup_key not in staff_state[eff_inst_id]["_seen_lec_keys"]:
                    staff_state[eff_inst_id]["_seen_lec_keys"].add(dedup_key)
                    hrs = _component_hours_from_sessions(lec_rows, grp["courseLectureHours"], is_lab=False)
                    st = staff_state[eff_inst_id]
                    st["currentLectureHours"] = round(st["currentLectureHours"] + hrs, 2)
                    st["_seen_courses"].add(crs["code"])
                    st["_seen_sections"].add(hier["sectionLabel"])
                    st["assignedOfferings"].append(
                        {
                            "offeringId": okey,
                            "courseId": crs["id"],
                            "courseCode": crs["code"],
                            "courseTitle": crs["title"],
                            "sectionLabel": hier["sectionLabel"],
                            "role": "Lecture Instructor",
                            "hours": hrs,
                            "isElectiveGroup": bool(hier.get("isElectiveGroup")),
                            "electiveGroupId": hier.get("electiveGroupId"),
                            "electiveGroupName": hier.get("electiveGroupName"),
                            "enrolledCount": hier.get("enrolledCount"),
                        }
                    )

        # Lab engineer & hours (strictly use lab_engineer_id; never substitute instructor_id)
        if lab_rows:
            eff_eng_id = (
                (override_lab_eng_id or None)
                if is_target
                else (lab_rows[0].get("lab_engineer_id") or None)
            )
            if eff_eng_id and eff_eng_id in staff_state:
                shared = sorted({str(x) for x in safe_json_loads(lab_rows[0].get("shared_group_ids"), []) if x})
                if hier.get("electiveGroupId"):
                    group_sig = f"eg:{hier['electiveGroupId']}"
                elif shared:
                    group_sig = f"shared:{','.join(shared)}"
                else:
                    group_sig = f"batch:{batch['id']}:{hier['sectionCode']}"
                dedup_key = (grp["termId"], crs["id"], group_sig, "lab")
                if dedup_key not in staff_state[eff_eng_id]["_seen_lab_keys"]:
                    staff_state[eff_eng_id]["_seen_lab_keys"].add(dedup_key)
                    hrs = _component_hours_from_sessions(lab_rows, grp["courseLabHours"], is_lab=True)
                    st = staff_state[eff_eng_id]
                    st["currentLabHours"] = round(st["currentLabHours"] + hrs, 2)
                    st["_seen_courses"].add(crs["code"])
                    st["_seen_sections"].add(hier["sectionLabel"])
                    st["assignedOfferings"].append(
                        {
                            "offeringId": okey,
                            "courseId": crs["id"],
                            "courseCode": crs["code"],
                            "courseTitle": crs["title"],
                            "sectionLabel": hier["sectionLabel"],
                            "role": "Lab Engineer",
                            "hours": hrs,
                            "isElectiveGroup": bool(hier.get("isElectiveGroup")),
                            "electiveGroupId": hier.get("electiveGroupId"),
                            "electiveGroupName": hier.get("electiveGroupName"),
                            "enrolledCount": hier.get("enrolledCount"),
                        }
                    )

    for st in staff_state.values():
        total = round(st["currentLectureHours"] + st["currentLabHours"], 2)
        max_w = float(st["maxWeeklyHours"])
        st["currentWeeklyHours"] = total
        st["remainingCapacityHours"] = round(max_w - total, 2)
        st["utilizationPct"] = round((total / max_w) * 100.0, 1) if max_w > 0 else 0.0
        st["assignedCoursesCount"] = len(st["_seen_courses"])
        st["assignedSections"] = sorted(st["_seen_sections"])
        st["assignedCourses"] = sorted(st["_seen_courses"])
        st.pop("_seen_lec_keys", None)
        st.pop("_seen_lab_keys", None)
        st.pop("_seen_courses", None)
        st.pop("_seen_sections", None)

    return staff_state


def _slots_overlap(
    day_a: str,
    start_a: str,
    end_a: Optional[str],
    day_b: str,
    start_b: str,
    end_b: Optional[str],
) -> bool:
    if str(day_a)[:3].lower() != str(day_b)[:3].lower():
        return False
    sa, ea = _parse_hhmm_window(start_a, end_a)
    sb, eb = _parse_hhmm_window(start_b, end_b)
    return sa < eb and sb < ea


def validate_offering_assignment(
    ctx: Dict[str, Any],
    offering: Dict[str, Any],
    proposed_instructor_id: Optional[str],
    proposed_lab_engineer_id: Optional[str],
    proposed_assigned_lab_id: Optional[str],
    workloads_by_staff: Optional[Dict[str, Dict[str, Any]]] = None,
    allow_workload_override: bool = False,
) -> Dict[str, Any]:
    """
    Validate an offering's staff & laboratory assignment against institutional rules.
    Returns { valid, status, errors, warnings, missingFields, timetableImpact }.
    """
    crs = offering["course"]
    batch = offering["batch"]
    hier = offering["hierarchy"]
    lec_rows = offering["lectureRows"]
    lab_rows = offering["labRows"]
    all_rows = offering["allRows"]

    is_ext_course = offering["courseType"] == "extended_lecture"
    requires_lecture = bool(lec_rows) or offering["lectureCredits"] > 0 or offering["courseType"] in ("lecture", "lecture_lab", "extended_lecture")
    requires_lab = (not is_ext_course) and (bool(lab_rows) or offering["labCredits"] > 0 or offering["courseType"] in ("lab", "lecture_lab"))

    instructors_by_id = {i["id"]: i for i in ctx["instructors"] if i.get("id")}
    labs_by_id = {l["id"]: l for l in ctx["laboratories"] if l.get("id")}
    equip_by_room: Dict[str, List[str]] = defaultdict(list)
    for eq in ctx["equipment"]:
        if eq.get("room_id") and eq.get("equipment_name"):
            equip_by_room[eq["room_id"]].append(eq["equipment_name"])

    errors: List[Dict[str, str]] = []
    warnings: List[Dict[str, str]] = []
    missing_fields: List[str] = []

    if workloads_by_staff is None:
        workloads_by_staff = compute_staff_workloads(
            ctx,
            override_offering_key=offering["offeringKey"],
            override_lec_inst_id=proposed_instructor_id,
            override_lab_eng_id=proposed_lab_engineer_id,
        )

    expected_students = max(
        1,
        max(
            [int(r.get("expected_students") or 0) for r in all_rows] + [int(batch.get("student_count") or 45)]
        ),
    )
    req_equip = set(
        str(e).strip().lower()
        for e in (crs.get("required_equipment") or (lab_rows[0].get("required_equipment") if lab_rows else []) or [])
        if e
    )

    inst_id = str(proposed_instructor_id or "").strip() or None
    eng_id = None if is_ext_course else (str(proposed_lab_engineer_id or "").strip() or None)
    lab_id = None if is_ext_course else (str(proposed_assigned_lab_id or "").strip() or None)

    # Active timetable version / locked slot impact
    ver_by_id = {v["id"]: v for v in ctx["timetable_versions"] if v.get("id")}
    published_ver_ids = {vid for vid, v in ver_by_id.items() if v.get("status") in ("published", "approved")}
    draft_ver_ids = {vid for vid, v in ver_by_id.items() if v.get("status") in ("draft", "under_review")}

    offering_entries = offering.get("timetableEntries") or []
    published_entries = [e for e in offering_entries if e.get("timetable_version_id") in published_ver_ids]
    draft_entries = [e for e in offering_entries if e.get("timetable_version_id") in draft_ver_ids]
    has_locked_slot = any(bool(r.get("is_locked")) for r in all_rows)

    def _check_staff_member(
        staff_id: str,
        role_context: str,  # "lecture" | "lab"
    ) -> None:
        staff = instructors_by_id.get(staff_id)
        if not staff:
            errors.append(
                {
                    "code": "invalid_scope_or_missing_staff",
                    "field": "instructorId" if role_context == "lecture" else "labEngineerId",
                    "message": f"Selected staff member ({staff_id}) does not exist within this university.",
                }
            )
            return

        w_info = workloads_by_staff.get(staff_id, {})
        staff_name = staff.get("name") or staff_id
        is_active = bool(staff.get("is_active", True))
        if not is_active:
            errors.append(
                {
                    "code": "inactive_staff",
                    "field": "instructorId" if role_context == "lecture" else "labEngineerId",
                    "message": f"{staff_name} is inactive and cannot receive course assignments.",
                }
            )

        staff_role = str(staff.get("staff_role") or "faculty").lower()
        if role_context == "lecture" and staff_role == "lab_engineer":
            errors.append(
                {
                    "code": "ineligible_role_for_lecture",
                    "field": "instructorId",
                    "message": f"{staff_name} is designated as Lab Engineer and is ineligible to lead theory lectures.",
                }
            )
        elif role_context == "lab" and staff_role == "faculty":
            warnings.append(
                {
                    "code": "faculty_covering_lab",
                    "field": "labEngineerId",
                    "message": f"{staff_name} holds a Faculty designation rather than dedicated Lab Engineer.",
                }
            )

        # Explicit qualified_course_ids eligibility enforcement when configured
        qual_courses = {str(x).strip().upper() for x in safe_json_loads(staff.get("qualified_course_ids"), []) if x}
        if qual_courses:
            cid_u = str(crs.get("id") or "").strip().upper()
            ccode_u = str(crs.get("code") or "").strip().upper()
            if cid_u not in qual_courses and ccode_u not in qual_courses:
                errors.append(
                    {
                        "code": "ineligible_course_qualification",
                        "field": "instructorId" if role_context == "lecture" else "labEngineerId",
                        "message": f"{staff_name} is not listed as qualified to teach {crs.get('code')} ({crs.get('title')}).",
                    }
                )

        # Weekly workload limit
        curr_w = float(w_info.get("currentWeeklyHours") or 0.0)
        max_w = float(w_info.get("maxWeeklyHours") or staff.get("max_weekly_hours") or 50)
        if curr_w > max_w:
            payload = {
                "code": "workload_exceeded",
                "field": "instructorId" if role_context == "lecture" else "labEngineerId",
                "message": f"{staff_name} weekly load ({curr_w:.1f}h) exceeds maximum capacity ({max_w:.0f}h/week).",
            }
            if allow_workload_override:
                warnings.append(payload)
            else:
                errors.append(payload)
        elif max_w > 0 and curr_w >= max_w * 0.85:
            warnings.append(
                {
                    "code": "high_workload",
                    "field": "instructorId" if role_context == "lecture" else "labEngineerId",
                    "message": f"{staff_name} is near weekly capacity ({curr_w:.1f}h / {max_w:.0f}h).",
                }
            )

        # Availability & published timetable conflict checks
        unavail_list = w_info.get("unavailableSlots") or []
        comp_rows = lec_rows if role_context == "lecture" else lab_rows
        comp_session_ids = {str(r["id"]) for r in comp_rows}

        # Check pinned/locked slot or currently scheduled published entries for this offering
        check_windows: List[Tuple[str, str, Optional[str], str]] = []
        for r in comp_rows:
            if r.get("is_locked") and r.get("assigned_day") and r.get("assigned_start_time"):
                check_windows.append((str(r["assigned_day"]), str(r["assigned_start_time"]), None, "locked timetable slot"))
        for pe in published_entries:
            if str(pe.get("course_session_id") or "") in comp_session_ids:
                check_windows.append((str(pe["day_of_week"]), str(pe["start_time"]), str(pe.get("end_time") or ""), "published timetable"))

        for w_day, w_start, w_end, src_label in check_windows:
            for av in unavail_list:
                if _slots_overlap(w_day, w_start, w_end, av["day"], av["startTime"], av.get("endTime")):
                    errors.append(
                        {
                            "code": "availability_conflict",
                            "field": "instructorId" if role_context == "lecture" else "labEngineerId",
                            "message": f"{staff_name} is marked unavailable during {src_label} on {w_day} {w_start}.",
                        }
                    )
                    break

            for committed in w_info.get("committedPublishedSlots") or []:
                if str(committed.get("courseSessionId") or "") in comp_session_ids:
                    continue
                if _slots_overlap(w_day, w_start, w_end, committed["day"], committed["startTime"], committed.get("endTime")):
                    errors.append(
                        {
                            "code": "published_schedule_overlap",
                            "field": "instructorId" if role_context == "lecture" else "labEngineerId",
                            "message": f"{staff_name} already teaches {committed.get('courseCode')} at {committed['day']} {committed['startTime']} in published schedule.",
                        }
                    )
                    break

        if not check_windows and len(unavail_list) >= 8:
            warnings.append(
                {
                    "code": "restricted_availability",
                    "field": "instructorId" if role_context == "lecture" else "labEngineerId",
                    "message": f"{staff_name} has {len(unavail_list)} blocked time slot(s); optimizer window is narrowed.",
                }
            )

    # Lecture validation
    if requires_lecture:
        if not inst_id:
            missing_fields.append("instructorId")
        else:
            _check_staff_member(inst_id, "lecture")

    # Lab validation
    if requires_lab:
        if not eng_id:
            missing_fields.append("labEngineerId")
        else:
            _check_staff_member(eng_id, "lab")

        if not lab_id:
            missing_fields.append("assignedLabId")
        else:
            lab_obj = labs_by_id.get(lab_id)
            if not lab_obj:
                errors.append(
                    {
                        "code": "invalid_laboratory",
                        "field": "assignedLabId",
                        "message": f"Selected laboratory ({lab_id}) does not belong to this university or is not a Laboratory.",
                    }
                )
            else:
                lab_name = f"{lab_obj.get('code')} ({lab_obj.get('name')})"
                if not lab_obj.get("is_available", True):
                    errors.append(
                        {
                            "code": "laboratory_unavailable",
                            "field": "assignedLabId",
                            "message": f"Laboratory {lab_name} is currently marked unavailable.",
                        }
                    )
                lab_cap = int(lab_obj.get("capacity") or 0)
                if lab_cap < expected_students:
                    errors.append(
                        {
                            "code": "insufficient_lab_capacity",
                            "field": "assignedLabId",
                            "message": f"Laboratory {lab_name} capacity ({lab_cap}) is below section enrollment ({expected_students}).",
                        }
                    )
                if req_equip:
                    raw_lab_eq = lab_obj.get("equipment") if isinstance(lab_obj.get("equipment"), list) else equip_by_room.get(lab_id, [])
                    lab_eq_set = {str(x).strip().lower() for x in (raw_lab_eq or []) if x}
                    missing_eq = sorted(req_equip - lab_eq_set)
                    if missing_eq:
                        errors.append(
                            {
                                "code": "incompatible_lab_equipment",
                                "field": "assignedLabId",
                                "message": f"Laboratory {lab_name} lacks required equipment: {', '.join(missing_eq)}.",
                            }
                        )

                # Check published room overlap on pinned/published windows for lab_rows
                lab_session_ids = {str(r["id"]) for r in lab_rows}
                for pe in published_entries:
                    if str(pe.get("course_session_id") or "") not in lab_session_ids:
                        continue
                    for other_ent in ctx["timetable_entries"]:
                        if (
                            other_ent.get("timetable_version_id") in published_ver_ids
                            and str(other_ent.get("laboratory_id") or other_ent.get("classroom_id") or other_ent.get("room_id") or "") == lab_id
                            and str(other_ent.get("course_session_id") or "") not in lab_session_ids
                            and _slots_overlap(
                                pe["day_of_week"],
                                pe["start_time"],
                                pe.get("end_time"),
                                other_ent["day_of_week"],
                                other_ent["start_time"],
                                other_ent.get("end_time"),
                            )
                        ):
                            errors.append(
                                {
                                    "code": "laboratory_published_overlap",
                                    "field": "assignedLabId",
                                    "message": f"Laboratory {lab_name} is already occupied by {other_ent.get('course_code')} on {other_ent['day_of_week']} {other_ent['start_time']}.",
                                }
                            )
                            break

    # Determine canonical assignment status
    has_any_assignment = bool(inst_id or eng_id or lab_id)
    if errors:
        status = "invalid"
    elif not requires_lecture and not requires_lab:
        status = "unassigned"
    elif not has_any_assignment:
        status = "unassigned"
    elif (requires_lecture and not inst_id) or (requires_lab and (not eng_id or not lab_id)):
        status = "partial"
    else:
        status = "assigned"

    # Note: generationReadiness distinguishes whether mandatory staff assignments + zero validation errors are satisfied
    staff_ready = (
        len(errors) == 0
        and (not requires_lecture or bool(inst_id))
        and (not requires_lab or bool(eng_id))
    )

    affected_versions: List[Dict[str, Any]] = []
    seen_vers: Set[str] = set()
    for ent in offering_entries:
        vid = str(ent.get("timetable_version_id") or "")
        if vid and vid not in seen_vers:
            seen_vers.add(vid)
            vobj = ver_by_id.get(vid, {})
            affected_versions.append(
                {
                    "versionId": vid,
                    "name": vobj.get("name") or vid,
                    "status": vobj.get("status") or "draft",
                }
            )

    return {
        "valid": len(errors) == 0,
        "staffReady": staff_ready,
        "status": status,
        "errors": errors,
        "warnings": warnings,
        "missingFields": missing_fields,
        "timetableImpact": {
            "hasPublishedImpact": len(published_entries) > 0,
            "hasDraftImpact": len(draft_entries) > 0,
            "hasLockedSlot": has_locked_slot,
            "affectedEntriesCount": len(offering_entries),
            "affectedVersions": affected_versions,
        },
    }


def build_assignment_workspace_payload(
    ctx: Dict[str, Any],
    term_id: str = "",
    department_id: str = "",
    cohort_code: str = "",
    program_id: str = "",
    section_id: str = "",
    status_filter: str = "",
    component_type: str = "",
    search: str = "",
) -> Dict[str, Any]:
    """Assemble full Course Assignment Workspace response with enriched offerings, staff workloads, labs, and hierarchy."""
    offerings_raw, _ = _build_offering_groups(ctx)
    workloads = compute_staff_workloads(ctx, offerings_raw)

    instructors_by_id = {i["id"]: i for i in ctx["instructors"] if i.get("id")}
    labs_by_id = {l["id"]: l for l in ctx["laboratories"] if l.get("id")}
    depts_by_id = {d["id"]: d for d in ctx["departments"] if d.get("id")}
    equip_by_room: Dict[str, List[str]] = defaultdict(list)
    for eq in ctx["equipment"]:
        eq_room_id = eq.get("classroom_id") or eq.get("laboratory_id") or eq.get("room_id")
        if eq_room_id and eq.get("equipment_name"):
            equip_by_room[str(eq_room_id)].append(eq["equipment_name"])

    enriched_offerings: List[Dict[str, Any]] = []
    # Build hierarchy filter options from ALL offerings + configured catalog so dropdowns cascade cleanly
    dept_opts: Dict[str, Dict[str, Any]] = {
        d["id"]: {"id": d["id"], "code": d["code"], "name": d["name"]}
        for d in ctx["departments"]
        if d.get("id")
    }
    term_opts: Dict[str, Dict[str, Any]] = {
        s["id"]: {"id": s["id"], "code": s.get("code") or s["id"], "name": s["name"]}
        for s in ctx["semesters"]
        if s.get("id")
    }
    cohort_opts: Set[str] = set()
    program_opts: Dict[str, Dict[str, Any]] = {
        p["id"]: {"id": p["id"], "code": p["code"], "name": p["name"], "departmentId": p.get("department_id") or ""}
        for p in ctx["programs"]
        if p.get("id")
    }
    default_term_id = _resolve_default_term_id(ctx)
    ab_by_id: Dict[str, Dict[str, Any]] = {}
    ab_key_to_id: Dict[Tuple[str, str], str] = {}

    def _register_ab(row: Dict[str, Any]) -> str:
        ab_id = str(row.get("id") or "").strip()
        b_code = str(row.get("batch_code") or row.get("batchCode") or "").strip().upper()
        if not ab_id or not b_code:
            return ""
        p_id = str(row.get("program_id") or row.get("programId") or "").strip()
        d_id = str(row.get("department_id") or row.get("departmentId") or "").strip()
        if not d_id and p_id and p_id in program_opts:
            d_id = str(program_opts[p_id].get("departmentId") or "")
        ab_by_id[ab_id] = {
            "id": ab_id,
            "batchCode": b_code,
            "name": str(row.get("name") or b_code),
            "departmentId": d_id,
            "programId": p_id,
            "termId": str(row.get("term_id") or row.get("termId") or default_term_id),
            "year": int(row.get("year") or 1),
            "semester": int(row.get("semester") or 1),
        }
        ab_key_to_id[(p_id, b_code)] = ab_id
        return ab_id

    for ab in ctx.get("academic_batches") or []:
        _register_ab(ab)

    section_opts: List[Dict[str, Any]] = []
    for b in ctx["batches"]:
        h = _infer_cohort_and_program(b, ctx["departments"], ctx["programs"])
        cohort_opts.add(h["cohortCode"])
        b_code_upper = h["cohortCode"].strip().upper()
        ab_id = str(b.get("academic_batch_id") or "").strip()
        if not ab_id or ab_id not in ab_by_id:
            ab_id = ab_key_to_id.get((h["programId"], b_code_upper), "")
        if not ab_id and b_code_upper:
            p_slug = re.sub(r"[^a-z0-9]+", "-", (h["programId"] or h["departmentId"] or "gen").lower()).strip("-")[:18]
            b_slug = re.sub(r"[^a-z0-9]+", "-", b_code_upper.lower()).strip("-")[:16]
            syn_id = f"abat-{p_slug}-{b_slug}"
            ab_id = _register_ab(
                {
                    "id": syn_id,
                    "batch_code": b_code_upper,
                    "name": b_code_upper,
                    "department_id": h["departmentId"],
                    "program_id": h["programId"],
                    "term_id": b.get("term_id") or default_term_id,
                    "year": int(b.get("year") or 1),
                    "semester": int(b.get("semester") or 1),
                }
            )
        section_opts.append(
            {
                "id": b["id"],
                "code": b.get("code") or b.get("name") or "",
                "name": b.get("name") or b.get("code") or "",
                "sectionCode": h["sectionCode"],
                "departmentId": h["departmentId"],
                "cohortCode": h["cohortCode"],
                "batchCode": b_code_upper,
                "programId": h["programId"],
                "academicBatchId": ab_id,
                "semester": int(b.get("semester") or 1),
                "studentCount": int(b.get("student_count") or 45),
            }
        )

    enrolled_by_course_all: Dict[str, Set[str]] = defaultdict(set)
    for enr in ctx.get("enrollments") or []:
        if enr.get("course_id") and enr.get("batch_id"):
            enrolled_by_course_all[str(enr["course_id"])].add(str(enr["batch_id"]))

    course_opts: List[Dict[str, Any]] = []
    resolution_by_course_id: Dict[str, Dict[str, Any]] = {}
    for c in ctx["courses"]:
        ctype, lec_cr, lab_cr, lec_hrs, lab_hrs = _course_credit_profile(c)
        is_ext_c = ctype == "extended_lecture"
        is_elec_c = _is_elective_course(c)
        res_info = diagnose_course_offering_resolution(
            c,
            ctx,
            enrolled_batch_ids=enrolled_by_course_all.get(c["id"]),
            term_id=term_id if term_id and term_id != "all" else None,
        )
        resolution_by_course_id[c["id"]] = res_info
        course_opts.append(
            {
                "id": c["id"],
                "code": c["code"],
                "title": c["title"],
                "departmentId": c.get("department_id") or "",
                "programId": c.get("program_id") or "",
                "assignedBatchId": c.get("assigned_batch_id") or "",
                "semester": c.get("semester_number"),
                "courseType": ctype,
                "creditHours": int(c.get("credit_hours") or max(1, lec_cr + lab_cr)),
                "lectureCredits": lec_cr,
                "labCredits": lab_cr,
                "lectureHours": lec_hrs,
                "labHours": lab_hrs,
                "requiresLecture": is_ext_c or lec_cr > 0,
                "requiresLab": (not is_ext_c) and lab_cr > 0,
                "isExtendedLecture": is_ext_c,
                "isElective": is_elec_c,
                "offeringResolution": res_info,
            }
        )

    for grp in offerings_raw:
        crs = grp["course"]
        batch = grp["batch"]
        hier = grp["hierarchy"]
        lec_rows = grp["lectureRows"]
        lab_rows = grp["labRows"]

        is_ext_course = grp["courseType"] == "extended_lecture"
        inst_id = (lec_rows[0].get("instructor_id") if lec_rows else None) or (lab_rows[0].get("instructor_id") if lab_rows else None) or None
        eng_id = None if is_ext_course else ((lab_rows[0].get("lab_engineer_id") if lab_rows else None) or None)
        lab_id = None if is_ext_course else ((lab_rows[0].get("assigned_lab_id") if lab_rows else None) or None)

        val = validate_offering_assignment(
            ctx,
            grp,
            proposed_instructor_id=inst_id,
            proposed_lab_engineer_id=eng_id,
            proposed_assigned_lab_id=lab_id,
            workloads_by_staff=workloads,
        )

        lec_hours = _component_hours_from_sessions(lec_rows, grp["courseLectureHours"], is_lab=False) if lec_rows or grp["lectureCredits"] > 0 else 0.0
        lab_hours = 0.0 if is_ext_course else (_component_hours_from_sessions(lab_rows, grp["courseLabHours"], is_lab=True) if lab_rows or grp["labCredits"] > 0 else 0.0)
        exp_students = max(
            1,
            max(
                [int(r.get("expected_students") or 0) for r in grp["allRows"]] + [int(batch.get("student_count") or 45)]
            ),
        )

        inst_obj = instructors_by_id.get(inst_id or "", {})
        eng_obj = instructors_by_id.get(eng_id or "", {})
        lab_obj = labs_by_id.get(lab_id or "", {})

        req_lec = bool(lec_rows) or grp["lectureCredits"] > 0
        req_lab = (not is_ext_course) and (bool(lab_rows) or grp["labCredits"] > 0)

        item = {
            "id": grp["offeringKey"],
            "primarySessionId": grp["primarySessionId"],
            "lectureSessionId": lec_rows[0]["id"] if lec_rows else None,
            "labSessionId": lab_rows[0]["id"] if lab_rows else None,
            "termId": grp["termId"],
            "termName": grp["termName"],
            "departmentId": hier["departmentId"],
            "departmentCode": hier["departmentCode"],
            "departmentName": hier["departmentName"],
            "cohortCode": hier["cohortCode"],
            "programId": hier["programId"],
            "programCode": hier["programCode"],
            "programName": hier["programName"],
            "batchId": batch["id"],
            "batchCode": batch["code"],
            "sectionCode": hier["sectionCode"],
            "sectionLabel": hier["sectionLabel"],
            "semester": (
                int(crs.get("semester_number"))
                if crs.get("semester_number") not in (None, "", 0, "0") and str(crs.get("semester_number")).strip().isdigit()
                else (int(batch.get("semester") or 1) if not hier.get("isElectiveGroup") else None)
            ),
            "isElectiveGroup": bool(hier.get("isElectiveGroup")),
            "electiveGroupId": hier.get("electiveGroupId") or None,
            "electiveGroupName": hier.get("electiveGroupName") or None,
            "electiveGroupCode": hier.get("electiveGroupCode") or None,
            "enrolledCount": hier.get("enrolledCount") if hier.get("isElectiveGroup") else None,
            "sourceSectionsSummary": hier.get("sourceSectionsSummary") or "",
            "courseId": crs["id"],
            "courseCode": crs["code"],
            "courseTitle": crs["title"],
            "courseType": grp["courseType"],
            "creditHours": int(crs.get("credit_hours") or max(1, grp["lectureCredits"] + grp["labCredits"])),
            "lectureCredits": grp["lectureCredits"],
            "labCredits": grp["labCredits"],
            "lectureHours": lec_hours,
            "labHours": lab_hours,
            "totalWeeklyHours": round(lec_hours + lab_hours, 2),
            "expectedStudents": exp_students,
            "requiredEquipment": crs.get("required_equipment") or [],
            "requiresLecture": req_lec,
            "requiresLab": req_lab,
            "isExtendedLecture": is_ext_course,
            "requiresExtendedLecture": is_ext_course,
            "instructorId": inst_id,
            "instructorName": inst_obj.get("name") or "",
            "instructorCode": inst_obj.get("staff_code") or (inst_id[-6:].upper() if inst_id else ""),
            "labEngineerId": eng_id,
            "labEngineerName": eng_obj.get("name") or "",
            "labEngineerCode": eng_obj.get("staff_code") or (eng_id[-6:].upper() if eng_id else ""),
            "assignedLabId": lab_id,
            "assignedLabCode": lab_obj.get("code") or "",
            "assignedLabName": lab_obj.get("name") or "",
            "assignmentStatus": val["status"],
            "staffReady": val["staffReady"],
            "valid": val["valid"],
            "validationErrors": val["errors"],
            "validationWarnings": val["warnings"],
            "missingFields": val["missingFields"],
            "timetableImpact": val["timetableImpact"],
            "isLocked": any(bool(r.get("is_locked")) for r in grp["allRows"]),
            "assignedBy": next((r.get("assigned_by") for r in grp["allRows"] if r.get("assigned_by")), None),
            "assignedAt": next((r.get("assigned_at") for r in grp["allRows"] if r.get("assigned_at")), None),
        }
        enriched_offerings.append(item)

    # Apply cascading filters
    q = search.strip().lower()
    st_f = status_filter.strip().lower()
    comp_f = component_type.strip().lower()

    scoped_offerings: List[Dict[str, Any]] = []
    for it in enriched_offerings:
        if term_id and term_id != "all" and it["termId"] != term_id:
            continue
        if department_id and department_id != "all" and it["departmentId"] != department_id:
            continue
        if cohort_code and cohort_code != "all" and it["cohortCode"].lower() != cohort_code.lower():
            continue
        if program_id and program_id != "all" and it["programId"] != program_id:
            continue
        if section_id and section_id != "all" and it["batchId"] != section_id:
            continue
        if comp_f == "lab" and not it["requiresLab"]:
            continue
        if comp_f == "lecture" and not it["requiresLecture"]:
            continue
        if comp_f == "lecture_lab" and it["courseType"] != "lecture_lab":
            continue
        if comp_f == "extended_lecture" and it["courseType"] != "extended_lecture":
            continue
        if q:
            hay = " ".join(
                [
                    it["courseCode"],
                    it["courseTitle"],
                    it["sectionLabel"],
                    it["programCode"],
                    it["instructorName"],
                    it["labEngineerName"],
                    it["assignedLabName"],
                    it["assignedLabCode"],
                ]
            ).lower()
            if q not in hay:
                continue
        scoped_offerings.append(it)

    # Summary computed over scope (before status chip filter so counts remain informative)
    summary = {
        "totalOfferings": len(scoped_offerings),
        "completeCount": sum(1 for o in scoped_offerings if o["assignmentStatus"] == "assigned"),
        "generationReadyCount": sum(1 for o in scoped_offerings if o["staffReady"]),
        "missingInstructorCount": sum(1 for o in scoped_offerings if "instructorId" in o["missingFields"]),
        "missingLabEngineerCount": sum(1 for o in scoped_offerings if "labEngineerId" in o["missingFields"]),
        "missingLaboratoryCount": sum(1 for o in scoped_offerings if "assignedLabId" in o["missingFields"]),
        "invalidCount": sum(1 for o in scoped_offerings if o["assignmentStatus"] == "invalid"),
        "partialCount": sum(1 for o in scoped_offerings if o["assignmentStatus"] == "partial"),
        "unassignedCount": sum(1 for o in scoped_offerings if o["assignmentStatus"] == "unassigned"),
        "labOfferingsCount": sum(1 for o in scoped_offerings if o["requiresLab"]),
        "extendedLectureOfferingsCount": sum(1 for o in scoped_offerings if o.get("isExtendedLecture")),
    }

    if st_f and st_f != "all":
        filtered_offerings = [
            o
            for o in scoped_offerings
            if (
                (st_f == "assigned" and o["assignmentStatus"] == "assigned")
                or (st_f == "complete" and o["assignmentStatus"] == "assigned")
                or (st_f == "unassigned" and o["assignmentStatus"] == "unassigned")
                or (st_f == "partial" and o["assignmentStatus"] == "partial")
                or (st_f == "invalid" and o["assignmentStatus"] == "invalid")
                or (st_f == "missing_instructor" and "instructorId" in o["missingFields"])
                or (st_f == "missing_lab_engineer" and "labEngineerId" in o["missingFields"])
                or (st_f == "missing_lab" and "assignedLabId" in o["missingFields"])
                or (st_f == "ready" and o["staffReady"])
            )
        ]
    else:
        filtered_offerings = scoped_offerings

    # Calculate expected unsynced offerings count (only unambiguously resolved non-elective courses missing course_sessions)
    existing_pairs = {(s.get("course_id"), s.get("batch_id")) for s in ctx["course_sessions"] if not s.get("elective_group_id")}
    unsynced_count = 0
    for c in ctx["courses"]:
        if _is_elective_course(c):
            continue
        res_info = resolution_by_course_id.get(c["id"], {})
        if res_info.get("status") != "resolved":
            continue
        for bid in res_info.get("matchedBatchIds") or []:
            if (c["id"], bid) not in existing_pairs:
                unsynced_count += 1

    # Laboratories formatted cleanly
    labs_payload: List[Dict[str, Any]] = []
    for l in ctx["laboratories"]:
        dept_obj = depts_by_id.get(l.get("department_id") or "", {})
        eq = l.get("equipment") if isinstance(l.get("equipment"), list) and l.get("equipment") else equip_by_room.get(l["id"], [])
        labs_payload.append(
            {
                "id": l["id"],
                "code": l["code"],
                "name": l["name"],
                "building": l.get("building") or "Engineering Lab Complex",
                "departmentId": l.get("department_id") or "",
                "departmentCode": dept_obj.get("code") or "",
                "capacity": int(l.get("capacity") or 40),
                "labCategory": l.get("lab_category") or "Computing",
                "equipment": eq,
                "isAvailable": bool(l.get("is_available", True)),
                "isAccessible": bool(l.get("is_accessible", True)),
                "assignedLabEngineerId": l.get("assigned_lab_engineer_id") or None,
                "assignedCoursesCount": sum(1 for o in enriched_offerings if o["assignedLabId"] == l["id"]),
            }
        )

    staff_list = sorted(workloads.values(), key=lambda s: (0 if s["isActive"] else 1, s["staffRole"], s["name"]))

    return {
        "offerings": filtered_offerings,
        "summary": {**summary, "unsyncedOfferingsCount": unsynced_count},
        "staffDirectory": staff_list,
        "laboratories": labs_payload,
        "hierarchy": {
            "terms": list(term_opts.values()),
            "departments": list(dept_opts.values()),
            "cohorts": sorted(cohort_opts),
            "programs": list(program_opts.values()),
            "academicBatches": sorted(ab_by_id.values(), key=lambda x: (x["batchCode"], x["programId"])),
            "courses": course_opts,
            "sections": section_opts,
        },
    }


def _resolve_default_term_id(ctx: Dict[str, Any]) -> str:
    semesters = ctx.get("semesters") or []
    if not semesters:
        return ""
    inst = ctx.get("institution") or {}
    active_ids = safe_json_loads(inst.get("active_term_ids"), [])
    valid_ids = {str(s["id"]) for s in semesters if s.get("id")}
    if isinstance(active_ids, list):
        for tid in active_ids:
            if str(tid) in valid_ids:
                return str(tid)
    for s in semesters:
        if bool(s.get("is_active")) or str(s.get("status") or "").lower() == "active":
            return str(s["id"])
    return str(semesters[0]["id"])


def _is_elective_course(course: Dict[str, Any]) -> bool:
    if "is_elective" in course and course["is_elective"] is not None:
        return bool(course["is_elective"])
    return not bool(course.get("is_compulsory", True))


def diagnose_course_offering_resolution(
    course: Dict[str, Any],
    ctx: Dict[str, Any],
    enrolled_batch_ids: Optional[Set[str] | List[str]] = None,
    term_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Inspect course academic metadata (program, semester, department, assigned_batch_id) against
    existing academic_batches and section batches without mutating records or guessing across programs.
    """
    if _is_elective_course(course):
        return {
            "status": "elective",
            "matchedBatchIds": [],
            "matchedSectionsCount": 0,
            "resolvedBatchCode": "",
            "missingFields": [],
            "reason": "Elective course — assign and schedule student groups under Elective Groups.",
        }

    departments = ctx.get("departments") or []
    programs = ctx.get("programs") or []
    batches = ctx.get("batches") or []
    academic_batches = ctx.get("academic_batches") or []

    dept_id = str(course.get("department_id") or "").strip()
    prog_id = str(course.get("program_id") or "").strip()
    explicit_batch_id = str(course.get("assigned_batch_id") or "").strip()

    raw_sem = course.get("semester_number") if course.get("semester_number") is not None else course.get("semester")
    sem_int = 0
    if raw_sem not in (None, "", 0, "0") and str(raw_sem).strip().isdigit():
        sem_int = int(raw_sem)

    dept_progs = [
        p for p in programs
        if not dept_id or str(p.get("department_id") or "").strip() == dept_id
    ]

    effective_course = dict(course)
    missing_fields: List[str] = []

    if not explicit_batch_id and not (enrolled_batch_ids and len(enrolled_batch_ids) > 0):
        if not prog_id:
            if len(dept_progs) == 1:
                effective_course["program_id"] = str(dept_progs[0]["id"])
                prog_id = str(dept_progs[0]["id"])
            elif len(dept_progs) > 1 or len(programs) > 1:
                missing_fields.append("programId")
        if sem_int <= 0:
            missing_fields.append("semester")

    if missing_fields:
        if "programId" in missing_fields and "semester" in missing_fields:
            reason = (
                "Academic Program / Field and Semester are not set on this course. "
                "Select the missing academic information so SmartGrid can resolve its batch and sections."
            )
        elif "programId" in missing_fields:
            prog_names = ", ".join(str(p.get("code") or p.get("name") or "") for p in dept_progs[:4] if p.get("code") or p.get("name"))
            suffix = f" ({prog_names})" if prog_names else ""
            reason = (
                f"Program / Field is not selected on this course{suffix}. "
                "Choose which program owns this course so SmartGrid can match the right batch without guessing."
            )
        else:
            reason = (
                "Semester number is missing on this course. "
                "Set the Semester so SmartGrid can resolve its batch and existing sections."
            )
        return {
            "status": "missing_metadata",
            "matchedBatchIds": [],
            "matchedSectionsCount": 0,
            "resolvedBatchCode": "",
            "missingFields": missing_fields,
            "reason": reason,
        }

    matched_batches = resolve_matching_batches_for_course(
        effective_course,
        batches,
        departments,
        programs,
        enrolled_batch_ids=enrolled_batch_ids,
        academic_batches=academic_batches,
        term_id=term_id,
    )

    if matched_batches:
        ab_by_id = {str(a.get("id") or ""): a for a in academic_batches if a.get("id")}
        batch_codes: List[str] = []
        for b in matched_batches:
            ab = ab_by_id.get(str(b.get("academic_batch_id") or ""))
            bc = str((ab.get("batch_code") if ab else None) or b.get("batch_code") or (str(b.get("code") or "").split("-")[0]) or "").strip().upper()
            if bc and bc not in batch_codes:
                batch_codes.append(bc)
        resolved_code = ", ".join(batch_codes)
        return {
            "status": "resolved",
            "matchedBatchIds": [str(b["id"]) for b in matched_batches if b.get("id")],
            "matchedSectionsCount": len(matched_batches),
            "resolvedBatchCode": resolved_code,
            "missingFields": [],
            "reason": f"Resolved to batch {resolved_code or 'sections'} ({len(matched_batches)} section{'s' if len(matched_batches) != 1 else ''}).",
        }

    # No matching sections found: distinguish between empty batch vs no batch configured for program + semester
    prog_obj = next((p for p in programs if str(p.get("id") or "") == prog_id), None)
    prog_label = str((prog_obj or {}).get("code") or (prog_obj or {}).get("name") or "this program")
    matching_ab = [
        a for a in academic_batches
        if (not prog_id or str(a.get("program_id") or "") == prog_id)
        and (sem_int <= 0 or int(a.get("semester") or 0) == sem_int)
    ]
    if matching_ab:
        ab_code = str(matching_ab[0].get("batch_code") or matching_ab[0].get("name") or "Batch").strip().upper()
        return {
            "status": "no_sections",
            "matchedBatchIds": [],
            "matchedSectionsCount": 0,
            "resolvedBatchCode": ab_code,
            "missingFields": [],
            "reason": f"Batch {ab_code} exists for {prog_label} · Semester {sem_int}, but has no sections created yet. Add sections in Academic Setup.",
        }

    sem_label = f"Semester {sem_int}" if sem_int > 0 else "this semester"
    return {
        "status": "no_matching_batch",
        "matchedBatchIds": [],
        "matchedSectionsCount": 0,
        "resolvedBatchCode": "",
        "missingFields": [],
        "reason": f"No batch or sections exist yet for {prog_label} · {sem_label}. Create the batch and its sections in Academic Setup.",
    }


def materialize_missing_offerings(
    client: Any,
    uni_id: str,
    term_id: Optional[str] = None,
    department_id: Optional[str] = None,
    course_ids: Optional[List[str]] = None,
    ctx: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Create missing section-specific course_sessions rows for active non-elective courses and
    unambiguously resolved batches/sections WITHOUT overwriting existing rows or fabricating staff.
    """
    working_ctx = ctx or load_institution_assignment_context(client, uni_id)
    semesters = working_ctx["semesters"]
    valid_term_ids = {s["id"] for s in semesters if s.get("id")}
    default_term_id = _resolve_default_term_id(working_ctx)
    eff_term = sanitize_term_id(term_id, valid_term_ids) or (default_term_id or None)
    courses = working_ctx["courses"]
    batches = working_ctx["batches"]
    departments = working_ctx["departments"]
    programs = working_ctx["programs"]

    if not courses or not batches:
        return {"createdCount": 0, "sections": []}

    enrolled_by_course: Dict[str, Set[str]] = defaultdict(set)
    for enr in working_ctx["enrollments"]:
        if enr.get("course_id") and enr.get("batch_id"):
            enrolled_by_course[str(enr["course_id"])].add(str(enr["batch_id"]))

    existing_keys = {
        (
            str(s.get("term_id") or default_term_id or ""),
            str(s.get("course_id") or ""),
            str(s.get("batch_id") or ""),
            str(s.get("component_type") or "lecture").lower(),
        )
        for s in working_ctx["course_sessions"]
        if not s.get("elective_group_id")
    }
    if eff_term and eff_term != default_term_id:
        for s in working_ctx["course_sessions"]:
            if not s.get("elective_group_id"):
                existing_keys.add(
                    (
                        str(s.get("term_id") or eff_term or ""),
                        str(s.get("course_id") or ""),
                        str(s.get("batch_id") or ""),
                        str(s.get("component_type") or "lecture").lower(),
                    )
                )

    batch_by_id = {str(b["id"]): b for b in batches if b.get("id")}
    has_prog_col = client.has_column("course_sessions", "program_id")
    has_status_col = client.has_column("course_sessions", "assignment_status")
    has_eq_col = client.has_column("course_sessions", "required_equipment")
    now = now_iso()
    to_insert: List[Dict[str, Any]] = []

    for c in courses:
        if course_ids and c["id"] not in course_ids:
            continue
        if department_id and str(c.get("department_id") or "") != department_id:
            continue
        if _is_elective_course(c):
            continue

        res_info = diagnose_course_offering_resolution(
            c,
            working_ctx,
            enrolled_batch_ids=enrolled_by_course.get(c["id"]),
            term_id=eff_term,
        )
        if res_info.get("status") != "resolved":
            continue

        target_batches = [
            batch_by_id[bid]
            for bid in (res_info.get("matchedBatchIds") or [])
            if bid in batch_by_id
        ]
        if not target_batches:
            continue

        ctype, lec_cr, lab_cr, _, _ = _course_credit_profile(c)
        is_ext_c = ctype == "extended_lecture"
        explicit_inst = c.get("assigned_instructor_id") or None
        explicit_eng = None if is_ext_c else (c.get("assigned_lab_engineer_id") or None)

        for b in target_batches:
            hier = _infer_cohort_and_program(b, departments, programs)
            exp_students = max(1, int(b.get("student_count") or 45))
            sec_code = hier["sectionCode"]
            t_key = eff_term or ""

            if is_ext_c and (t_key, c["id"], b["id"], "extended_lecture") not in existing_keys:
                req_rt = str(c.get("required_room_type") or "lecture").lower()
                row_ext: Dict[str, Any] = {
                    "id": f"sec-{uuid.uuid4().hex[:8]}",
                    "institution_id": uni_id,
                    "term_id": eff_term,
                    "course_id": c["id"],
                    "instructor_id": explicit_inst,
                    "lab_engineer_id": None,
                    "batch_id": b["id"],
                    "section_code": sec_code,
                    "session_type": "Extended Lecture",
                    "component_type": "extended_lecture",
                    "sessions_per_week": max(1, min(12, lec_cr)),
                    "duration_minutes": 180,
                    "expected_students": exp_students,
                    "required_room_type": "seminar" if req_rt == "seminar" else "lecture",
                    "is_atomic_session": False,
                    "span_slots": 3,
                    "created_at": now,
                }
                if has_prog_col:
                    row_ext["program_id"] = hier["programId"] or None
                if has_status_col:
                    row_ext["assignment_status"] = "assigned" if explicit_inst else "unassigned"
                if has_eq_col:
                    row_ext["required_equipment"] = c.get("required_equipment") or []
                to_insert.append(row_ext)
                existing_keys.add((t_key, c["id"], b["id"], "extended_lecture"))

            if (not is_ext_c) and lec_cr > 0 and (t_key, c["id"], b["id"], "lecture") not in existing_keys:
                row: Dict[str, Any] = {
                    "id": f"sec-{uuid.uuid4().hex[:8]}",
                    "institution_id": uni_id,
                    "term_id": eff_term,
                    "course_id": c["id"],
                    "instructor_id": explicit_inst,
                    "lab_engineer_id": None,
                    "batch_id": b["id"],
                    "section_code": sec_code,
                    "session_type": "Theory",
                    "component_type": "lecture",
                    "sessions_per_week": max(1, min(6, lec_cr)),
                    "duration_minutes": 50,
                    "expected_students": exp_students,
                    "required_room_type": c.get("required_room_type") or "lecture",
                    "is_atomic_session": False,
                    "span_slots": 1,
                    "created_at": now,
                }
                if has_prog_col:
                    row["program_id"] = hier["programId"] or None
                if has_status_col:
                    row["assignment_status"] = "assigned" if explicit_inst else "unassigned"
                if has_eq_col:
                    row["required_equipment"] = c.get("required_equipment") or []
                to_insert.append(row)
                existing_keys.add((t_key, c["id"], b["id"], "lecture"))

            if (not is_ext_c) and lab_cr > 0 and (t_key, c["id"], b["id"], "lab") not in existing_keys:
                row_lab: Dict[str, Any] = {
                    "id": f"sec-{uuid.uuid4().hex[:8]}",
                    "institution_id": uni_id,
                    "term_id": eff_term,
                    "course_id": c["id"],
                    "instructor_id": None,
                    "lab_engineer_id": explicit_eng,
                    "batch_id": b["id"],
                    "section_code": sec_code,
                    "session_type": "Lab",
                    "component_type": "lab",
                    "sessions_per_week": max(1, min(6, lab_cr)),
                    "duration_minutes": 180,
                    "expected_students": exp_students,
                    "required_room_type": "lab",
                    "is_atomic_session": True,
                    "span_slots": 3,
                    "created_at": now,
                }
                if has_prog_col:
                    row_lab["program_id"] = hier["programId"] or None
                if has_status_col:
                    row_lab["assignment_status"] = "assigned" if explicit_eng else "unassigned"
                if has_eq_col:
                    row_lab["required_equipment"] = c.get("required_equipment") or []
                to_insert.append(row_lab)
                existing_keys.add((t_key, c["id"], b["id"], "lab"))

    if to_insert:
        client.insert("course_sessions", to_insert)

    return {"createdCount": len(to_insert), "sections": to_insert}


def auto_materialize_resolved_catalog_courses(
    client: Any,
    uni_id: str,
    ctx: Dict[str, Any],
    term_id: Optional[str] = None,
) -> int:
    """
    Safely materialize section offerings for existing non-elective catalog courses that have
    zero course_sessions yet, valid unambiguous metadata, and were not intentionally deleted.
    """
    existing_course_ids = {
        str(s.get("course_id") or "")
        for s in (ctx.get("course_sessions") or [])
        if s.get("course_id")
    }
    deleted_course_ids: Set[str] = set()
    for log in ctx.get("audit_logs") or []:
        if log.get("action") == "delete" and log.get("entity_type") == "assignment":
            ent = str(log.get("entity_id") or "")
            for part in ent.split(","):
                segs = part.strip().split("::")
                if len(segs) >= 2 and segs[1]:
                    deleted_course_ids.add(segs[1])

    eligible_ids: List[str] = []
    for c in ctx.get("courses") or []:
        cid = str(c.get("id") or "")
        if not cid or cid in existing_course_ids or cid in deleted_course_ids:
            continue
        if _is_elective_course(c):
            continue
        diag = diagnose_course_offering_resolution(c, ctx, term_id=term_id)
        if diag.get("status") == "resolved":
            eligible_ids.append(cid)

    if not eligible_ids:
        return 0

    res = materialize_missing_offerings(
        client,
        uni_id,
        term_id=term_id,
        course_ids=eligible_ids,
        ctx=ctx,
    )
    created_rows = res.get("sections") or []
    if created_rows:
        ctx["course_sessions"] = list(ctx.get("course_sessions") or []) + created_rows
    return len(created_rows)


def ensure_section_offerings_for_course_batches(
    client: Any,
    uni_id: str,
    term_id: Optional[str],
    course_id: str,
    batch_ids: List[str],
    ctx: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Idempotently materialize ONLY missing course_sessions rows for a specific (term, course, batch_ids)
    selection without touching sibling sections or auto-assigning course-level staff.
    Returns { ctx, offeringKeys, createdSessionIds, missingBatchIds }.
    """
    working_ctx = ctx or load_institution_assignment_context(client, uni_id)
    semesters = working_ctx["semesters"]
    valid_term_ids = {s["id"] for s in semesters if s.get("id")}
    default_term_id = _resolve_default_term_id(working_ctx)
    eff_term = sanitize_term_id(term_id, valid_term_ids) or (default_term_id or None)
    t_key = str(eff_term or "")

    course = next((c for c in working_ctx["courses"] if c.get("id") == course_id), None)
    if not course:
        return {"ctx": working_ctx, "course": None, "offeringKeys": [], "createdSessionIds": [], "missingBatchIds": list(batch_ids)}

    batch_by_id = {b["id"]: b for b in working_ctx["batches"] if b.get("id")}
    missing_batch_ids = [bid for bid in batch_ids if bid not in batch_by_id]
    valid_batch_ids = [bid for bid in batch_ids if bid in batch_by_id]

    existing_keys = {
        (
            str(s.get("term_id") or default_term_id or ""),
            str(s.get("course_id") or ""),
            str(s.get("batch_id") or ""),
            str(s.get("component_type") or "lecture").lower(),
        )
        for s in working_ctx["course_sessions"]
    }
    if t_key and t_key != default_term_id:
        for s in working_ctx["course_sessions"]:
            existing_keys.add(
                (
                    str(s.get("term_id") or t_key),
                    str(s.get("course_id") or ""),
                    str(s.get("batch_id") or ""),
                    str(s.get("component_type") or "lecture").lower(),
                )
            )

    has_prog_col = client.has_column("course_sessions", "program_id")
    has_status_col = client.has_column("course_sessions", "assignment_status")
    now = now_iso()
    ctype, lec_cr, lab_cr, _, _ = _course_credit_profile(course)
    is_ext_c = ctype == "extended_lecture"
    to_insert: List[Dict[str, Any]] = []
    offering_keys: List[str] = []

    for bid in valid_batch_ids:
        b = batch_by_id[bid]
        hier = _infer_cohort_and_program(b, working_ctx["departments"], working_ctx["programs"])
        exp_students = max(1, int(b.get("student_count") or 45))
        sec_code = hier["sectionCode"]
        offering_keys.append(f"{t_key}::{course_id}::{bid}::{sec_code}")

        if is_ext_c and (t_key, course_id, bid, "extended_lecture") not in existing_keys:
            req_rt = str(course.get("required_room_type") or "lecture").lower()
            row_ext: Dict[str, Any] = {
                "id": f"sec-{uuid.uuid4().hex[:8]}",
                "institution_id": uni_id,
                "term_id": eff_term,
                "course_id": course_id,
                "instructor_id": None,
                "lab_engineer_id": None,
                "batch_id": bid,
                "section_code": sec_code,
                "session_type": "Extended Lecture",
                "component_type": "extended_lecture",
                "sessions_per_week": max(1, min(12, lec_cr)),
                "duration_minutes": 180,
                "expected_students": exp_students,
                "required_room_type": "seminar" if req_rt == "seminar" else "lecture",
                "is_atomic_session": False,
                "span_slots": 3,
                "created_at": now,
            }
            if has_prog_col:
                row_ext["program_id"] = hier["programId"] or None
            if has_status_col:
                row_ext["assignment_status"] = "unassigned"
            to_insert.append(row_ext)
            existing_keys.add((t_key, course_id, bid, "extended_lecture"))

        if (not is_ext_c) and lec_cr > 0 and (t_key, course_id, bid, "lecture") not in existing_keys:
            row_lec: Dict[str, Any] = {
                "id": f"sec-{uuid.uuid4().hex[:8]}",
                "institution_id": uni_id,
                "term_id": eff_term,
                "course_id": course_id,
                "instructor_id": None,
                "lab_engineer_id": None,
                "batch_id": bid,
                "section_code": sec_code,
                "session_type": "Theory",
                "component_type": "lecture",
                "sessions_per_week": max(1, min(6, lec_cr)),
                "duration_minutes": 50,
                "expected_students": exp_students,
                "required_room_type": course.get("required_room_type") or "lecture",
                "is_atomic_session": False,
                "span_slots": 1,
                "created_at": now,
            }
            if has_prog_col:
                row_lec["program_id"] = hier["programId"] or None
            if has_status_col:
                row_lec["assignment_status"] = "unassigned"
            to_insert.append(row_lec)
            existing_keys.add((t_key, course_id, bid, "lecture"))

        if (not is_ext_c) and lab_cr > 0 and (t_key, course_id, bid, "lab") not in existing_keys:
            row_lab: Dict[str, Any] = {
                "id": f"sec-{uuid.uuid4().hex[:8]}",
                "institution_id": uni_id,
                "term_id": eff_term,
                "course_id": course_id,
                "instructor_id": None,
                "lab_engineer_id": None,
                "batch_id": bid,
                "section_code": sec_code,
                "session_type": "Lab",
                "component_type": "lab",
                "sessions_per_week": max(1, min(6, lab_cr)),
                "duration_minutes": 180,
                "expected_students": exp_students,
                "required_room_type": "lab",
                "is_atomic_session": True,
                "span_slots": 3,
                "created_at": now,
            }
            if has_prog_col:
                row_lab["program_id"] = hier["programId"] or None
            if has_status_col:
                row_lab["assignment_status"] = "unassigned"
            to_insert.append(row_lab)
            existing_keys.add((t_key, course_id, bid, "lab"))

    created_ids: List[str] = []
    if to_insert:
        client.insert("course_sessions", to_insert)
        created_ids = [str(r["id"]) for r in to_insert]
        working_ctx = load_institution_assignment_context(client, uni_id)

    return {
        "ctx": working_ctx,
        "course": course,
        "offeringKeys": offering_keys,
        "createdSessionIds": created_ids,
        "missingBatchIds": missing_batch_ids,
        "effectiveTermId": t_key,
    }


def validate_sections_for_optimization(
    uni_id: str,
    sections: List[Dict[str, Any]],
    courses: List[Dict[str, Any]],
    rooms_raw: List[Dict[str, Any]],
    instructors: List[Dict[str, Any]],
    student_groups: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Strict pre-optimization guard executed in /api/optimization/readiness and /api/optimization/run.
    Rejects runs if any required Lecture Instructor or Lab Engineer is missing, inactive, or ineligible,
    or if an admin-assigned specific laboratory (assignedLabId) is unavailable, too small, or lacks equipment.
    Deduplicates repeated session/meeting rows into consolidated offering-level blockers so UI counts
    and blocker lists remain strictly consistent.
    """
    course_by_id = {c["id"]: c for c in courses if c.get("id")}
    inst_by_id = {i["id"]: i for i in instructors if i.get("id")}
    room_by_id = {r["id"]: r for r in rooms_raw if r.get("id")}
    group_by_id = {str(g.get("id") or ""): g for g in (student_groups or []) if g.get("id")}
    avail_rooms = [r for r in rooms_raw if bool(r.get("is_available", r.get("isAvailable", True)))]
    avail_lab_rooms = [r for r in avail_rooms if "lab" in str(r.get("type") or r.get("room_type") or "").lower()]
    avail_lec_rooms = [r for r in avail_rooms if "lab" not in str(r.get("type") or r.get("room_type") or "").lower()]

    blockers: List[Dict[str, Any]] = []
    seen_blocker_keys: Set[Tuple[str, str, str]] = set()
    all_offering_keys: Set[str] = set()
    blocked_offering_keys: Set[str] = set()

    for sec in sections:
        c_id = str(sec.get("courseId") or sec.get("course_id") or "")
        crs = course_by_id.get(c_id, {})
        c_code = str(sec.get("courseCode") or crs.get("code") or c_id or "COURSE")
        c_title = str(sec.get("courseTitle") or crs.get("title") or "")
        eg_id = str(sec.get("electiveGroupId") or sec.get("elective_group_id") or "").strip()
        batch_id = str(sec.get("studentGroupId") or sec.get("batchId") or "")
        group_obj = group_by_id.get(batch_id, {})

        raw_sec_code = str(
            sec.get("sectionCode")
            or sec.get("sectionNumber")
            or group_obj.get("section")
            or "A"
        ).strip()
        clean_sec_code = re.sub(r"-m\d+$", "", raw_sec_code, flags=re.IGNORECASE)
        base_sec_code = (
            str(sec.get("electiveGroupCode") or group_obj.get("groupCode") or clean_sec_code or "G1")
            if eg_id
            else strip_lab_suffix(clean_sec_code)
        )
        term_id = str(
            sec.get("termId")
            or sec.get("term_id")
            or group_obj.get("termId")
            or group_obj.get("term_id")
            or ""
        ).strip()
        offering_key = f"{term_id}::{c_id}::{batch_id}::{base_sec_code}"
        all_offering_keys.add(offering_key)

        batch_code = str(
            sec.get("batchCode")
            or group_obj.get("batchCode")
            or group_obj.get("code")
            or ""
        ).strip()
        cohort_code = str(
            sec.get("cohortCode")
            or group_obj.get("cohortCode")
            or batch_code
            or ""
        ).strip()
        program_code = str(
            sec.get("programCode")
            or group_obj.get("programCode")
            or ""
        ).strip()
        eg_name = str(sec.get("electiveGroupName") or "").strip()
        if eg_id:
            section_label = eg_name or base_sec_code
        elif batch_code:
            section_label = (
                batch_code
                if base_sec_code.upper() in batch_code.upper().split("-")
                else f"{batch_code} · Sec {base_sec_code}"
            )
        else:
            section_label = base_sec_code

        s_type = str(sec.get("sessionType") or sec.get("session_type") or "").lower()
        comp_type = str(sec.get("componentType") or sec.get("component_type") or "").lower()
        ctype = str(crs.get("courseType") or crs.get("course_type") or "").lower()
        is_ext = (
            comp_type == "extended_lecture"
            or "extended" in s_type
            or ctype == "extended_lecture"
        )
        is_lab = (not is_ext) and (comp_type == "lab" or "lab" in s_type)

        inst_id = str(sec.get("instructorId") or sec.get("instructor_id") or "").strip()
        eng_id = str(sec.get("labEngineerId") or sec.get("lab_engineer_id") or "").strip()
        assigned_lab_id = str(sec.get("assignedLabId") or sec.get("assigned_lab_id") or "").strip()
        exp_students = max(1, int(sec.get("enrollment") or sec.get("expectedEnrollment") or sec.get("expected_students") or 45))
        raw_eq = (
            sec.get("requiredEquipment")
            or sec.get("required_equipment")
            or ((crs.get("requiredEquipment") or crs.get("required_equipment")) if (is_lab or ctype == "lab") else [])
            or []
        )
        req_eq = {str(e).strip().lower() for e in raw_eq if str(e).strip()}

        def _record_blocker(
            component_type: str,
            code: str,
            reason: str,
            missing_assignment: str,
        ) -> None:
            blocked_offering_keys.add(offering_key)
            dedup_key = (offering_key, component_type, code)
            if dedup_key in seen_blocker_keys:
                return
            seen_blocker_keys.add(dedup_key)
            blockers.append(
                {
                    "sectionId": sec.get("id"),
                    "offeringKey": offering_key,
                    "courseId": c_id,
                    "courseCode": c_code,
                    "courseTitle": c_title,
                    "batchId": batch_id,
                    "batchCode": batch_code,
                    "cohortCode": cohort_code,
                    "programCode": program_code,
                    "sectionCode": base_sec_code,
                    "sectionLabel": section_label,
                    "componentType": component_type,
                    "missingAssignment": missing_assignment,
                    "reason": reason,
                    "code": code,
                }
            )

        if is_lab:
            staff_id = eng_id or inst_id
            if not staff_id:
                _record_blocker(
                    "lab",
                    "missing_lab_engineer",
                    "Missing assigned Lab Engineer for laboratory session.",
                    "Lab Engineer",
                )
            else:
                st = inst_by_id.get(staff_id)
                if not st:
                    _record_blocker(
                        "lab",
                        "invalid_staff",
                        f"Assigned Lab Engineer ({staff_id}) not found in university {uni_id}.",
                        "Lab Engineer",
                    )
                elif not bool(st.get("is_active", st.get("isActive", True))):
                    _record_blocker(
                        "lab",
                        "inactive_staff",
                        f"Assigned Lab Engineer {st.get('name', staff_id)} is inactive.",
                        "Lab Engineer",
                    )

            if assigned_lab_id:
                lab_r = room_by_id.get(assigned_lab_id)
                if not lab_r or "lab" not in str(lab_r.get("type") or lab_r.get("room_type") or "").lower():
                    _record_blocker(
                        "lab",
                        "invalid_laboratory",
                        f"Assigned laboratory ({assigned_lab_id}) does not exist.",
                        "Assigned Laboratory",
                    )
                elif not bool(lab_r.get("is_available", lab_r.get("isAvailable", True))):
                    _record_blocker(
                        "lab",
                        "laboratory_unavailable",
                        f"Assigned laboratory {lab_r.get('code', assigned_lab_id)} is unavailable.",
                        "Assigned Laboratory",
                    )
                elif int(lab_r.get("capacity") or 0) < exp_students:
                    _record_blocker(
                        "lab",
                        "insufficient_lab_capacity",
                        f"Assigned laboratory {lab_r.get('code', assigned_lab_id)} capacity ({lab_r.get('capacity')}) < enrollment ({exp_students}).",
                        "Assigned Laboratory",
                    )
                elif req_eq and not req_eq.issubset({str(eq).strip().lower() for eq in (lab_r.get("equipment") or []) if str(eq).strip()}):
                    _record_blocker(
                        "lab",
                        "incompatible_lab_equipment",
                        f"Assigned laboratory {lab_r.get('code', assigned_lab_id)} is missing required equipment ({', '.join(sorted(req_eq))}).",
                        "Assigned Laboratory",
                    )
        else:
            comp_label = "extended_lecture" if is_ext else "lecture"
            missing_label = "Faculty Instructor" if is_ext else "Lecture Instructor"
            if not inst_id:
                _record_blocker(
                    comp_label,
                    "missing_instructor",
                    (
                        "Missing assigned Faculty Instructor for Extended Lecture."
                        if is_ext
                        else "Missing assigned Lecture Instructor."
                    ),
                    missing_label,
                )
            else:
                st = inst_by_id.get(inst_id)
                if not st:
                    _record_blocker(
                        comp_label,
                        "invalid_staff",
                        f"Assigned Instructor ({inst_id}) not found in university {uni_id}.",
                        missing_label,
                    )
                elif not bool(st.get("is_active", st.get("isActive", True))):
                    _record_blocker(
                        comp_label,
                        "inactive_staff",
                        f"Assigned Instructor {st.get('name', inst_id)} is inactive.",
                        missing_label,
                    )

        # Room capacity & equipment pool feasibility check (when not already checked via pinned assigned_lab_id)
        if not (is_lab and assigned_lab_id):
            pool = avail_lab_rooms if is_lab else avail_lec_rooms
            comp_label = "lab" if is_lab else ("extended_lecture" if is_ext else "lecture")
            room_kind_label = "Laboratory" if is_lab else "Classroom"
            if not pool:
                _record_blocker(
                    comp_label,
                    "no_matching_room",
                    f"No available {'laboratories' if is_lab else 'lecture classrooms'} exist for {c_code}.",
                    room_kind_label,
                )
            else:
                cap_ok = [r for r in pool if int(r.get("capacity") or 50) >= exp_students]
                if not cap_ok:
                    max_cap = max(int(r.get("capacity") or 0) for r in pool)
                    _record_blocker(
                        comp_label,
                        "insufficient_room_capacity",
                        f"Section {c_code} ({section_label}) requires capacity {exp_students}, exceeding max available room capacity ({max_cap}).",
                        room_kind_label,
                    )
                elif req_eq:
                    eq_ok = [
                        r for r in cap_ok
                        if req_eq.issubset({str(eq).strip().lower() for eq in (r.get("equipment") or []) if str(eq).strip()})
                    ]
                    if not eq_ok:
                        _record_blocker(
                            comp_label,
                            "missing_required_equipment",
                            f"No capacity-compatible room satisfies required equipment [{', '.join(sorted(req_eq))}] for {c_code}.",
                            room_kind_label,
                        )

    total_offerings = len(all_offering_keys)
    not_ready_count = len(blocked_offering_keys)
    ready_count = max(0, total_offerings - not_ready_count)

    return {
        "ready": len(blockers) == 0,
        "totalOfferings": total_offerings,
        "readyCount": ready_count,
        "notReadyCount": not_ready_count,
        "blockerCount": len(blockers),
        "missingInstructorCount": sum(1 for b in blockers if b["code"] == "missing_instructor"),
        "missingLabEngineerCount": sum(1 for b in blockers if b["code"] == "missing_lab_engineer"),
        "invalidCount": sum(1 for b in blockers if b["code"] not in ("missing_instructor", "missing_lab_engineer")),
        "blockers": blockers,
    }
