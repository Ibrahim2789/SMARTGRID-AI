"""
Hard Constraint Validator for University Timetables.
Verifies:
1. All required sessions are assigned (100% credit-hour lecture and lab fulfillment).
2. No instructor teaches two sessions simultaneously.
3. No lab engineer oversees two labs simultaneously.
4. No classroom/laboratory hosts two sessions simultaneously.
5. No student batch/cohort/shared elective group has overlapping sessions.
6. Same course section does not place multiple single-period lectures on the same day.
7. Room capacity, equipment, availability, and lecture-vs-lab room types match.
8. Working days, official midday/Jummah breaks, Friday restrictions, and closing times are strictly respected.
9. Instructor and room unavailability restrictions are respected.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from .chromosome import SessionGene, TimetableChromosome
from .constraints import (
    ScheduleSession,
    TimeSlotConfig,
    format_minutes_24h,
    normalize_base_section_code,
    normalize_rooms_input,
    parse_time_to_minutes,
)
from .fitness import _coerce_slot_dict, is_slot_blocked, normalize_unavailable_slots_map


@dataclass
class ConstraintViolation:
    violation_type: str
    severity: str  # 'hard'
    session_ids: List[str]
    message: str


@dataclass
class ValidationReport:
    is_valid: bool
    hard_violation_count: int
    violations: List[ConstraintViolation] = field(default_factory=list)
    credit_summary: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "isValid": self.is_valid,
            "hardViolationCount": self.hard_violation_count,
            "violations": [
                {
                    "type": v.violation_type,
                    "severity": v.severity,
                    "sessionIds": v.session_ids,
                    "message": v.message,
                }
                for v in self.violations
            ],
            "creditSummary": self.credit_summary,
        }


def _to_session_genes(
    session_assignments: Any,
    sessions: List[ScheduleSession],
    time_config: TimeSlotConfig,
) -> Dict[str, SessionGene]:
    raw_map = session_assignments.genes if isinstance(session_assignments, TimetableChromosome) else (session_assignments or {})
    sess_by_id = {s.session_id: s for s in sessions}
    genes: Dict[str, SessionGene] = {}

    for sid, val in raw_map.items():
        sess = sess_by_id.get(sid)
        if isinstance(val, SessionGene):
            g = SessionGene(**val.__dict__)
            if sess and (g.end_min <= g.start_min):
                g.sync_timing(sess, time_config)
            genes[sid] = g
        elif isinstance(val, tuple) and len(val) >= 3:
            day, start_t, room_id = str(val[0]), str(val[1]), str(val[2])
            day_slots = time_config.get_day_slots(day)
            t_min = parse_time_to_minutes(start_t)
            slot_idx = -1
            best_diff = 10**9
            for s in day_slots:
                diff = abs(s.start_min - t_min)
                if diff < best_diff:
                    best_diff = diff
                    slot_idx = s.slot_index
            dur_min = sess.duration_minutes if sess else 50
            if slot_idx >= 0 and best_diff <= 2:
                g = SessionGene(
                    session_id=sid,
                    day=day,
                    slot_index=slot_idx,
                    room_id=room_id,
                    is_lab=sess.is_lab if sess else False,
                )
                if sess:
                    g.sync_timing(sess, time_config)
            else:
                g = SessionGene(
                    session_id=sid,
                    day=day,
                    slot_index=-1,
                    room_id=room_id,
                    duration_slots=0,
                    is_lab=sess.is_lab if sess else False,
                    start_min=t_min,
                    end_min=t_min + dur_min,
                    covered_slots=[],
                )
            genes[sid] = g
    return genes


def validate_timetable_assignments(
    session_assignments: Any,
    sessions: List[ScheduleSession],
    rooms: List[Any],
    time_config: TimeSlotConfig,
    instructors: Optional[List[Dict[str, Any]]] = None,
    unavailable_instructor_slots: Optional[Any] = None,
    unavailable_room_slots: Optional[Any] = None,
    entry_metadata: Optional[Dict[str, Dict[str, Any]]] = None,
    constraints_config: Optional[Dict[str, Any]] = None,
) -> ValidationReport:
    violations: List[ConstraintViolation] = []
    norm_rooms = normalize_rooms_input(rooms)
    room_map = {r["id"]: r for r in norm_rooms if r.get("id")}
    inst_by_id = {str(i["id"]): i for i in (instructors or []) if i.get("id")}
    c_cfg = constraints_config or {}
    enforce_unavail = bool(c_cfg.get("respect_instructor_unavailability", True))
    enforce_same_day_dup = bool(c_cfg.get("prevent_same_day_duplicate_course", True))
    enforce_friday_policy = bool(c_cfg.get("enforce_friday_policy", True))

    unavail_inst = normalize_unavailable_slots_map(unavailable_instructor_slots, instructors) if enforce_unavail else {}
    unavail_room = _coerce_slot_dict(unavailable_room_slots)
    unavail_cohort = _coerce_slot_dict(c_cfg.get("unavailable_cohort_slots"))

    genes = _to_session_genes(session_assignments, sessions, time_config)

    # Track interval overlaps cleanly
    staff_intervals: Dict[Tuple[str, str], List[Tuple[int, int, str, bool]]] = defaultdict(list)
    staff_weekly_mins: Dict[str, int] = defaultdict(int)
    staff_weekly_sids: Dict[str, List[str]] = defaultdict(list)
    group_day_lectures: Dict[Tuple[str, str], List[str]] = defaultdict(list)
    room_intervals: Dict[Tuple[str, str], List[Tuple[int, int, str]]] = defaultdict(list)
    group_intervals: Dict[Tuple[str, str], List[Tuple[int, int, str]]] = defaultdict(list)
    lecture_section_days: Dict[Tuple[str, str], str] = {}

    scheduled_lecture_mins: Dict[Tuple[str, str], int] = defaultdict(int)
    scheduled_lab_mins: Dict[Tuple[str, str], int] = defaultdict(int)

    for sess in sessions:
        gene = genes.get(sess.session_id)
        if not gene:
            violations.append(
                ConstraintViolation(
                    violation_type="unassigned_session",
                    severity="hard",
                    session_ids=[sess.session_id],
                    message=f"Session {sess.course_code} ({sess.batch_code} Sec {sess.section_code}) is unassigned.",
                )
            )
            continue

        if sess.is_lab and not sess.lab_engineer_id and not sess.instructor_id:
            violations.append(
                ConstraintViolation(
                    violation_type="missing_lab_engineer",
                    severity="hard",
                    session_ids=[sess.session_id],
                    message=f"Lab session {sess.course_code} ({sess.batch_code}) has no assigned Lab Engineer.",
                )
            )
        elif not sess.is_lab and not sess.instructor_id:
            violations.append(
                ConstraintViolation(
                    violation_type="missing_instructor",
                    severity="hard",
                    session_ids=[sess.session_id],
                    message=f"Lecture session {sess.course_code} ({sess.batch_code}) has no assigned Instructor.",
                )
            )

        if gene.day not in time_config.working_days:
            violations.append(
                ConstraintViolation(
                    violation_type="invalid_operating_day",
                    severity="hard",
                    session_ids=[sess.session_id],
                    message=f"Session {sess.course_code} scheduled on non-working day {gene.day}.",
                )
            )
        elif enforce_friday_policy and gene.day == "Fri" and not sess.friday_eligible:
            violations.append(
                ConstraintViolation(
                    violation_type="friday_policy_violation",
                    severity="hard",
                    session_ids=[sess.session_id],
                    message=f"Session {sess.course_code} ({sess.batch_code}) placed on Friday despite Friday restriction/disablement.",
                )
            )

        win = (
            time_config.compute_session_window(gene.day, gene.slot_index, sess.duration_minutes, sess.is_lab)
            if gene.slot_index >= 0
            else None
        )
        if win is None:
            violations.append(
                ConstraintViolation(
                    violation_type="outside_operating_hours_or_break",
                    severity="hard",
                    session_ids=[sess.session_id],
                    message=(
                        f"Session {sess.course_code} on {gene.day} ({format_minutes_24h(gene.start_min)}–"
                        f"{format_minutes_24h(gene.end_min)}) falls outside operating hours or crosses an official break."
                    ),
                )
            )

        # Persisted entry metadata checks (instructor / lab engineer / component integrity)
        if entry_metadata and sess.session_id in entry_metadata:
            meta = entry_metadata[sess.session_id] or {}
            e_inst = str(meta.get("instructor_id") or "").strip()
            e_eng = str(meta.get("lab_engineer_id") or "").strip()
            e_comp = str(meta.get("component_type") or "").strip().lower()
            e_dur = meta.get("duration_minutes")
            if e_comp and ((sess.is_lab and e_comp != "lab") or (not sess.is_lab and e_comp == "lab")):
                violations.append(
                    ConstraintViolation(
                        violation_type="component_type_mismatch",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=(
                            f"Entry component '{e_comp}' mismatches required "
                            f"{'lab' if sess.is_lab else ('extended_lecture' if sess.is_extended_lecture else 'lecture')} "
                            f"session for {sess.course_code}."
                        ),
                    )
                )
            if sess.instructor_id and e_inst and e_inst != sess.instructor_id:
                violations.append(
                    ConstraintViolation(
                        violation_type="staff_metadata_mismatch",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=f"Scheduled instructor {e_inst} contradicts assigned instructor {sess.instructor_id} for {sess.course_code}.",
                    )
                )
            if sess.is_lab and sess.lab_engineer_id and e_eng and e_eng != sess.lab_engineer_id:
                violations.append(
                    ConstraintViolation(
                        violation_type="staff_metadata_mismatch",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=f"Scheduled lab engineer {e_eng} contradicts assigned lab engineer {sess.lab_engineer_id} for {sess.course_code}.",
                    )
                )
            if e_dur is not None and int(e_dur) < sess.duration_minutes:
                violations.append(
                    ConstraintViolation(
                        violation_type="invalid_session_duration",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=f"Scheduled duration {e_dur}m is shorter than required {sess.duration_minutes}m for {sess.course_code}.",
                    )
                )

        # Room checks
        room = room_map.get(gene.room_id)
        if not room or not room.get("is_available", True):
            violations.append(
                ConstraintViolation(
                    violation_type="invalid_or_unavailable_room",
                    severity="hard",
                    session_ids=[sess.session_id],
                    message=f"Room {gene.room_id} is unavailable or does not exist.",
                )
            )
        else:
            r_type = str(room.get("type") or room.get("room_type") or "lecture").lower()
            is_lab_room = "lab" in r_type
            if sess.is_lab and not is_lab_room:
                violations.append(
                    ConstraintViolation(
                        violation_type="room_type_mismatch",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=f"Lab session {sess.course_code} assigned to non-laboratory room {room.get('code', gene.room_id)}.",
                    )
                )
            elif not sess.is_lab and is_lab_room:
                violations.append(
                    ConstraintViolation(
                        violation_type="room_type_mismatch",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=f"Theory session {sess.course_code} assigned to laboratory room {room.get('code', gene.room_id)}.",
                    )
                )

            cap = int(room.get("capacity") or 50)
            if sess.expected_students > cap:
                violations.append(
                    ConstraintViolation(
                        violation_type="capacity_exceeded",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=(
                            f"Room {room.get('code', gene.room_id)} capacity ({cap}) is smaller than "
                            f"{sess.course_code} enrollment ({sess.expected_students})."
                        ),
                    )
                )
            if sess.is_lab and sess.assigned_lab_id and gene.room_id != sess.assigned_lab_id:
                violations.append(
                    ConstraintViolation(
                        violation_type="assigned_lab_mismatch",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=(
                            f"Lab session {sess.course_code} ({sess.batch_code}) must use administrator-assigned "
                            f"laboratory {sess.assigned_lab_id}, got {room.get('code', gene.room_id)}."
                        ),
                    )
                )
            if sess.required_equipment:
                room_eq = {str(e).lower() for e in (room.get("equipment") or [])}
                req_eq = {str(e).lower() for e in sess.required_equipment if e}
                if not req_eq.issubset(room_eq):
                    violations.append(
                        ConstraintViolation(
                            violation_type="missing_required_equipment",
                            severity="hard",
                            session_ids=[sess.session_id],
                            message=f"Room {room.get('code', gene.room_id)} lacks required equipment for {sess.course_code}.",
                        )
                    )

        # Same course section multiple lecture/extended-lecture meetings on the same day (when distinct eligible days permit)
        if enforce_same_day_dup and not sess.is_lab and (sess.duration_minutes < 95 or getattr(sess, "is_extended_lecture", False)):
            eligible_days = len([d for d in time_config.working_days if not (d == "Fri" and not sess.friday_eligible)])
            if sess.meetings_total <= max(1, eligible_days):
                base_sec = normalize_base_section_code(sess.section_code)
                sec_day_key = (f"{sess.batch_id}::{sess.course_id}::{base_sec}", gene.day)
                if sec_day_key in lecture_section_days and lecture_section_days[sec_day_key] != sess.session_id:
                    violations.append(
                        ConstraintViolation(
                            violation_type="same_day_duplicate_course_meeting",
                            severity="hard",
                            session_ids=[lecture_section_days[sec_day_key], sess.session_id],
                            message=f"Course {sess.course_code} (Sec {base_sec}) scheduled multiple lecture sessions on {gene.day}.",
                        )
                    )
                else:
                    lecture_section_days[sec_day_key] = sess.session_id

        # Track scheduled minutes for credit fulfillment reporting
        if sess.is_lab:
            scheduled_lab_mins[(sess.batch_id, sess.course_id)] += max(0, gene.end_min - gene.start_min)
        else:
            scheduled_lecture_mins[(sess.batch_id, sess.course_id)] += max(0, gene.end_min - gene.start_min)

        # Staff unavailability & overlap checks (both Lecture Instructor and Lab Engineer)
        occupied_slots = gene.get_occupied_slot_indices()
        for staff_id in sess.staff_ids:
            staff_weekly_mins[staff_id] += max(0, gene.end_min - gene.start_min)
            staff_weekly_sids[staff_id].append(sess.session_id)
            blocked_tokens = unavail_inst.get(staff_id, [])
            if is_slot_blocked(blocked_tokens, gene.day, gene.start_min, gene.end_min, occupied_slots):
                violations.append(
                    ConstraintViolation(
                        violation_type="instructor_unavailable_slot",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=f"Staff {staff_id} is unavailable on {gene.day} ({format_minutes_24h(gene.start_min)}).",
                    )
                )

            for ex_s, ex_e, other_sid, _ in staff_intervals[(staff_id, gene.day)]:
                if other_sid != sess.session_id and gene.start_min < ex_e and ex_s < gene.end_min:
                    is_le = sess.lab_engineer_id == staff_id and sess.is_lab
                    violations.append(
                        ConstraintViolation(
                            violation_type="lab_engineer_conflict" if is_le else "instructor_conflict",
                            severity="hard",
                            session_ids=[other_sid, sess.session_id],
                            message=(
                                f"{'Lab Engineer' if is_le else 'Instructor'} {staff_id} double-booked on {gene.day} "
                                f"at {format_minutes_24h(gene.start_min)}–{format_minutes_24h(gene.end_min)}."
                            ),
                        )
                    )
            staff_intervals[(staff_id, gene.day)].append((gene.start_min, gene.end_min, sess.session_id, sess.is_lab))

        # Room unavailability & overlap checks
        if is_slot_blocked(unavail_room.get(gene.room_id, []), gene.day, gene.start_min, gene.end_min, occupied_slots):
            violations.append(
                ConstraintViolation(
                    violation_type="room_unavailable_slot",
                    severity="hard",
                    session_ids=[sess.session_id],
                    message=f"Room {gene.room_id} is unavailable on {gene.day} ({format_minutes_24h(gene.start_min)}).",
                )
            )

        for ex_s, ex_e, other_sid in room_intervals[(gene.room_id, gene.day)]:
            if other_sid != sess.session_id and gene.start_min < ex_e and ex_s < gene.end_min:
                violations.append(
                    ConstraintViolation(
                        violation_type="room_conflict",
                        severity="hard",
                        session_ids=[other_sid, sess.session_id],
                        message=(
                            f"Room {gene.room_id} double-booked on {gene.day} at "
                            f"{format_minutes_24h(gene.start_min)}–{format_minutes_24h(gene.end_min)}."
                        ),
                    )
                )
        room_intervals[(gene.room_id, gene.day)].append((gene.start_min, gene.end_min, sess.session_id))

        # Student cohort & shared group overlap checks
        for grp_key in sess.student_group_keys:
            if not sess.is_lab:
                group_day_lectures[(grp_key, gene.day)].append(sess.session_id)
            if unavail_cohort and is_slot_blocked(unavail_cohort.get(grp_key, []), gene.day, gene.start_min, gene.end_min, occupied_slots):
                violations.append(
                    ConstraintViolation(
                        violation_type="student_group_conflict",
                        severity="hard",
                        session_ids=[sess.session_id],
                        message=(
                            f"Enrolled student/cohort {grp_key} has a published class conflict on {gene.day} at "
                            f"{format_minutes_24h(gene.start_min)}–{format_minutes_24h(gene.end_min)}."
                        ),
                    )
                )
            for ex_s, ex_e, other_sid in group_intervals[(grp_key, gene.day)]:
                if other_sid != sess.session_id and gene.start_min < ex_e and ex_s < gene.end_min:
                    violations.append(
                        ConstraintViolation(
                            violation_type="student_group_conflict",
                            severity="hard",
                            session_ids=[other_sid, sess.session_id],
                            message=(
                                f"Student cohort {grp_key} has overlapping classes on {gene.day} at "
                                f"{format_minutes_24h(gene.start_min)}–{format_minutes_24h(gene.end_min)}."
                            ),
                        )
                    )
            group_intervals[(grp_key, gene.day)].append((gene.start_min, gene.end_min, sess.session_id))

    # Optional hard scheduling_constraints workload/cap enforcement
    enforce_weekly_hrs = bool(c_cfg.get("enforce_instructor_max_weekly_hours", False))
    enforce_daily_cls = bool(c_cfg.get("enforce_instructor_max_daily_classes", False))
    enforce_consec_hrs = bool(c_cfg.get("enforce_instructor_max_consecutive_hours", False))
    enforce_stu_daily = bool(c_cfg.get("enforce_student_max_daily_lectures", False))
    default_max_stu_daily = int(c_cfg.get("max_daily_lectures") or 5)

    if enforce_weekly_hrs:
        for staff_id, total_m in staff_weekly_mins.items():
            inst = inst_by_id.get(staff_id) or {}
            cap_h = float(inst.get("max_weekly_hours") or inst.get("maxWeeklyHours") or 50)
            actual_h = total_m / 60.0
            if actual_h > cap_h + 1e-6:
                violations.append(
                    ConstraintViolation(
                        violation_type="instructor_weekly_hours_exceeded",
                        severity="hard",
                        session_ids=staff_weekly_sids[staff_id],
                        message=f"Staff {inst.get('name', staff_id)} scheduled {actual_h:.1f}h/week exceeding limit {cap_h:.1f}h.",
                    )
                )

    if enforce_daily_cls or enforce_consec_hrs:
        from .fitness import _subtract_intervals

        for (staff_id, day), ivals in staff_intervals.items():
            inst = inst_by_id.get(staff_id) or {}
            if enforce_daily_cls:
                max_d = int(inst.get("max_daily_classes") or inst.get("maxLecturesPerDay") or 4)
                if len(ivals) > max_d:
                    violations.append(
                        ConstraintViolation(
                            violation_type="instructor_daily_classes_exceeded",
                            severity="hard",
                            session_ids=[x[2] for x in ivals],
                            message=f"Staff {inst.get('name', staff_id)} has {len(ivals)} classes on {day}, exceeding daily cap ({max_d}).",
                        )
                    )
            if enforce_consec_hrs and len(ivals) > 1:
                max_ch = inst.get("max_consecutive_hours") or (float(c_cfg.get("max_continuous_minutes") or 240) / 60.0)
                max_cm = max(30, int(float(max_ch) * 60))
                sorted_iv = sorted(ivals, key=lambda x: (x[0], x[1]))
                day_breaks = list(time_config.get_day_breaks(day))
                trans_b = time_config.friday_short_break if day == "Fri" else time_config.short_break_minutes
                run_m = sorted_iv[0][1] - sorted_iv[0][0]
                run_sids = [sorted_iv[0][2]]
                prev_e = sorted_iv[0][1]
                for c_s, c_e, c_sid, _ in sorted_iv[1:]:
                    gap_nb = _subtract_intervals(prev_e, c_s, day_breaks)
                    had_brk = (c_s - prev_e) > (gap_nb + 10)
                    if c_s <= prev_e:
                        run_m += max(0, c_e - prev_e)
                        prev_e = max(prev_e, c_e)
                        run_sids.append(c_sid)
                    elif gap_nb <= trans_b + 5 and not had_brk:
                        run_m += (c_e - c_s)
                        prev_e = c_e
                        run_sids.append(c_sid)
                    else:
                        if run_m > max_cm:
                            violations.append(
                                ConstraintViolation(
                                    violation_type="instructor_consecutive_hours_exceeded",
                                    severity="hard",
                                    session_ids=list(run_sids),
                                    message=f"Staff {inst.get('name', staff_id)} exceeds {max_ch}h consecutive teaching on {day}.",
                                )
                            )
                        run_m = c_e - c_s
                        prev_e = c_e
                        run_sids = [c_sid]
                if run_m > max_cm:
                    violations.append(
                        ConstraintViolation(
                            violation_type="instructor_consecutive_hours_exceeded",
                            severity="hard",
                            session_ids=list(run_sids),
                            message=f"Staff {inst.get('name', staff_id)} exceeds {max_ch}h consecutive teaching on {day}.",
                        )
                    )

    if enforce_stu_daily:
        for (grp_key, day), sids in group_day_lectures.items():
            if len(sids) > default_max_stu_daily:
                violations.append(
                    ConstraintViolation(
                        violation_type="student_daily_lectures_exceeded",
                        severity="hard",
                        session_ids=list(sids),
                        message=f"Student cohort {grp_key} has {len(sids)} lectures on {day}, exceeding daily cap ({default_max_stu_daily}).",
                    )
                )

    required_lecture_mins: int = sum(s.duration_minutes for s in sessions if not s.is_lab)
    required_lab_mins: int = sum(s.duration_minutes for s in sessions if s.is_lab)
    total_scheduled_lecture_mins = sum(scheduled_lecture_mins.values())
    total_scheduled_lab_mins = sum(scheduled_lab_mins.values())

    return ValidationReport(
        is_valid=len(violations) == 0,
        hard_violation_count=len(violations),
        violations=violations,
        credit_summary={
            "totalSessions": len(sessions),
            "scheduledSessions": len(genes),
            "lectureBlocksScheduled": sum(1 for s in sessions if not s.is_lab and s.session_id in genes),
            "extendedLectureBlocksScheduled": sum(
                1 for s in sessions if getattr(s, "is_extended_lecture", False) and s.session_id in genes
            ),
            "labBlocksScheduled": sum(1 for s in sessions if s.is_lab and s.session_id in genes),
            "requiredLectureMinutes": required_lecture_mins,
            "scheduledLectureMinutes": total_scheduled_lecture_mins,
            "requiredExtendedLectureMinutes": sum(
                s.duration_minutes for s in sessions if getattr(s, "is_extended_lecture", False)
            ),
            "scheduledExtendedLectureMinutes": sum(
                max(0, genes[s.session_id].end_min - genes[s.session_id].start_min)
                for s in sessions
                if getattr(s, "is_extended_lecture", False) and s.session_id in genes
            ),
            "requiredLabMinutes": required_lab_mins,
            "scheduledLabMinutes": total_scheduled_lab_mins,
        },
    )
