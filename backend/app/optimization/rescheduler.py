"""
Adaptive Rescheduling Workflow & Proposal Generator.
Identifies sessions impacted by a disruption, runs Tabu Search minimal-change repair,
validates hard constraints, and produces a transparent diff proposal for Administrator review.
"""

from __future__ import annotations

import time
from typing import Any, Dict, List, Optional, Set, Tuple

from .chromosome import TimetableChromosome
from .constraints import (
    RoomResource,
    SchedulingSession,
    TimeSlotConfig,
    diagnose_unplaceable_session,
    expand_sections_to_sessions,
    format_minutes_24h,
    get_compatible_rooms,
    normalize_rooms_input,
    parse_time_to_minutes,
)
from .fitness import OptimizationWeights, evaluate_chromosome_fitness
from .tabu_search import compute_stability_metrics, run_tabu_search_reschedule
from .validator import validate_timetable_assignments


def _normalize_disruption_day(raw_day: str) -> str:
    txt = str(raw_day or "").strip()
    if not txt:
        return "Mon"
    return txt[:3].capitalize()


def _normalize_disruption_time(raw_time: str) -> str:
    txt = str(raw_time or "").strip()
    if not txt:
        return "09:00"
    start_part = txt.split("-")[0].strip()
    try:
        return format_minutes_24h(parse_time_to_minutes(start_part))
    except Exception:
        return start_part


def generate_rescheduling_proposal(
    disruption_type: str,
    affected_resource_id: str,
    affected_days: List[str],
    affected_start_times: List[str],
    reason: str,
    current_section_assignments: Any,
    sections: List[Dict[str, Any]],
    courses: List[Dict[str, Any]],
    rooms_raw: List[Dict[str, Any]],
    student_groups: List[Dict[str, Any]],
    time_config: TimeSlotConfig,
    weights: Optional[OptimizationWeights] = None,
    instructors: Optional[List[Dict[str, Any]]] = None,
    unavailable_instructor_slots: Optional[Any] = None,
    unavailable_room_slots: Optional[Any] = None,
    max_iterations: int = 25,
    tabu_tenure: int = 7,
    constraints_config: Optional[Dict[str, Any]] = None,
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    instructor_preferences: Optional[List[Dict[str, Any]]] = None,
    affected_session_id: Optional[str] = None,
    preserve_rooms: bool = False,
    locked_session_ids: Optional[Set[str]] = None,
) -> Dict[str, Any]:
    t0 = time.perf_counter()

    groups_by_id: Dict[str, Dict[str, Any]] = {}
    for g in student_groups or []:
        if isinstance(g, dict):
            if g.get("id"):
                groups_by_id[str(g["id"])] = g
            if g.get("batchId"):
                groups_by_id[str(g["batchId"])] = g

    enriched_sections: List[Dict[str, Any]] = []
    for sec in sections:
        s_copy = dict(sec)
        gid = str(s_copy.get("studentGroupId") or s_copy.get("batchId") or s_copy.get("batch_id") or "")
        grp = groups_by_id.get(gid)
        if grp:
            if not s_copy.get("batchCode") and grp.get("code"):
                s_copy["batchCode"] = grp["code"]
            if not s_copy.get("departmentId") and grp.get("departmentId"):
                s_copy["departmentId"] = grp["departmentId"]
            if not s_copy.get("departmentCode") and grp.get("departmentCode"):
                s_copy["departmentCode"] = grp["departmentCode"]
            if not s_copy.get("expectedStudents") and not s_copy.get("enrollment") and grp.get("size"):
                s_copy["expectedStudents"] = grp["size"]
        enriched_sections.append(s_copy)

    inst_list = instructors or []
    inst_name_by_id: Dict[str, str] = {
        str(i.get("id")): str(i.get("name") or i.get("id"))
        for i in inst_list
        if i.get("id")
    }
    norm_rooms = normalize_rooms_input(rooms_raw)
    sessions = expand_sections_to_sessions(
        courses=courses,
        sections=enriched_sections,
        rooms=norm_rooms,
        instructors=inst_list,
        time_config=time_config,
    )
    rooms = [
        RoomResource(
            room_id=str(r.get("id") or r.get("code")),
            code=str(r.get("code") or r.get("id")),
            name=str(r.get("name") or r.get("code") or ""),
            capacity=int(r.get("capacity") or 60),
            room_type=str(r.get("type") or r.get("room_type") or "lecture"),
            equipment=list(r.get("equipment") or []),
            is_available=bool(r.get("is_available", r.get("isAvailable", True))),
        )
        for r in norm_rooms
    ]
    room_by_id: Dict[str, RoomResource] = {r.room_id: r for r in rooms}

    # Build lookup supporting canonical list entries, DB timetable_entries, and section map dicts
    entry_by_session_id: Dict[str, Dict[str, Any]] = {}
    entry_by_section_meeting: Dict[Tuple[str, int], Dict[str, Any]] = {}
    section_map: Dict[str, Dict[str, Any]] = {}
    effective_locked_ids: Set[str] = set(locked_session_ids or set())

    if isinstance(current_section_assignments, list):
        for ent in current_section_assignments:
            if not isinstance(ent, dict):
                continue
            sid_key = str(ent.get("sessionId") or ent.get("meetingCode") or "").strip()
            if sid_key:
                entry_by_session_id[sid_key] = ent
            sec_ref = str(ent.get("sectionId") or ent.get("course_session_id") or "").strip()
            m_idx = ent.get("meetingIndex") if ent.get("meetingIndex") is not None else ent.get("meeting_index")
            if sec_ref:
                idx_int = int(m_idx) if m_idx is not None else 0
                if (sec_ref, idx_int) not in entry_by_section_meeting:
                    entry_by_section_meeting[(sec_ref, idx_int)] = ent
                else:
                    # Handle duplicate missing meeting index by advancing safely
                    probe = idx_int + 1
                    while (sec_ref, probe) in entry_by_section_meeting:
                        probe += 1
                    entry_by_section_meeting[(sec_ref, probe)] = ent
    elif isinstance(current_section_assignments, dict):
        section_map = current_section_assignments

    # Convert current assignments -> exact per-meeting session genes preserving per-meeting roomIds
    original_genes: Dict[str, Tuple[str, str, str]] = {}
    for sess in sessions:
        if sess.is_locked:
            effective_locked_ids.add(sess.session_id)

        matched_ent = (
            entry_by_session_id.get(sess.session_id)
            or entry_by_section_meeting.get((sess.section_id, sess.meeting_index))
        )
        if matched_ent is not None:
            rm_val = str(
                matched_ent.get("roomId")
                or matched_ent.get("classroom_id")
                or matched_ent.get("laboratory_id")
                or matched_ent.get("room_id")
                or (rooms[0].room_id if rooms else "")
            )
            day_val = str(matched_ent.get("day") or matched_ent.get("day_of_week") or time_config.working_days[0])
            st_val = str(matched_ent.get("startTime") or matched_ent.get("start_time") or "09:00")
            if bool(matched_ent.get("isLocked") or matched_ent.get("is_locked")):
                effective_locked_ids.add(sess.session_id)
            original_genes[sess.session_id] = (
                _normalize_disruption_day(day_val),
                _normalize_disruption_time(st_val),
                rm_val,
            )
            continue

        sec_assign = section_map.get(sess.section_id)
        if not isinstance(sec_assign, dict) or not sec_assign:
            continue
        if bool(sec_assign.get("isLocked") or sec_assign.get("is_locked")):
            effective_locked_ids.add(sess.session_id)

        meetings = sec_assign.get("meetings")
        matched_meeting = None
        if isinstance(meetings, list):
            for m in meetings:
                if not isinstance(m, dict):
                    continue
                if m.get("sessionId") == sess.session_id or m.get("meetingIndex") == sess.meeting_index:
                    matched_meeting = m
                    break

        if matched_meeting is not None:
            day = str(matched_meeting.get("day") or sec_assign.get("day") or "")
            st = str(matched_meeting.get("startTime") or sec_assign.get("startTime") or "")
            room_id = str(matched_meeting.get("roomId") or sec_assign.get("roomId") or (rooms[0].room_id if rooms else ""))
        else:
            room_id = str(sec_assign.get("roomId") or (rooms[0].room_id if rooms else ""))
            if sess.meeting_index == 0:
                day = str(sec_assign.get("day") or "")
                st = str(sec_assign.get("startTime") or "")
            elif sess.meeting_index == 1:
                day = str(sec_assign.get("secondDay") or "")
                st = str(sec_assign.get("secondStartTime") or sec_assign.get("startTime") or "")
            else:
                day = str(sec_assign.get("thirdDay") or "")
                st = str(sec_assign.get("thirdStartTime") or sec_assign.get("startTime") or "")
        if not day or not st:
            continue
        original_genes[sess.session_id] = (
            _normalize_disruption_day(day),
            _normalize_disruption_time(st),
            room_id,
        )

    # Evaluate baseline quality before disruption
    from .fitness import normalize_unavailable_slots_map

    base_unavail_inst = normalize_unavailable_slots_map(unavailable_instructor_slots, inst_list)
    base_unavail_room = normalize_unavailable_slots_map(unavailable_room_slots, None)

    orig_chrom = TimetableChromosome(genes=dict(original_genes))
    orig_fitness = evaluate_chromosome_fitness(
        orig_chrom,
        sessions,
        rooms,
        time_config,
        weights=weights,
        instructors=inst_list,
        unavailable_instructor_slots=base_unavail_inst,
        unavailable_room_slots=base_unavail_room,
        constraints_config=constraints_config,
        student_preferences=student_preferences,
        instructor_preferences=instructor_preferences,
    )

    # Build unavailability constraints from the reported disruption (merged with existing unavailability)
    disr_unavail_inst: Dict[str, List[Any]] = {k: list(v) for k, v in base_unavail_inst.items()}
    disr_unavail_room: Dict[str, List[Any]] = {k: list(v) for k, v in base_unavail_room.items()}
    disr_inst_tuples: Set[Tuple[str, str, str]] = set()
    disr_room_tuples: Set[Tuple[str, str, str]] = set()

    raw_days = [_normalize_disruption_day(d) for d in (affected_days or []) if str(d).strip()]
    target_days = raw_days or list(time_config.working_days)

    raw_times = [_normalize_disruption_time(st) for st in (affected_start_times or []) if str(st).strip()]
    if raw_times:
        target_slots = raw_times
    else:
        all_day_starts: List[str] = []
        seen_t: Set[str] = set()
        for d in target_days:
            for sl in time_config.get_day_slots(d):
                if sl.start_time not in seen_t:
                    seen_t.add(sl.start_time)
                    all_day_starts.append(sl.start_time)
        target_slots = all_day_starts or time_config.generate_daily_lecture_slots()

    if disruption_type in ("instructor_unavailable", "lab_engineer_unavailable") and affected_resource_id:
        for d in target_days:
            for st in target_slots:
                disr_inst_tuples.add((affected_resource_id, d, st))
                disr_unavail_inst.setdefault(affected_resource_id, []).append(f"{d}-{st}")
    elif disruption_type in ("room_unavailable", "lab_unavailable") and affected_resource_id:
        for d in target_days:
            for st in target_slots:
                disr_room_tuples.add((affected_resource_id, d, st))
                disr_unavail_room.setdefault(affected_resource_id, []).append(f"{d}-{st}")

    # Identify directly affected sessions (instructor, lab engineer, room, operating hours, capacity/equipment, or forced move)
    affected_session_ids: Set[str] = set()
    req_target_sid = str(affected_session_id or "").strip()
    for sess in sessions:
        if sess.session_id not in original_genes:
            continue
        day, st, rm_id = original_genes[sess.session_id]
        covered = time_config.covered_lecture_slots(st, sess.is_lab, day=day)
        if req_target_sid and req_target_sid in (sess.session_id, sess.section_id):
            affected_session_ids.add(sess.session_id)
        if disruption_type in ("instructor_unavailable", "lab_engineer_unavailable") and affected_resource_id in sess.staff_ids:
            if any((affected_resource_id, day, c_st) in disr_inst_tuples for c_st in covered):
                affected_session_ids.add(sess.session_id)
        elif disruption_type in ("room_unavailable", "lab_unavailable") and rm_id == affected_resource_id:
            if any((rm_id, day, c_st) in disr_room_tuples for c_st in covered):
                affected_session_ids.add(sess.session_id)
        elif disruption_type in ("forced_course_move", "admin_slot_adjustment") and (
            not affected_resource_id
            or affected_resource_id in (
                sess.course_id,
                sess.course_code,
                sess.section_id,
                sess.session_id,
            )
        ):
            if day in target_days and any(c_st in target_slots for c_st in covered):
                affected_session_ids.add(sess.session_id)
                for st_id in sess.staff_ids:
                    for c_st in covered:
                        disr_unavail_inst.setdefault(st_id, []).append(f"{day}-{c_st}")
        elif disruption_type == "operating_hours_changed":
            day_valid = day in time_config.working_days and not (day == "Fri" and not sess.friday_eligible)
            if not day_valid:
                affected_session_ids.add(sess.session_id)
            else:
                try:
                    t_min = parse_time_to_minutes(st)
                except Exception:
                    t_min = -1
                matched_slot_idx = -1
                best_diff = 10**9
                for sl in time_config.get_day_slots(day):
                    diff = abs(sl.start_min - t_min)
                    if diff < best_diff:
                        best_diff = diff
                        matched_slot_idx = sl.slot_index
                if matched_slot_idx < 0 or best_diff > 2:
                    affected_session_ids.add(sess.session_id)
                elif time_config.compute_session_window(day, matched_slot_idx, sess.duration_minutes, sess.is_lab) is None:
                    affected_session_ids.add(sess.session_id)
        elif disruption_type == "capacity_or_equipment_changed":
            compat_ids = {r.room_id for r in get_compatible_rooms(sess, norm_rooms)}
            if (affected_resource_id and rm_id == affected_resource_id) or (rm_id not in compat_ids):
                affected_session_ids.add(sess.session_id)

    # Run Tabu Search repair
    repaired_chrom = run_tabu_search_reschedule(
        original_genes=original_genes,
        affected_session_ids=affected_session_ids,
        sessions=sessions,
        rooms=rooms,
        time_config=time_config,
        unavailable_instructor_slots=disr_unavail_inst,
        unavailable_room_slots=disr_unavail_room,
        weights=weights,
        instructors=inst_list,
        max_iterations=max_iterations,
        tabu_tenure=tabu_tenure,
        constraints_config=constraints_config,
        student_preferences=student_preferences,
        instructor_preferences=instructor_preferences,
        preserve_rooms=preserve_rooms,
        locked_session_ids=effective_locked_ids,
    )

    proposed_fitness = evaluate_chromosome_fitness(
        repaired_chrom,
        sessions,
        rooms,
        time_config,
        weights=weights,
        instructors=inst_list,
        unavailable_instructor_slots=disr_unavail_inst,
        unavailable_room_slots=disr_unavail_room,
        constraints_config=constraints_config,
        student_preferences=student_preferences,
        instructor_preferences=instructor_preferences,
    )
    validation = validate_timetable_assignments(
        repaired_chrom.genes,
        sessions,
        rooms,
        time_config,
        instructors=inst_list,
        unavailable_instructor_slots=disr_unavail_inst,
        unavailable_room_slots=disr_unavail_room,
        constraints_config=constraints_config,
    )

    unplaced_diagnostics = [
        diagnose_unplaceable_session(
            sess=sess,
            rooms=norm_rooms,
            time_config=time_config,
            unavailable_instructor_slots=disr_unavail_inst,
            unavailable_room_slots=disr_unavail_room,
        )
        for sess in sessions
        if sess.session_id not in repaired_chrom.genes
    ]

    changed_count, unchanged_count, stability_pct = compute_stability_metrics(
        original_genes, repaired_chrom.genes
    )

    # Convert repaired session genes back to canonical section assignments + build detailed side-by-side comparison
    proposed_section_assignments: Dict[str, Dict[str, Any]] = {}
    for sec_id, orig_assign in section_map.items():
        orig_copy = dict(orig_assign)
        if isinstance(orig_assign.get("meetings"), list):
            orig_copy["meetings"] = [dict(m) for m in orig_assign["meetings"]]
        proposed_section_assignments[sec_id] = orig_copy

    # If baseline was canonical entries list without section_map, populate proposed_section_assignments cleanly from sessions
    changes_list: List[Dict[str, Any]] = []
    comparison_rows: List[Dict[str, Any]] = []
    affected_students_total = 0
    affected_instructors_set: Set[str] = set()
    affected_batches_set: Set[str] = set()
    room_changes_count = 0

    violation_sids: Set[str] = set()
    violation_msgs_by_sid: Dict[str, List[str]] = {}
    for v in validation.violations:
        for vsid in v.session_ids:
            violation_sids.add(vsid)
            violation_msgs_by_sid.setdefault(vsid, []).append(v.message)

    unplaced_diag_by_sid: Dict[str, Dict[str, Any]] = {
        str(d.get("sessionId") or ""): d for d in unplaced_diagnostics if d.get("sessionId")
    }

    def _end_time_str(start_hhmm: str, dur_mins: int) -> str:
        try:
            return format_minutes_24h(parse_time_to_minutes(start_hhmm) + int(dur_mins))
        except Exception:
            return start_hhmm

    for sess in sessions:
        before_val = original_genes.get(sess.session_id)
        after_val = repaired_chrom.genes.get(sess.session_id)

        if after_val:
            sec_entry = proposed_section_assignments.setdefault(sess.section_id, {"meetings": []})
            if sess.meeting_index == 0:
                sec_entry["roomId"] = after_val[2]
                sec_entry["day"] = after_val[0]
                sec_entry["startTime"] = after_val[1]
            elif sess.meeting_index == 1:
                sec_entry["secondDay"] = after_val[0]
                sec_entry["secondStartTime"] = after_val[1]
            elif sess.meeting_index == 2:
                sec_entry["thirdDay"] = after_val[0]
                sec_entry["thirdStartTime"] = after_val[1]

            if not isinstance(sec_entry.get("meetings"), list):
                sec_entry["meetings"] = []
            updated_m = False
            for m in sec_entry["meetings"]:
                if isinstance(m, dict) and (m.get("sessionId") == sess.session_id or m.get("meetingIndex") == sess.meeting_index):
                    m["day"] = after_val[0]
                    m["startTime"] = after_val[1]
                    m["roomId"] = after_val[2]
                    updated_m = True
                    break
            if not updated_m:
                sec_entry["meetings"].append(
                    {
                        "sessionId": sess.session_id,
                        "meetingIndex": sess.meeting_index,
                        "day": after_val[0],
                        "startTime": after_val[1],
                        "roomId": after_val[2],
                    }
                )

        if before_val is None and after_val is None:
            continue

        b_rm = room_by_id.get(before_val[2]) if before_val else None
        a_rm = room_by_id.get(after_val[2]) if after_val else None

        before_obj = (
            {
                "day": before_val[0],
                "startTime": before_val[1],
                "endTime": _end_time_str(before_val[1], sess.duration_minutes),
                "roomId": before_val[2],
                "roomCode": b_rm.code if b_rm else before_val[2],
                "roomName": b_rm.name if b_rm else before_val[2],
            }
            if before_val
            else None
        )
        after_obj = (
            {
                "day": after_val[0],
                "startTime": after_val[1],
                "endTime": _end_time_str(after_val[1], sess.duration_minutes),
                "roomId": after_val[2],
                "roomCode": a_rm.code if a_rm else after_val[2],
                "roomName": a_rm.name if a_rm else after_val[2],
            }
            if after_val
            else None
        )

        if after_val is None:
            change_type = "unplaced"
        elif sess.session_id in violation_sids:
            change_type = "invalid"
        elif before_val and after_val != before_val:
            slot_moved = (after_val[0] != before_val[0]) or (after_val[1] != before_val[1])
            room_swapped = after_val[2] != before_val[2]
            if slot_moved and room_swapped:
                change_type = "moved_and_room_changed"
                room_changes_count += 1
            elif room_swapped:
                change_type = "room_changed"
                room_changes_count += 1
            else:
                change_type = "moved"
        else:
            change_type = "unchanged"

        row_payload = {
            "sessionId": sess.session_id,
            "sectionId": sess.section_id,
            "meetingIndex": sess.meeting_index,
            "courseCode": sess.course_code,
            "courseTitle": sess.course_title,
            "batchId": sess.batch_id,
            "batchCode": sess.batch_code,
            "sectionCode": sess.section_code,
            "sessionType": "Lab" if sess.is_lab else "Theory",
            "instructorId": sess.instructor_id,
            "instructorName": inst_name_by_id.get(str(sess.instructor_id or ""), ""),
            "labEngineerId": sess.lab_engineer_id,
            "labEngineerName": inst_name_by_id.get(str(sess.lab_engineer_id or ""), ""),
            "changeType": change_type,
            "isAffected": sess.session_id in affected_session_ids,
            "isLocked": sess.session_id in effective_locked_ids,
            "reason": (
                "; ".join(violation_msgs_by_sid.get(sess.session_id, []))
                or (unplaced_diag_by_sid.get(sess.session_id, {}).get("message") if change_type == "unplaced" else "")
                or reason
                or f"Resolved {disruption_type} on {affected_resource_id}"
            ),
            "before": before_obj,
            "after": after_obj,
            "affectedStudentsCount": sess.expected_students,
            "affectedInstructorId": sess.instructor_id,
        }

        if change_type != "unchanged" or sess.session_id in affected_session_ids:
            comparison_rows.append(row_payload)
        if change_type != "unchanged":
            changes_list.append(row_payload)
            affected_students_total += sess.expected_students
            if sess.batch_id:
                affected_batches_set.add(str(sess.batch_id))
            if sess.instructor_id:
                affected_instructors_set.add(sess.instructor_id)
            if sess.lab_engineer_id:
                affected_instructors_set.add(sess.lab_engineer_id)

    blocking_constraints: List[str] = [v.message for v in validation.violations]
    for diag in unplaced_diagnostics:
        msg = str(diag.get("message") or "").strip()
        if msg:
            blocking_constraints.append(msg)

    is_feasible = bool(validation.is_valid) and len(unplaced_diagnostics) == 0
    infeasible_reason = None
    if not is_feasible:
        infeasible_reason = (
            blocking_constraints[0]
            if blocking_constraints
            else f"No conflict-free repair found ({validation.hard_violation_count} violation(s), {len(unplaced_diagnostics)} unplaced)."
        )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return {
        "algorithmUsed": "tabu_search",
        "disruptionType": disruption_type,
        "affectedResourceId": affected_resource_id,
        "affectedSessionIds": sorted(affected_session_ids),
        "affectedSessionsCount": len(affected_session_ids),
        "changedSessionsCount": changed_count,
        "unchangedSessionsCount": unchanged_count,
        "affectedBatchesCount": len(affected_batches_set),
        "roomChangesCount": room_changes_count,
        "stabilityPercentage": stability_pct,
        "remainingHardViolations": validation.hard_violation_count,
        "feasible": is_feasible,
        "infeasibleReason": infeasible_reason,
        "blockingConstraints": blocking_constraints,
        "originalQualityScore": round(orig_fitness.total_score, 2),
        "proposedQualityScore": round(proposed_fitness.total_score, 2),
        "affectedStudentsTotal": affected_students_total,
        "affectedInstructors": sorted(affected_instructors_set),
        "repairExecutionTimeMs": elapsed_ms,
        "validationReport": validation.to_dict(),
        "unplacedDiagnostics": unplaced_diagnostics,
        "changes": changes_list,
        "comparisonRows": comparison_rows,
        "originalAssignments": current_section_assignments,
        "proposedAssignments": proposed_section_assignments,
    }
