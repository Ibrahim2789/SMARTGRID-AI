"""DSatur conflict-graph coloring constructive solver with student-gap compaction."""

from __future__ import annotations

import heapq
import random
import time
from collections import defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple

from .chromosome import SessionGene, TimetableChromosome
from .constraints import (
    ScheduleSession,
    TimeSlotConfig,
    diagnose_unplaceable_session,
    format_minutes_24h,
    normalize_rooms_input,
)
from .fitness import (
    _subtract_intervals,
    is_parsed_slot_blocked,
    is_slot_blocked,
    normalize_unavailable_slots_map,
    preparse_unavailable_map,
)


def _is_room_compatible(session: ScheduleSession, room: Dict[str, Any]) -> bool:
    if not room.get("is_available", room.get("isAvailable", True)):
        return False
    if session.is_lab and session.assigned_lab_id and room.get("id") != session.assigned_lab_id:
        return False
    r_type = str(room.get("type") or room.get("room_type") or "lecture").lower()
    if session.is_lab and "lab" not in r_type:
        return False
    if session.is_lab is False and "lab" in r_type:
        return False
    cap = int(room.get("capacity") or 50)
    if session.expected_students > cap:
        return False
    if session.required_equipment:
        room_eq = {str(e).lower() for e in (room.get("equipment") or [])}
        req_eq = {str(e).lower() for e in session.required_equipment if e}
        if not req_eq.issubset(room_eq):
            return False
    return True


def _is_staff_blocked(
    session: ScheduleSession,
    day: str,
    start_min: int,
    end_min: int,
    covered_slots: List[int],
    unavail_inst: Dict[str, List[Any]],
) -> bool:
    for staff_id in session.staff_ids:
        if is_slot_blocked(unavail_inst.get(staff_id, []), day, start_min, end_min, covered_slots):
            return True
    return False


def _is_room_blocked(
    room_id: str,
    day: str,
    start_min: int,
    end_min: int,
    covered_slots: List[int],
    unavail_room: Dict[str, List[Any]],
) -> bool:
    return is_slot_blocked(unavail_room.get(room_id, []), day, start_min, end_min, covered_slots)


def build_conflict_graph(sessions: List[ScheduleSession]) -> Dict[str, Set[str]]:
    """Build adjacency matrix connecting sessions sharing student cohorts, instructor, or lab engineer in O(N + E)."""
    by_staff: Dict[str, List[str]] = defaultdict(list)
    by_group: Dict[str, List[str]] = defaultdict(list)
    graph: Dict[str, Set[str]] = {}
    for s in sessions:
        sid = s.session_id
        graph[sid] = set()
        for st_id in s.staff_ids:
            if st_id:
                by_staff[st_id].append(sid)
        for gk in s.student_group_keys:
            if gk:
                by_group[gk].append(sid)
    for bucket in list(by_staff.values()) + list(by_group.values()):
        if len(bucket) <= 1:
            continue
        b_set = set(bucket)
        for sid in bucket:
            graph[sid].update(b_set)
    for sid, nbs in graph.items():
        nbs.discard(sid)
    return graph


def _interval_overlaps_any(start_min: int, end_min: int, existing: List[Tuple[int, int]]) -> bool:
    for ex_s, ex_e in existing:
        if start_min < ex_e and ex_s < end_min:
            return True
    return False


def _student_slot_heuristic_score(
    session: ScheduleSession,
    day: str,
    start_min: int,
    end_min: int,
    time_config: TimeSlotConfig,
    group_day_windows: Dict[Tuple[str, str], List[Tuple[int, int]]],
    course_day_used: Dict[Tuple[str, str], int],
    group_days_active: Dict[str, Set[str]],
    student_prefs_by_batch: Dict[str, Dict[str, Any]],
    eligible_days_count: int,
    gap_weight: float = 1.0,
    pref_weight: float = 1.0,
    fair_urgency_mult: float = 1.0,
    window_pref_scale: float = 1.0,
) -> float:
    """Lower score is better: strongly favors compact contiguous daily blocks without student gaps or duplicate course days."""
    score = 0.0

    # 1. Strictly avoid scheduling multiple single-period lectures of the exact same course section on the same day
    sec_key = f"{session.batch_id}::{session.course_id}::{session.base_section_code}"
    same_course_count = course_day_used.get((sec_key, day), 0)
    if same_course_count > 0:
        if not session.is_lab and (session.duration_minutes < 95 or getattr(session, "is_extended_lecture", False)) and session.meetings_total <= max(1, eligible_days_count):
            score += 180.0 * same_course_count
        else:
            score += 38.0 * same_course_count

    # 2. Student gap & day consolidation logic across all cohort keys (including shared electives)
    breaks = time_config.get_day_breaks(day)
    trans_break = time_config.friday_short_break if day == "Fri" else time_config.short_break_minutes
    eff_gap_weight = gap_weight

    for gk in session.student_group_keys:
        existing = group_day_windows.get((gk, day), [])
        if not existing:
            active_days = group_days_active.get(gk, set())
            if len(active_days) >= 3 and day not in active_days:
                score += 9.0 * eff_gap_weight
            else:
                score += 3.0 * eff_gap_weight
        else:
            min_dist = min(
                min(abs(start_min - ex_e), abs(ex_s - end_min))
                for ex_s, ex_e in existing
            )
            in_break_window = any(
                (ex_e <= b_s + 15 and start_min >= b_e - 15) or (end_min <= b_s + 15 and ex_s >= b_e - 15)
                for b_s, b_e in breaks
                for ex_s, ex_e in existing
            )
            if min_dist <= trans_break + 5:
                score -= 18.0 * eff_gap_weight
            elif in_break_window and min_dist <= 95:
                score -= 10.0 * eff_gap_weight
            else:
                score += min_dist * 0.45 * eff_gap_weight

            total_day_mins = sum(e - s for s, e in existing) + (end_min - start_min)
            if total_day_mins > 300:
                score += (total_day_mins - 300) * 0.15 * eff_gap_weight

    # 3. Student preference window bias (scaled by preferenceStrength and fairness urgency when present)
    pref = student_prefs_by_batch.get(session.batch_id) or {}
    if pref:
        raw_strength = pref.get("preferenceStrength", pref.get("preference_strength"))
        str_mult = 1.0 if raw_strength is None else max(0.0, float(raw_strength) / 0.65)
        cat_strengths = pref.get("categoryStrengths") or {}

        def _cm(c_key: str) -> float:
            if c_key in cat_strengths:
                return max(0.0, float(cat_strengths[c_key]) / 0.65)
            return str_mult

        pw = pref_weight * str_mult * fair_urgency_mult
        if pw > 0.0:
            if pref.get("avoid_early_8am", True) and start_min < 9 * 60:
                score += 8.0 * pw
            if pref.get("avoid_late_after_4pm", True) and end_min > 16 * 60 + 15:
                score += 9.0 * pw

            pref_lab_win = str(pref.get("preferred_lab_window") or pref.get("preferredLabWindow") or "").strip().lower()
            if session.is_lab and pref_lab_win:
                lab_pw = pref_weight * _cm("lab_timing_preferences") * fair_urgency_mult * window_pref_scale
                if pref_lab_win == "morning":
                    if start_min >= 12 * 60:
                        score += 18.0 * lab_pw
                    else:
                        score -= 10.0 * lab_pw
                elif pref_lab_win == "afternoon":
                    if start_min < 12 * 60:
                        score += 18.0 * lab_pw
                    else:
                        score -= 10.0 * lab_pw
            else:
                pref_win = str(pref.get("preferred_time_window") or "balanced")
                win_pw = pref_weight * _cm("preferred_lecture_timing") * fair_urgency_mult * window_pref_scale
                if pref_win == "morning":
                    if start_min >= 12 * 60 + 30:
                        score += 16.0 * win_pw
                    else:
                        score -= 8.0 * win_pw
                elif pref_win == "afternoon":
                    if start_min < 12 * 60:
                        score += 16.0 * win_pw
                    else:
                        score -= 8.0 * win_pw
                elif pref_win == "balanced":
                    if start_min < 9 * 60 or end_min > 15 * 60 + 30:
                        score += 4.0 * win_pw

            pref_free = str(pref.get("preferred_free_day") or "").strip()[:3].capitalize()
            if pref_free and day == pref_free:
                score += 24.0 * pref_weight * _cm("preferred_free_day") * fair_urgency_mult

    # Slight bias against late-day slots when ties occur
    score += (start_min - time_config.day_start_min) * 0.008
    return score


def dsatur_construct_schedule(
    sessions: List[ScheduleSession],
    rooms: List[Any],
    instructors: Optional[List[Dict[str, Any]]] = None,
    time_config: Optional[TimeSlotConfig] = None,
    unavailable_instructor_slots: Optional[Any] = None,
    unavailable_room_slots: Optional[Any] = None,
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    weights: Optional[Dict[str, float]] = None,
    seed: Optional[int] = None,
    randomize_ties: bool = False,
    conflict_graph: Optional[Dict[str, Set[str]]] = None,
    comp_map_override: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    parsed_unavail_inst: Optional[Dict[str, Any]] = None,
    parsed_unavail_room: Optional[Dict[str, Any]] = None,
    deadline: Optional[float] = None,
    constraints_config: Optional[Dict[str, Any]] = None,
) -> TimetableChromosome:
    """Construct an initial conflict-free, student-compact timetable using DSatur ordering."""
    rng = random.Random(seed)
    chromo = TimetableChromosome()
    time_config = time_config or TimeSlotConfig()
    rooms = normalize_rooms_input(rooms)
    c_cfg = constraints_config or {}
    enforce_unavail = bool(c_cfg.get("respect_instructor_unavailability", True))
    enforce_same_day_dup = bool(c_cfg.get("prevent_same_day_duplicate_course", True))
    enforce_friday_policy = bool(c_cfg.get("enforce_friday_policy", True))
    enforce_weekly_hrs = bool(c_cfg.get("enforce_instructor_max_weekly_hours", False))
    enforce_daily_cls = bool(c_cfg.get("enforce_instructor_max_daily_classes", False))
    enforce_consec_hrs = bool(c_cfg.get("enforce_instructor_max_consecutive_hours", False))
    enforce_stu_daily = bool(c_cfg.get("enforce_student_max_daily_lectures", False))
    default_max_stu_daily = int(c_cfg.get("max_daily_lectures") or 5)
    inst_by_id = {str(i["id"]): i for i in (instructors or []) if i.get("id")}

    if not enforce_unavail:
        unavail_inst = {}
        p_unavail_inst = {}
    elif parsed_unavail_inst is not None:
        unavail_inst = {}
        p_unavail_inst = parsed_unavail_inst
    else:
        unavail_inst = normalize_unavailable_slots_map(unavailable_instructor_slots, instructors)
        p_unavail_inst = preparse_unavailable_map(unavail_inst)

    if parsed_unavail_room is not None:
        unavail_room = {}
        p_unavail_room = parsed_unavail_room
    else:
        unavail_room = normalize_unavailable_slots_map(unavailable_room_slots, None)
        p_unavail_room = preparse_unavailable_map(unavail_room)

    unavail_cohort = normalize_unavailable_slots_map(c_cfg.get("unavailable_cohort_slots"), None)
    p_unavail_cohort = preparse_unavailable_map(unavail_cohort) if unavail_cohort else {}

    w = weights or {}
    gap_w = max(0.25, float(w.get("student_gap_minimization", 0.35)) / 0.35)
    pref_w = max(0.25, float(w.get("preferences", 0.15)) / 0.15)
    raw_fair = max(0.0, float(w.get("student_fairness", 0.25)))

    prefs_by_batch: Dict[str, Dict[str, Any]] = {}
    for sp in student_preferences or []:
        b_id = str(sp.get("batch_id") or sp.get("batchId") or "")
        if b_id and b_id not in prefs_by_batch:
            prefs_by_batch[b_id] = sp

    graph = conflict_graph if conflict_graph is not None else build_conflict_graph(sessions)
    sess_by_id = {s.session_id: s for s in sessions}
    session_order = {s.session_id: idx for idx, s in enumerate(sessions)}

    # Per-batch fairness tracking during constructive placement
    batch_total_sessions: Dict[str, int] = defaultdict(int)
    for s in sessions:
        if not (s.is_locked and s.pinned_slot):
            batch_total_sessions[s.batch_id] += 1
    batch_hardship: Dict[str, float] = defaultdict(float)
    batch_pref_granted: Dict[str, float] = defaultdict(float)

    def _estimate_placement_deltas(sess_obj: ScheduleSession, day: str, st_m: int, en_m: int) -> Tuple[float, float]:
        """Return (hardship_delta, pref_granted_delta) for placing sess_obj at (day, st_m, en_m)."""
        hardship = 0.0
        granted = 0.0
        pref = prefs_by_batch.get(sess_obj.batch_id) or {}
        if pref:
            pref_free = str(pref.get("preferred_free_day") or "").strip()[:3].capitalize()
            if pref_free and day == pref_free:
                hardship += 3.0
            if pref.get("avoid_early_8am", True) and st_m < 9 * 60:
                hardship += 1.0
            if pref.get("avoid_late_after_4pm", True) and en_m > 16 * 60 + 15:
                hardship += 1.5
            if sess_obj.is_lab:
                p_lw = str(pref.get("preferred_lab_window") or pref.get("preferredLabWindow") or "").strip().lower()
                if p_lw == "morning":
                    if st_m >= 12 * 60:
                        hardship += 2.0
                    else:
                        granted += 1.0
                elif p_lw == "afternoon":
                    if st_m < 12 * 60:
                        hardship += 2.0
                    else:
                        granted += 1.0
            else:
                p_w = str(pref.get("preferred_time_window") or "balanced")
                if p_w == "morning":
                    if st_m >= 12 * 60 + 30:
                        hardship += 1.5
                    else:
                        granted += 1.0
                elif p_w == "midday":
                    if st_m < 11 * 60 or st_m >= 14 * 60 + 30:
                        hardship += 1.5
                    else:
                        granted += 1.0
                elif p_w == "afternoon":
                    if st_m < 12 * 60:
                        hardship += 1.5
                    else:
                        granted += 1.0
            w_mode = str(pref.get("workload_distribution_mode") or "").lower()
            max_dl = pref.get("max_daily_lectures")
            cur_day_lecs = group_day_lecture_counts.get((sess_obj.student_group_keys[0] if sess_obj.student_group_keys else sess_obj.batch_id, day), 0)
            if not sess_obj.is_lab and w_mode == "balanced" and max_dl is not None and cur_day_lecs >= int(max_dl):
                hardship += 1.5
            elif not sess_obj.is_lab and w_mode == "concentrated" and cur_day_lecs > 0:
                granted += 0.5
        # Also penalize idle gaps created on same day for the cohort
        breaks = time_config.get_day_breaks(day)
        trans_b = time_config.friday_short_break if day == "Fri" else time_config.short_break_minutes
        primary_gk = sess_obj.student_group_keys[0] if sess_obj.student_group_keys else sess_obj.batch_id
        existing = group_busy.get((primary_gk, day), [])
        if existing:
            min_d = min(min(abs(st_m - ex_e), abs(ex_s - en_m)) for ex_s, ex_e in existing)
            in_b = any(
                (ex_e <= b_s + 15 and st_m >= b_e - 15) or (en_m <= b_s + 15 and ex_s >= b_e - 15)
                for b_s, b_e in breaks
                for ex_s, ex_e in existing
            )
            if min_d > trans_b + 5 and not (in_b and min_d <= 95):
                hardship += min(3.0, min_d / 60.0)
        return hardship, granted

    # Dynamic occupancy tables
    staff_busy: Dict[Tuple[str, str], List[Tuple[int, int]]] = defaultdict(list)
    staff_weekly_mins: Dict[str, int] = defaultdict(int)
    room_busy: Dict[Tuple[str, str], List[Tuple[int, int]]] = defaultdict(list)
    group_busy: Dict[Tuple[str, str], List[Tuple[int, int]]] = defaultdict(list)
    group_day_lecture_counts: Dict[Tuple[str, str], int] = defaultdict(int)
    course_day_used: Dict[Tuple[str, str], int] = defaultdict(int)
    group_days_active: Dict[str, Set[str]] = defaultdict(set)

    # 1. Place locked/pinned sessions first
    remaining_ids: Set[str] = set()
    for sess in sessions:
        if sess.is_locked and sess.pinned_slot:
            p_day, p_slot_idx, p_room_id = sess.pinned_slot
            if p_day in time_config.working_days and not (enforce_friday_policy and p_day == "Fri" and not sess.friday_eligible):
                win = time_config.compute_session_window(p_day, p_slot_idx, sess.duration_minutes, sess.is_lab)
                if win is not None:
                    st_m, en_m, cov = win
                    gene = SessionGene(
                        session_id=sess.session_id,
                        day=p_day,
                        slot_index=p_slot_idx,
                        room_id=p_room_id,
                        duration_slots=len(cov),
                        is_lab=sess.is_lab,
                        is_locked=True,
                        start_min=st_m,
                        end_min=en_m,
                        covered_slots=cov,
                    )
                    chromo.genes[sess.session_id] = gene
                    for staff_id in sess.staff_ids:
                        staff_busy[(staff_id, p_day)].append((st_m, en_m))
                        staff_weekly_mins[staff_id] += max(0, en_m - st_m)
                    room_busy[(p_room_id, p_day)].append((st_m, en_m))
                    for gk in sess.student_group_keys:
                        group_busy[(gk, p_day)].append((st_m, en_m))
                        group_days_active[gk].add(p_day)
                        if not sess.is_lab:
                            group_day_lecture_counts[(gk, p_day)] += 1
                    sec_key = f"{sess.batch_id}::{sess.course_id}::{sess.base_section_code}"
                    course_day_used[(sec_key, p_day)] += 1
                    continue
        remaining_ids.add(sess.session_id)

    # Pre-filter compatible rooms strictly (never fall back to wrong room type, small capacity, or missing equipment)
    if comp_map_override is not None:
        compatible_rooms_by_session = comp_map_override
    else:
        compatible_rooms_by_session = {}
        for sid in sorted(remaining_ids, key=lambda x: session_order[x]):
            sess = sess_by_id[sid]
            comp = [r for r in rooms if _is_room_compatible(sess, r)]
            comp.sort(key=lambda rm: (max(0, int(rm.get("capacity") or 50) - sess.expected_students), str(rm.get("code") or rm["id"])))
            compatible_rooms_by_session[sid] = comp

    saturation: Dict[str, int] = {sid: 0 for sid in remaining_ids}
    for sid in remaining_ids:
        for nb in sorted(graph[sid]):
            if nb in chromo.genes:
                saturation[sid] += 1

    # 2. DSatur iterative placement with heapq lazy-deletion, O(1) active batch counts, and scarcity-moderated preference quotas
    lec_rooms_cnt = max(1, sum(1 for r in rooms if r.get("is_available", r.get("isAvailable", True)) and "lab" not in str(r.get("type") or r.get("room_type") or "").lower()))
    morn_demand = sum(
        1 for sid in remaining_ids
        if not sess_by_id[sid].is_lab and (prefs_by_batch.get(sess_by_id[sid].batch_id) or {}).get("preferred_time_window") == "morning"
    )
    aft_demand = sum(
        1 for sid in remaining_ids
        if not sess_by_id[sid].is_lab and (prefs_by_batch.get(sess_by_id[sid].batch_id) or {}).get("preferred_time_window") == "afternoon"
    )
    morn_slots_avail = lec_rooms_cnt * sum(
        sum(1 for sl in time_config.get_day_slots(d) if sl.start_min < 12 * 60 + 30)
        for d in time_config.working_days
    )
    aft_slots_avail = lec_rooms_cnt * sum(
        sum(1 for sl in time_config.get_day_slots(d) if sl.start_min >= 12 * 60 + 30)
        for d in time_config.working_days
    )
    morn_contested = morn_demand > int(morn_slots_avail * 0.85)
    aft_contested = aft_demand > int(aft_slots_avail * 0.85)

    eligible_days_true = list(time_config.working_days)
    eligible_days_false = [d for d in time_config.working_days if d != "Fri"]

    remaining_batch_counts: Dict[str, int] = defaultdict(int)
    heap: List[Tuple[int, int, int, int, int, int, str]] = []
    for sid in remaining_ids:
        s_obj = sess_by_id[sid]
        remaining_batch_counts[s_obj.batch_id] += 1
        is_multi_hour = 1 if (s_obj.is_lab or s_obj.duration_minutes >= 120) else 0
        heapq.heappush(
            heap,
            (
                -is_multi_hour,
                -saturation[sid],
                -s_obj.duration_minutes,
                -len(graph[sid]),
                len(compatible_rooms_by_session.get(sid, rooms)),
                session_order[sid],
                sid,
            ),
        )
    active_batches: Set[str] = {b for b, cnt in remaining_batch_counts.items() if cnt > 0}

    while remaining_ids:
        next_sid: Optional[str] = None
        while heap:
            _, neg_sat, _, _, _, _, cand_sid = heapq.heappop(heap)
            if cand_sid in remaining_ids and -neg_sat == saturation[cand_sid]:
                next_sid = cand_sid
                break
        if next_sid is None:
            break

        sess = sess_by_id[next_sid]
        remaining_ids.remove(next_sid)

        min_batch_hardship = min((batch_hardship[b] for b in active_batches), default=0.0) if active_batches else 0.0
        excess_hardship = max(0.0, batch_hardship[sess.batch_id] - min_batch_hardship)
        fair_urgency_mult = 1.0 + (0.20 * min(1.5, raw_fair) * min(2.0, excess_hardship) if raw_fair > 0.0 else 0.0)
        tot_b = max(1, batch_total_sessions[sess.batch_id])
        my_pref_ratio = batch_pref_granted[sess.batch_id] / tot_b
        b_pref_win = (prefs_by_batch.get(sess.batch_id) or {}).get("preferred_time_window")
        sess_contested = (b_pref_win == "morning" and morn_contested) or (b_pref_win == "afternoon" and aft_contested)
        if raw_fair > 0.0 and sess_contested and my_pref_ratio >= 0.50:
            peer_min_ratio = min(
                (batch_pref_granted[b] / max(1, batch_total_sessions[b]) for b in active_batches if b != sess.batch_id),
                default=my_pref_ratio,
            )
            if my_pref_ratio > peer_min_ratio + 0.10:
                window_pref_scale = max(0.35, 1.0 - min(1.0, raw_fair) * (0.40 + 0.50 * (my_pref_ratio - peer_min_ratio)))
            else:
                window_pref_scale = 1.0
        else:
            window_pref_scale = 1.0

        remaining_batch_counts[sess.batch_id] -= 1
        if remaining_batch_counts[sess.batch_id] <= 0:
            active_batches.discard(sess.batch_id)

        candidate_rooms = list(compatible_rooms_by_session.get(next_sid, []))
        if not candidate_rooms:
            for nb in sorted(graph[next_sid]):
                if nb in remaining_ids:
                    saturation[nb] += 1
            continue
        if randomize_ties:
            rng.shuffle(candidate_rooms)

        eligible_days_list = eligible_days_true if (sess.friday_eligible or not enforce_friday_policy) else eligible_days_false
        eligible_days_count = len(eligible_days_list)
        sec_key_cur = f"{sess.batch_id}::{sess.course_id}::{sess.base_section_code}"
        enforces_unique_day = enforce_same_day_dup and (not sess.is_lab) and (sess.duration_minutes < 95 or getattr(sess, "is_extended_lecture", False)) and sess.meetings_total <= max(1, eligible_days_count)
        best_choice: Optional[Tuple[float, str, int, str, int, int, List[int]]] = None
        fast_mode = deadline is not None and time.perf_counter() >= deadline

        def _violates_staff_workload(day: str, st_m: int, en_m: int) -> bool:
            for st_id in sess.staff_ids:
                inst_obj = inst_by_id.get(st_id) or {}
                if enforce_weekly_hrs:
                    cap_h = float(inst_obj.get("max_weekly_hours") or inst_obj.get("maxWeeklyHours") or 50)
                    if (staff_weekly_mins[st_id] + (en_m - st_m)) / 60.0 > cap_h + 1e-6:
                        return True
                if enforce_daily_cls:
                    max_d = int(inst_obj.get("max_daily_classes") or inst_obj.get("maxLecturesPerDay") or 4)
                    if len(staff_busy[(st_id, day)]) >= max_d:
                        return True
                if enforce_consec_hrs and staff_busy[(st_id, day)]:
                    max_ch = inst_obj.get("max_consecutive_hours") or (float(c_cfg.get("max_continuous_minutes") or 240) / 60.0)
                    max_cm = max(30, int(float(max_ch) * 60))
                    cand_iv = sorted(list(staff_busy[(st_id, day)]) + [(st_m, en_m)])
                    day_breaks = list(time_config.get_day_breaks(day))
                    trans_b = time_config.friday_short_break if day == "Fri" else time_config.short_break_minutes
                    run_m = cand_iv[0][1] - cand_iv[0][0]
                    prev_e = cand_iv[0][1]
                    for cs, ce in cand_iv[1:]:
                        gap_nb = _subtract_intervals(prev_e, cs, day_breaks)
                        had_brk = (cs - prev_e) > (gap_nb + 10)
                        if cs <= prev_e:
                            run_m += max(0, ce - prev_e)
                            prev_e = max(prev_e, ce)
                        elif gap_nb <= trans_b + 5 and not had_brk:
                            run_m += (ce - cs)
                            prev_e = ce
                        else:
                            if run_m > max_cm:
                                return True
                            run_m = ce - cs
                            prev_e = ce
                    if run_m > max_cm:
                        return True
            return False

        for day in eligible_days_list:
            if enforces_unique_day and course_day_used.get((sec_key_cur, day), 0) > 0:
                continue
            if enforce_stu_daily and not sess.is_lab:
                if any(group_day_lecture_counts[(gk, day)] >= default_max_stu_daily for gk in sess.student_group_keys):
                    continue
            valid_slots = time_config.get_valid_start_slots_for_session(sess, day)
            if not valid_slots:
                continue

            for slot_idx in valid_slots:
                win = time_config.compute_session_window(day, slot_idx, sess.duration_minutes, sess.is_lab)
                if win is None:
                    continue
                st_m, en_m, cov = win

                # Check staff clashes & unavailability
                if any(_interval_overlaps_any(st_m, en_m, staff_busy[(st_id, day)]) for st_id in sess.staff_ids):
                    continue
                if any(is_parsed_slot_blocked(p_unavail_inst.get(st_id), day, st_m, en_m, cov) for st_id in sess.staff_ids):
                    continue
                if _violates_staff_workload(day, st_m, en_m):
                    continue

                # Check student cohort clashes & cross-scope published student blocks
                if any(_interval_overlaps_any(st_m, en_m, group_busy[(gk, day)]) for gk in sess.student_group_keys):
                    continue
                if p_unavail_cohort and any(is_parsed_slot_blocked(p_unavail_cohort.get(gk), day, st_m, en_m, cov) for gk in sess.student_group_keys):
                    continue

                # Compute slot-level heuristic ONCE outside the room loop
                if fast_mode:
                    slot_h = 0.0
                else:
                    slot_h = _student_slot_heuristic_score(
                        sess,
                        day,
                        st_m,
                        en_m,
                        time_config,
                        group_busy,
                        course_day_used,
                        group_days_active,
                        prefs_by_batch,
                        eligible_days_count,
                        gap_weight=gap_w,
                        pref_weight=pref_w,
                        fair_urgency_mult=fair_urgency_mult,
                        window_pref_scale=window_pref_scale,
                    )

                # Pick tightest available compatible room
                checked_free = 0
                for room in candidate_rooms:
                    r_id = room["id"]
                    if _interval_overlaps_any(st_m, en_m, room_busy[(r_id, day)]):
                        continue
                    if is_parsed_slot_blocked(p_unavail_room.get(r_id), day, st_m, en_m, cov):
                        continue

                    cap = int(room.get("capacity") or 50)
                    h_score = slot_h + max(0, cap - sess.expected_students) * 0.04
                    if randomize_ties:
                        h_score += rng.uniform(0.0, 1.5)

                    if best_choice is None or h_score < best_choice[0]:
                        best_choice = (h_score, day, slot_idx, r_id, st_m, en_m, cov)
                    if not randomize_ties or fast_mode:
                        # candidate_rooms is sorted tightest-fit first, so first free room is optimal for this slot
                        break
                    checked_free += 1
                    if checked_free >= 3:
                        break

                if fast_mode and best_choice is not None:
                    break
            if fast_mode and best_choice is not None:
                break

        if best_choice is not None:
            _, b_day, b_slot, b_room, st_m, en_m, cov = best_choice
            h_delta, g_delta = _estimate_placement_deltas(sess, b_day, st_m, en_m)
            batch_hardship[sess.batch_id] += h_delta
            batch_pref_granted[sess.batch_id] += g_delta

            gene = SessionGene(
                session_id=next_sid,
                day=b_day,
                slot_index=b_slot,
                room_id=b_room,
                duration_slots=len(cov),
                is_lab=sess.is_lab,
                is_locked=False,
                start_min=st_m,
                end_min=en_m,
                covered_slots=cov,
            )
            chromo.genes[next_sid] = gene
            for staff_id in sess.staff_ids:
                staff_busy[(staff_id, b_day)].append((st_m, en_m))
                staff_weekly_mins[staff_id] += max(0, en_m - st_m)
            room_busy[(b_room, b_day)].append((st_m, en_m))
            for gk in sess.student_group_keys:
                group_busy[(gk, b_day)].append((st_m, en_m))
                group_days_active[gk].add(b_day)
                if not sess.is_lab:
                    group_day_lecture_counts[(gk, b_day)] += 1
            sec_key = f"{sess.batch_id}::{sess.course_id}::{sess.base_section_code}"
            course_day_used[(sec_key, b_day)] += 1

        for nb in sorted(graph[next_sid]):
            if nb in remaining_ids:
                saturation[nb] += 1
                nb_obj = sess_by_id[nb]
                nb_multi = 1 if (nb_obj.is_lab or nb_obj.duration_minutes >= 120) else 0
                heapq.heappush(
                    heap,
                    (
                        -nb_multi,
                        -saturation[nb],
                        -nb_obj.duration_minutes,
                        -len(graph[nb]),
                        len(compatible_rooms_by_session.get(nb, [])),
                        session_order[nb],
                        nb,
                    ),
                )

    unplaced_sessions = [s for s in sessions if s.session_id not in chromo.genes]
    if unplaced_sessions:
        rescue_unplaced_sessions(
            chromo=chromo,
            sessions=sessions,
            rooms=rooms,
            time_config=time_config,
            instructors=instructors,
            unavailable_instructor_slots=unavailable_instructor_slots,
            unavailable_room_slots=unavailable_room_slots,
            compatible_rooms_by_session=compatible_rooms_by_session,
            parsed_unavail_inst=p_unavail_inst,
            parsed_unavail_room=p_unavail_room,
            parsed_unavail_cohort=p_unavail_cohort,
            constraints_config=constraints_config,
            deadline=deadline,
        )
        unplaced_sessions = [s for s in sessions if s.session_id not in chromo.genes]

    if unplaced_sessions:
        unplaced_diags = [
            diagnose_unplaceable_session(
                s,
                rooms,
                time_config,
                unavailable_instructor_slots=unavail_inst if unavail_inst else unavailable_instructor_slots,
                unavailable_room_slots=unavail_room if unavail_room else unavailable_room_slots,
            )
            for s in unplaced_sessions
        ]
        chromo.metrics["unplacedSessions"] = [s.session_id for s in unplaced_sessions]
        chromo.metrics["unplacedDiagnostics"] = unplaced_diags
    else:
        chromo.metrics["unplacedSessions"] = []
        chromo.metrics["unplacedDiagnostics"] = []

    return chromo


def rescue_unplaced_sessions(
    chromo: TimetableChromosome,
    sessions: List[ScheduleSession],
    rooms: List[Any],
    time_config: TimeSlotConfig,
    instructors: Optional[List[Dict[str, Any]]] = None,
    unavailable_instructor_slots: Optional[Any] = None,
    unavailable_room_slots: Optional[Any] = None,
    compatible_rooms_by_session: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    parsed_unavail_inst: Optional[Dict[str, Any]] = None,
    parsed_unavail_room: Optional[Dict[str, Any]] = None,
    parsed_unavail_cohort: Optional[Dict[str, Any]] = None,
    constraints_config: Optional[Dict[str, Any]] = None,
    deadline: Optional[float] = None,
    max_evictions: int = 3,
) -> int:
    """Strictly conflict-free eviction + reinsertion rescue for any unplaced sessions."""
    unplaced = [s for s in sessions if s.session_id not in chromo.genes]
    if not unplaced:
        return 0

    rooms = normalize_rooms_input(rooms)
    c_cfg = constraints_config or {}
    enforce_unavail = bool(c_cfg.get("respect_instructor_unavailability", True))
    enforce_same_day_dup = bool(c_cfg.get("prevent_same_day_duplicate_course", True))
    enforce_friday_policy = bool(c_cfg.get("enforce_friday_policy", True))
    enforce_weekly_hrs = bool(c_cfg.get("enforce_instructor_max_weekly_hours", False))
    enforce_daily_cls = bool(c_cfg.get("enforce_instructor_max_daily_classes", False))
    enforce_consec_hrs = bool(c_cfg.get("enforce_instructor_max_consecutive_hours", False))
    enforce_stu_daily = bool(c_cfg.get("enforce_student_max_daily_lectures", False))
    default_max_stu_daily = int(c_cfg.get("max_daily_lectures") or 5)
    inst_by_id = {str(i["id"]): i for i in (instructors or []) if i.get("id")}
    sess_by_id = {s.session_id: s for s in sessions}

    if not enforce_unavail:
        p_unavail_inst: Dict[str, Any] = {}
    elif parsed_unavail_inst is not None:
        p_unavail_inst = parsed_unavail_inst
    else:
        p_unavail_inst = preparse_unavailable_map(normalize_unavailable_slots_map(unavailable_instructor_slots, instructors))

    if parsed_unavail_room is not None:
        p_unavail_room: Dict[str, Any] = parsed_unavail_room
    else:
        p_unavail_room = preparse_unavailable_map(normalize_unavailable_slots_map(unavailable_room_slots, None))

    if parsed_unavail_cohort is not None:
        p_unavail_cohort: Dict[str, Any] = parsed_unavail_cohort
    else:
        u_coh = normalize_unavailable_slots_map(c_cfg.get("unavailable_cohort_slots"), None)
        p_unavail_cohort = preparse_unavailable_map(u_coh) if u_coh else {}

    if compatible_rooms_by_session is not None:
        comp_map = compatible_rooms_by_session
    else:
        comp_map = {}
        for s in sessions:
            comp = [r for r in rooms if _is_room_compatible(s, r)]
            comp.sort(key=lambda rm: (max(0, int(rm.get("capacity") or 50) - s.expected_students), str(rm.get("code") or rm["id"])))
            comp_map[s.session_id] = comp

    eligible_days_true = list(time_config.working_days)
    eligible_days_false = [d for d in time_config.working_days if d != "Fri"]

    # Build indexed occupancy with session_id tags so blockers can be identified & evicted cleanly
    staff_occ: Dict[Tuple[str, str], Dict[str, Tuple[int, int]]] = defaultdict(dict)
    room_occ: Dict[Tuple[str, str], Dict[str, Tuple[int, int]]] = defaultdict(dict)
    group_occ: Dict[Tuple[str, str], Dict[str, Tuple[int, int]]] = defaultdict(dict)
    staff_weekly_mins: Dict[str, int] = defaultdict(int)
    group_day_lecture_counts: Dict[Tuple[str, str], int] = defaultdict(int)
    course_day_used: Dict[Tuple[str, str], int] = defaultdict(int)

    def _register_gene(s_obj: ScheduleSession, g: SessionGene) -> None:
        sid = s_obj.session_id
        iv = (g.start_min, g.end_min)
        for st_id in s_obj.staff_ids:
            staff_occ[(st_id, g.day)][sid] = iv
            staff_weekly_mins[st_id] += max(0, g.end_min - g.start_min)
        room_occ[(g.room_id, g.day)][sid] = iv
        for gk in s_obj.student_group_keys:
            group_occ[(gk, g.day)][sid] = iv
            if not s_obj.is_lab:
                group_day_lecture_counts[(gk, g.day)] += 1
        sec_key = f"{s_obj.batch_id}::{s_obj.course_id}::{s_obj.base_section_code}"
        course_day_used[(sec_key, g.day)] += 1

    def _unregister_gene(s_obj: ScheduleSession, g: SessionGene) -> None:
        sid = s_obj.session_id
        for st_id in s_obj.staff_ids:
            staff_occ[(st_id, g.day)].pop(sid, None)
            staff_weekly_mins[st_id] = max(0, staff_weekly_mins[st_id] - max(0, g.end_min - g.start_min))
        room_occ[(g.room_id, g.day)].pop(sid, None)
        for gk in s_obj.student_group_keys:
            group_occ[(gk, g.day)].pop(sid, None)
            if not s_obj.is_lab and group_day_lecture_counts[(gk, g.day)] > 0:
                group_day_lecture_counts[(gk, g.day)] -= 1
        sec_key = f"{s_obj.batch_id}::{s_obj.course_id}::{s_obj.base_section_code}"
        if course_day_used[(sec_key, g.day)] > 0:
            course_day_used[(sec_key, g.day)] -= 1

    for sid, gene in chromo.genes.items():
        s_obj = sess_by_id.get(sid)
        if s_obj:
            _register_gene(s_obj, gene)

    def _violates_workload(s_obj: ScheduleSession, day: str, st_m: int, en_m: int) -> bool:
        for st_id in s_obj.staff_ids:
            inst_obj = inst_by_id.get(st_id) or {}
            if enforce_weekly_hrs:
                cap_h = float(inst_obj.get("max_weekly_hours") or inst_obj.get("maxWeeklyHours") or 50)
                if (staff_weekly_mins[st_id] + (en_m - st_m)) / 60.0 > cap_h + 1e-6:
                    return True
            if enforce_daily_cls:
                max_d = int(inst_obj.get("max_daily_classes") or inst_obj.get("maxLecturesPerDay") or 4)
                if len(staff_occ[(st_id, day)]) >= max_d:
                    return True
            if enforce_consec_hrs and staff_occ[(st_id, day)]:
                max_ch = inst_obj.get("max_consecutive_hours") or (float(c_cfg.get("max_continuous_minutes") or 240) / 60.0)
                max_cm = max(30, int(float(max_ch) * 60))
                cand_iv = sorted(list(staff_occ[(st_id, day)].values()) + [(st_m, en_m)])
                day_breaks = list(time_config.get_day_breaks(day))
                trans_b = time_config.friday_short_break if day == "Fri" else time_config.short_break_minutes
                run_m = cand_iv[0][1] - cand_iv[0][0]
                prev_e = cand_iv[0][1]
                for cs, ce in cand_iv[1:]:
                    gap_nb = _subtract_intervals(prev_e, cs, day_breaks)
                    had_brk = (cs - prev_e) > (gap_nb + 10)
                    if cs <= prev_e:
                        run_m += max(0, ce - prev_e)
                        prev_e = max(prev_e, ce)
                    elif gap_nb <= trans_b + 5 and not had_brk:
                        run_m += (ce - cs)
                        prev_e = ce
                    else:
                        if run_m > max_cm:
                            return True
                        run_m = ce - cs
                        prev_e = ce
                if run_m > max_cm:
                    return True
        return False

    def _find_direct_slot(s_obj: ScheduleSession) -> Optional[SessionGene]:
        comp_rooms = comp_map.get(s_obj.session_id, [])
        if not comp_rooms:
            return None
        days_list = eligible_days_true if (s_obj.friday_eligible or not enforce_friday_policy) else eligible_days_false
        sec_key = f"{s_obj.batch_id}::{s_obj.course_id}::{s_obj.base_section_code}"
        enforces_unique = enforce_same_day_dup and (not s_obj.is_lab) and (s_obj.duration_minutes < 95 or getattr(s_obj, "is_extended_lecture", False)) and s_obj.meetings_total <= max(1, len(days_list))
        for day in days_list:
            if enforces_unique and course_day_used[(sec_key, day)] > 0:
                continue
            if enforce_stu_daily and not s_obj.is_lab:
                if any(group_day_lecture_counts[(gk, day)] >= default_max_stu_daily for gk in s_obj.student_group_keys):
                    continue
            for slot_idx in time_config.get_valid_start_slots_for_session(s_obj, day):
                win = time_config.compute_session_window(day, slot_idx, s_obj.duration_minutes, s_obj.is_lab)
                if win is None:
                    continue
                st_m, en_m, cov = win
                if any(is_parsed_slot_blocked(p_unavail_inst.get(st_id), day, st_m, en_m, cov) for st_id in s_obj.staff_ids):
                    continue
                if any(st_m < e and s < en_m for st_id in s_obj.staff_ids for s, e in staff_occ[(st_id, day)].values()):
                    continue
                if _violates_workload(s_obj, day, st_m, en_m):
                    continue
                if any(st_m < e and s < en_m for gk in s_obj.student_group_keys for s, e in group_occ[(gk, day)].values()):
                    continue
                if p_unavail_cohort and any(is_parsed_slot_blocked(p_unavail_cohort.get(gk), day, st_m, en_m, cov) for gk in s_obj.student_group_keys):
                    continue
                for rm in comp_rooms:
                    r_id = rm["id"]
                    if is_parsed_slot_blocked(p_unavail_room.get(r_id), day, st_m, en_m, cov):
                        continue
                    if any(st_m < e and s < en_m for s, e in room_occ[(r_id, day)].values()):
                        continue
                    return SessionGene(
                        session_id=s_obj.session_id,
                        day=day,
                        slot_index=slot_idx,
                        room_id=r_id,
                        duration_slots=len(cov),
                        is_lab=s_obj.is_lab,
                        is_locked=False,
                        start_min=st_m,
                        end_min=en_m,
                        covered_slots=cov,
                    )
        return None

    unplaced.sort(key=lambda s: (-s.duration_minutes, len(comp_map.get(s.session_id, [])), s.session_id))
    rescued = 0

    for u_sess in unplaced:
        if u_sess.session_id in chromo.genes:
            continue
        if deadline is not None and time.perf_counter() >= deadline:
            break

        direct_gene = _find_direct_slot(u_sess)
        if direct_gene is not None:
            chromo.genes[u_sess.session_id] = direct_gene
            _register_gene(u_sess, direct_gene)
            rescued += 1
            continue

        comp_rooms = comp_map.get(u_sess.session_id, [])
        if not comp_rooms:
            continue
        days_list = eligible_days_true if (u_sess.friday_eligible or not enforce_friday_policy) else eligible_days_false
        sec_key = f"{u_sess.batch_id}::{u_sess.course_id}::{u_sess.base_section_code}"
        enforces_unique = enforce_same_day_dup and (not u_sess.is_lab) and (u_sess.duration_minutes < 95 or getattr(u_sess, "is_extended_lecture", False)) and u_sess.meetings_total <= max(1, len(days_list))

        candidates: List[Tuple[int, int, int, str, int, str, int, int, List[int], List[str]]] = []
        for day in days_list:
            if enforces_unique and course_day_used[(sec_key, day)] > 0:
                continue
            if enforce_stu_daily and not u_sess.is_lab:
                if any(group_day_lecture_counts[(gk, day)] >= default_max_stu_daily for gk in u_sess.student_group_keys):
                    continue
            for slot_idx in time_config.get_valid_start_slots_for_session(u_sess, day):
                win = time_config.compute_session_window(day, slot_idx, u_sess.duration_minutes, u_sess.is_lab)
                if win is None:
                    continue
                st_m, en_m, cov = win
                if any(is_parsed_slot_blocked(p_unavail_inst.get(st_id), day, st_m, en_m, cov) for st_id in u_sess.staff_ids):
                    continue
                if p_unavail_cohort and any(is_parsed_slot_blocked(p_unavail_cohort.get(gk), day, st_m, en_m, cov) for gk in u_sess.student_group_keys):
                    continue
                if enforce_weekly_hrs and any(
                    (staff_weekly_mins[st_id] + (en_m - st_m)) / 60.0
                    > float((inst_by_id.get(st_id) or {}).get("max_weekly_hours") or (inst_by_id.get(st_id) or {}).get("maxWeeklyHours") or 50) + 1e-6
                    for st_id in u_sess.staff_ids
                ):
                    continue

                slot_blockers: Set[str] = set()
                for st_id in u_sess.staff_ids:
                    for b_sid, (bs, be) in staff_occ[(st_id, day)].items():
                        if st_m < be and bs < en_m:
                            slot_blockers.add(b_sid)
                for gk in u_sess.student_group_keys:
                    for b_sid, (bs, be) in group_occ[(gk, day)].items():
                        if st_m < be and bs < en_m:
                            slot_blockers.add(b_sid)

                if len(slot_blockers) > max_evictions:
                    continue
                if any(sess_by_id[b_sid].is_locked for b_sid in slot_blockers if b_sid in sess_by_id):
                    continue

                for r_idx, rm in enumerate(comp_rooms):
                    r_id = rm["id"]
                    if is_parsed_slot_blocked(p_unavail_room.get(r_id), day, st_m, en_m, cov):
                        continue
                    all_blockers = set(slot_blockers)
                    for b_sid, (bs, be) in room_occ[(r_id, day)].items():
                        if st_m < be and bs < en_m:
                            all_blockers.add(b_sid)
                    if not all_blockers or len(all_blockers) > max_evictions:
                        continue
                    if any(sess_by_id[b_sid].is_locked for b_sid in all_blockers if b_sid in sess_by_id):
                        continue
                    dur_sum = sum(sess_by_id[b_sid].duration_minutes for b_sid in all_blockers if b_sid in sess_by_id)
                    candidates.append(
                        (
                            len(all_blockers),
                            dur_sum,
                            r_idx,
                            day,
                            slot_idx,
                            r_id,
                            st_m,
                            en_m,
                            cov,
                            sorted(all_blockers),
                        )
                    )
                    # First matching room per (day, slot_idx) is tightest-fit
                    break

        candidates.sort(key=lambda c: (c[0], c[1], c[2]))
        for _, _, _, c_day, c_slot, c_room, c_st, c_en, c_cov, blocker_ids in candidates[:28]:
            if deadline is not None and time.perf_counter() >= deadline:
                break
            saved_evicted: List[Tuple[ScheduleSession, SessionGene]] = []
            for b_sid in blocker_ids:
                b_sess = sess_by_id.get(b_sid)
                b_gene = chromo.genes.pop(b_sid, None)
                if b_sess and b_gene:
                    _unregister_gene(b_sess, b_gene)
                    saved_evicted.append((b_sess, b_gene))

            # Verify u_sess itself passes workload constraints after blockers are evicted
            if _violates_workload(u_sess, c_day, c_st, c_en):
                for b_sess, b_gene in saved_evicted:
                    chromo.genes[b_sess.session_id] = b_gene
                    _register_gene(b_sess, b_gene)
                continue

            u_gene = SessionGene(
                session_id=u_sess.session_id,
                day=c_day,
                slot_index=c_slot,
                room_id=c_room,
                duration_slots=len(c_cov),
                is_lab=u_sess.is_lab,
                is_locked=False,
                start_min=c_st,
                end_min=c_en,
                covered_slots=c_cov,
            )
            chromo.genes[u_sess.session_id] = u_gene
            _register_gene(u_sess, u_gene)

            re_placed: List[Tuple[ScheduleSession, SessionGene]] = []
            ok_all = True
            for b_sess, _ in sorted(saved_evicted, key=lambda pair: (-pair[0].duration_minutes, pair[0].session_id)):
                new_b_gene = _find_direct_slot(b_sess)
                if new_b_gene is None:
                    ok_all = False
                    break
                chromo.genes[b_sess.session_id] = new_b_gene
                _register_gene(b_sess, new_b_gene)
                re_placed.append((b_sess, new_b_gene))

            if ok_all:
                rescued += 1
                break

            # Roll back u_sess and partial re-placements, restore original blockers
            chromo.genes.pop(u_sess.session_id, None)
            _unregister_gene(u_sess, u_gene)
            for b_sess, new_b_gene in re_placed:
                chromo.genes.pop(b_sess.session_id, None)
                _unregister_gene(b_sess, new_b_gene)
            for b_sess, orig_b_gene in saved_evicted:
                chromo.genes[b_sess.session_id] = orig_b_gene
                _register_gene(b_sess, orig_b_gene)

    return rescued


def run_dsatur_initial_schedule(
    sessions: List[ScheduleSession],
    rooms: List[Any],
    time_config: Optional[TimeSlotConfig] = None,
    instructors: Optional[List[Dict[str, Any]]] = None,
    unavailable_instructor_slots: Optional[Any] = None,
    unavailable_room_slots: Optional[Any] = None,
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    weights: Optional[Dict[str, float]] = None,
    seed: Optional[int] = 42,
    constraints_config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Tuple[str, str, str]]:
    """Compatibility wrapper returning session_id -> (day, HH:MM start_time, room_id)."""
    cfg = time_config or TimeSlotConfig()
    chromo = dsatur_construct_schedule(
        sessions=sessions,
        rooms=rooms,
        instructors=instructors,
        time_config=cfg,
        unavailable_instructor_slots=unavailable_instructor_slots,
        unavailable_room_slots=unavailable_room_slots,
        student_preferences=student_preferences,
        weights=weights,
        seed=seed,
        randomize_ties=False,
        constraints_config=constraints_config,
    )
    out: Dict[str, Tuple[str, str, str]] = {}
    for sid, gene in chromo.genes.items():
        out[sid] = (gene.day, format_minutes_24h(gene.start_min), gene.room_id)
    return out

