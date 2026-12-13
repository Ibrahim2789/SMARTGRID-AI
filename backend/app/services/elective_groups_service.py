"""
Administrator-Managed Elective Groups Service.

Manages:
- Multi-section elective group CRUD (elective_groups)
- Non-destructive cross-section student enrollment (elective_group_members)
- Strict eligibility, duplicate, competing-group conflict, and capacity enforcement
- Single-teaching-entity course_sessions synchronization (lecture/extended_lecture + lab only when lab course)
- Safe deletion checks against active published timetables
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple

from app.database.http_pool import run_parallel
from app.database.supabase import SupabaseQueryError
from app.deps import (
    get_institution_row_cached,
    normalize_system_role,
    resolve_batch_department_id,
    resolve_program_for_batch,
    safe_json_loads,
    safe_select_optional,
    sanitize_term_id,
    write_audit_log,
)
from database import now_iso
from fastapi_compat import HTTPException


def _normalize_id_list(raw: Any) -> List[str]:
    parsed = safe_json_loads(raw, raw) if isinstance(raw, str) else raw
    if not isinstance(parsed, list):
        return []
    out: List[str] = []
    seen: Set[str] = set()
    for item in parsed:
        val = str(item or "").strip()
        if val and val not in seen:
            seen.add(val)
            out.append(val)
    return out


def _normalize_int_list(raw: Any) -> List[int]:
    parsed = safe_json_loads(raw, raw) if isinstance(raw, str) else raw
    if not isinstance(parsed, list):
        return []
    out: List[int] = []
    seen: Set[int] = set()
    for item in parsed:
        try:
            val = int(item)
        except (TypeError, ValueError):
            continue
        if val > 0 and val not in seen:
            seen.add(val)
            out.append(val)
    return sorted(out)


def _elective_course_profile(course: Dict[str, Any]) -> Tuple[str, int, int, int, int, bool]:
    """Return (courseType, lecCredits, labCredits, lecHours, labHours, requiresLab)."""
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
        return "extended_lecture", lec_cr, 0, lec_cr * 3, 0, False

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

    lec_hrs = lec_cr
    lab_hrs = lab_cr * 3
    requires_lab = ctype in ("lab", "lecture_lab") or lab_cr > 0
    return ctype, lec_cr, lab_cr, lec_hrs, lab_hrs, requires_lab


def load_elective_groups_context(client: Any, uni_id: str) -> Dict[str, Any]:
    """Load all normalized data required to evaluate and manage elective groups."""
    return run_parallel(
        {
            "institution": lambda: get_institution_row_cached(client, uni_id) or {},
            "departments": lambda: client.select("departments", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "programs": lambda: client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "semesters": lambda: client.select("semesters", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc"),
            "academic_batches": lambda: safe_select_optional(client, "academic_batches", filters={"institution_id": f"eq.{uni_id}"}),
            "batches": lambda: client.select("batches", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "courses": lambda: client.select("courses", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "instructors": lambda: client.select("instructors", filters={"institution_id": f"eq.{uni_id}"}, order="name.asc"),
            "laboratories": lambda: client.select("laboratories", filters={"institution_id": f"eq.{uni_id}"}, order="code.asc"),
            "course_sessions": lambda: client.select("course_sessions", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc"),
            "elective_groups": lambda: safe_select_optional(client, "elective_groups", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc"),
            "elective_group_members": lambda: safe_select_optional(client, "elective_group_members", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.asc"),
            "users": lambda: safe_select_optional(
                client,
                "users",
                filters={"institution_id": f"eq.{uni_id}", "role": "in.(student,br)"},
                select="id,name,email,role,batch_id,registration_number,section,is_active,created_at",
                order="name.asc",
            ),
            "students": lambda: safe_select_optional(client, "students", filters={"institution_id": f"eq.{uni_id}"}),
            "timetable_versions": lambda: safe_select_optional(client, "timetable_versions", filters={"institution_id": f"eq.{uni_id}"}, order="created_at.desc"),
            "timetable_entries": lambda: safe_select_optional(client, "timetable_entries", filters={"institution_id": f"eq.{uni_id}"}),
        }
    )


def resolve_student_directory(ctx: Dict[str, Any]) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, str]]:
    """
    Build canonical student directory keyed by public.users.id plus alias map (students.id -> users.id).
    Never mutates users or students records.
    """
    departments = ctx.get("departments") or []
    programs = ctx.get("programs") or []
    batches = ctx.get("batches") or []
    academic_batches = ctx.get("academic_batches") or []
    users = ctx.get("users") or []
    student_rows = ctx.get("students") or []

    dept_by_id = {str(d["id"]): d for d in departments if d.get("id")}
    prog_by_id = {str(p["id"]): p for p in programs if p.get("id")}
    batch_by_id = {str(b["id"]): b for b in batches if b.get("id")}
    ab_by_id = {str(a["id"]): a for a in academic_batches if a.get("id")}

    student_profile_by_uid: Dict[str, Dict[str, Any]] = {}
    student_id_to_uid: Dict[str, str] = {}
    for sr in student_rows:
        uid = str(sr.get("user_id") or "").strip()
        sid = str(sr.get("id") or "").strip()
        if uid:
            student_profile_by_uid[uid] = sr
            if sid:
                student_id_to_uid[sid] = uid

    directory: Dict[str, Dict[str, Any]] = {}
    for u in users:
        uid = str(u.get("id") or "").strip()
        if not uid:
            continue
        if normalize_system_role(u.get("role")) not in ("student", "br"):
            continue
        s_prof = student_profile_by_uid.get(uid, {})
        home_batch_id = str(u.get("batch_id") or s_prof.get("batch_id") or "").strip()
        b_obj = batch_by_id.get(home_batch_id, {})
        dept_id = resolve_batch_department_id(b_obj, departments, programs) if b_obj else ""
        prog_obj = resolve_program_for_batch(b_obj, programs, dept_id) if b_obj else None
        prog_id = str(b_obj.get("program_id") or (prog_obj or {}).get("id") or "")
        d_obj = dept_by_id.get(dept_id, {})
        p_obj = prog_by_id.get(prog_id, {})

        b_code = str(b_obj.get("batch_code") or (str(b_obj.get("code") or "").split("-")[0]) or "").strip().upper()
        sec_label = str(b_obj.get("section") or u.get("section") or s_prof.get("section") or "").strip()
        ab_id = str(b_obj.get("academic_batch_id") or "").strip()
        ab_obj = ab_by_id.get(ab_id, {})
        sem_val = int(b_obj.get("semester") or ab_obj.get("semester") or 1)

        directory[uid] = {
            "studentId": uid,
            "name": str(u.get("name") or s_prof.get("name") or u.get("email") or uid),
            "email": str(u.get("email") or ""),
            "registrationNumber": str(u.get("registration_number") or s_prof.get("registration_number") or ""),
            "role": normalize_system_role(u.get("role")),
            "isActive": bool(u.get("is_active", True)),
            "homeBatchId": home_batch_id,
            "homeBatchCode": str(b_obj.get("code") or b_code or ""),
            "homeBatchName": str(b_obj.get("name") or b_obj.get("code") or ""),
            "batchCode": b_code,
            "academicBatchId": ab_id,
            "sectionName": sec_label or "A",
            "semester": sem_val,
            "departmentId": dept_id,
            "departmentCode": str(d_obj.get("code") or ""),
            "departmentName": str(d_obj.get("name") or ""),
            "programId": prog_id,
            "programCode": str(p_obj.get("code") or ""),
            "programName": str(p_obj.get("name") or ""),
        }
        student_id_to_uid.setdefault(uid, uid)

    return directory, student_id_to_uid


def evaluate_student_for_group(
    student: Dict[str, Any],
    group_row: Dict[str, Any],
    course_row: Dict[str, Any],
    current_group_member_ids: Set[str],
    competing_group_by_student: Dict[str, Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Evaluate whether a student is eligible to join an elective group.
    Returns { eligible: bool, reasonCode: str | None, reason: str | None, conflictGroup: dict | None }.
    """
    sid = str(student.get("studentId") or "")
    if sid in current_group_member_ids:
        return {
            "eligible": False,
            "reasonCode": "already_in_group",
            "reason": "Already enrolled in this elective group.",
            "conflictGroup": None,
        }

    competing = competing_group_by_student.get(sid)
    if competing and str(competing.get("id") or "") != str(group_row.get("id") or ""):
        return {
            "eligible": False,
            "reasonCode": "conflicting_elective_group",
            "reason": f"Already enrolled in {competing.get('group_code') or competing.get('name')} for this elective course.",
            "conflictGroup": {
                "id": competing.get("id"),
                "name": competing.get("name"),
                "groupCode": competing.get("group_code"),
            },
        }

    if not student.get("isActive", True):
        return {
            "eligible": False,
            "reasonCode": "inactive_student",
            "reason": "Student account is inactive.",
            "conflictGroup": None,
        }

    if not student.get("homeBatchId"):
        return {
            "eligible": False,
            "reasonCode": "missing_home_section",
            "reason": "Student has no assigned home batch/section.",
            "conflictGroup": None,
        }

    if not bool(course_row.get("is_elective", not course_row.get("is_compulsory", True))):
        return {
            "eligible": False,
            "reasonCode": "not_elective_course",
            "reason": f"Course {course_row.get('code')} is not marked as an elective.",
            "conflictGroup": None,
        }

    elig_depts = set(_normalize_id_list(group_row.get("eligible_department_ids")))
    if elig_depts and str(student.get("departmentId") or "") not in elig_depts:
        return {
            "eligible": False,
            "reasonCode": "ineligible_department",
            "reason": "Student's department is outside this elective group's eligible departments.",
            "conflictGroup": None,
        }

    elig_progs = set(_normalize_id_list(group_row.get("eligible_program_ids")))
    if elig_progs and str(student.get("programId") or "") not in elig_progs:
        return {
            "eligible": False,
            "reasonCode": "ineligible_program",
            "reason": "Student's program is outside this elective group's eligible programs.",
            "conflictGroup": None,
        }

    elig_sems = set(_normalize_int_list(group_row.get("eligible_semesters")))
    if elig_sems and int(student.get("semester") or 0) not in elig_sems:
        return {
            "eligible": False,
            "reasonCode": "ineligible_semester",
            "reason": f"Student is in Semester {student.get('semester')}, which is outside eligible semesters ({', '.join(str(x) for x in sorted(elig_sems))}).",
            "conflictGroup": None,
        }

    return {"eligible": True, "reasonCode": None, "reason": None, "conflictGroup": None}


def build_elective_groups_payload(
    ctx: Dict[str, Any],
    *,
    course_id: str = "",
    term_id: str = "",
    department_id: str = "",
    search: str = "",
    assigned_instructor_id: Optional[str] = None,
    enrolled_student_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Build enriched elective group DTOs with enrolled roster, source section breakdown, and timetable impact."""
    groups = ctx.get("elective_groups") or []
    members = ctx.get("elective_group_members") or []
    courses = {str(c["id"]): c for c in (ctx.get("courses") or []) if c.get("id")}
    semesters = {str(s["id"]): s for s in (ctx.get("semesters") or []) if s.get("id")}
    depts = {str(d["id"]): d for d in (ctx.get("departments") or []) if d.get("id")}
    instructors = {str(i["id"]): i for i in (ctx.get("instructors") or []) if i.get("id")}
    labs = {str(l["id"]): l for l in (ctx.get("laboratories") or []) if l.get("id")}
    sessions = ctx.get("course_sessions") or []
    versions = {str(v["id"]): v for v in (ctx.get("timetable_versions") or []) if v.get("id")}
    entries = ctx.get("timetable_entries") or []

    student_dir, _ = resolve_student_directory(ctx)

    members_by_group: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for m in members:
        gid = str(m.get("elective_group_id") or "").strip()
        if gid:
            members_by_group[gid].append(m)

    sessions_by_group: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for s in sessions:
        eg_id = str(s.get("elective_group_id") or "").strip()
        if eg_id:
            sessions_by_group[eg_id].append(s)

    entries_by_session: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for e in entries:
        cs_id = str(e.get("course_session_id") or "").strip()
        if cs_id:
            entries_by_session[cs_id].append(e)

    q = search.strip().lower()
    out: List[Dict[str, Any]] = []

    for g in groups:
        gid = str(g.get("id") or "")
        cid = str(g.get("course_id") or "")
        c_obj = courses.get(cid, {})
        t_id = str(g.get("term_id") or "")
        t_obj = semesters.get(t_id, {})
        eff_dept_id = str(g.get("department_id") or c_obj.get("department_id") or "")
        d_obj = depts.get(eff_dept_id, {})

        if course_id and course_id != "all" and cid != course_id:
            continue
        if term_id and term_id != "all" and t_id and t_id != term_id:
            continue
        if department_id and department_id != "all" and eff_dept_id != department_id:
            continue

        ctype, lec_cr, lab_cr, lec_hrs, lab_hrs, requires_lab = _elective_course_profile(c_obj)
        is_ext = ctype == "extended_lecture"
        inst_id = str(g.get("instructor_id") or "").strip() or None
        eng_id = None if not requires_lab else (str(g.get("lab_engineer_id") or "").strip() or None)
        lab_id = None if not requires_lab else (str(g.get("assigned_lab_id") or "").strip() or None)

        if assigned_instructor_id and inst_id != assigned_instructor_id and eng_id != assigned_instructor_id:
            continue

        g_members = members_by_group.get(gid, [])
        enrolled_students: List[Dict[str, Any]] = []
        enrolled_ids: List[str] = []
        source_counts: Dict[str, Dict[str, Any]] = {}
        seen_sids: Set[str] = set()

        for m in g_members:
            sid = str(m.get("student_id") or "").strip()
            if not sid or sid in seen_sids:
                continue
            seen_sids.add(sid)
            enrolled_ids.append(sid)
            st_info = student_dir.get(sid)
            if st_info:
                rec = {
                    **st_info,
                    "membershipId": m.get("id"),
                    "homeBatchId": str(m.get("home_batch_id") or st_info.get("homeBatchId") or ""),
                    "addedAt": m.get("created_at"),
                }
            else:
                rec = {
                    "studentId": sid,
                    "membershipId": m.get("id"),
                    "name": sid,
                    "email": "",
                    "registrationNumber": "",
                    "role": "student",
                    "isActive": True,
                    "homeBatchId": str(m.get("home_batch_id") or ""),
                    "homeBatchCode": str(m.get("home_batch_id") or ""),
                    "homeBatchName": "",
                    "batchCode": "",
                    "academicBatchId": "",
                    "sectionName": "",
                    "semester": 1,
                    "departmentId": "",
                    "departmentCode": "",
                    "departmentName": "",
                    "programId": "",
                    "programCode": "",
                    "programName": "",
                    "addedAt": m.get("created_at"),
                }
            enrolled_students.append(rec)

            hb_key = rec["homeBatchId"] or f"{rec['departmentCode']}-{rec['sectionName']}"
            if hb_key not in source_counts:
                source_counts[hb_key] = {
                    "batchId": rec["homeBatchId"],
                    "batchCode": rec["homeBatchCode"] or rec["batchCode"] or "Section",
                    "sectionCode": rec["sectionName"],
                    "departmentCode": rec["departmentCode"],
                    "programCode": rec["programCode"],
                    "count": 0,
                }
            source_counts[hb_key]["count"] += 1

        if enrolled_student_id and enrolled_student_id not in seen_sids:
            continue

        enrolled_students.sort(key=lambda x: (x.get("departmentCode", ""), x.get("homeBatchCode", ""), x.get("name", "")))
        cap = max(1, int(g.get("capacity") or 50))
        enrolled_cnt = len(enrolled_students)

        g_sessions = sessions_by_group.get(gid, [])
        pub_impact_vers: Set[str] = set()
        draft_impact_vers: Set[str] = set()
        for gs in g_sessions:
            for ent in entries_by_session.get(str(gs.get("id") or ""), []):
                vid = str(ent.get("timetable_version_id") or "")
                vst = str((versions.get(vid) or {}).get("status") or "").lower()
                if vst in ("published", "approved"):
                    pub_impact_vers.add(vid)
                elif vst in ("draft", "under_review"):
                    draft_impact_vers.add(vid)

        inst_obj = instructors.get(inst_id or "", {})
        eng_obj = instructors.get(eng_id or "", {})
        lab_obj = labs.get(lab_id or "", {})

        if q:
            hay = " ".join(
                [
                    str(g.get("name") or ""),
                    str(g.get("group_code") or ""),
                    str(c_obj.get("code") or ""),
                    str(c_obj.get("title") or ""),
                    str(inst_obj.get("name") or ""),
                    str(eng_obj.get("name") or ""),
                    str(d_obj.get("code") or ""),
                    str(d_obj.get("name") or ""),
                ]
            ).lower()
            if q not in hay:
                continue

        out.append(
            {
                "id": gid,
                "universityId": str(g.get("institution_id") or ""),
                "courseId": cid,
                "courseCode": str(c_obj.get("code") or ""),
                "courseTitle": str(c_obj.get("title") or ""),
                "courseType": ctype,
                "creditHours": int(c_obj.get("credit_hours") or max(1, lec_cr + lab_cr)),
                "lectureCredits": lec_cr,
                "labCredits": lab_cr,
                "lectureHours": lec_hrs,
                "labHours": lab_hrs,
                "requiresLecture": is_ext or lec_cr > 0,
                "requiresLab": requires_lab,
                "isExtendedLecture": is_ext,
                "termId": t_id,
                "termName": str(t_obj.get("name") or ""),
                "departmentId": eff_dept_id,
                "departmentCode": str(d_obj.get("code") or ""),
                "departmentName": str(d_obj.get("name") or ""),
                "name": str(g.get("name") or ""),
                "groupCode": str(g.get("group_code") or ""),
                "capacity": cap,
                "enrolledCount": enrolled_cnt,
                "remainingSeats": max(0, cap - enrolled_cnt),
                "isFull": enrolled_cnt >= cap,
                "instructorId": inst_id,
                "instructorName": str(inst_obj.get("name") or ""),
                "instructorCode": str(inst_obj.get("staff_code") or ""),
                "labEngineerId": eng_id,
                "labEngineerName": str(eng_obj.get("name") or ""),
                "labEngineerCode": str(eng_obj.get("staff_code") or ""),
                "assignedLabId": lab_id,
                "assignedLabCode": str(lab_obj.get("code") or ""),
                "assignedLabName": str(lab_obj.get("name") or ""),
                "eligibleDepartmentIds": _normalize_id_list(g.get("eligible_department_ids")),
                "eligibleProgramIds": _normalize_id_list(g.get("eligible_program_ids")),
                "eligibleSemesters": _normalize_int_list(g.get("eligible_semesters")),
                "notes": str(g.get("notes") or ""),
                "isActive": bool(g.get("is_active", True)),
                "sourceSectionsSummary": sorted(
                    source_counts.values(),
                    key=lambda x: (-x["count"], x["batchCode"]),
                ),
                "enrolledStudentIds": enrolled_ids,
                "enrolledStudents": enrolled_students,
                "primarySessionId": str(g_sessions[0]["id"]) if g_sessions else None,
                "sessionIds": [str(s["id"]) for s in g_sessions if s.get("id")],
                "hasPublishedImpact": len(pub_impact_vers) > 0,
                "hasDraftImpact": len(draft_impact_vers) > 0,
                "createdAt": g.get("created_at"),
                "updatedAt": g.get("updated_at"),
            }
        )

    out.sort(key=lambda x: (x["courseCode"], x["groupCode"], x["name"]))
    return out


def sync_elective_group_course_sessions(
    client: Any,
    uni_id: str,
    group_id: str,
    ctx: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """
    Materialize/synchronize canonical course_sessions rows for a single elective group.
    Creates 1 lecture/extended_lecture row and (ONLY if requires_lab) 1 lab row.
    """
    working_ctx = ctx or load_elective_groups_context(client, uni_id)
    group = next((g for g in (working_ctx.get("elective_groups") or []) if str(g.get("id")) == group_id), None)
    if not group:
        return []

    course = next((c for c in (working_ctx.get("courses") or []) if str(c.get("id")) == str(group.get("course_id"))), None)
    if not course:
        return []

    members = [
        m for m in (working_ctx.get("elective_group_members") or [])
        if str(m.get("elective_group_id") or "") == group_id
    ]
    student_dir, _ = resolve_student_directory(working_ctx)
    home_batch_ids: List[str] = []
    seen_hb: Set[str] = set()
    for m in members:
        sid = str(m.get("student_id") or "").strip()
        hb = str(m.get("home_batch_id") or (student_dir.get(sid) or {}).get("homeBatchId") or "").strip()
        if hb and hb not in seen_hb:
            seen_hb.add(hb)
            home_batch_ids.append(hb)

    expected_students = max(1, len(members)) if members else 1
    ctype, lec_cr, lab_cr, _, _, requires_lab = _elective_course_profile(course)
    is_ext = ctype == "extended_lecture"

    semesters = working_ctx.get("semesters") or []
    valid_term_ids = {str(s["id"]) for s in semesters if s.get("id")}
    eff_term = sanitize_term_id(group.get("term_id"), valid_term_ids) or (semesters[0]["id"] if semesters else None)

    has_eg_col = client.has_column("course_sessions", "elective_group_id")
    has_prog_col = client.has_column("course_sessions", "program_id")
    has_status_col = client.has_column("course_sessions", "assignment_status")

    existing_rows = [
        s for s in (working_ctx.get("course_sessions") or [])
        if str(s.get("elective_group_id") or "") == group_id
    ]
    existing_by_comp: Dict[str, Dict[str, Any]] = {}
    for s in existing_rows:
        comp = str(s.get("component_type") or "").lower()
        stype = str(s.get("session_type") or "").lower()
        key = "extended_lecture" if ("extended" in stype or comp == "extended_lecture") else ("lab" if ("lab" in stype or comp == "lab") else "lecture")
        existing_by_comp[key] = s

    inst_id = str(group.get("instructor_id") or "").strip() or None
    eng_id = None if not requires_lab else (str(group.get("lab_engineer_id") or "").strip() or None)
    lab_id = None if not requires_lab else (str(group.get("assigned_lab_id") or "").strip() or None)
    sec_code = str(group.get("group_code") or group.get("name") or "G1")[:32]
    prog_id = course.get("program_id") or None
    now = now_iso()

    desired_specs: List[Tuple[str, Dict[str, Any]]] = []
    if is_ext:
        req_rt = str(course.get("required_room_type") or "lecture").lower()
        desired_specs.append(
            (
                "extended_lecture",
                {
                    "session_type": "Extended Lecture",
                    "component_type": "extended_lecture",
                    "sessions_per_week": max(1, min(12, lec_cr)),
                    "duration_minutes": 180,
                    "required_room_type": "seminar" if req_rt == "seminar" else "lecture",
                    "is_atomic_session": False,
                    "span_slots": 3,
                    "instructor_id": inst_id,
                    "lab_engineer_id": None,
                    "assigned_lab_id": None,
                    "assignment_status": "assigned" if inst_id else "unassigned",
                },
            )
        )
    else:
        if lec_cr > 0 or not requires_lab:
            desired_specs.append(
                (
                    "lecture",
                    {
                        "session_type": "Theory",
                        "component_type": "lecture",
                        "sessions_per_week": max(1, min(6, lec_cr if lec_cr > 0 else 1)),
                        "duration_minutes": 50,
                        "required_room_type": course.get("required_room_type") if course.get("required_room_type") in ("lecture", "seminar") else "lecture",
                        "is_atomic_session": False,
                        "span_slots": 1,
                        "instructor_id": inst_id,
                        "lab_engineer_id": None,
                        "assigned_lab_id": None,
                        "assignment_status": "assigned" if inst_id else "unassigned",
                    },
                )
            )
        if requires_lab and lab_cr > 0:
            existing_lab_row = existing_by_comp.get("lab") or {}
            existing_lec_row = existing_by_comp.get("lecture") or {}
            existing_lab_inst = str(existing_lab_row.get("instructor_id") or "").strip() or None
            existing_lec_inst = str(existing_lec_row.get("instructor_id") or "").strip() or None
            eff_lab_inst = (
                existing_lab_inst
                if (existing_lab_inst and existing_lec_inst and existing_lab_inst != existing_lec_inst)
                else inst_id
            )
            desired_specs.append(
                (
                    "lab",
                    {
                        "session_type": "Lab",
                        "component_type": "lab",
                        "sessions_per_week": max(1, min(6, lab_cr)),
                        "duration_minutes": 180,
                        "required_room_type": "lab",
                        "is_atomic_session": True,
                        "span_slots": 3,
                        "instructor_id": eff_lab_inst,
                        "lab_engineer_id": eng_id,
                        "assigned_lab_id": lab_id,
                        "assignment_status": "assigned" if (eng_id and lab_id) else ("partial" if (eng_id or lab_id) else "unassigned"),
                    },
                )
            )

    resulting_rows: List[Dict[str, Any]] = []
    desired_comps = {comp for comp, _ in desired_specs}

    for comp, spec in desired_specs:
        common_patch: Dict[str, Any] = {
            "term_id": eff_term,
            "course_id": course["id"],
            "batch_id": None,
            "section_code": sec_code,
            "shared_group_ids": home_batch_ids,
            "expected_students": expected_students,
            "instructor_id": spec["instructor_id"],
            "lab_engineer_id": spec["lab_engineer_id"],
            "assigned_lab_id": spec["assigned_lab_id"],
            "session_type": spec["session_type"],
            "component_type": spec["component_type"],
            "sessions_per_week": spec["sessions_per_week"],
            "duration_minutes": spec["duration_minutes"],
            "required_room_type": spec["required_room_type"],
            "is_atomic_session": spec["is_atomic_session"],
            "span_slots": spec["span_slots"],
        }
        if has_eg_col:
            common_patch["elective_group_id"] = group_id
        if has_prog_col:
            common_patch["program_id"] = prog_id
        if has_status_col:
            common_patch["assignment_status"] = spec["assignment_status"]

        ex_row = existing_by_comp.get(comp)
        if ex_row:
            client.update(
                "course_sessions",
                {"id": f"eq.{ex_row['id']}", "institution_id": f"eq.{uni_id}"},
                common_patch,
            )
            resulting_rows.append({**ex_row, **common_patch})
        else:
            new_row = {
                "id": f"sec-{uuid.uuid4().hex[:8]}",
                "institution_id": uni_id,
                "created_at": now,
                **common_patch,
            }
            if has_eg_col or not hasattr(client, "tables"):
                client.insert("course_sessions", [new_row])
                resulting_rows.append(new_row)

    # Remove obsolete component rows (e.g., if a lab component was removed from the elective course)
    for comp, ex_row in existing_by_comp.items():
        if comp not in desired_comps and ex_row.get("id"):
            client.delete("course_sessions", {"id": f"eq.{ex_row['id']}", "institution_id": f"eq.{uni_id}"})

    return resulting_rows


def delete_elective_group_safely(
    client: Any,
    uni_id: str,
    group_id: str,
    auth_user: Dict[str, Any],
) -> Dict[str, Any]:
    """Delete an elective group safely unless referenced by an active published/approved timetable."""
    ctx = load_elective_groups_context(client, uni_id)
    group = next((g for g in (ctx.get("elective_groups") or []) if str(g.get("id")) == group_id), None)
    if not group:
        raise HTTPException(status_code=404, detail={"error": "Elective group not found."})

    versions_by_id = {str(v["id"]): v for v in (ctx.get("timetable_versions") or []) if v.get("id")}
    group_sessions = [
        s for s in (ctx.get("course_sessions") or [])
        if str(s.get("elective_group_id") or "") == group_id
    ]
    group_session_ids = {str(s["id"]) for s in group_sessions if s.get("id")}

    blocked_versions: List[str] = []
    draft_entry_ids: List[str] = []
    for ent in ctx.get("timetable_entries") or []:
        ent_gid = str(ent.get("elective_group_id") or "").strip()
        ent_csid = str(ent.get("course_session_id") or "").strip()
        if ent_gid != group_id and ent_csid not in group_session_ids:
            continue
        vid = str(ent.get("timetable_version_id") or "")
        v_obj = versions_by_id.get(vid, {})
        v_st = str(v_obj.get("status") or "").lower()
        if v_st in ("published", "approved"):
            v_name = str(v_obj.get("name") or vid)
            if v_name not in blocked_versions:
                blocked_versions.append(v_name)
        elif ent.get("id"):
            draft_entry_ids.append(str(ent["id"]))

    if blocked_versions:
        raise HTTPException(
            status_code=409,
            detail={
                "error": (
                    f"Cannot delete elective group '{group.get('name')}' because it is currently scheduled in "
                    f"published timetable(s): {', '.join(blocked_versions)}. Archive or replace those schedules first."
                ),
                "publishedVersions": blocked_versions,
            },
        )

    if draft_entry_ids:
        for i in range(0, len(draft_entry_ids), 80):
            chunk = draft_entry_ids[i : i + 80]
            client.delete("timetable_entries", {"id": f"in.({','.join(chunk)})", "institution_id": f"eq.{uni_id}"})

    if group_session_ids:
        sids = list(group_session_ids)
        for i in range(0, len(sids), 80):
            chunk = sids[i : i + 80]
            client.delete("course_sessions", {"id": f"in.({','.join(chunk)})", "institution_id": f"eq.{uni_id}"})

    client.delete("elective_group_members", {"elective_group_id": f"eq.{group_id}", "institution_id": f"eq.{uni_id}"})
    client.delete("elective_groups", {"id": f"eq.{group_id}", "institution_id": f"eq.{uni_id}"})

    write_audit_log(
        client,
        uni_id,
        auth_user,
        "delete",
        "elective_group",
        group_id,
        f"Deleted elective group '{group.get('name')}' ({group.get('group_code')})",
    )
    return {"deletedGroupId": group_id, "deletedName": group.get("name")}
