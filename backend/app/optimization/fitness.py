"""Student-centric multi-objective timetable fitness, gap evaluator, and Rawlsian batch fairness."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple

from .chromosome import SessionGene, TimetableChromosome
from .constraints import ScheduleSession, TimeSlotConfig, parse_time_to_minutes


def _parse_slot_token(token: Any) -> Tuple[str, int]:
    """
    Parse unavailable slot token from either string ('Mon-09:00', 'Mon-0', 'Mon-9:00 AM')
    or dict ({'day': 'Mon', 'timeSlot': '9:00 – 9:50 AM'} or {'day': 'Mon', 'startTime': '09:00'}).
    Returns (day, start_minute_or_slot_index). Values >= 60 denote minutes from midnight;
    values 0..59 denote 0-based slot indices.
    """
    if isinstance(token, dict):
        day = str(token.get("day") or "").strip()[:3].capitalize()
        if not day:
            return ("", -1)
        raw_t = str(
            token.get("startTime")
            or token.get("start_time")
            or token.get("timeSlot")
            or token.get("time_slot")
            or ""
        ).strip()
        if not raw_t:
            return (day, -1)
        # Extract start time from ranges like '9:00 – 9:50 AM' or '9:00 AM - 9:50 AM'
        start_part = raw_t.replace("—", "–").replace("-", "–").split("–")[0].strip()
        if ":" in start_part:
            # Inherit AM/PM suffix from full string when start omits AM/PM (e.g. '2:00 – 2:50 PM')
            upper_full = raw_t.upper()
            upper_start = start_part.upper()
            if "AM" not in upper_start and "PM" not in upper_start:
                if "PM" in upper_full and "AM" not in upper_full:
                    start_part = f"{start_part} PM"
                elif "AM" in upper_full and "PM" not in upper_full:
                    start_part = f"{start_part} AM"
                elif "PM" in upper_full and "AM" in upper_full:
                    # e.g. '11:00 AM – 12:00 PM' -> AM already in upper_start or infer AM for <12
                    pass
            try:
                return (day, parse_time_to_minutes(start_part))
            except Exception:
                return (day, -1)
        try:
            return (day, int(start_part))
        except Exception:
            return (day, -1)

    tok_str = str(token or "").strip()
    if not tok_str or "-" not in tok_str:
        return ("", -1)
    day, rest = tok_str.split("-", 1)
    day = day.strip()[:3].capitalize()
    rest = rest.strip()
    if ":" in rest:
        try:
            return (day, parse_time_to_minutes(rest))
        except Exception:
            return (day, -1)
    try:
        return (day, int(rest))
    except Exception:
        return (day, -1)


def preparse_unavailable_map(
    raw_map: Optional[Dict[str, List[Any]]],
) -> Dict[str, Dict[str, Tuple[Tuple[int, ...], Set[int]]]]:
    """Pre-parse {resource_id: [tokens]} into {resource_id: {day: (minute_vals, slot_idx_set)}}."""
    parsed: Dict[str, Dict[str, Tuple[Tuple[int, ...], Set[int]]]] = {}
    for res_id, tokens in (raw_map or {}).items():
        if not tokens:
            continue
        by_day_mins: Dict[str, List[int]] = defaultdict(list)
        by_day_slots: Dict[str, Set[int]] = defaultdict(set)
        for tok in tokens:
            b_day, b_val = _parse_slot_token(tok)
            if not b_day or b_val < 0:
                continue
            if b_val >= 60:
                by_day_mins[b_day].append(b_val)
            else:
                by_day_slots[b_day].add(b_val)
        res_days: Dict[str, Tuple[Tuple[int, ...], Set[int]]] = {}
        for d in set(by_day_mins.keys()) | set(by_day_slots.keys()):
            res_days[d] = (tuple(by_day_mins.get(d, ())), by_day_slots.get(d, set()))
        if res_days:
            parsed[str(res_id)] = res_days
    return parsed


def is_parsed_slot_blocked(
    parsed_days: Optional[Dict[str, Tuple[Tuple[int, ...], Set[int]]]],
    day: str,
    start_min: int,
    end_min: int,
    covered_slots: List[int],
) -> bool:
    if not parsed_days:
        return False
    entry = parsed_days.get(day)
    if not entry:
        return False
    mins, s_idxs = entry
    for b_val in mins:
        if start_min <= b_val < end_min:
            return True
    if s_idxs:
        for sl in covered_slots:
            if sl in s_idxs:
                return True
    return False


def is_slot_blocked(
    tokens: List[Any],
    day: str,
    start_min: int,
    end_min: int,
    covered_slots: List[int],
) -> bool:
    """Return True if any unavailability token overlaps [start_min, end_min) or covered_slots on `day`."""
    for tok in tokens or []:
        b_day, b_val = _parse_slot_token(tok)
        if b_day != day or b_val < 0:
            continue
        if b_val >= 60:
            if start_min <= b_val < end_min:
                return True
        elif b_val in covered_slots:
            return True
    return False


def normalize_unavailable_slots_map(
    raw_map: Optional[Any] = None,
    instructors: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, List[Any]]:
    """Merge explicit unavailability map with per-instructor `unavailableSlots` / `unavailable_slots`."""
    merged: Dict[str, List[Any]] = defaultdict(list)
    coerced = _coerce_slot_dict(raw_map)
    for k, vals in coerced.items():
        merged[str(k)].extend(vals or [])
    for inst in instructors or []:
        iid = inst.get("id")
        if not iid:
            continue
        slots = inst.get("unavailable_slots")
        if slots is None:
            slots = inst.get("unavailableSlots")
        for tok in slots or []:
            if tok not in merged[str(iid)]:
                merged[str(iid)].append(tok)
    return dict(merged)


def _subtract_intervals(gap_start: int, gap_end: int, excluded: List[Tuple[int, int]]) -> int:
    """Compute unnecessary idle minutes in [gap_start, gap_end] minus official break intersections."""
    if gap_end <= gap_start:
        return 0
    total = gap_end - gap_start
    overlap_total = 0
    for ex_s, ex_e in excluded:
        o_s = max(gap_start, ex_s)
        o_e = min(gap_end, ex_e)
        if o_e > o_s:
            overlap_total += o_e - o_s
    return max(0, total - overlap_total)


def evaluate_student_gaps(
    sessions_by_group: Dict[str, List[Tuple[ScheduleSession, SessionGene]]],
    time_config: TimeSlotConfig,
    max_continuous_mins: int = 240,
) -> Dict[str, Any]:
    """
    Evaluate student idle gaps, daily compactness, continuous marathons, early/late classes, and attendance days.
    Excludes official midday/Jummah/custom breaks and normal transition short breaks from gap penalties.
    """
    per_batch: Dict[str, Dict[str, Any]] = {}
    total_idle_mins_all = 0
    total_gap_count_all = 0
    longest_gap_all = 0
    compactness_ratios: List[float] = []
    max_run_limit = max(60, int(max_continuous_mins or 240))

    for gid, pairs in sessions_by_group.items():
        if str(gid).startswith("stu::"):
            continue
        day_buckets: Dict[str, List[Tuple[int, int, ScheduleSession, SessionGene]]] = defaultdict(list)
        for sess, gene in pairs:
            if gene.end_min <= gene.start_min:
                gene.sync_timing(sess, time_config)
            day_buckets[gene.day].append((gene.start_min, gene.end_min, sess, gene))

        batch_idle = 0
        batch_gap_count = 0
        batch_longest_gap = 0
        batch_overlong_runs = 0
        batch_early_count = 0
        batch_late_count = 0
        batch_days_attended = len([d for d, items in day_buckets.items() if items])
        batch_day_spans: List[float] = []

        for day, items in day_buckets.items():
            items.sort(key=lambda x: (x[0], x[1]))
            if not items:
                continue

            official_breaks = list(time_config.get_day_breaks(day))
            trans_break = time_config.friday_short_break if day == "Fri" else time_config.short_break_minutes

            first_start = items[0][0]
            last_end = max(x[1] for x in items)
            total_class_mins = sum(max(1, x[1] - x[0]) for x in items)

            # Check early (< 08:30) and late (>= 16:45)
            for s_m, e_m, _, _ in items:
                if s_m < 8 * 60 + 30:
                    batch_early_count += 1
                if e_m >= 16 * 60 + 45:
                    batch_late_count += 1

            # Continuous uninterrupted class run tracking (handles overlaps & single-session marathons cleanly)
            prev_s, prev_e = items[0][0], items[0][1]
            run_mins = max(0, prev_e - prev_s)
            run_flagged = run_mins > max_run_limit
            if run_flagged:
                batch_overlong_runs += 1
            day_idle = 0

            for curr_s, curr_e, _, _ in items[1:]:
                if curr_s <= prev_e:
                    run_mins += max(0, curr_e - prev_e)
                    prev_e = max(prev_e, curr_e)
                    if run_mins > max_run_limit and not run_flagged:
                        batch_overlong_runs += 1
                        run_flagged = True
                    continue

                # Allow normal inter-class transition + official midday/Jummah/custom break
                non_break_gap = _subtract_intervals(prev_e, curr_s, official_breaks)
                unnecessary_idle = max(0, non_break_gap - trans_break)
                had_official_break = (curr_s - prev_e) > (non_break_gap + 10)

                if unnecessary_idle > 5:
                    day_idle += unnecessary_idle
                    batch_gap_count += 1
                    batch_longest_gap = max(batch_longest_gap, unnecessary_idle)
                    run_mins = max(0, curr_e - curr_s)
                    run_flagged = run_mins > max_run_limit
                    if run_flagged:
                        batch_overlong_runs += 1
                elif had_official_break:
                    run_mins = max(0, curr_e - curr_s)
                    run_flagged = run_mins > max_run_limit
                    if run_flagged:
                        batch_overlong_runs += 1
                else:
                    run_mins += max(0, curr_e - curr_s)
                    if run_mins > max_run_limit and not run_flagged:
                        batch_overlong_runs += 1
                        run_flagged = True

                prev_s, prev_e = curr_s, curr_e

            batch_idle += day_idle
            span_without_official = _subtract_intervals(first_start, last_end, official_breaks)
            expected_breaks = max(0, len(items) - 1) * trans_break
            effective_span = max(total_class_mins, span_without_official - expected_breaks)
            compactness = min(1.0, total_class_mins / max(1.0, float(effective_span)))
            batch_day_spans.append(compactness)
            compactness_ratios.append(compactness)

        total_idle_mins_all += batch_idle
        total_gap_count_all += batch_gap_count
        longest_gap_all = max(longest_gap_all, batch_longest_gap)
        mean_compactness = sum(batch_day_spans) / max(1, len(batch_day_spans))

        per_batch[gid] = {
            "totalIdleMinutes": batch_idle,
            "gapCount": batch_gap_count,
            "longestGapMinutes": batch_longest_gap,
            "attendedDays": batch_days_attended,
            "overlongRuns": batch_overlong_runs,
            "earlyCount": batch_early_count,
            "lateCount": batch_late_count,
            "compactness": round(mean_compactness * 100.0, 2),
        }

    avg_compactness = (sum(compactness_ratios) / max(1, len(compactness_ratios))) * 100.0 if compactness_ratios else (100.0 if not sessions_by_group else 0.0)
    avg_idle_per_batch = total_idle_mins_all / max(1, len(per_batch))

    return {
        "perBatch": per_batch,
        "totalIdleMinutes": total_idle_mins_all,
        "avgIdleMinutesPerBatch": round(avg_idle_per_batch, 2),
        "totalGapCount": total_gap_count_all,
        "longestGapMinutes": longest_gap_all,
        "avgCompactness": round(avg_compactness, 2),
    }


def evaluate_timetable_fitness(
    chromosome: TimetableChromosome,
    sessions: List[ScheduleSession],
    rooms: List[Dict[str, Any]],
    instructors: List[Dict[str, Any]],
    time_config: TimeSlotConfig,
    weights: Optional[Dict[str, float]] = None,
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    instructor_preferences: Optional[List[Dict[str, Any]]] = None,
    unavailable_instructor_slots: Optional[Dict[str, List[str]]] = None,
    unavailable_room_slots: Optional[Dict[str, List[str]]] = None,
    constraints_config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Evaluate all hard constraints + rich student-centric compactness/gap/fairness objectives.
    Never awards high score to schedules with gaps, unplaced classes, worst-batch hardship, or hard violations.
    """
    w = weights or {}
    w_student_gap = float(w.get("student_gap_minimization", 0.35))
    w_student_fair = float(w.get("student_fairness", 0.25))
    w_inst_load = float(w.get("instructor_balance", 0.20))
    w_room_util = float(w.get("room_utilization", 0.15))
    w_pref = float(w.get("preferences", 0.15))
    c_cfg = constraints_config or {}
    max_continuous_mins = int(c_cfg.get("max_continuous_minutes") or 240)
    enforce_unavail = bool(c_cfg.get("respect_instructor_unavailability", True))
    enforce_same_day_dup = bool(c_cfg.get("prevent_same_day_duplicate_course", True))
    enforce_friday_policy = bool(c_cfg.get("enforce_friday_policy", True))

    room_by_id = {r["id"]: r for r in rooms if r.get("id")}
    unavail_inst = normalize_unavailable_slots_map(unavailable_instructor_slots, instructors)
    unavail_room = _coerce_slot_dict(unavailable_room_slots)
    parsed_unavail_inst = preparse_unavailable_map(unavail_inst) if enforce_unavail else {}
    parsed_unavail_room = preparse_unavailable_map(unavail_room)
    parsed_unavail_cohort = preparse_unavailable_map(_coerce_slot_dict(c_cfg.get("unavailable_cohort_slots")))

    hard_violations = 0
    violation_reasons: List[str] = []

    expected_sessions_by_group: Dict[str, int] = defaultdict(int)
    placed_sessions_by_group: Dict[str, int] = defaultdict(int)
    expected_sessions_by_inst: Dict[str, int] = defaultdict(int)
    placed_sessions_by_inst: Dict[str, int] = defaultdict(int)
    for s in sessions:
        for gk in s.student_group_keys:
            if not str(gk).startswith("stu::"):
                expected_sessions_by_group[gk] += 1
        for sid in s.staff_ids:
            expected_sessions_by_inst[sid] += 1

    unplaced_count = sum(1 for s in sessions if s.session_id not in chromosome.genes)
    hard_violations += unplaced_count
    if unplaced_count > 0:
        violation_reasons.append(f"{unplaced_count} required session(s) could not be placed.")

    # Collision registries using day-bucketed intervals (5x faster than full-week scans)
    placed_pairs: List[Tuple[ScheduleSession, SessionGene]] = []
    staff_schedule: Dict[str, List[Tuple[ScheduleSession, SessionGene]]] = defaultdict(list)
    group_schedule: Dict[str, List[Tuple[ScheduleSession, SessionGene]]] = defaultdict(list)
    staff_day_genes: Dict[Tuple[str, str], List[SessionGene]] = defaultdict(list)
    room_day_genes: Dict[Tuple[str, str], List[SessionGene]] = defaultdict(list)
    group_day_genes: Dict[Tuple[str, str], List[SessionGene]] = defaultdict(list)
    course_day_counts: Dict[Tuple[str, str, str], int] = defaultdict(int)
    lecture_section_days: Dict[Tuple[str, str], str] = {}
    non_fri_days_cnt = sum(1 for d in time_config.working_days if d != "Fri")
    all_days_cnt = len(time_config.working_days)

    for sess in sessions:
        gene = chromosome.genes.get(sess.session_id)
        if not gene:
            continue
        gene.sync_timing(sess, time_config)
        placed_pairs.append((sess, gene))
        for gk in sess.student_group_keys:
            if not str(gk).startswith("stu::"):
                placed_sessions_by_group[gk] += 1
        for sid in sess.staff_ids:
            placed_sessions_by_inst[sid] += 1

        # 1. Working day + Friday policy check
        if gene.day not in time_config.working_days:
            hard_violations += 1
            violation_reasons.append(f"{sess.course_code} placed on non-working day {gene.day}.")
        elif enforce_friday_policy and gene.day == "Fri" and not sess.friday_eligible:
            hard_violations += 1
            violation_reasons.append(
                f"{sess.course_code} ({sess.batch_code}) placed on Friday despite Friday restriction/disablement."
            )

        # 2. Break / operating hours check
        if time_config.compute_session_window(gene.day, gene.slot_index, sess.duration_minutes, sess.is_lab) is None:
            hard_violations += 1
            violation_reasons.append(
                f"{sess.course_code} ({gene.day} slot {gene.slot_index}) overlaps an official break or closing time."
            )

        # 3. Room check (type, availability, capacity, equipment)
        room = room_by_id.get(gene.room_id)
        if not room:
            hard_violations += 1
            violation_reasons.append(f"{sess.course_code} references unknown room {gene.room_id}.")
        else:
            if not room.get("is_available", room.get("isAvailable", True)):
                hard_violations += 1
            r_type = str(room.get("type") or room.get("room_type") or "lecture").lower()
            is_lab_room = "lab" in r_type
            if sess.is_lab and not is_lab_room:
                hard_violations += 1
                violation_reasons.append(f"Lab {sess.course_code} placed in non-lab room {room.get('code', gene.room_id)}.")
            elif not sess.is_lab and is_lab_room:
                hard_violations += 1
                violation_reasons.append(f"Theory {sess.course_code} placed in lab room {room.get('code', gene.room_id)}.")
            cap = int(room.get("capacity") or 50)
            if sess.expected_students > cap:
                hard_violations += 1
                violation_reasons.append(
                    f"{sess.course_code} ({sess.expected_students} students) exceeds room capacity ({cap})."
                )
            if sess.is_lab and sess.assigned_lab_id and gene.room_id != sess.assigned_lab_id:
                hard_violations += 1
                violation_reasons.append(
                    f"Lab {sess.course_code} ({sess.batch_code}) must use pinned lab {sess.assigned_lab_id}."
                )
            if sess.required_equipment:
                room_eq = {str(e).lower() for e in (room.get("equipment") or [])}
                req_eq = {str(e).lower() for e in sess.required_equipment if e}
                if not req_eq.issubset(room_eq):
                    hard_violations += 1
                    violation_reasons.append(f"{sess.course_code} missing required equipment in {room.get('code', gene.room_id)}.")

        # 4. Instructor / Lab engineer availability check
        occupied = gene.get_occupied_slot_indices()
        if parsed_unavail_inst:
            for staff_id in sess.staff_ids:
                if is_parsed_slot_blocked(parsed_unavail_inst.get(staff_id), gene.day, gene.start_min, gene.end_min, occupied):
                    hard_violations += 1
                    violation_reasons.append(f"Staff {staff_id} unavailable on {gene.day} ({gene.start_min}).")

        # 5. Room unavailable slots check
        if parsed_unavail_room and is_parsed_slot_blocked(parsed_unavail_room.get(gene.room_id), gene.day, gene.start_min, gene.end_min, occupied):
            hard_violations += 1
            violation_reasons.append(f"Room {gene.room_id} unavailable on {gene.day}.")

        # 5b. Cross-scope student/cohort unavailable slots check
        if parsed_unavail_cohort:
            for grp_key in sess.student_group_keys:
                if is_parsed_slot_blocked(parsed_unavail_cohort.get(grp_key), gene.day, gene.start_min, gene.end_min, occupied):
                    hard_violations += 1
                    violation_reasons.append(f"Enrolled student/cohort {grp_key} has a published class conflict on {gene.day}.")
                    break

        # 6. Same-course single-period lectures on the same day (hard when enough distinct eligible days exist)
        if enforce_same_day_dup and not sess.is_lab and (sess.duration_minutes < 95 or getattr(sess, "is_extended_lecture", False)):
            eligible_days = all_days_cnt if sess.friday_eligible else non_fri_days_cnt
            if sess.meetings_total <= max(1, eligible_days):
                sec_day_key = (f"{sess.batch_id}::{sess.course_id}::{sess.base_section_code}", gene.day)
                if sec_day_key in lecture_section_days and lecture_section_days[sec_day_key] != sess.session_id:
                    hard_violations += 1
                    violation_reasons.append(
                        f"{sess.course_code} (Sec {sess.section_code}) scheduled multiple lecture meetings on {gene.day}."
                    )
                else:
                    lecture_section_days[sec_day_key] = sess.session_id

        # 7. Exact interval collisions (day-bucketed): Instructor(s), Lab Engineer, Room, Student Group(s)
        g_start = gene.start_min
        g_end = gene.end_min
        g_day = gene.day
        for staff_id in sess.staff_ids:
            sd_list = staff_day_genes[(staff_id, g_day)]
            for other_gene in sd_list:
                if g_start < other_gene.end_min and other_gene.start_min < g_end:
                    hard_violations += 1
            sd_list.append(gene)
            staff_schedule[staff_id].append((sess, gene))

        rd_list = room_day_genes[(gene.room_id, g_day)]
        for other_gene in rd_list:
            if g_start < other_gene.end_min and other_gene.start_min < g_end:
                hard_violations += 1
        rd_list.append(gene)

        for grp_key in sess.student_group_keys:
            gd_list = group_day_genes[(grp_key, g_day)]
            for other_gene in gd_list:
                if g_start < other_gene.end_min and other_gene.start_min < g_end:
                    hard_violations += 1
            gd_list.append(gene)
            if not str(grp_key).startswith("stu::"):
                group_schedule[grp_key].append((sess, gene))
                course_day_counts[(grp_key, sess.course_id, g_day)] += 1

    # --- Student-Centric Gap, Compactness & Workload Evaluation ---
    gap_report = evaluate_student_gaps(
        group_schedule,
        time_config,
        max_continuous_mins=max_continuous_mins,
    )
    per_batch_gaps = gap_report["perBatch"]

    # Index student preferences by batch
    prefs_by_batch: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    global_student_prefs: List[Dict[str, Any]] = []
    for sp in student_preferences or []:
        b_id = str(sp.get("batch_id") or sp.get("batchId") or "")
        if b_id:
            prefs_by_batch[b_id].append(sp)
        else:
            global_student_prefs.append(sp)

    batch_scores: Dict[str, float] = {}
    same_course_bunching = sum(max(0, cnt - 1) for cnt in course_day_counts.values() if cnt > 1)
    soft_penalty_breakdown: Dict[str, float] = {
        "idleGaps": 0.0,
        "overlongRuns": 0.0,
        "earlyLateSlots": 0.0,
        "sameCourseBunching": round(same_course_bunching * 2.5, 2),
        "studentPreferenceMismatch": 0.0,
        "instructorPreferenceMismatch": 0.0,
        "instructorOverload": 0.0,
        "unplacedPenalty": round(unplaced_count * 18.0, 2),
        "fairnessSpread": 0.0,
    }

    for gid, gstats in per_batch_gaps.items():
        b_score = 100.0
        gap_pen = min(45.0, gstats["totalIdleMinutes"] * 0.22) + min(20.0, gstats["gapCount"] * 4.5)
        if gstats["longestGapMinutes"] > 90:
            gap_pen += min(18.0, (gstats["longestGapMinutes"] - 90) * 0.12)
        run_pen = gstats["overlongRuns"] * 7.0
        el_pen = gstats["earlyCount"] * 2.5 + gstats["lateCount"] * 3.0
        comp_pen = max(0.0, (100.0 - gstats["compactness"]) * 0.25)

        b_score -= (gap_pen + run_pen + el_pen + comp_pen)
        soft_penalty_breakdown["idleGaps"] += gap_pen + comp_pen
        soft_penalty_breakdown["overlongRuns"] += run_pen
        soft_penalty_breakdown["earlyLateSlots"] += el_pen

        # Student submitted & voted preferences (neutral unless explicitly set)
        batch_prefs = prefs_by_batch.get(gid) or global_student_prefs
        if batch_prefs:
            batch_items = group_schedule[gid]
            day_lecture_counts: Dict[str, int] = defaultdict(int)
            for sess_obj, g in batch_items:
                if not sess_obj.is_lab:
                    day_lecture_counts[g.day] += 1
            pref_pen = 0.0
            for sp in batch_prefs:
                raw_strength = sp.get("preferenceStrength", sp.get("preference_strength"))
                base_mult = 1.0 if raw_strength is None else max(0.0, float(raw_strength) / 0.65)
                source_tag = str(sp.get("source") or "")
                manual_mult = 1.0 if source_tag in ("student_preferences", "manual+voting_poll") else base_mult
                if base_mult <= 0.0 and manual_mult <= 0.0:
                    continue
                cat_strengths = sp.get("categoryStrengths") or {}

                def _cat_mult(cat_key: str) -> float:
                    if cat_key in cat_strengths:
                        return max(0.0, float(cat_strengths[cat_key]) / 0.65)
                    return manual_mult

                pref_win = str(sp.get("preferred_time_window") or sp.get("preferredTimeWindow") or "").strip().lower()
                avoid_early = sp.get("avoid_early_8am") if "avoid_early_8am" in sp else sp.get("avoidEarly8am", sp.get("avoidEarlyMorning"))
                avoid_late = sp.get("avoid_late_after_4pm") if "avoid_late_after_4pm" in sp else sp.get("avoidLateAfter4pm", sp.get("avoidLateAfternoon"))
                raw_gap = sp.get("max_acceptable_gap_minutes") if sp.get("max_acceptable_gap_minutes") is not None else sp.get("maxAcceptableGapMinutes")
                max_gap_pref = int(raw_gap) if raw_gap is not None else None
                raw_daily = sp.get("max_daily_lectures") if sp.get("max_daily_lectures") is not None else sp.get("maxDailyLectures")
                max_daily_pref = int(raw_daily) if raw_daily is not None else None
                raw_free = str(sp.get("preferred_free_day") or sp.get("preferredFreeDay") or "").strip()
                pref_free_day = raw_free[:3].capitalize() if raw_free else ""
                pref_lab_win = str(sp.get("preferred_lab_window") or sp.get("preferredLabWindow") or "").strip().lower()
                pref_break = str(sp.get("break_schedule_preference") or sp.get("breakSchedulePreference") or "").strip().lower()
                pref_compact_mode = str(sp.get("daily_compactness_mode") or "").strip().lower()
                pref_workload_mode = str(sp.get("workload_distribution_mode") or "").strip().lower()
                prefer_compact = sp.get("prefer_compact_schedule") if "prefer_compact_schedule" in sp else sp.get("preferCompactSchedule")
                pref_days_raw = sp.get("preferred_days") or sp.get("preferredDays") or []
                pref_days_set = {str(d).strip()[:3].capitalize() for d in pref_days_raw if str(d).strip()}

                win_m = _cat_mult("preferred_lecture_timing")
                free_m = _cat_mult("preferred_free_day")
                lab_m = _cat_mult("lab_timing_preferences")
                comp_m = _cat_mult("daily_compactness")
                work_m = _cat_mult("workload_distribution")
                brk_m = _cat_mult("break_schedule_preference")

                if max_gap_pref is not None and gstats["longestGapMinutes"] > max_gap_pref:
                    pref_pen += 4.0 * max(brk_m, comp_m)
                if pref_compact_mode == "compact" and gstats["compactness"] < 92.0:
                    pref_pen += (92.0 - gstats["compactness"]) * 0.25 * comp_m
                elif pref_compact_mode == "spread" and gstats["compactness"] > 96.0:
                    pref_pen += (gstats["compactness"] - 85.0) * 0.15 * comp_m
                if (pref_break == "compact" or prefer_compact is True) and gstats["compactness"] < 92.0:
                    pref_pen += (92.0 - gstats["compactness"]) * 0.22 * brk_m
                elif pref_break == "balanced" and gstats["overlongRuns"] > 0:
                    pref_pen += gstats["overlongRuns"] * 3.0 * brk_m
                if pref_free_day and any(g.day == pref_free_day for _, g in batch_items):
                    pref_pen += 4.5 * free_m
                if max_daily_pref is not None:
                    cap_d = max(1, max_daily_pref)
                    w_scale = work_m if "workload_distribution" in cat_strengths else manual_mult
                    for d_cnt in day_lecture_counts.values():
                        if d_cnt > cap_d:
                            pref_pen += (d_cnt - cap_d) * 2.5 * w_scale
                if pref_workload_mode == "concentrated" and day_lecture_counts:
                    spread_days = sum(1 for c in day_lecture_counts.values() if c == 1)
                    if spread_days > 1:
                        pref_pen += spread_days * 1.8 * work_m
                for sess_obj, g in batch_items:
                    if pref_days_set and g.day not in pref_days_set:
                        pref_pen += 1.5 * win_m
                    if avoid_early is True and g.start_min < 9 * 60:
                        pref_pen += 1.5 * win_m
                    if avoid_late is True and g.end_min > 16 * 60 + 15:
                        pref_pen += 1.5 * win_m
                    if sess_obj.is_lab and pref_lab_win:
                        if pref_lab_win == "morning" and g.start_min >= 12 * 60:
                            pref_pen += 2.2 * lab_m
                        elif pref_lab_win == "afternoon" and g.start_min < 12 * 60:
                            pref_pen += 2.2 * lab_m
                        elif pref_lab_win == "continuous_block" and sess_obj.is_split_lab:
                            pref_pen += 2.5 * lab_m
                    elif not sess_obj.is_lab and pref_win:
                        if pref_win == "morning" and g.start_min >= 12 * 60 + 30:
                            pref_pen += 1.4 * win_m
                        elif pref_win == "midday" and (g.start_min < 11 * 60 or g.start_min >= 14 * 60 + 30):
                            pref_pen += 1.4 * win_m
                        elif pref_win == "afternoon" and g.start_min < 12 * 60:
                            pref_pen += 1.4 * win_m
            norm_pref_pen = min(22.0, pref_pen / max(1, len(batch_prefs)))
            b_score -= norm_pref_pen
            soft_penalty_breakdown["studentPreferenceMismatch"] += norm_pref_pen

        # Reward keeping attendance days compact when weekly load is small
        weekly_session_count = len(group_schedule[gid])
        if weekly_session_count <= 8 and gstats["attendedDays"] <= 3:
            b_score += 2.0
        elif weekly_session_count <= 4 and gstats["attendedDays"] > 2:
            b_score -= (gstats["attendedDays"] - 2) * 3.0

        # Penalize batches that had expected sessions unplaced
        exp_cnt = expected_sessions_by_group.get(gid, 0)
        pl_cnt = placed_sessions_by_group.get(gid, 0)
        clamped = max(0.0, min(100.0, b_score))
        if exp_cnt > 0 and pl_cnt < exp_cnt:
            clamped *= pl_cnt / exp_cnt
        batch_scores[gid] = round(clamped, 2)

    # Ensure groups whose sessions were 100% unplaced are accounted for honestly at 0.0 (never dropped!)
    for gid, exp_cnt in expected_sessions_by_group.items():
        if exp_cnt > 0 and gid not in batch_scores:
            batch_scores[gid] = 0.0

    if batch_scores:
        sorted_scores = sorted(batch_scores.values())
        avg_student_sat = sum(sorted_scores) / len(sorted_scores)
        least_satisfied_batch = sorted_scores[0]
        bottom_pair_mean = sum(sorted_scores[: min(2, len(sorted_scores))]) / min(2, len(sorted_scores))
        score_spread = sorted_scores[-1] - sorted_scores[0]
        idle_values = [v["totalIdleMinutes"] for v in per_batch_gaps.values()]
        fairness_spread = (max(idle_values) - min(idle_values)) if idle_values else 0
        fairness_penalty = fairness_spread * 0.05 + score_spread * 0.10
        soft_penalty_breakdown["fairnessSpread"] = round(fairness_penalty, 2)
        fairness_score = max(
            0.0,
            min(
                100.0,
                least_satisfied_batch * 0.70
                + avg_student_sat * 0.30
                - fairness_penalty,
            ),
        )
    else:
        avg_student_sat = 0.0 if sessions else 0.0
        least_satisfied_batch = 0.0
        bottom_pair_mean = 0.0
        score_spread = 0.0
        fairness_score = 0.0

    # Same-course daily spread penalty
    avg_student_sat = max(0.0, avg_student_sat - same_course_bunching * 2.5)

    # --- Instructor Balance & Preferences ---
    inst_prefs_by_id = {
        str(p.get("instructor_id") or p.get("instructorId")): p
        for p in (instructor_preferences or [])
        if p.get("instructor_id") or p.get("instructorId")
    }
    inst_scores: List[float] = []
    inst_pref_penalties: List[float] = []
    for inst in instructors:
        i_id = str(inst.get("id") or "")
        if not i_id:
            continue
        assigned = staff_schedule.get(i_id, [])
        exp_inst = expected_sessions_by_inst.get(i_id, 0)
        if not assigned:
            if exp_inst > 0:
                inst_scores.append(0.0)
            continue
        i_score = 100.0
        by_day: Dict[str, List[Tuple[int, int]]] = defaultdict(list)
        total_hrs = 0.0
        for s, g in assigned:
            by_day[g.day].append((g.start_min, g.end_min))
            total_hrs += s.duration_minutes / 60.0

        max_weekly = float(inst.get("max_weekly_hours") or inst.get("maxWeeklyHours") or 50)
        if total_hrs > max_weekly:
            ov = (total_hrs - max_weekly) * 8.0
            i_score -= ov
            soft_penalty_breakdown["instructorOverload"] += ov

        max_daily = int(inst.get("max_daily_classes") or inst.get("maxLecturesPerDay") or 4)
        for day_slots_list in by_day.values():
            if len(day_slots_list) > max_daily:
                ov_d = (len(day_slots_list) - max_daily) * 6.0
                i_score -= ov_d
                soft_penalty_breakdown["instructorOverload"] += ov_d

        pref = inst_prefs_by_id.get(i_id) or {}
        pref_days_raw = pref.get("preferred_days") or inst.get("preferred_days") or []
        pref_start_raw = pref.get("preferred_start_time") or inst.get("preferred_start_time")
        pref_end_raw = pref.get("preferred_end_time") or inst.get("preferred_end_time")
        max_consec_hrs = pref.get("max_consecutive_hours") or pref.get("avoid_back_to_back_more_than") or inst.get("max_consecutive_hours")
        prefer_compact = bool(pref.get("prefer_compact_schedule", inst.get("prefer_compact_schedule", False)))

        ip_pen = 0.0
        pref_days = {str(d).strip()[:3].capitalize() for d in pref_days_raw if str(d).strip()}
        if pref_days:
            for day in by_day:
                if day not in pref_days:
                    ip_pen += 4.0

        p_start_min = None
        p_end_min = None
        if pref_start_raw:
            try:
                p_start_min = parse_time_to_minutes(str(pref_start_raw))
            except Exception:
                p_start_min = None
        if pref_end_raw:
            try:
                p_end_min = parse_time_to_minutes(str(pref_end_raw))
            except Exception:
                p_end_min = None

        for day, intervals in by_day.items():
            intervals_sorted = sorted(intervals)
            day_breaks = list(time_config.get_day_breaks(day))
            trans_b = time_config.friday_short_break if day == "Fri" else time_config.short_break_minutes

            if p_start_min is not None or p_end_min is not None:
                for s_m, e_m in intervals_sorted:
                    if p_start_min is not None and s_m < p_start_min:
                        ip_pen += 3.0
                    if p_end_min is not None and e_m > p_end_min:
                        ip_pen += 3.0

            if max_consec_hrs is not None:
                max_consec_mins = max(30, int(float(max_consec_hrs) * 60))
                run_m = intervals_sorted[0][1] - intervals_sorted[0][0]
                prev_e = intervals_sorted[0][1]
                for c_s, c_e in intervals_sorted[1:]:
                    gap_nb = _subtract_intervals(prev_e, c_s, day_breaks)
                    had_brk = (c_s - prev_e) > (gap_nb + 10)
                    if c_s <= prev_e:
                        run_m += max(0, c_e - prev_e)
                        prev_e = max(prev_e, c_e)
                    elif gap_nb <= trans_b + 5 and not had_brk:
                        run_m += (c_e - c_s)
                        prev_e = c_e
                    else:
                        if run_m > max_consec_mins:
                            ip_pen += 4.5
                        run_m = c_e - c_s
                        prev_e = c_e
                if run_m > max_consec_mins:
                    ip_pen += 4.5

            if prefer_compact and len(intervals_sorted) > 1:
                for idx in range(1, len(intervals_sorted)):
                    g_nb = _subtract_intervals(intervals_sorted[idx - 1][1], intervals_sorted[idx][0], day_breaks)
                    idle_m = max(0, g_nb - trans_b)
                    if idle_m > 5:
                        ip_pen += min(6.0, idle_m * 0.08)

        if ip_pen > 0.0:
            i_score -= ip_pen
            soft_penalty_breakdown["instructorPreferenceMismatch"] += ip_pen
            inst_pref_penalties.append(min(60.0, ip_pen))

        pl_inst = placed_sessions_by_inst.get(i_id, len(assigned))
        clamped_i = max(0.0, min(100.0, i_score))
        if exp_inst > 0 and pl_inst < exp_inst:
            clamped_i *= pl_inst / exp_inst
        inst_scores.append(clamped_i)

    if inst_scores:
        instructor_sat = sum(inst_scores) / len(inst_scores)
    elif sessions:
        instructor_sat = max(0.0, 100.0 * (len(placed_pairs) / len(sessions)))
    else:
        instructor_sat = 0.0

    # --- Room Utilization (raw honest occupancy percentage, no synthetic +55 floor) ---
    total_room_capacity_slots = max(1, len(rooms) * sum(len(time_config.get_day_slots(d)) for d in time_config.working_days))
    occupied_room_slot_units = sum(max(1, round(s.duration_minutes / max(1, time_config.period_length_minutes))) for s, _ in placed_pairs)
    raw_util = min(100.0, (occupied_room_slot_units / total_room_capacity_slots) * 100.0)
    room_util_score = round(raw_util, 2) if placed_pairs else 0.0

    # --- Preference Satisfaction Metric (incorporating student & instructor preference weights) ---
    pref_score = 100.0 if placed_pairs else 0.0
    if (batch_scores or inst_scores) and placed_pairs:
        pref_penalties: List[float] = list(inst_pref_penalties)
        for gid in per_batch_gaps:
            batch_prefs = prefs_by_batch.get(gid) or global_student_prefs
            if not batch_prefs:
                continue
            batch_items = group_schedule[gid]
            day_lecture_counts_p: Dict[str, int] = defaultdict(int)
            for sess_obj, g in batch_items:
                if not sess_obj.is_lab:
                    day_lecture_counts_p[g.day] += 1
            gstats = per_batch_gaps[gid]
            for sp in batch_prefs:
                raw_strength = sp.get("preferenceStrength", sp.get("preference_strength"))
                base_mult = 1.0 if raw_strength is None else max(0.0, float(raw_strength) / 0.65)
                source_tag = str(sp.get("source") or "")
                manual_mult = 1.0 if source_tag in ("student_preferences", "manual+voting_poll") else base_mult
                if base_mult <= 0.0 and manual_mult <= 0.0:
                    continue
                cat_strengths = sp.get("categoryStrengths") or {}

                def _cat_m(cat_key: str) -> float:
                    if cat_key in cat_strengths:
                        return max(0.0, float(cat_strengths[cat_key]) / 0.65)
                    return manual_mult

                p_pen = 0.0
                pref_win = str(sp.get("preferred_time_window") or sp.get("preferredTimeWindow") or "").strip().lower()
                avoid_early = sp.get("avoid_early_8am") if "avoid_early_8am" in sp else sp.get("avoidEarly8am", sp.get("avoidEarlyMorning"))
                avoid_late = sp.get("avoid_late_after_4pm") if "avoid_late_after_4pm" in sp else sp.get("avoidLateAfter4pm", sp.get("avoidLateAfternoon"))
                raw_gap = sp.get("max_acceptable_gap_minutes") if sp.get("max_acceptable_gap_minutes") is not None else sp.get("maxAcceptableGapMinutes")
                max_gap_pref = int(raw_gap) if raw_gap is not None else None
                raw_daily = sp.get("max_daily_lectures") if sp.get("max_daily_lectures") is not None else sp.get("maxDailyLectures")
                max_daily_pref = int(raw_daily) if raw_daily is not None else None
                raw_free = str(sp.get("preferred_free_day") or sp.get("preferredFreeDay") or "").strip()
                pref_free_day = raw_free[:3].capitalize() if raw_free else ""
                pref_lab_win = str(sp.get("preferred_lab_window") or sp.get("preferredLabWindow") or "").strip().lower()
                pref_break = str(sp.get("break_schedule_preference") or sp.get("breakSchedulePreference") or "").strip().lower()
                pref_compact_mode = str(sp.get("daily_compactness_mode") or "").strip().lower()
                pref_workload_mode = str(sp.get("workload_distribution_mode") or "").strip().lower()
                prefer_compact = sp.get("prefer_compact_schedule") if "prefer_compact_schedule" in sp else sp.get("preferCompactSchedule")
                pref_days_raw = sp.get("preferred_days") or sp.get("preferredDays") or []
                pref_days_set = {str(d).strip()[:3].capitalize() for d in pref_days_raw if str(d).strip()}

                win_m = _cat_m("preferred_lecture_timing")
                free_m = _cat_m("preferred_free_day")
                lab_m = _cat_m("lab_timing_preferences")
                comp_m = _cat_m("daily_compactness")
                work_m = _cat_m("workload_distribution")
                brk_m = _cat_m("break_schedule_preference")

                if max_gap_pref is not None and gstats["longestGapMinutes"] > max_gap_pref:
                    p_pen += 10.0 * max(brk_m, comp_m)
                if pref_compact_mode == "compact" and gstats["compactness"] < 92.0:
                    p_pen += (92.0 - gstats["compactness"]) * 0.5 * comp_m
                elif pref_compact_mode == "spread" and gstats["compactness"] > 96.0:
                    p_pen += (gstats["compactness"] - 85.0) * 0.3 * comp_m
                if (pref_break == "compact" or prefer_compact is True) and gstats["compactness"] < 92.0:
                    p_pen += (92.0 - gstats["compactness"]) * 0.45 * brk_m
                elif pref_break == "balanced" and gstats["overlongRuns"] > 0:
                    p_pen += gstats["overlongRuns"] * 5.0 * brk_m
                if pref_free_day and any(g.day == pref_free_day for _, g in batch_items):
                    p_pen += 10.0 * free_m
                if max_daily_pref is not None:
                    cap_d = max(1, max_daily_pref)
                    w_scale = work_m if "workload_distribution" in cat_strengths else manual_mult
                    for d_cnt in day_lecture_counts_p.values():
                        if d_cnt > cap_d:
                            p_pen += (d_cnt - cap_d) * 5.0 * w_scale
                if pref_workload_mode == "concentrated" and day_lecture_counts_p:
                    spread_days = sum(1 for c in day_lecture_counts_p.values() if c == 1)
                    if spread_days > 1:
                        p_pen += spread_days * 3.5 * work_m
                for sess_obj, g in batch_items:
                    if pref_days_set and g.day not in pref_days_set:
                        p_pen += 3.0 * win_m
                    if avoid_early is True and g.start_min < 9 * 60:
                        p_pen += 4.0 * win_m
                    if avoid_late is True and g.end_min > 16 * 60 + 15:
                        p_pen += 4.0 * win_m
                    if sess_obj.is_lab and pref_lab_win:
                        if pref_lab_win == "morning" and g.start_min >= 12 * 60:
                            p_pen += 5.0 * lab_m
                        elif pref_lab_win == "afternoon" and g.start_min < 12 * 60:
                            p_pen += 5.0 * lab_m
                        elif pref_lab_win == "continuous_block" and sess_obj.is_split_lab:
                            p_pen += 5.0 * lab_m
                    elif not sess_obj.is_lab and pref_win:
                        if pref_win == "morning" and g.start_min >= 12 * 60 + 30:
                            p_pen += 3.5 * win_m
                        elif pref_win == "midday" and (g.start_min < 11 * 60 or g.start_min >= 14 * 60 + 30):
                            p_pen += 3.5 * win_m
                        elif pref_win == "afternoon" and g.start_min < 12 * 60:
                            p_pen += 3.5 * win_m
                pref_penalties.append(min(60.0, p_pen))
        if pref_penalties:
            pref_score = max(0.0, 100.0 - (sum(pref_penalties) / len(pref_penalties)))

    if unplaced_count > 0 and sessions:
        completion_ratio = len(placed_pairs) / len(sessions)
        pref_score = min(pref_score, completion_ratio * 100.0)

    # Combine Student-First Total Score (zero hidden baseline leakage when student_fairness == 0.0)
    w_gap_term = 0.42 + max(0.0, w_student_gap) * 0.15
    w_fair_term = max(0.0, w_student_fair) * 0.85
    w_inst_term = 0.10 + max(0.0, w_inst_load) * 0.05
    w_room_term = 0.06 + max(0.0, w_room_util) * 0.05
    w_comp_term = 0.10
    w_pref_term = max(0.02, w_pref * 0.12)

    rawlsian_fair_obj = least_satisfied_batch * 0.80 + bottom_pair_mean * 0.20

    soft_score = (
        avg_student_sat * w_gap_term
        + rawlsian_fair_obj * w_fair_term
        + instructor_sat * w_inst_term
        + room_util_score * w_room_term
        + gap_report["avgCompactness"] * w_comp_term
        + pref_score * w_pref_term
    )
    weight_norm = w_gap_term + w_fair_term + w_inst_term + w_room_term + w_comp_term + w_pref_term
    normalized_soft = max(0.0, min(100.0, soft_score / max(0.1, weight_norm))) if placed_pairs else 0.0

    # Hard penalty strictly dominates so any conflict drops score sharply below feasible schedules
    total_score = round(max(0.0, normalized_soft - hard_violations * 18.0), 2) if sessions else 0.0

    soft_penalty_rounded = {k: round(float(v), 2) for k, v in soft_penalty_breakdown.items()}
    soft_penalty_total = round(sum(soft_penalty_rounded.values()), 2)

    best_batch_score = max(batch_scores.values()) if batch_scores else 0.0
    objective_breakdown = {
        "weights": {
            "studentGapTerm": round(w_gap_term, 4),
            "studentFairnessTerm": round(w_fair_term, 4),
            "instructorTerm": round(w_inst_term, 4),
            "roomUtilTerm": round(w_room_term, 4),
            "compactnessTerm": round(w_comp_term, 4),
            "preferenceTerm": round(w_pref_term, 4),
            "weightNorm": round(weight_norm, 4),
        },
        "fairnessSharePct": round((w_fair_term / max(0.1, weight_norm)) * 100.0, 2),
        "rawlsianFairObjective": round(rawlsian_fair_obj, 2),
        "fairnessWeightedContribution": round((rawlsian_fair_obj * w_fair_term) / max(0.1, weight_norm), 2),
        "studentMeanWeightedContribution": round((avg_student_sat * w_gap_term) / max(0.1, weight_norm), 2),
        "preferenceWeightedContribution": round((pref_score * w_pref_term) / max(0.1, weight_norm), 2),
    }

    metrics = {
        "totalScore": total_score,
        "studentSatisfaction": round(avg_student_sat, 2),
        "instructorSatisfaction": round(instructor_sat, 2),
        "compactnessScore": round(gap_report["avgCompactness"], 2),
        "preferenceScore": round(pref_score, 2),
        "studentGapPenalty": round(gap_report["avgIdleMinutesPerBatch"], 2),
        "studentGapMinutesAvg": round(gap_report["avgIdleMinutesPerBatch"], 2),
        "avgIdleMinutesPerBatch": round(gap_report["avgIdleMinutesPerBatch"], 2),
        "totalIdleMinutes": gap_report["totalIdleMinutes"],
        "totalGapCount": gap_report["totalGapCount"],
        "longestGapMinutes": gap_report["longestGapMinutes"],
        "workloadBalance": round(instructor_sat, 2),
        "workloadBalanceScore": round(instructor_sat, 2),
        "fairnessScore": round(fairness_score, 2),
        "leastSatisfiedBatchScore": round(least_satisfied_batch, 2),
        "bestBatchSatisfactionScore": round(best_batch_score, 2),
        "satisfactionSpread": round(score_spread, 2),
        "roomUtilization": round(room_util_score, 2),
        "batchBreakdown": batch_scores,
        "batchSatisfactionByBatch": batch_scores,
        "batchGapBreakdown": per_batch_gaps,
        "objectiveBreakdown": objective_breakdown,
        "softPenaltyTotal": soft_penalty_total,
        "softPenaltyBreakdown": soft_penalty_rounded,
        "hardViolations": hard_violations,
        "violationReasons": violation_reasons[:25],
    }
    chromosome.fitness_score = total_score
    chromosome.hard_violations = hard_violations
    chromosome.metrics = metrics
    return metrics


from dataclasses import dataclass, field


@dataclass
class OptimizationWeights:
    student_gap_minimization: float = 0.35
    student_fairness: float = 0.25
    instructor_balance: float = 0.20
    room_utilization: float = 0.15
    preferences: float = 0.15

    def to_dict(self) -> Dict[str, float]:
        return {
            "student_gap_minimization": self.student_gap_minimization,
            "student_fairness": self.student_fairness,
            "instructor_balance": self.instructor_balance,
            "room_utilization": self.room_utilization,
            "preferences": self.preferences,
        }


@dataclass
class FitnessBreakdown:
    total_score: float
    hard_violation_count: int
    metrics: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return dict(self.metrics)


def _coerce_slot_dict(raw: Optional[Any]) -> Dict[str, List[str]]:
    if not raw:
        return {}
    if isinstance(raw, dict):
        return raw
    out: Dict[str, List[str]] = defaultdict(list)
    for item in raw:
        if isinstance(item, tuple) and len(item) == 3:
            res_id, day, start_t = item
            out[str(res_id)].append(f"{day}-{start_t}")
    return dict(out)


def evaluate_chromosome_fitness(
    chromosome: TimetableChromosome,
    sessions: List[ScheduleSession],
    rooms: List[Any],
    time_config: TimeSlotConfig,
    weights: Optional[Any] = None,
    instructors: Optional[List[Dict[str, Any]]] = None,
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    instructor_preferences: Optional[List[Dict[str, Any]]] = None,
    unavailable_instructor_slots: Optional[Any] = None,
    unavailable_room_slots: Optional[Any] = None,
    constraints_config: Optional[Dict[str, Any]] = None,
) -> FitnessBreakdown:
    """Compatibility wrapper converting legacy tuple/RoomResource arguments into evaluate_timetable_fitness."""
    from .chromosome import SessionGene
    from .constraints import normalize_rooms_input, parse_time_to_minutes

    norm_rooms = normalize_rooms_input(rooms)
    w_dict = weights.to_dict() if hasattr(weights, "to_dict") else (weights if isinstance(weights, dict) else None)
    unavail_inst = _coerce_slot_dict(unavailable_instructor_slots)
    unavail_room = _coerce_slot_dict(unavailable_room_slots)

    # Coerce tuple genes (day, start_time, room_id) -> SessionGene if needed
    work_chrom = TimetableChromosome()
    sess_by_id = {s.session_id: s for s in sessions}
    for sid, val in chromosome.genes.items():
        if isinstance(val, SessionGene):
            work_chrom.genes[sid] = val
        elif isinstance(val, tuple) and len(val) >= 3:
            day, start_t, room_id = val[0], val[1], val[2]
            day_slots = time_config.get_day_slots(day)
            t_min = parse_time_to_minutes(str(start_t))
            slot_idx = 0
            best_diff = 10**9
            for s in day_slots:
                diff = abs(s.start_min - t_min)
                if diff < best_diff:
                    best_diff = diff
                    slot_idx = s.slot_index
            sess = sess_by_id.get(sid)
            gene = SessionGene(
                session_id=sid,
                day=day,
                slot_index=slot_idx,
                room_id=str(room_id),
                is_lab=sess.is_lab if sess else False,
            )
            if sess:
                gene.sync_timing(sess, time_config)
            work_chrom.genes[sid] = gene

    metrics = evaluate_timetable_fitness(
        chromosome=work_chrom,
        sessions=sessions,
        rooms=norm_rooms,
        instructors=instructors or [],
        time_config=time_config,
        weights=w_dict,
        student_preferences=student_preferences,
        instructor_preferences=instructor_preferences,
        unavailable_instructor_slots=unavail_inst,
        unavailable_room_slots=unavail_room,
        constraints_config=constraints_config,
    )
    chromosome.fitness_score = work_chrom.fitness_score
    chromosome.hard_violations = work_chrom.hard_violations
    chromosome.metrics = work_chrom.metrics
    return FitnessBreakdown(
        total_score=float(metrics["totalScore"]),
        hard_violation_count=int(metrics["hardViolations"]),
        metrics=metrics,
    )

