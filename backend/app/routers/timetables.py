"""Timetable versions listing, publishing, restoring, deleting, and entry editing endpoints (Supabase PostgreSQL)."""

from __future__ import annotations

import copy
import re
import uuid
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from app.database.http_pool import run_parallel
from app.database.supabase import SupabaseQueryError, require_supabase_client
from app.deps import (
    ADMIN_ROLES,
    CATALOG_MANAGER_ROLES,
    DEPARTMENT_SCOPED_MANAGER_ROLES,
    assert_department_access,
    assert_institution_access,
    build_component_instructor_resolver,
    get_authorized_department_ids,
    get_query_param,
    is_department_admin,
    load_university_optimization_inputs,
    normalize_generation_scope,
    normalize_system_role,
    parse_json_body,
    raise_supabase_http_error,
    require_auth_user,
    require_scheduling_ready_institution,
    resolve_batch_department_id,
    resolve_session_or_entry_instructor_id,
    safe_select_optional,
    scoped_uni_id,
    strip_synthetic_session_suffix,
    write_audit_log,
)
from app.optimization.constraints import (
    diagnose_unplaceable_session,
    expand_sections_to_sessions,
    format_minutes_24h,
    normalize_base_section_code,
    normalize_rooms_input,
    parse_time_to_minutes,
)
from app.optimization.fitness import _coerce_slot_dict
from app.optimization.validator import ConstraintViolation, validate_timetable_assignments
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
        select="id,is_locked,assigned_day,assigned_start_time,assigned_room_id",
    )
    sess_by_id = {s["id"]: s for s in sessions if s.get("id")}
    seen: set[str] = set()
    update_tasks = []
    for e in entries:
        sec_id = str(e.get("course_session_id") or "")
        if not sec_id or sec_id in seen or sec_id not in sess_by_id:
            continue
        seen.add(sec_id)
        cur = sess_by_id[sec_id]
        raw_stype = str(e.get("session_type") or "").lower()
        raw_ctype = str(e.get("component_type") or "").lower()
        is_ext = "extended" in raw_stype or raw_ctype == "extended_lecture"
        is_lab = (not is_ext) and (raw_stype == "lab" or raw_ctype == "lab")
        resolved_room = e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id")
        if (
            cur.get("assigned_day") == e.get("day_of_week")
            and cur.get("assigned_start_time") == e.get("start_time")
            and cur.get("assigned_room_id") == resolved_room
        ):
            continue
        dur_mins = int(e.get("duration_minutes") or (180 if (is_lab or is_ext) else 50))
        slot_json = {
            "day": e.get("day_of_week"),
            "startTime24": e.get("start_time"),
            "endTime24": e.get("end_time"),
            "timeSlot": e.get("start_time"),
            "roomId": resolved_room,
            "durationMinutes": dur_mins,
            "sessionType": "Extended Lecture" if is_ext else ("Lab" if is_lab else "Lecture"),
            "componentType": "extended_lecture" if is_ext else ("lab" if is_lab else "lecture"),
            "spanSlots": max(1, round(dur_mins / 60)) if (is_lab or is_ext or dur_mins >= 90) else 1,
            "slotSource": e.get("slot_source") or "regular",
        }
        patch = {
            "assigned_day": e.get("day_of_week"),
            "assigned_start_time": e.get("start_time"),
            "assigned_room_id": resolved_room,
            "assigned_slot_json": slot_json,
        }
        update_tasks.append((sec_id, patch))

    if update_tasks:
        run_parallel(
            {
                f"sync_{idx}": (
                    lambda s=sid, p=patch_data: client.update(
                        "course_sessions",
                        {"id": f"eq.{s}", "institution_id": f"eq.{uni_id}"},
                        p,
                    )
                )
                for idx, (sid, patch_data) in enumerate(update_tasks)
            }
        )


def load_version_generation_scope(
    client: Any,
    uni_id: str,
    version_row: Dict[str, Any],
    *,
    preloaded_opt_runs: Optional[List[Dict[str, Any]]] = None,
    preloaded_catalog: Optional[Dict[str, Any]] = None,
) -> Tuple[Dict[str, Any], str]:
    version_id = str(version_row.get("id") or "")
    ver_sem_id = str(version_row.get("semester_id") or "").strip()

    opt_runs = (
        preloaded_opt_runs
        if preloaded_opt_runs is not None
        else client.select(
            "optimization_runs",
            filters={"timetable_version_id": f"eq.{version_id}"},
            select="id,parameters",
        )
    )
    for run in opt_runs:
        params = run.get("parameters")
        if isinstance(params, dict) and isinstance(params.get("scope"), dict):
            raw_scope = copy.deepcopy(params["scope"])
            term_ids = [str(t).strip() for t in (raw_scope.get("termIds") or []) if str(t or "").strip()]
            if not term_ids and ver_sem_id:
                term_ids = [ver_sem_id]
            raw_scope["termIds"] = term_ids
            raw_scope["primaryTermId"] = raw_scope.get("primaryTermId") or (term_ids[0] if term_ids else None)
            raw_scope.setdefault("mode", "whole_university")
            raw_scope.setdefault("departmentId", None)
            raw_scope.setdefault("programIds", [])
            raw_scope.setdefault("batchIds", [])
            return raw_scope, "persisted_run"

    cat = preloaded_catalog or {}
    fetch_tasks: Dict[str, Any] = {
        "entries": lambda: client.select("timetable_entries", filters={"timetable_version_id": f"eq.{version_id}"}),
    }
    if "inst_row" not in cat:
        fetch_tasks["inst_row"] = lambda: client.select_one("institutions", filters={"id": f"eq.{uni_id}"}) or {}
    if "departments" not in cat:
        fetch_tasks["departments"] = lambda: client.select("departments", filters={"institution_id": f"eq.{uni_id}"})
    if "batches" not in cat:
        fetch_tasks["batches"] = lambda: client.select("batches", filters={"institution_id": f"eq.{uni_id}"})
    if "programs" not in cat:
        fetch_tasks["programs"] = lambda: client.select("academic_programs", filters={"institution_id": f"eq.{uni_id}"})
    if "semesters" not in cat:
        fetch_tasks["semesters"] = lambda: client.select("semesters", filters={"institution_id": f"eq.{uni_id}"})

    fetched = run_parallel(fetch_tasks)
    inst_row = cat.get("inst_row") if "inst_row" in cat else fetched["inst_row"]
    db_departments = cat.get("departments") if "departments" in cat else fetched["departments"]
    db_batches = cat.get("batches") if "batches" in cat else fetched["batches"]
    db_programs = cat.get("programs") if "programs" in cat else fetched["programs"]
    db_semesters = cat.get("semesters") if "semesters" in cat else fetched["semesters"]
    entries = fetched["entries"]

    entry_batch_ids: List[str] = []
    for e in entries:
        bid = str(e.get("batch_id") or "").strip()
        if bid and bid not in entry_batch_ids:
            entry_batch_ids.append(bid)

    scope_body: Dict[str, Any] = {}
    if ver_sem_id:
        scope_body["termId"] = ver_sem_id

    batch_by_id = {str(b.get("id") or ""): b for b in db_batches if b.get("id")}
    known_entry_batches = [bid for bid in entry_batch_ids if bid in batch_by_id]

    if known_entry_batches:
        term_batches = [
            b for b in db_batches
            if not ver_sem_id or not b.get("term_id") or str(b.get("term_id")) == ver_sem_id
        ]
        term_batch_ids = {str(b["id"]) for b in term_batches if b.get("id")}
        if term_batch_ids and set(known_entry_batches) >= term_batch_ids:
            scope_body["mode"] = "whole_university"
            scope_source = "inferred_from_entries"
        else:
            dept_ids_for_entries = {
                resolve_batch_department_id(batch_by_id[bid], db_departments, db_programs)
                for bid in known_entry_batches
            } - {""}
            if len(dept_ids_for_entries) == 1:
                only_dept = next(iter(dept_ids_for_entries))
                dept_term_batch_ids = {
                    str(b["id"])
                    for b in term_batches
                    if b.get("id") and resolve_batch_department_id(b, db_departments, db_programs) == only_dept
                }
                if dept_term_batch_ids and set(known_entry_batches) == dept_term_batch_ids:
                    scope_body["mode"] = "department_wise"
                    scope_body["departmentId"] = only_dept
                else:
                    scope_body["mode"] = "custom_cohorts"
                    scope_body["batchIds"] = known_entry_batches
            else:
                scope_body["mode"] = "custom_cohorts"
                scope_body["batchIds"] = known_entry_batches
            scope_source = "inferred_from_entries"
    else:
        scope_body["mode"] = "whole_university"
        scope_source = "default_whole_university"

    normalized = normalize_generation_scope(
        university_id=uni_id,
        body={"scope": scope_body},
        inst_row=inst_row,
        db_departments=db_departments,
        db_batches=db_batches,
        db_semesters=db_semesters,
        db_programs=db_programs,
        allow_empty_batches=True,
    )
    return normalized, scope_source


def _assert_department_version_access(
    client: Any,
    uni_id: str,
    auth_user: Dict[str, Any],
    existing_version: Dict[str, Any],
    action_label: str = "timetable versions",
) -> Dict[str, Any]:
    target_scope, _ = load_version_generation_scope(client, uni_id, existing_version)
    if is_department_admin(auth_user):
        if str(target_scope.get("mode") or "whole_university") != "department_wise":
            raise HTTPException(
                status_code=403,
                detail={
                    "error": f"Access denied: Department Administrators can only manage department-scoped {action_label}."
                },
            )
        assert_department_access(auth_user, target_scope.get("departmentId"), action_label)
    return target_scope


def scopes_overlap(scope_a: Dict[str, Any], scope_b: Dict[str, Any]) -> bool:
    terms_a = {str(t).strip() for t in (scope_a.get("termIds") or []) if str(t or "").strip()}
    if scope_a.get("primaryTermId"):
        terms_a.add(str(scope_a["primaryTermId"]).strip())
    terms_b = {str(t).strip() for t in (scope_b.get("termIds") or []) if str(t or "").strip()}
    if scope_b.get("primaryTermId"):
        terms_b.add(str(scope_b["primaryTermId"]).strip())
    if terms_a and terms_b and terms_a.isdisjoint(terms_b):
        return False

    batches_a = {str(b).strip() for b in (scope_a.get("batchIds") or []) if str(b or "").strip()}
    batches_b = {str(b).strip() for b in (scope_b.get("batchIds") or []) if str(b or "").strip()}
    if batches_a and batches_b:
        return bool(batches_a & batches_b)

    mode_a = str(scope_a.get("mode") or "whole_university")
    mode_b = str(scope_b.get("mode") or "whole_university")
    if mode_a == "whole_university" or mode_b == "whole_university":
        return True
    dept_a = str(scope_a.get("departmentId") or "").strip()
    dept_b = str(scope_b.get("departmentId") or "").strip()
    if dept_a and dept_b:
        return dept_a == dept_b
    return True


def _entry_interval(e: Dict[str, Any]) -> Optional[Tuple[str, int, int]]:
    day = str(e.get("day_of_week") or "").strip()[:3].capitalize()
    start_raw = str(e.get("start_time") or "").strip()
    if not day or not start_raw:
        return None
    try:
        s_min = parse_time_to_minutes(start_raw)
    except Exception:
        return None
    end_raw = str(e.get("end_time") or "").strip()
    dur_mins = int(e.get("duration_minutes") or 50)
    try:
        e_min = parse_time_to_minutes(end_raw) if end_raw else (s_min + dur_mins)
    except Exception:
        e_min = s_min + dur_mins
    if e_min <= s_min:
        e_min = s_min + max(30, dur_mins)
    return day, s_min, e_min


def _load_elective_overlap_context(client: Any, uni_id: str) -> Dict[str, Any]:
    fetched = run_parallel(
        {
            "elective_groups": lambda: safe_select_optional(client, "elective_groups", filters={"institution_id": f"eq.{uni_id}"}),
            "elective_members": lambda: safe_select_optional(client, "elective_group_members", filters={"institution_id": f"eq.{uni_id}"}),
            "sessions": lambda: safe_select_optional(
                client,
                "course_sessions",
                filters={"institution_id": f"eq.{uni_id}"},
                select="id,course_id,term_id,batch_id,section_code,session_type,component_type,instructor_id,elective_group_id",
            ),
            "courses": lambda: safe_select_optional(
                client,
                "courses",
                filters={"institution_id": f"eq.{uni_id}"},
                select="id,code,assigned_instructor_id",
            ),
            "batches": lambda: safe_select_optional(client, "batches", filters={"institution_id": f"eq.{uni_id}"}, select="id,code,name"),
            "student_users": lambda: safe_select_optional(client, "users", filters={"institution_id": f"eq.{uni_id}", "role": "in.(student,br)"}, select="id,batch_id,is_active"),
        }
    )
    eg_by_id = {str(g["id"]): g for g in fetched["elective_groups"] if g.get("id")}
    session_eg_by_id = {
        str(s["id"]): str(s.get("elective_group_id") or "").strip()
        for s in fetched["sessions"]
        if s.get("id") and s.get("elective_group_id")
    }
    batch_by_id = {str(b["id"]): b for b in fetched["batches"] if b.get("id")}
    student_home_batch: Dict[str, str] = {}
    for su in fetched["student_users"]:
        if su.get("is_active") is False:
            continue
        uid = str(su.get("id") or "").strip()
        hb = str(su.get("batch_id") or "").strip()
        if uid and hb:
            student_home_batch[uid] = hb

    eg_members: Dict[str, set[str]] = defaultdict(set)
    batch_elective_students: Dict[str, set[str]] = defaultdict(set)
    eg_source_counts: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for m in fetched["elective_members"]:
        gid = str(m.get("elective_group_id") or "").strip()
        sid = str(m.get("student_id") or "").strip()
        hb = str(m.get("home_batch_id") or student_home_batch.get(sid) or "").strip()
        if not gid or not sid:
            continue
        eg_members[gid].add(sid)
        if hb:
            batch_elective_students[hb].add(sid)
        hb_lbl = str((batch_by_id.get(hb) or {}).get("code") or "Other")
        eg_source_counts[gid][hb_lbl] += 1

    eg_source_summary = {
        gid: ", ".join(f"{lbl} ({cnt})" for lbl, cnt in sorted(counts.items(), key=lambda x: (-x[1], x[0])))
        for gid, counts in eg_source_counts.items()
    }
    inst_resolver = build_component_instructor_resolver(
        fetched["courses"],
        fetched["sessions"],
        fetched["elective_groups"],
    )
    return {
        "eg_by_id": eg_by_id,
        "session_eg_by_id": session_eg_by_id,
        "eg_members": eg_members,
        "batch_elective_students": batch_elective_students,
        "eg_source_summary": eg_source_summary,
        "inst_resolver": inst_resolver,
    }


def _resolve_entry_eg_id(entry: Dict[str, Any], ov_ctx: Dict[str, Any]) -> str:
    raw = str(entry.get("elective_group_id") or entry.get("electiveGroupId") or "").strip()
    if raw:
        return raw
    cs_id = strip_synthetic_session_suffix(str(entry.get("course_session_id") or entry.get("sectionId") or "").strip())
    if cs_id and cs_id in ov_ctx["session_eg_by_id"]:
        return ov_ctx["session_eg_by_id"][cs_id]
    b_id = str(entry.get("batch_id") or entry.get("batchId") or "").strip()
    if b_id.startswith("eg::"):
        return b_id[4:].strip()
    return ""


def _resolve_entry_student_ids(entry: Dict[str, Any], ov_ctx: Dict[str, Any]) -> set[str]:
    eg_id = _resolve_entry_eg_id(entry, ov_ctx)
    if eg_id:
        return set(ov_ctx["eg_members"].get(eg_id, set()))
    b_id = str(entry.get("batch_id") or entry.get("batchId") or "").strip()
    if b_id:
        return set(ov_ctx["batch_elective_students"].get(b_id, set()))
    return set()


def _enrich_and_filter_entry(
    entry: Dict[str, Any],
    ov_ctx: Dict[str, Any],
    *,
    is_student_viewer: bool,
    viewer_uid: str,
    version_term_id: str = "",
) -> Optional[Dict[str, Any]]:
    eg_id = _resolve_entry_eg_id(entry, ov_ctx)
    if eg_id:
        members = ov_ctx["eg_members"].get(eg_id, set())
        if is_student_viewer and (not viewer_uid or viewer_uid not in members):
            return None

    inst_patch: Dict[str, Any] = {}
    resolver = ov_ctx.get("inst_resolver")
    if resolver and not (entry.get("instructor_id") or entry.get("instructorId")):
        resolved_inst = resolve_session_or_entry_instructor_id(entry, resolver, term_id=version_term_id)
        if resolved_inst:
            if "instructorId" in entry and "instructor_id" not in entry:
                inst_patch["instructorId"] = resolved_inst
            else:
                inst_patch["instructor_id"] = resolved_inst
                if "instructorId" in entry:
                    inst_patch["instructorId"] = resolved_inst

    if not eg_id:
        return {**entry, **inst_patch} if inst_patch else entry

    members = ov_ctx["eg_members"].get(eg_id, set())
    eg_meta = ov_ctx["eg_by_id"].get(eg_id, {})
    return {
        **entry,
        **inst_patch,
        "elective_group_id": eg_id,
        "electiveGroupId": eg_id,
        "electiveGroupName": str(entry.get("elective_group_name") or entry.get("electiveGroupName") or eg_meta.get("name") or ""),
        "electiveGroupCode": str(entry.get("electiveGroupCode") or eg_meta.get("group_code") or entry.get("section_code") or entry.get("sectionCode") or ""),
        "enrolledCount": len(members),
        "sourceSectionsSummary": ov_ctx["eg_source_summary"].get(eg_id, ""),
    }


def find_cross_scope_published_conflicts(
    client: Any,
    uni_id: str,
    candidate_entries: List[Dict[str, Any]],
    target_scope: Dict[str, Any],
    exclude_version_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    pub_versions = client.select(
        "timetable_versions",
        filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
    )
    target_terms = {str(t).strip() for t in (target_scope.get("termIds") or []) if str(t or "").strip()}
    if target_scope.get("primaryTermId"):
        target_terms.add(str(target_scope["primaryTermId"]).strip())

    cand_pub_versions = [
        pv for pv in pub_versions
        if pv.get("id")
        and (not exclude_version_id or str(pv.get("id")) != exclude_version_id)
        and (not target_terms or not str(pv.get("semester_id") or "").strip() or str(pv.get("semester_id")).strip() in target_terms)
    ]
    opt_runs_by_ver: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    if cand_pub_versions:
        pv_in = f"in.({','.join(str(pv['id']) for pv in cand_pub_versions)})"
        for run in client.select("optimization_runs", filters={"timetable_version_id": pv_in}, select="id,timetable_version_id,parameters"):
            vid = str(run.get("timetable_version_id") or "")
            if vid:
                opt_runs_by_ver[vid].append(run)

    sibling_versions: Dict[str, Dict[str, Any]] = {}
    for pv in cand_pub_versions:
        pid = str(pv["id"])
        pv_scope, _ = load_version_generation_scope(
            client,
            uni_id,
            pv,
            preloaded_opt_runs=opt_runs_by_ver.get(pid, []),
        )
        # Skip published versions that will be completely superseded (overlapping batch scopes)
        if scopes_overlap(target_scope, pv_scope):
            continue
        sibling_versions[pid] = pv

    if not sibling_versions or not candidate_entries:
        return []

    ov_ctx = _load_elective_overlap_context(client, uni_id)
    sib_entries = client.select(
        "timetable_entries",
        filters={"timetable_version_id": f"in.({','.join(sibling_versions.keys())})"},
    )
    sib_by_day: Dict[str, List[Tuple[int, int, Dict[str, Any]]]] = defaultdict(list)
    for se in sib_entries:
        svid = str(se.get("timetable_version_id") or "")
        if svid not in sibling_versions:
            continue
        iv = _entry_interval(se)
        if iv:
            sib_by_day[iv[0]].append((iv[1], iv[2], se))

    conflicts: List[Dict[str, Any]] = []
    for ce in candidate_entries:
        iv = _entry_interval(ce)
        if not iv:
            continue
        day, cs, ce_end = iv
        c_inst = str(ce.get("instructor_id") or "").strip()
        c_eng = str(ce.get("lab_engineer_id") or "").strip()
        c_room = str(ce.get("classroom_id") or ce.get("laboratory_id") or ce.get("room_id") or "").strip()
        c_staff = {x for x in (c_inst, c_eng) if x}
        c_code = str(ce.get("course_code") or ce.get("course_session_id") or "")
        c_stu = _resolve_entry_student_ids(ce, ov_ctx)

        for ss, se_end, se in sib_by_day.get(day, []):
            if not (cs < se_end and ss < ce_end):
                continue
            s_inst = str(se.get("instructor_id") or "").strip()
            s_eng = str(se.get("lab_engineer_id") or "").strip()
            s_room = str(se.get("classroom_id") or se.get("laboratory_id") or se.get("room_id") or "").strip()
            s_staff = {x for x in (s_inst, s_eng) if x}
            sv_name = str(sibling_versions[str(se.get("timetable_version_id") or "")].get("name") or "Published Timetable")
            s_code = str(se.get("course_code") or se.get("course_session_id") or "")

            shared_staff = sorted(c_staff & s_staff)
            if shared_staff:
                conflicts.append(
                    {
                        "type": "cross_scope_staff_conflict",
                        "resourceId": shared_staff[0],
                        "day": day,
                        "startTime": ce.get("start_time"),
                        "message": (
                            f"Staff {shared_staff[0]} for {c_code} clashes on {day} ({ce.get('start_time')}) "
                            f"with {s_code} in published timetable '{sv_name}'."
                        ),
                    }
                )
            if c_room and c_room == s_room:
                conflicts.append(
                    {
                        "type": "cross_scope_room_conflict",
                        "resourceId": c_room,
                        "day": day,
                        "startTime": ce.get("start_time"),
                        "message": (
                            f"Room {c_room} for {c_code} clashes on {day} ({ce.get('start_time')}) "
                            f"with {s_code} in published timetable '{sv_name}'."
                        ),
                    }
                )
            if c_stu:
                s_stu = _resolve_entry_student_ids(se, ov_ctx)
                shared_stu = sorted(c_stu & s_stu)
                if shared_stu:
                    conflicts.append(
                        {
                            "type": "cross_scope_student_elective_conflict",
                            "resourceId": shared_stu[0],
                            "day": day,
                            "startTime": ce.get("start_time"),
                            "message": (
                                f"{len(shared_stu)} enrolled elective student(s) in {c_code} clash on {day} ({ce.get('start_time')}) "
                                f"with {s_code} in published timetable '{sv_name}'."
                            ),
                        }
                    )
    return conflicts


def _archive_overlapping_published_versions(
    client: Any,
    uni_id: str,
    target_version_id: str,
    target_scope: Dict[str, Any],
    current_iso: str,
) -> None:
    pub_versions = client.select(
        "timetable_versions",
        filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
    )
    other_pubs = [pv for pv in pub_versions if pv.get("id") and str(pv["id"]) != target_version_id]
    if not other_pubs:
        return
    opt_runs_by_ver: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    pv_in = f"in.({','.join(str(pv['id']) for pv in other_pubs)})"
    for run in client.select("optimization_runs", filters={"timetable_version_id": pv_in}, select="id,timetable_version_id,parameters"):
        vid = str(run.get("timetable_version_id") or "")
        if vid:
            opt_runs_by_ver[vid].append(run)

    to_archive: List[str] = []
    for pv in other_pubs:
        pid = str(pv["id"])
        pv_scope, _ = load_version_generation_scope(
            client,
            uni_id,
            pv,
            preloaded_opt_runs=opt_runs_by_ver.get(pid, []),
        )
        if scopes_overlap(target_scope, pv_scope):
            to_archive.append(pid)

    if to_archive:
        client.update(
            "timetable_versions",
            {"id": f"in.({','.join(to_archive)})"},
            {"status": "archived", "updated_at": current_iso},
        )


@router.get("/api/timetables")
def list_timetable_versions(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()

    try:
        initial = run_parallel(
            {
                "versions": lambda: client.select(
                    "timetable_versions",
                    filters={"institution_id": f"eq.{uni_id}"},
                    order="created_at.desc,id.desc",
                    limit=20,
                ),
                "published": lambda: client.select(
                    "timetable_versions",
                    filters={"institution_id": f"eq.{uni_id}", "status": "eq.published"},
                    order="created_at.desc,id.desc",
                    limit=5,
                ),
            }
        )
        versions = list(initial.get("versions") or [])
        seen_v_ids = {v["id"] for v in versions if isinstance(v, dict) and v.get("id")}
        for pv in initial.get("published") or []:
            if isinstance(pv, dict) and pv.get("id") and pv["id"] not in seen_v_ids:
                versions.append(pv)
                seen_v_ids.add(pv["id"])
        if not versions:
            return {"timetables": []}

        v_ids = f"in.({','.join(v['id'] for v in versions)})"
        fetch_tasks: Dict[str, Any] = {
            "opt_runs": lambda: client.select(
                "optimization_runs",
                filters={"timetable_version_id": v_ids},
                select="timetable_version_id,assignments_snapshot,parameters",
            ),
            "ov_ctx": lambda: _load_elective_overlap_context(client, uni_id),
        }
        for idx, v in enumerate(versions):
            vid = v.get("id")
            if vid:
                fetch_tasks[f"entries_{idx}"] = (
                    lambda v_id=vid: client.select(
                        "timetable_entries",
                        filters={"timetable_version_id": f"eq.{v_id}"},
                        order="meeting_index.asc,id.asc",
                    )
                )
        fetched = run_parallel(fetch_tasks)
        entries_rows: List[Dict[str, Any]] = []
        for idx in range(len(versions)):
            entries_rows.extend(fetched.get(f"entries_{idx}", []))
        opt_runs = fetched["opt_runs"]
        ov_ctx = fetched["ov_ctx"]
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    role = normalize_system_role(auth_user.get("role"))
    viewer_uid = str(auth_user.get("userId") or "").strip()
    is_student_viewer = role in ("student", "br")

    version_term_by_id = {
        str(v["id"]): str(v.get("semester_id") or "").strip()
        for v in versions
        if v.get("id")
    }
    entries_by_ver: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for e in entries_rows:
        e_vid = str(e.get("timetable_version_id") or "")
        enriched_e = _enrich_and_filter_entry(
            e,
            ov_ctx,
            is_student_viewer=is_student_viewer,
            viewer_uid=viewer_uid,
            version_term_id=version_term_by_id.get(e_vid, ""),
        )
        if enriched_e is not None:
            entries_by_ver[e["timetable_version_id"]].append(enriched_e)

    snapshot_by_ver: Dict[str, Any] = {}
    scope_by_ver: Dict[str, Dict[str, Any]] = {}
    for run in opt_runs:
        vid = run.get("timetable_version_id")
        snap = run.get("assignments_snapshot")
        if vid and snap:
            v_term = version_term_by_id.get(str(vid), "")
            if isinstance(snap, list):
                filtered_snap = [
                    item
                    for item in (
                        _enrich_and_filter_entry(
                            x,
                            ov_ctx,
                            is_student_viewer=is_student_viewer,
                            viewer_uid=viewer_uid,
                            version_term_id=v_term,
                        )
                        if isinstance(x, dict)
                        else x
                        for x in snap
                    )
                    if item is not None
                ]
                snapshot_by_ver[vid] = filtered_snap
            elif isinstance(snap, dict):
                inst_resolver = ov_ctx.get("inst_resolver")
                processed_dict: Dict[str, Any] = {}
                for k, val in snap.items():
                    if isinstance(val, dict):
                        if is_student_viewer:
                            eg_id = _resolve_entry_eg_id({"course_session_id": k, **val}, ov_ctx)
                            if eg_id and (not viewer_uid or viewer_uid not in ov_ctx["eg_members"].get(eg_id, set())):
                                continue
                        if inst_resolver and not (val.get("instructorId") or val.get("instructor_id")):
                            resolved_inst = resolve_session_or_entry_instructor_id(
                                {"course_session_id": k, **val},
                                inst_resolver,
                                term_id=v_term,
                            )
                            if resolved_inst:
                                val = {**val, "instructorId": resolved_inst}
                    processed_dict[k] = val
                snapshot_by_ver[vid] = processed_dict
        if vid and isinstance(run.get("parameters"), dict) and isinstance(run["parameters"].get("scope"), dict):
            scope_by_ver[vid] = run["parameters"]["scope"]

    auth_depts = set(get_authorized_department_ids(auth_user)) if is_department_admin(auth_user) else set()

    enriched = []
    for v in versions:
        v_id = v["id"]
        v_status = str(v.get("status") or "").lower()
        if role in ("student", "br", "faculty") and v_status != "published":
            continue
        if role == "department_admin" and v_status != "published":
            v_scope = scope_by_ver.get(v_id)
            if v_scope is None:
                v_scope, _ = load_version_generation_scope(client, uni_id, v)
            if str(v_scope.get("mode") or "") != "department_wise" or str(v_scope.get("departmentId") or "") not in auth_depts:
                continue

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
    auth_user = require_auth_user(request, allowed_roles=[*ADMIN_ROLES, "department_admin"])
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        existing = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        target_uni_id = str(existing.get("institution_id") or auth_user.get("institutionId") or "")
        require_scheduling_ready_institution(client, target_uni_id)
        target_scope = _assert_department_version_access(client, target_uni_id, auth_user, existing, "timetable publishing")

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

        cross_conflicts = find_cross_scope_published_conflicts(
            client,
            target_uni_id,
            entries,
            target_scope,
            exclude_version_id=versionId,
        )
        if cross_conflicts:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": (
                        f"Cannot publish timetable '{existing['name']}': {len(cross_conflicts)} "
                        "cross-scope conflict(s) with another active published timetable."
                    ),
                    "crossScopeConflicts": cross_conflicts,
                },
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

        _archive_overlapping_published_versions(client, target_uni_id, versionId, target_scope, current_iso)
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
    auth_user = require_auth_user(request, allowed_roles=[*ADMIN_ROLES, "department_admin"])
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        existing = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        target_uni_id = existing["institution_id"]
        require_scheduling_ready_institution(client, target_uni_id)
        target_scope = _assert_department_version_access(client, target_uni_id, auth_user, existing, "timetable restoration")

        entries = client.select("timetable_entries", filters={"timetable_version_id": f"eq.{versionId}"})
        if not entries:
            raise HTTPException(
                status_code=422,
                detail={"error": f"Cannot restore empty timetable version '{existing['name']}'."},
            )

        cross_conflicts = find_cross_scope_published_conflicts(
            client,
            target_uni_id,
            entries,
            target_scope,
            exclude_version_id=versionId,
        )
        if cross_conflicts:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": (
                        f"Cannot restore timetable '{existing['name']}': {len(cross_conflicts)} "
                        "cross-scope conflict(s) with another active published timetable."
                    ),
                    "crossScopeConflicts": cross_conflicts,
                },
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

        _archive_overlapping_published_versions(client, target_uni_id, versionId, target_scope, current_iso)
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
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    body = await parse_json_body(request)
    current_iso = now_iso()
    client = require_supabase_client()

    try:
        existing = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        target_uni_id = existing["institution_id"]
        _assert_department_version_access(client, target_uni_id, auth_user, existing, "timetable entry edits")

        updates_list: List[Dict[str, Any]] = []
        if isinstance(body.get("updates"), list):
            updates_list = [u for u in body["updates"] if isinstance(u, dict)]
        elif body.get("sectionId") or body.get("entryId"):
            updates_list = [body]

        if not updates_list:
            raise HTTPException(status_code=400, detail={"error": "No entry updates supplied."})

        fetched_edit = run_parallel(
            {
                "version_entries": lambda: client.select("timetable_entries", filters={"timetable_version_id": f"eq.{versionId}"}),
                "classrooms": lambda: safe_select_optional(client, "classrooms", filters={"institution_id": f"eq.{target_uni_id}"}, select="id"),
                "labs": lambda: safe_select_optional(client, "laboratories", filters={"institution_id": f"eq.{target_uni_id}"}, select="id"),
            }
        )
        version_entries = fetched_edit["version_entries"]
        valid_classroom_ids = {r["id"] for r in fetched_edit["classrooms"] if r.get("id")}
        valid_lab_ids = {l["id"] for l in fetched_edit["labs"] if l.get("id")}

        allow_unlock = bool(body.get("unlock", False) or body.get("force", False))
        simulated_entries = copy.deepcopy(version_entries)
        planned_ops: List[Dict[str, Any]] = []
        moved_sim_indices: List[int] = []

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
            target_indices: List[int] = []
            if entry_id:
                target_indices = [idx for idx, e in enumerate(simulated_entries) if str(e.get("id") or "") == entry_id]
            if not target_indices and sec_id and req_meeting_idx is not None:
                target_indices = [
                    idx for idx, e in enumerate(simulated_entries)
                    if str(e.get("course_session_id") or "") == sec_id
                    and e.get("meeting_index") is not None
                    and int(e.get("meeting_index")) == req_meeting_idx
                ]
            if not target_indices and sec_id and prev_day and prev_start:
                target_indices = [
                    idx for idx, e in enumerate(simulated_entries)
                    if str(e.get("course_session_id") or "") == sec_id
                    and str(e.get("day_of_week") or "")[:3] == prev_day
                    and _normalize_time_24(e.get("start_time")) == prev_start
                ]
            if not target_indices and sec_id and not prev_day and req_meeting_idx is None:
                target_indices = [
                    idx for idx, e in enumerate(simulated_entries)
                    if str(e.get("course_session_id") or "") == sec_id
                ]

            target_entry = simulated_entries[target_indices[0]] if target_indices else None

            if target_entry is not None and bool(target_entry.get("is_locked", False)):
                item_unlock = allow_unlock or bool(item.get("unlock") or item.get("force")) or (is_locked is False)
                changing_slot = bool(
                    (day and day != str(target_entry.get("day_of_week") or "")[:3])
                    or (start_24 and start_24 != _normalize_time_24(target_entry.get("start_time")))
                    or (room_id and room_id != str(target_entry.get("classroom_id") or target_entry.get("laboratory_id") or target_entry.get("room_id") or ""))
                )
                if changing_slot and not item_unlock:
                    raise HTTPException(
                        status_code=422,
                        detail={
                            "error": (
                                f"Entry '{target_entry.get('course_code') or target_entry.get('id')}' is locked. "
                                "Unlock the entry before moving it."
                            ),
                            "entryId": target_entry.get("id"),
                        },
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
                is_ext_entry = bool(
                    target_entry and (
                        str(target_entry.get("component_type") or "").lower() == "extended_lecture"
                        or "extended" in str(target_entry.get("session_type") or "").lower()
                    )
                )
                is_lab_entry = (not is_ext_entry) and bool(
                    target_entry and (
                        str(target_entry.get("component_type") or "").lower() == "lab"
                        or str(target_entry.get("session_type") or "").lower() == "lab"
                    )
                )
                if is_ext_entry and room_id in valid_lab_ids and room_id not in valid_classroom_ids:
                    raise HTTPException(
                        status_code=400,
                        detail={"error": "Extended Lecture sessions must be assigned to a Lecture Hall or Classroom, not a Laboratory."},
                    )
                if (not is_ext_entry) and room_id in valid_lab_ids and (is_lab_entry or room_id not in valid_classroom_ids):
                    entry_patch["laboratory_id"] = room_id
                    entry_patch["classroom_id"] = None
                    entry_patch["room_id"] = room_id
                elif room_id in valid_classroom_ids:
                    entry_patch["classroom_id"] = room_id
                    entry_patch["laboratory_id"] = None
                    entry_patch["room_id"] = room_id
                elif (not is_ext_entry) and room_id in valid_lab_ids:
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

            resolved_sec_id = sec_id or (str(target_entry.get("course_session_id") or "") if target_entry else "")
            if entry_patch or sec_patch:
                planned_ops.append(
                    {
                        "target_entry_id": str(target_entry["id"]) if (target_entry and target_entry.get("id")) else None,
                        "sec_id": resolved_sec_id,
                        "entry_patch": entry_patch,
                        "sec_patch": sec_patch,
                    }
                )
            for tidx in target_indices:
                if entry_patch:
                    simulated_entries[tidx].update(entry_patch)
                    if any(k in entry_patch for k in ("day_of_week", "start_time", "end_time", "room_id", "classroom_id", "laboratory_id")):
                        if tidx not in moved_sim_indices:
                            moved_sim_indices.append(tidx)

        # Pre-validate moved entries against intra-version conflicts & cross-scope published locks BEFORE mutating DB
        ov_ctx = _load_elective_overlap_context(client, target_uni_id) if moved_sim_indices else None
        patch_conflicts: List[Dict[str, Any]] = []
        moved_entries_for_cross: List[Dict[str, Any]] = []
        for tidx in moved_sim_indices:
            cand = simulated_entries[tidx]
            moved_entries_for_cross.append(cand)
            c_iv = _entry_interval(cand)
            if not c_iv:
                continue
            c_day, cs, ce = c_iv
            c_room = str(cand.get("classroom_id") or cand.get("laboratory_id") or cand.get("room_id") or "").strip()
            c_staff = {x for x in (str(cand.get("instructor_id") or "").strip(), str(cand.get("lab_engineer_id") or "").strip()) if x}
            c_batch = str(cand.get("batch_id") or "").strip()
            c_sec = str(cand.get("section_code") or "").strip()
            c_id = str(cand.get("id") or f"idx-{tidx}")
            c_eg = _resolve_entry_eg_id(cand, ov_ctx) if ov_ctx else ""
            c_stu = _resolve_entry_student_ids(cand, ov_ctx) if ov_ctx else set()

            for oidx, other in enumerate(simulated_entries):
                if oidx == tidx:
                    continue
                o_iv = _entry_interval(other)
                if not o_iv or o_iv[0] != c_day:
                    continue
                os_min, oe_min = o_iv[1], o_iv[2]
                if not (cs < oe_min and os_min < ce):
                    continue
                o_room = str(other.get("classroom_id") or other.get("laboratory_id") or other.get("room_id") or "").strip()
                o_staff = {x for x in (str(other.get("instructor_id") or "").strip(), str(other.get("lab_engineer_id") or "").strip()) if x}
                o_batch = str(other.get("batch_id") or "").strip()
                o_sec = str(other.get("section_code") or "").strip()
                o_eg = _resolve_entry_eg_id(other, ov_ctx) if ov_ctx else ""

                if c_room and c_room == o_room:
                    patch_conflicts.append({
                        "type": "room_conflict",
                        "entryId": c_id,
                        "message": f"Room {c_room} is already occupied on {c_day} at {cand.get('start_time')} by {other.get('course_code')}.",
                    })
                shared_st = sorted(c_staff & o_staff)
                if shared_st:
                    patch_conflicts.append({
                        "type": "staff_conflict",
                        "entryId": c_id,
                        "message": f"Staff {shared_st[0]} is already scheduled on {c_day} at {cand.get('start_time')} for {other.get('course_code')}.",
                    })
                if c_batch and c_batch == o_batch and (not c_sec or not o_sec or c_sec == o_sec):
                    patch_conflicts.append({
                        "type": "student_group_conflict",
                        "entryId": c_id,
                        "message": f"Cohort section {c_batch} ({c_sec or 'All'}) has an overlapping class on {c_day} at {cand.get('start_time')}.",
                    })
                elif c_eg and c_eg == o_eg:
                    patch_conflicts.append({
                        "type": "student_group_conflict",
                        "entryId": c_id,
                        "message": f"Elective group {cand.get('course_code')} ({c_sec or c_eg}) already has a class at {c_day} {cand.get('start_time')}.",
                    })
                elif c_stu and ov_ctx:
                    o_stu = _resolve_entry_student_ids(other, ov_ctx)
                    shared_stu = sorted(c_stu & o_stu)
                    if shared_stu:
                        patch_conflicts.append({
                            "type": "student_elective_conflict",
                            "entryId": c_id,
                            "message": (
                                f"{len(shared_stu)} enrolled elective student(s) in {cand.get('course_code')} "
                                f"clash with {other.get('course_code')} on {c_day} at {cand.get('start_time')}."
                            ),
                        })

        if moved_entries_for_cross:
            target_scope, _ = load_version_generation_scope(client, target_uni_id, existing)
            cross_conflicts = find_cross_scope_published_conflicts(
                client,
                target_uni_id,
                moved_entries_for_cross,
                target_scope,
                exclude_version_id=versionId,
            )
            patch_conflicts.extend(cross_conflicts)

        if patch_conflicts:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": patch_conflicts[0]["message"],
                    "conflicts": patch_conflicts,
                },
            )

        # Snapshot pre-mutation entries & sessions for rollback if DB persistence fails mid-operation
        original_entries_by_id = {
            str(e["id"]): copy.deepcopy(e)
            for e in version_entries
            if e.get("id")
        }
        mutated_entry_ids: List[str] = []
        mutated_sessions_backup: Dict[str, Dict[str, Any]] = {}
        is_published_ver = str(existing.get("status") or "").lower() == "published"

        def _rollback_patch_mutations() -> None:
            for eid in mutated_entry_ids:
                orig = original_entries_by_id.get(eid)
                if orig:
                    restore_payload = {
                        k: orig.get(k)
                        for k in ("day_of_week", "start_time", "end_time", "classroom_id", "laboratory_id", "room_id", "is_locked")
                        if k in orig
                    }
                    try:
                        client.update("timetable_entries", {"timetable_version_id": f"eq.{versionId}", "id": f"eq.{eid}"}, restore_payload)
                    except Exception:
                        pass
            for sid, s_orig in mutated_sessions_backup.items():
                restore_sec = {
                    k: s_orig.get(k)
                    for k in ("assigned_day", "assigned_start_time", "assigned_room_id", "assigned_slot_json", "is_locked")
                    if k in s_orig
                }
                if restore_sec:
                    try:
                        client.update("course_sessions", {"id": f"eq.{sid}", "institution_id": f"eq.{target_uni_id}"}, restore_sec)
                    except Exception:
                        pass

        try:
            op_tasks: Dict[str, Any] = {}
            for idx, op in enumerate(planned_ops):
                e_patch = op["entry_patch"]
                op_eid = op["target_entry_id"]
                op_sid = op["sec_id"]
                if e_patch:
                    if op_eid:
                        if op_eid not in mutated_entry_ids:
                            mutated_entry_ids.append(op_eid)
                        op_tasks[f"entry_{idx}"] = (
                            lambda eid=op_eid, p=e_patch: client.update(
                                "timetable_entries",
                                {"timetable_version_id": f"eq.{versionId}", "id": f"eq.{eid}"},
                                p,
                            )
                        )
                    elif op_sid:
                        op_tasks[f"entry_s_{idx}"] = (
                            lambda sid=op_sid, p=e_patch: client.update(
                                "timetable_entries",
                                {"timetable_version_id": f"eq.{versionId}", "course_session_id": f"eq.{sid}"},
                                p,
                            )
                        )

            if is_published_ver:
                sec_ids_to_backup = list({
                    op["sec_id"]
                    for op in planned_ops
                    if op["sec_patch"] and op["sec_id"]
                })
                if sec_ids_to_backup:
                    orig_sessions = client.select(
                        "course_sessions",
                        filters={"institution_id": f"eq.{target_uni_id}", "id": f"in.({','.join(sec_ids_to_backup)})"},
                    )
                    for orig_s in orig_sessions:
                        if orig_s.get("id"):
                            mutated_sessions_backup[str(orig_s["id"])] = orig_s
                for idx, op in enumerate(planned_ops):
                    if op["sec_patch"] and op["sec_id"]:
                        op_tasks[f"sec_{idx}"] = (
                            lambda sid=op["sec_id"], p=op["sec_patch"]: client.update(
                                "course_sessions",
                                {"id": f"eq.{sid}", "institution_id": f"eq.{target_uni_id}"},
                                p,
                            )
                        )

            if op_tasks:
                run_parallel(op_tasks)

            post_fetch = run_parallel(
                {
                    "entries": lambda: client.select("timetable_entries", filters={"timetable_version_id": f"eq.{versionId}"}),
                    "opt_runs": lambda: client.select("optimization_runs", filters={"timetable_version_id": f"eq.{versionId}"}),
                }
            )
            updated_entries = post_fetch["entries"]
            opt_runs = post_fetch["opt_runs"]
            val_rep = _generate_and_store_validation_report(client, target_uni_id, versionId)

            if moved_sim_indices:
                moved_sec_prefixes = {
                    strip_synthetic_session_suffix(op["sec_id"])
                    for op in planned_ops
                    if op.get("sec_id")
                }
                moved_entry_id_set = {
                    str(op["target_entry_id"])
                    for op in planned_ops
                    if op.get("target_entry_id")
                }
                rep_violations = ((val_rep.get("report_data") or {}).get("violations") or []) if isinstance(val_rep, dict) else []
                moved_hard_msgs: List[str] = []
                for rv in rep_violations:
                    if not isinstance(rv, dict) or str(rv.get("severity") or "hard").lower() != "hard":
                        continue
                    rv_sids = [str(x or "") for x in (rv.get("sessionIds") or [])]
                    if any(
                        x in moved_entry_id_set or strip_synthetic_session_suffix(x) in moved_sec_prefixes
                        for x in rv_sids
                    ):
                        moved_hard_msgs.append(str(rv.get("message") or rv.get("type") or "Hard constraint violation"))
                if moved_hard_msgs:
                    _rollback_patch_mutations()
                    _generate_and_store_validation_report(client, target_uni_id, versionId)
                    raise HTTPException(
                        status_code=422,
                        detail={
                            "error": moved_hard_msgs[0],
                            "conflicts": [{"type": "hard_constraint_violation", "message": m} for m in moved_hard_msgs[:10]],
                        },
                    )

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
        except SupabaseQueryError as inner_err:
            _rollback_patch_mutations()
            raise_supabase_http_error(inner_err)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {
        "message": "Timetable entries updated in Supabase.",
        "timetableEntries": updated_entries,
        "validationReport": val_rep,
    }


@router.delete("/api/timetables/{versionId}")
def delete_timetable_version(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        existing = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not existing:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, existing.get("institution_id"))
        target_uni_id = existing["institution_id"]
        _assert_department_version_access(client, target_uni_id, auth_user, existing, "timetable versions")

        if str(existing.get("status") or "").lower() == "published":
            raise HTTPException(
                status_code=409,
                detail={
                    "error": (
                        f"Cannot delete active published timetable version '{existing['name']}'. "
                        "Archive or supersede it with another published version first."
                    )
                },
            )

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


def _generate_and_store_validation_report(client: Any, uni_id: str, version_id: str) -> Dict[str, Any]:
    version_row = client.select_one("timetable_versions", filters={"id": f"eq.{version_id}"})
    if not version_row:
        return {}

    entries = client.select("timetable_entries", filters={"timetable_version_id": f"eq.{version_id}"})
    version_scope, scope_source = load_version_generation_scope(client, uni_id, version_row)
    inputs = load_university_optimization_inputs(
        uni_id,
        {"scope": version_scope},
        client=client,
        allow_payload_overrides=False,
        exclude_version_id=version_id,
    )
    effective_scope = dict(inputs.get("scope") or version_scope)
    norm_rooms = normalize_rooms_input(inputs["rooms_raw"])
    sessions = expand_sections_to_sessions(
        courses=inputs["courses"],
        sections=inputs["sections"],
        rooms=norm_rooms,
        instructors=inputs["instructors"],
        time_config=inputs["time_config"],
    )

    def _norm_comp_kind(comp_raw: Any, sess_raw: Any) -> str:
        c_tok = str(comp_raw or "").strip().lower()
        s_tok = str(sess_raw or "").strip().lower()
        if c_tok == "extended_lecture" or "extended" in s_tok:
            return "extended_lecture"
        if c_tok == "lab" or s_tok == "lab" or "lab" in s_tok:
            return "lab"
        if c_tok == "tutorial" or "tutorial" in s_tok:
            return "tutorial"
        return "lecture"

    raw_db_sessions_by_id: Dict[str, Dict[str, Any]] = dict(inputs.get("raw_course_sessions_by_id") or {})
    raw_courses_by_id: Dict[str, Dict[str, Any]] = dict(inputs.get("raw_courses_by_id") or {})
    if not raw_courses_by_id:
        raw_courses_by_id = {str(c["id"]): c for c in (inputs.get("courses") or []) if c.get("id")}
    courses_by_code: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for c_obj in raw_courses_by_id.values():
        c_code_u = str(c_obj.get("code") or "").strip().upper()
        if c_code_u:
            courses_by_code[c_code_u].append(c_obj)

    active_section_ids: set[str] = {str(s.section_id) for s in sessions if getattr(s, "section_id", None)}
    sessions_by_offering: Dict[Tuple[str, str, str, str], List[Any]] = defaultdict(list)
    for s in sessions:
        off_k = (
            str(s.course_id or ""),
            str(s.batch_id or ""),
            s.base_section_code,
            str(s.component_type or "lecture"),
        )
        sessions_by_offering[off_k].append(s)

    version_term_default = str(
        version_row.get("semester_id")
        or version_scope.get("primaryTermId")
        or ""
    ).strip()

    def _resolve_entry_identity(e: Dict[str, Any]) -> Dict[str, Any]:
        raw_sid = str(e.get("course_session_id") or "").strip()
        norm_sid = strip_synthetic_session_suffix(raw_sid) if raw_sid else ""
        if not norm_sid:
            raw_mcode = str(e.get("meeting_code") or "").strip()
            if raw_mcode:
                norm_sid = strip_synthetic_session_suffix(raw_mcode)
        db_sess = raw_db_sessions_by_id.get(norm_sid) if norm_sid else None

        e_eg = str(e.get("elective_group_id") or e.get("electiveGroupId") or "").strip()
        if not e_eg and db_sess:
            e_eg = str(db_sess.get("elective_group_id") or "").strip()
        raw_batch = str(e.get("batch_id") or "").strip()
        if not e_eg and raw_batch.startswith("eg::"):
            e_eg = raw_batch[4:].strip()
        if not raw_batch and db_sess:
            raw_batch = str(db_sess.get("batch_id") or "").strip()
        e_group_key = f"eg::{e_eg}" if e_eg else raw_batch

        e_sec = normalize_base_section_code(
            str(e.get("section_code") or (db_sess or {}).get("section_code") or "A")
        )
        e_comp = _norm_comp_kind(
            e.get("component_type") or (db_sess or {}).get("component_type"),
            e.get("session_type") or (db_sess or {}).get("session_type"),
        )
        e_term = str(
            e.get("term_id")
            or (db_sess or {}).get("term_id")
            or version_term_default
            or ""
        ).strip()

        e_course_id = str(e.get("course_id") or (db_sess or {}).get("course_id") or "").strip()
        e_code_u = str(e.get("course_code") or "").strip().upper()
        if not e_course_id and e_code_u:
            cands = courses_by_code.get(e_code_u, [])
            if len(cands) == 1:
                e_course_id = str(cands[0].get("id") or "")
            elif len(cands) > 1:
                e_dept = str(e.get("department_id") or "").strip()
                dept_cands = [c for c in cands if str(c.get("department_id") or "").strip() == e_dept] if e_dept else []
                if len(dept_cands) == 1:
                    e_course_id = str(dept_cands[0].get("id") or "")
                else:
                    off_cands = [
                        c for c in cands
                        if (str(c.get("id") or ""), e_group_key, e_sec, e_comp) in sessions_by_offering
                    ]
                    if len(off_cands) == 1:
                        e_course_id = str(off_cands[0].get("id") or "")

        return {
            "raw_sid": raw_sid,
            "norm_sid": norm_sid,
            "course_id": e_course_id,
            "group_key": e_group_key,
            "base_section": e_sec,
            "component": e_comp,
            "term_id": e_term,
            "db_sess": db_sess,
        }

    def _entry_sort_key(pair: Tuple[int, Dict[str, Any]]) -> Tuple[int, str, str, str]:
        _, e = pair
        return (
            int(e.get("meeting_index")) if e.get("meeting_index") is not None else 9999,
            str(e.get("day_of_week") or ""),
            str(e.get("start_time") or ""),
            str(e.get("id") or ""),
        )

    entry_identities: List[Dict[str, Any]] = [_resolve_entry_identity(e) for e in entries]
    indexed_entries_by_raw_sid: Dict[str, List[Tuple[int, Dict[str, Any]]]] = defaultdict(list)
    indexed_entries_by_norm_sid: Dict[str, List[Tuple[int, Dict[str, Any]]]] = defaultdict(list)
    indexed_entries_by_offering: Dict[Tuple[str, str, str, str], List[Tuple[int, Dict[str, Any]]]] = defaultdict(list)

    for idx_e, e in enumerate(entries):
        ident = entry_identities[idx_e]
        if ident["raw_sid"]:
            indexed_entries_by_raw_sid[ident["raw_sid"]].append((idx_e, e))
        if ident["norm_sid"]:
            indexed_entries_by_norm_sid[ident["norm_sid"]].append((idx_e, e))
        if ident["course_id"] and ident["group_key"]:
            off_k = (ident["course_id"], ident["group_key"], ident["base_section"], ident["component"])
            indexed_entries_by_offering[off_k].append((idx_e, e))

    for grp in (indexed_entries_by_raw_sid, indexed_entries_by_norm_sid, indexed_entries_by_offering):
        for lst in grp.values():
            lst.sort(key=_entry_sort_key)

    sessions_by_section: Dict[str, List[Any]] = defaultdict(list)
    for sess in sessions:
        sessions_by_section[str(sess.section_id)].append(sess)
    for sec_sessions in sessions_by_section.values():
        sec_sessions.sort(key=lambda s: int(getattr(s, "meeting_index", 0)))

    candidate_assignments: Dict[str, Any] = {}
    entry_metadata: Dict[str, Dict[str, Any]] = {}
    consumed_entry_indices: set[int] = set()
    matched_by_pass: Dict[str, int] = {
        "exact_id": 0,
        "suffix_stripped_id": 0,
        "merged_sibling_id": 0,
        "offering_identity": 0,
    }

    def _consume_match(sess: Any, e_idx: int, e: Dict[str, Any], pass_name: str) -> None:
        consumed_entry_indices.add(e_idx)
        resolved_room = e.get("classroom_id") or e.get("laboratory_id") or e.get("room_id")
        candidate_assignments[sess.session_id] = (
            e.get("day_of_week"),
            e.get("start_time"),
            resolved_room,
        )
        entry_metadata[sess.session_id] = e
        matched_by_pass[pass_name] += 1

    def _pick_pair_for_session(
        sess: Any,
        candidate_pairs: List[Tuple[int, Dict[str, Any]]],
        *,
        require_exact_meeting_idx: bool,
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        avail = [(e_idx, e) for e_idx, e in candidate_pairs if e_idx not in consumed_entry_indices]
        if not avail:
            return None
        s_idx = int(getattr(sess, "meeting_index", 0))
        for e_idx, e in avail:
            m_raw = e.get("meeting_index")
            if m_raw is not None:
                try:
                    if int(m_raw) == s_idx:
                        return e_idx, e
                except (TypeError, ValueError):
                    pass
        if require_exact_meeting_idx:
            return None
        return avail[0]

    # Pass 1: Exact raw course_session_id matching (exact meeting_index first, then positional unconsumed)
    for sec_id, sec_sessions in sessions_by_section.items():
        sec_pairs = indexed_entries_by_raw_sid.get(sec_id, [])
        for exact_only in (True, False):
            for sess in sec_sessions:
                if sess.session_id in candidate_assignments:
                    continue
                pool = indexed_entries_by_raw_sid.get(sess.session_id, []) or sec_pairs
                picked = _pick_pair_for_session(sess, pool, require_exact_meeting_idx=exact_only)
                if picked is not None:
                    _consume_match(sess, picked[0], picked[1], "exact_id")

    # Pass 2: Synthetic-suffix-stripped course_session_id matching
    for sec_id, sec_sessions in sessions_by_section.items():
        norm_pairs = indexed_entries_by_norm_sid.get(sec_id, [])
        if not norm_pairs:
            continue
        for exact_only in (True, False):
            for sess in sec_sessions:
                if sess.session_id in candidate_assignments:
                    continue
                picked = _pick_pair_for_session(sess, norm_pairs, require_exact_meeting_idx=exact_only)
                if picked is not None:
                    _consume_match(sess, picked[0], picked[1], "suffix_stripped_id")

    # Pass 3: Canonical deduplicated sibling course_session_id matching
    for sec_id, sec_sessions in sessions_by_section.items():
        sibling_pairs: List[Tuple[int, Dict[str, Any]]] = []
        seen_eidx: set[int] = set()
        for sess in sec_sessions:
            for msid in getattr(sess, "merged_source_session_ids", []) or []:
                if not msid or msid == sec_id:
                    continue
                for e_idx, e in indexed_entries_by_norm_sid.get(msid, []):
                    if e_idx not in seen_eidx:
                        seen_eidx.add(e_idx)
                        sibling_pairs.append((e_idx, e))
        if not sibling_pairs:
            continue
        sibling_pairs.sort(key=_entry_sort_key)
        for exact_only in (True, False):
            for sess in sec_sessions:
                if sess.session_id in candidate_assignments:
                    continue
                picked = _pick_pair_for_session(sess, sibling_pairs, require_exact_meeting_idx=exact_only)
                if picked is not None:
                    _consume_match(sess, picked[0], picked[1], "merged_sibling_id")

    # Pass 4: Authoritative offering-identity fallback (term + course_id + batch/elective_group + section + component)
    for exact_only in (True, False):
        for sess in sessions:
            if sess.session_id in candidate_assignments:
                continue
            off_k = (
                str(sess.course_id or ""),
                str(sess.batch_id or ""),
                sess.base_section_code,
                str(sess.component_type or "lecture"),
            )
            if not off_k[0] or not off_k[1]:
                continue
            raw_off_pairs = indexed_entries_by_offering.get(off_k, [])
            if not raw_off_pairs:
                continue
            s_term = str(getattr(sess, "term_id", "") or "").strip()
            eligible_pairs: List[Tuple[int, Dict[str, Any]]] = []
            for e_idx, e in raw_off_pairs:
                if e_idx in consumed_entry_indices:
                    continue
                ident = entry_identities[e_idx]
                e_term = ident["term_id"]
                if s_term and e_term and e_term != s_term:
                    continue
                # Never steal an entry explicitly bound to a different active section_id
                if ident["norm_sid"] and ident["norm_sid"] in active_section_ids and ident["norm_sid"] != str(sess.section_id):
                    continue
                eligible_pairs.append((e_idx, e))
            picked = _pick_pair_for_session(sess, eligible_pairs, require_exact_meeting_idx=exact_only)
            if picked is not None:
                _consume_match(sess, picked[0], picked[1], "offering_identity")

    unavail_inst_dict = _coerce_slot_dict(inputs["unavailable_instructor_slots"])
    unavail_room_dict = _coerce_slot_dict(inputs["unavailable_room_slots"])
    report = validate_timetable_assignments(
        candidate_assignments,
        sessions,
        norm_rooms,
        inputs["time_config"],
        instructors=inputs["instructors"],
        unavailable_instructor_slots=unavail_inst_dict,
        unavailable_room_slots=unavail_room_dict,
        entry_metadata=entry_metadata,
        constraints_config=inputs.get("constraints_config"),
    )

    unmapped_indices = [idx_e for idx_e in range(len(entries)) if idx_e not in consumed_entry_indices]
    orphaned_diagnostics: List[Dict[str, Any]] = []
    orphaned_category_counts: Dict[str, int] = {
        "A_genuine_duplicate_or_over_credit": 0,
        "B_valid_session_lookup_mismatch": 0,
        "C_outdated_or_inactive_session": 0,
        "D_missing_or_invalid_offering_relationship": 0,
        "E_other": 0,
    }
    if unmapped_indices:
        ov_ctx = _load_elective_overlap_context(client, uni_id)
        scoped_term_set = {str(t) for t in (effective_scope.get("termIds") or []) if t}
        scoped_batch_set = {str(b) for b in (effective_scope.get("batchIds") or []) if b}
        consumed_by_sid: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        consumed_by_off: Dict[Tuple[str, str, str, str], List[Dict[str, Any]]] = defaultdict(list)
        for c_idx in consumed_entry_indices:
            c_ident = entry_identities[c_idx]
            ce = entries[c_idx]
            if c_ident["norm_sid"]:
                consumed_by_sid[c_ident["norm_sid"]].append(ce)
            if c_ident["course_id"] and c_ident["group_key"]:
                consumed_by_off[(c_ident["course_id"], c_ident["group_key"], c_ident["base_section"], c_ident["component"])].append(ce)

        seen_raw_pairs: set[Tuple[str, int, int]] = set()
        for u_idx in unmapped_indices:
            ue = entries[u_idx]
            u_ident = entry_identities[u_idx]
            u_sid = str(ue.get("course_session_id") or ue.get("id") or f"entry-{u_idx}")
            u_norm_sid = u_ident["norm_sid"]
            u_code = str(ue.get("course_code") or "Course")
            u_sec = str(ue.get("section_code") or "A")
            u_comp = u_ident["component"]
            u_off_k = (u_ident["course_id"], u_ident["group_key"], u_ident["base_section"], u_comp)
            u_active_for_sid = len(sessions_by_section.get(u_norm_sid, [])) if u_norm_sid else 0
            u_active_for_off = len(sessions_by_offering.get(u_off_k, [])) if (u_off_k[0] and u_off_k[1]) else 0
            u_unmatched_off = [
                s for s in sessions_by_offering.get(u_off_k, [])
                if s.session_id not in candidate_assignments
            ] if (u_off_k[0] and u_off_k[1]) else []

            if u_unmatched_off:
                category = "B_valid_session_lookup_mismatch"
                sub_reason = "active_offering_unmatched"
                diag_reason = (
                    f"Active session exists for offering ({u_code} {u_sec} {u_comp}) but could not bind to entry {ue.get('id') or u_sid}."
                )
            elif u_active_for_sid > 0 or u_active_for_off > 0:
                category = "A_genuine_duplicate_or_over_credit"
                expected_cnt = u_active_for_sid or u_active_for_off
                sib_consumed = consumed_by_sid.get(u_norm_sid, []) or consumed_by_off.get(u_off_k, [])
                u_m_idx = ue.get("meeting_index")
                same_slot = any(
                    str(ce.get("day_of_week") or "")[:3] == str(ue.get("day_of_week") or "")[:3]
                    and str(ce.get("start_time") or "") == str(ue.get("start_time") or "")
                    for ce in sib_consumed
                )
                same_midx = u_m_idx is not None and any(
                    ce.get("meeting_index") is not None and int(ce["meeting_index"]) == int(u_m_idx)
                    for ce in sib_consumed
                )
                if same_slot or same_midx:
                    sub_reason = "duplicate_entry"
                    diag_reason = (
                        f"Duplicate timetable entry for {u_code} ({u_sec}, {u_comp}); "
                        f"offering requires {expected_cnt} weekly meeting(s) which are already scheduled."
                    )
                else:
                    sub_reason = "extra_meetings_exceed_credit_hours"
                    diag_reason = (
                        f"Entry meeting #{u_m_idx if u_m_idx is not None else '?'} on {ue.get('day_of_week')} {ue.get('start_time')} "
                        f"exceeds the {expected_cnt} active weekly meeting(s) for {u_code} ({u_sec}, {u_comp})."
                    )
            elif u_norm_sid and u_ident["db_sess"] is not None:
                category = "C_outdated_or_inactive_session"
                db_s = u_ident["db_sess"]
                s_term = str(db_s.get("term_id") or "").strip()
                s_batch = str(db_s.get("batch_id") or "").strip()
                if scoped_term_set and s_term and s_term not in scoped_term_set:
                    sub_reason = "term_mismatch"
                    diag_reason = f"Backing course_session '{u_norm_sid}' belongs to a different academic term ({s_term})."
                elif scoped_batch_set and s_batch and not db_s.get("elective_group_id") and s_batch not in scoped_batch_set:
                    sub_reason = "batch_outside_version_scope"
                    diag_reason = f"Backing course_session '{u_norm_sid}' batch ({s_batch}) is outside this timetable version's scope."
                else:
                    sub_reason = "superseded_or_disabled_component"
                    diag_reason = f"Backing course_session '{u_norm_sid}' ({u_comp}) is inactive or superseded by current course credit structure."
            elif u_norm_sid:
                category = "C_outdated_or_inactive_session"
                sub_reason = "deleted_course_session"
                diag_reason = f"Referenced course_session_id '{u_norm_sid}' no longer exists in course_sessions and no active replacement offering exists."
            elif not u_ident["course_id"] or not u_ident["group_key"]:
                category = "D_missing_or_invalid_offering_relationship"
                sub_reason = "missing_offering_keys"
                diag_reason = "Entry has no course_session_id and is missing a resolvable course_id or batch/elective_group relationship."
            else:
                category = "E_other"
                sub_reason = "unclassified"
                diag_reason = "Timetable entry has no matching active scheduled session."

            orphaned_category_counts[category] = orphaned_category_counts.get(category, 0) + 1
            orphaned_diagnostics.append(
                {
                    "entryId": str(ue.get("id") or ""),
                    "timetableVersionId": version_id,
                    "courseSessionId": str(ue.get("course_session_id") or "") or None,
                    "normalizedCourseSessionId": u_norm_sid or None,
                    "courseId": u_ident["course_id"] or None,
                    "courseCode": u_code,
                    "sectionCode": u_sec,
                    "batchId": u_ident["group_key"] or None,
                    "componentType": u_comp,
                    "meetingIndex": ue.get("meeting_index"),
                    "day": ue.get("day_of_week"),
                    "startTime": ue.get("start_time"),
                    "category": category,
                    "subReason": sub_reason,
                    "reason": diag_reason,
                }
            )
            report.violations.append(
                ConstraintViolation(
                    violation_type="orphaned_timetable_entry",
                    severity="hard",
                    session_ids=[u_sid],
                    message=(
                        f"[{category}] Orphaned or duplicate timetable entry '{u_code}' ({u_sec}, {u_comp}, "
                        f"{ue.get('day_of_week') or '?'} {ue.get('start_time') or '?'}): {diag_reason}"
                    ),
                )
            )
            u_iv = _entry_interval(ue)
            if not u_iv:
                continue
            u_day, u_s, u_e = u_iv
            u_room = str(ue.get("classroom_id") or ue.get("laboratory_id") or ue.get("room_id") or "").strip()
            u_inst = str(ue.get("instructor_id") or "").strip()
            u_eng = str(ue.get("lab_engineer_id") or "").strip()
            u_batch = str(ue.get("batch_id") or "").strip()
            u_eg = _resolve_entry_eg_id(ue, ov_ctx)
            u_stu = _resolve_entry_student_ids(ue, ov_ctx)
            for j_idx, oe in enumerate(entries):
                if j_idx == u_idx:
                    continue
                o_iv = _entry_interval(oe)
                if not o_iv or o_iv[0] != u_day:
                    continue
                o_s, o_e = o_iv[1], o_iv[2]
                if not (u_s < o_e and o_s < u_e):
                    continue
                pair_lo, pair_hi = (u_idx, j_idx) if u_idx < j_idx else (j_idx, u_idx)
                o_sid = str(oe.get("course_session_id") or oe.get("id") or f"entry-{j_idx}")
                o_code = str(oe.get("course_code") or "Course")
                o_room = str(oe.get("classroom_id") or oe.get("laboratory_id") or oe.get("room_id") or "").strip()
                if u_room and u_room == o_room and ("room", pair_lo, pair_hi) not in seen_raw_pairs:
                    seen_raw_pairs.add(("room", pair_lo, pair_hi))
                    report.violations.append(
                        ConstraintViolation(
                            violation_type="room_conflict",
                            severity="hard",
                            session_ids=[u_sid, o_sid],
                            message=f"Room {u_room} double-booked on {u_day} at {ue.get('start_time')}: {u_code} overlaps {o_code}.",
                        )
                    )
                o_inst = str(oe.get("instructor_id") or "").strip()
                if u_inst and u_inst == o_inst and ("inst", pair_lo, pair_hi) not in seen_raw_pairs:
                    seen_raw_pairs.add(("inst", pair_lo, pair_hi))
                    report.violations.append(
                        ConstraintViolation(
                            violation_type="instructor_conflict",
                            severity="hard",
                            session_ids=[u_sid, o_sid],
                            message=f"Instructor {u_inst} double-booked on {u_day} at {ue.get('start_time')}: {u_code} overlaps {o_code}.",
                        )
                    )
                o_eng = str(oe.get("lab_engineer_id") or "").strip()
                if u_eng and u_eng == o_eng and ("eng", pair_lo, pair_hi) not in seen_raw_pairs:
                    seen_raw_pairs.add(("eng", pair_lo, pair_hi))
                    report.violations.append(
                        ConstraintViolation(
                            violation_type="lab_engineer_conflict",
                            severity="hard",
                            session_ids=[u_sid, o_sid],
                            message=f"Lab Engineer {u_eng} double-booked on {u_day} at {ue.get('start_time')}: {u_code} overlaps {o_code}.",
                        )
                    )
                o_batch = str(oe.get("batch_id") or "").strip()
                o_sec = str(oe.get("section_code") or "A")
                o_eg = _resolve_entry_eg_id(oe, ov_ctx)
                if u_batch and u_batch == o_batch and (not u_sec or not o_sec or u_sec == o_sec) and ("coh", pair_lo, pair_hi) not in seen_raw_pairs:
                    seen_raw_pairs.add(("coh", pair_lo, pair_hi))
                    report.violations.append(
                        ConstraintViolation(
                            violation_type="student_group_conflict",
                            severity="hard",
                            session_ids=[u_sid, o_sid],
                            message=f"Cohort {u_batch} ({u_sec}) has overlapping classes on {u_day} at {ue.get('start_time')}: {u_code} and {o_code}.",
                        )
                    )
                elif u_eg and u_eg == o_eg and ("eg", pair_lo, pair_hi) not in seen_raw_pairs:
                    seen_raw_pairs.add(("eg", pair_lo, pair_hi))
                    report.violations.append(
                        ConstraintViolation(
                            violation_type="student_group_conflict",
                            severity="hard",
                            session_ids=[u_sid, o_sid],
                            message=f"Elective group {u_eg} has overlapping classes on {u_day} at {ue.get('start_time')}: {u_code} and {o_code}.",
                        )
                    )
                elif u_stu:
                    o_stu = _resolve_entry_student_ids(oe, ov_ctx)
                    shared_stu = u_stu & o_stu
                    if shared_stu and ("stu", pair_lo, pair_hi) not in seen_raw_pairs:
                        seen_raw_pairs.add(("stu", pair_lo, pair_hi))
                        report.violations.append(
                            ConstraintViolation(
                                violation_type="student_elective_conflict",
                                severity="hard",
                                session_ids=[u_sid, o_sid],
                                message=f"{len(shared_stu)} enrolled elective student(s) clash between {u_code} and {o_code} on {u_day} at {ue.get('start_time')}.",
                            )
                        )
        report.hard_violation_count = sum(1 for v in report.violations if str(v.severity).lower() == "hard")

    total_req = len(sessions) if sessions else len(entries)
    total_sch = len(candidate_assignments) if sessions else len(entries)
    total_unsched = max(0, total_req - total_sch)
    hard_count = report.hard_violation_count
    report.is_valid = hard_count == 0 and total_unsched == 0

    sec_conf = sum(
        1 for v in report.violations
        if (
            "group" in v.violation_type
            or "section" in v.violation_type
            or "same_course" in v.violation_type
            or "same_day" in v.violation_type
            or "orphaned" in v.violation_type
            or "elective" in v.violation_type
        )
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

    assigned_lecture_sessions = sum(1 for s in sessions if not s.is_lab and bool(s.instructor_id))
    assigned_lab_sessions = sum(1 for s in sessions if s.is_lab and bool(s.lab_engineer_id or s.instructor_id))
    assigned_staff_sessions = assigned_lecture_sessions + assigned_lab_sessions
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
        "assignedLectureSessions": assigned_lecture_sessions,
        "assignedLabSessions": assigned_lab_sessions,
        "unassignedSessions": max(0, len(sessions) - assigned_staff_sessions),
        "scheduledSessions": total_sch,
    }

    unplaced_diagnostics = [
        diagnose_unplaceable_session(
            sess=s,
            rooms=norm_rooms,
            time_config=inputs["time_config"],
            unavailable_instructor_slots=unavail_inst_dict,
            unavailable_room_slots=unavail_room_dict,
        )
        for s in sessions
        if s.session_id not in candidate_assignments
    ]

    report_dict = report.to_dict()
    report_dict["scope"] = effective_scope
    report_dict["scopeSource"] = scope_source
    report_dict["unplacedDiagnostics"] = unplaced_diagnostics
    report_dict["matchingSummary"] = matched_by_pass
    report_dict["orphanedDiagnostics"] = {
        "totalOrphaned": len(orphaned_diagnostics),
        "byCategory": orphaned_category_counts,
        "entries": orphaned_diagnostics,
    }
    db_row = {
        "id": report_id,
        "institution_id": uni_id,
        "timetable_version_id": version_id,
        "academic_term_id": effective_scope.get("primaryTermId"),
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

    existing_rep = client.select_one("timetable_validation_reports", filters={"timetable_version_id": f"eq.{version_id}"})
    if existing_rep:
        client.update("timetable_validation_reports", {"id": f"eq.{existing_rep['id']}"}, db_row)
        db_row["id"] = existing_rep["id"]
    else:
        client.insert("timetable_validation_reports", [db_row])

    return db_row


@router.get("/api/timetables/validation-reports")
def list_validation_reports(request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request)
    uni_id = scoped_uni_id(auth_user, get_query_param(request, "universityId", ""))
    client = require_supabase_client()
    try:
        fetched = run_parallel(
            {
                "versions": lambda: client.select(
                    "timetable_versions",
                    filters={"institution_id": f"eq.{uni_id}"},
                    select="id,name,status,semester_id,overall_fitness_score,hard_violations_count,created_at",
                    order="created_at.desc",
                    limit=50,
                ),
                "reports": lambda: client.select(
                    "timetable_validation_reports",
                    filters={"institution_id": f"eq.{uni_id}"},
                    order="validation_timestamp.desc",
                    limit=50,
                ),
            }
        )
        versions = fetched["versions"]
        reports = fetched["reports"]

        reported_version_ids = {str(r.get("timetable_version_id") or "") for r in reports}
        for v in versions:
            vid = str(v.get("id") or "")
            if vid and vid not in reported_version_ids:
                generated = _generate_and_store_validation_report(client, uni_id, vid)
                if generated:
                    reports.append(generated)
                    reported_version_ids.add(vid)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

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

        rep = client.select_one("timetable_validation_reports", filters={"timetable_version_id": f"eq.{versionId}"})
        if not rep:
            rep = _generate_and_store_validation_report(client, inst_id, versionId)
    except SupabaseQueryError as err:
        raise_supabase_http_error(err)

    return {"report": rep}


@router.post("/api/timetables/{versionId}/validate")
def run_timetable_validation(versionId: str, request: Request) -> Dict[str, Any]:
    auth_user = require_auth_user(request, allowed_roles=DEPARTMENT_SCOPED_MANAGER_ROLES)
    client = require_supabase_client()
    try:
        version_row = client.select_one("timetable_versions", filters={"id": f"eq.{versionId}"})
        if not version_row:
            raise HTTPException(status_code=404, detail={"error": "Timetable version not found."})
        assert_institution_access(auth_user, version_row.get("institution_id"))
        _assert_department_version_access(client, version_row["institution_id"], auth_user, version_row, "timetable validation")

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

