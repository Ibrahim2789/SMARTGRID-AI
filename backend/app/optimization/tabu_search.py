"""
Adaptive Rescheduling via Tabu Search (tabu_search.py).
Repairs disruptions (instructor/lab-engineer unavailability, room/lab unavailability, Friday policy changes)
while minimizing perturbations to unaffected sessions and keeping admin staff bindings immutable.
"""

from __future__ import annotations

from collections import defaultdict, deque
from typing import Any, Deque, Dict, List, Optional, Set, Tuple

from .chromosome import SessionGene, TimetableChromosome
from .constraints import (
    ScheduleSession,
    TimeSlotConfig,
    format_minutes_24h,
    get_compatible_rooms,
    normalize_base_section_code,
    normalize_rooms_input,
    parse_time_to_minutes,
)
from .fitness import (
    OptimizationWeights,
    evaluate_chromosome_fitness,
    is_slot_blocked,
    normalize_unavailable_slots_map,
)
from .validator import validate_timetable_assignments


def compute_stability_metrics(
    original_genes: Dict[str, Any],
    candidate_genes: Dict[str, Any],
) -> Tuple[int, int, float]:
    """Returns (changed_count, unchanged_count, stability_percentage)."""
    if not original_genes:
        return 0, 0, 100.0

    def _sig(val: Any) -> Tuple[str, str, str]:
        if isinstance(val, SessionGene):
            return (val.day, f"{val.slot_index}:{val.start_min}", val.room_id)
        if isinstance(val, tuple) and len(val) >= 3:
            return (str(val[0]), str(val[1]), str(val[2]))
        return ("", "", "")

    changed = 0
    unchanged = 0
    for sid, orig_val in original_genes.items():
        if _sig(candidate_genes.get(sid)) == _sig(orig_val):
            unchanged += 1
        else:
            changed += 1
    total = changed + unchanged
    pct = (unchanged / total) * 100.0 if total > 0 else 100.0
    return changed, unchanged, round(pct, 2)


def _normalize_gene_tuple(val: Any, time_config: TimeSlotConfig) -> Optional[Tuple[str, str, str]]:
    if isinstance(val, SessionGene):
        start_m = val.start_min
        if start_m <= 0 and val.slot_index >= 0:
            sl = time_config.get_slot(val.day, val.slot_index)
            if sl is not None:
                start_m = sl.start_min
        return (val.day, format_minutes_24h(start_m), str(val.room_id))
    if isinstance(val, tuple) and len(val) >= 3:
        raw_t = str(val[1])
        try:
            norm_t = format_minutes_24h(parse_time_to_minutes(raw_t))
        except Exception:
            norm_t = raw_t
        return (str(val[0]), norm_t, str(val[2]))
    return None


def run_tabu_search_reschedule(
    original_genes: Dict[str, Any],
    affected_session_ids: Set[str],
    sessions: List[ScheduleSession],
    rooms: List[Any],
    time_config: TimeSlotConfig,
    unavailable_instructor_slots: Optional[Any] = None,
    unavailable_room_slots: Optional[Any] = None,
    weights: Optional[OptimizationWeights] = None,
    instructors: Optional[List[Dict[str, Any]]] = None,
    max_iterations: int = 25,
    tabu_tenure: int = 7,
    constraints_config: Optional[Dict[str, Any]] = None,
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    instructor_preferences: Optional[List[Dict[str, Any]]] = None,
    preserve_rooms: bool = False,
    locked_session_ids: Optional[Set[str]] = None,
) -> TimetableChromosome:
    """Uses Tabu Search to repair `affected_session_ids` with minimal changes to `original_genes`."""
    norm_rooms = normalize_rooms_input(rooms)
    inst_list = instructors or []
    locked_ids = set(locked_session_ids or set())
    c_cfg = constraints_config or {}
    enforce_unavail = bool(c_cfg.get("respect_instructor_unavailability", True))
    enforce_same_day_dup = bool(c_cfg.get("prevent_same_day_duplicate_course", True))
    enforce_friday_policy = bool(c_cfg.get("enforce_friday_policy", True))
    unavail_inst = normalize_unavailable_slots_map(unavailable_instructor_slots, inst_list) if enforce_unavail else {}
    unavail_room = normalize_unavailable_slots_map(unavailable_room_slots, None)

    session_map = {s.session_id: s for s in sessions}
    days = list(time_config.working_days)
    default_slots = time_config.generate_daily_lecture_slots()

    normalized_orig: Dict[str, Tuple[str, str, str]] = {}
    for sid, val in (original_genes or {}).items():
        tup = _normalize_gene_tuple(val, time_config)
        if tup is not None:
            normalized_orig[sid] = tup

    # Baseline instructor daily teaching minutes for workload-delta minimization
    orig_inst_daily_mins: Dict[Tuple[str, str], int] = defaultdict(int)
    for sid, (o_day, _o_st, _o_rm) in normalized_orig.items():
        s_obj = session_map.get(sid)
        if not s_obj:
            continue
        for st_id in s_obj.staff_ids:
            orig_inst_daily_mins[(st_id, o_day)] += int(s_obj.duration_minutes or 50)

    # Pre-resolve slot index map and compatible rooms per session
    compat_rooms_map = {s.session_id: get_compatible_rooms(s, norm_rooms) for s in sessions}
    compat_room_ids_map = {sid: {r.room_id for r in rms} for sid, rms in compat_rooms_map.items()}
    slot_idx_lookup: Dict[Tuple[str, str], int] = {
        (d, sl.start_time): sl.slot_index
        for d in days
        for sl in time_config.get_day_slots(d)
    }

    current = TimetableChromosome(genes=dict(normalized_orig))

    def score_candidate(chrom: TimetableChromosome) -> float:
        fb = evaluate_chromosome_fitness(
            chrom,
            sessions,
            norm_rooms,
            time_config,
            weights=weights,
            instructors=inst_list,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            constraints_config=constraints_config,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
        )
        changed_cnt, _unchanged_cnt, stability_pct = compute_stability_metrics(normalized_orig, chrom.genes)
        affected_batches: Set[str] = set()
        affected_students = 0
        room_changes = 0
        day_moves = 0
        cand_inst_daily_mins: Dict[Tuple[str, str], int] = defaultdict(int)

        for sid, orig_tup in normalized_orig.items():
            cand_tup = _normalize_gene_tuple(chrom.genes.get(sid), time_config)
            s_obj = session_map.get(sid)
            if cand_tup is not None and s_obj:
                for st_id in s_obj.staff_ids:
                    cand_inst_daily_mins[(st_id, cand_tup[0])] += int(s_obj.duration_minutes or 50)
            if cand_tup != orig_tup and s_obj:
                affected_batches.add(str(s_obj.batch_id or ""))
                affected_students += int(s_obj.expected_students or 0)
                if cand_tup is None or cand_tup[2] != orig_tup[2]:
                    room_changes += 1
                if cand_tup is None or cand_tup[0] != orig_tup[0]:
                    day_moves += 1

        all_inst_day_keys = set(orig_inst_daily_mins.keys()) | set(cand_inst_daily_mins.keys())
        inst_delta_hours = sum(
            abs(cand_inst_daily_mins.get(k, 0) - orig_inst_daily_mins.get(k, 0))
            for k in all_inst_day_keys
        ) / 60.0

        room_weight = 1.6 if preserve_rooms else 0.9
        return (
            fb.total_score
            + 0.55 * stability_pct
            - (changed_cnt * 1.4)
            - (len(affected_batches) * 1.2)
            - (affected_students * 0.015)
            - (room_changes * room_weight)
            - (day_moves * 1.1)
            - (inst_delta_hours * 0.6)
            - (fb.hard_violation_count * 45.0)
        )

    current_obj = score_candidate(current)
    best = current.clone()
    best_obj = current_obj

    tabu_queue: Deque[Tuple[str, str, str, str]] = deque(maxlen=max(1, int(tabu_tenure)))

    for _it in range(max(1, int(max_iterations))):
        val_report = validate_timetable_assignments(
            current.genes,
            sessions,
            norm_rooms,
            time_config,
            instructors=inst_list,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            constraints_config=constraints_config,
        )
        if val_report.is_valid:
            if (
                best.hard_violations > 0
                or current_obj >= best_obj
            ):
                best = current.clone()
                best_obj = current_obj
            break

        violating_sids: Set[str] = set()
        for v in val_report.violations:
            for sid in v.session_ids:
                violating_sids.add(sid)
        if not violating_sids:
            violating_sids = set(affected_session_ids)
        if not violating_sids:
            break

        # Build fast interval occupancy lookup for current schedule (normalizing both tuple and SessionGene)
        staff_busy: Dict[Tuple[str, str], List[Tuple[str, int, int]]] = defaultdict(list)
        room_busy: Dict[Tuple[str, str], List[Tuple[str, int, int]]] = defaultdict(list)
        group_busy: Dict[Tuple[str, str], List[Tuple[str, int, int]]] = defaultdict(list)
        sec_day_used: Dict[Tuple[str, str], Set[str]] = defaultdict(set)

        for s in sessions:
            gene_tuple = _normalize_gene_tuple(current.genes.get(s.session_id), time_config)
            if gene_tuple is None:
                continue
            current.genes[s.session_id] = gene_tuple
            g_day, g_st, g_rm = gene_tuple
            s_idx = slot_idx_lookup.get((g_day, g_st), 0)
            win = time_config.compute_session_window(g_day, s_idx, s.duration_minutes, s.is_lab)
            if win:
                st_m, en_m, _cov = win
            else:
                st_m = parse_time_to_minutes(g_st)
                en_m = st_m + s.duration_minutes
            for st_id in s.staff_ids:
                staff_busy[(st_id, g_day)].append((s.session_id, st_m, en_m))
            room_busy[(g_rm, g_day)].append((s.session_id, st_m, en_m))
            for gk in s.student_group_keys:
                group_busy[(gk, g_day)].append((s.session_id, st_m, en_m))
            if not s.is_lab and s.duration_minutes < 95:
                sec_day_used[(f"{s.batch_id}::{s.course_id}::{normalize_base_section_code(s.section_code)}", g_day)].add(s.session_id)

        best_neighbor: Optional[TimetableChromosome] = None
        best_neighbor_obj = -1e9
        best_move_sig: Optional[Tuple[str, str, str, str]] = None

        # Prioritize directly affected sessions first
        ordered_violating = sorted(violating_sids, key=lambda x: (0 if x in affected_session_ids else 1, x))
        for sid in ordered_violating:
            sess = session_map.get(sid)
            if not sess or sess.is_locked or sid in locked_ids:
                continue
            fallback_gene = (days[0], default_slots[0] if default_slots else "09:00", norm_rooms[0]["id"] if norm_rooms else "")
            orig_gene = normalized_orig.get(sid, fallback_gene)
            orig_day, orig_slot, orig_room = orig_gene
            orig_slot_norm = format_minutes_24h(parse_time_to_minutes(orig_slot)) if orig_slot else ""
            raw_compat_rooms = compat_rooms_map.get(sid) or []
            # Keep original room first when compatible (minimizes unnecessary room swaps)
            compat_rooms = sorted(
                raw_compat_rooms,
                key=lambda r: (0 if r.room_id == orig_room else 1, r.capacity),
            )

            eligible_days = [d for d in days if not (enforce_friday_policy and d == "Fri" and not sess.friday_eligible)]
            sec_key = f"{sess.batch_id}::{sess.course_id}::{normalize_base_section_code(sess.section_code)}"
            enforces_unique_day = enforce_same_day_dup and (not sess.is_lab) and sess.duration_minutes < 95 and sess.meetings_total <= max(1, len(eligible_days))

            candidate_assignments: List[Tuple[str, str, str]] = []
            # 1) Same day & same time, alternate compatible room
            if orig_day in eligible_days:
                orig_valid_slots = time_config.get_valid_start_slots_for_session(sess, orig_day)
                orig_slot_times = [time_config.get_day_slots(orig_day)[i].start_time for i in orig_valid_slots]
                if orig_slot_norm in orig_slot_times:
                    for r in compat_rooms:
                        candidate_assignments.append((orig_day, orig_slot_norm, r.room_id))
                # 2) Same day, alternate valid time (prioritize original room, then compatible rooms)
                for st in orig_slot_times:
                    for r in compat_rooms[:8]:
                        candidate_assignments.append((orig_day, st, r.room_id))

            # 3) Other working days (prefer days without duplicate same-course lecture)
            for d in eligible_days:
                if d == orig_day:
                    continue
                if enforces_unique_day and (sec_day_used[(sec_key, d)] - {sid}):
                    continue
                d_valid_slots = time_config.get_valid_start_slots_for_session(sess, d)
                d_slot_times = [time_config.get_day_slots(d)[i].start_time for i in d_valid_slots]
                for st in d_slot_times:
                    for r in compat_rooms[:8]:
                        candidate_assignments.append((d, st, r.room_id))

            for cand_day, cand_slot, cand_room in candidate_assignments:
                if current.genes.get(sid) == (cand_day, cand_slot, cand_room):
                    continue
                move_sig = (sid, cand_day, cand_slot, cand_room)
                is_tabu = move_sig in tabu_queue

                # Fast exact feasibility pre-filter before expensive clone + full evaluation
                s_idx = slot_idx_lookup.get((cand_day, cand_slot), -1)
                if s_idx < 0:
                    continue
                win = time_config.compute_session_window(cand_day, s_idx, sess.duration_minutes, sess.is_lab)
                if win is None:
                    continue
                st_m, en_m, cov = win

                if any(is_slot_blocked(unavail_inst.get(st_id, []), cand_day, st_m, en_m, cov) for st_id in sess.staff_ids):
                    continue
                if is_slot_blocked(unavail_room.get(cand_room, []), cand_day, st_m, en_m, cov):
                    continue
                if any(osid != sid and st_m < ex_e and ex_s < en_m for st_id in sess.staff_ids for osid, ex_s, ex_e in staff_busy[(st_id, cand_day)]):
                    continue
                if any(osid != sid and st_m < ex_e and ex_s < en_m for gk in sess.student_group_keys for osid, ex_s, ex_e in group_busy[(gk, cand_day)]):
                    continue
                if any(osid != sid and st_m < ex_e and ex_s < en_m for osid, ex_s, ex_e in room_busy[(cand_room, cand_day)]):
                    continue

                neighbor = current.clone()
                neighbor.genes[sid] = (cand_day, cand_slot, cand_room)
                n_obj = score_candidate(neighbor)

                aspiration = (neighbor.hard_violations == 0 and n_obj > best_obj)
                if (not is_tabu or aspiration) and n_obj > best_neighbor_obj:
                    best_neighbor = neighbor
                    best_neighbor_obj = n_obj
                    best_move_sig = move_sig

        # 2-session swap fallback when no single-session move resolves tight bottlenecks
        if best_neighbor is None:
            unlocked_others = [
                s for s in sessions
                if not s.is_locked and s.session_id not in locked_ids and s.session_id in current.genes
            ]
            for sid in ordered_violating:
                sess = session_map.get(sid)
                g1 = current.genes.get(sid)
                if not sess or sess.is_locked or sid in locked_ids or not isinstance(g1, tuple):
                    continue
                d1, st1, rm1 = g1
                for other in unlocked_others:
                    oid = other.session_id
                    if oid == sid or other.is_lab != sess.is_lab or other.duration_minutes != sess.duration_minutes:
                        continue
                    g2 = current.genes.get(oid)
                    if not isinstance(g2, tuple) or g1 == g2:
                        continue
                    d2, st2, rm2 = g2
                    if rm2 not in compat_room_ids_map.get(sid, set()) or rm1 not in compat_room_ids_map.get(oid, set()):
                        continue
                    if enforce_friday_policy and ((d2 == "Fri" and not sess.friday_eligible) or (d1 == "Fri" and not other.friday_eligible)):
                        continue
                    s_idx1 = slot_idx_lookup.get((d2, st2), -1)
                    s_idx2 = slot_idx_lookup.get((d1, st1), -1)
                    if s_idx1 < 0 or s_idx2 < 0:
                        continue
                    w1 = time_config.compute_session_window(d2, s_idx1, sess.duration_minutes, sess.is_lab)
                    w2 = time_config.compute_session_window(d1, s_idx2, other.duration_minutes, other.is_lab)
                    if w1 is None or w2 is None:
                        continue
                    if any(is_slot_blocked(unavail_inst.get(st_id, []), d2, w1[0], w1[1], w1[2]) for st_id in sess.staff_ids):
                        continue
                    if is_slot_blocked(unavail_room.get(rm2, []), d2, w1[0], w1[1], w1[2]):
                        continue
                    if any(is_slot_blocked(unavail_inst.get(st_id, []), d1, w2[0], w2[1], w2[2]) for st_id in other.staff_ids):
                        continue
                    if is_slot_blocked(unavail_room.get(rm1, []), d1, w2[0], w2[1], w2[2]):
                        continue
                    excl = {sid, oid}
                    if any(osid not in excl and w1[0] < ex_e and ex_s < w1[1] for st_id in sess.staff_ids for osid, ex_s, ex_e in staff_busy[(st_id, d2)]):
                        continue
                    if any(osid not in excl and w1[0] < ex_e and ex_s < w1[1] for gk in sess.student_group_keys for osid, ex_s, ex_e in group_busy[(gk, d2)]):
                        continue
                    if any(osid not in excl and w1[0] < ex_e and ex_s < w1[1] for osid, ex_s, ex_e in room_busy[(rm2, d2)]):
                        continue
                    if any(osid not in excl and w2[0] < ex_e and ex_s < w2[1] for st_id in other.staff_ids for osid, ex_s, ex_e in staff_busy[(st_id, d1)]):
                        continue
                    if any(osid not in excl and w2[0] < ex_e and ex_s < w2[1] for gk in other.student_group_keys for osid, ex_s, ex_e in group_busy[(gk, d1)]):
                        continue
                    if any(osid not in excl and w2[0] < ex_e and ex_s < w2[1] for osid, ex_s, ex_e in room_busy[(rm1, d1)]):
                        continue
                    neighbor = current.clone()
                    neighbor.genes[sid] = (d2, st2, rm2)
                    neighbor.genes[oid] = (d1, st1, rm1)
                    n_obj = score_candidate(neighbor)
                    move_sig = (sid, d2, st2, rm2)
                    aspiration = (neighbor.hard_violations < best.hard_violations or (neighbor.hard_violations == 0 and n_obj > best_obj))
                    if (move_sig not in tabu_queue or aspiration) and n_obj > best_neighbor_obj:
                        best_neighbor = neighbor
                        best_neighbor_obj = n_obj
                        best_move_sig = move_sig

        if best_neighbor is None:
            break

        current = best_neighbor
        current_obj = best_neighbor_obj
        if best_move_sig:
            tabu_queue.append(best_move_sig)

        if (
            current.hard_violations < best.hard_violations
            or (current.hard_violations == best.hard_violations and current_obj > best_obj)
        ):
            best = current.clone()
            best_obj = current_obj

    evaluate_chromosome_fitness(
        best,
        sessions,
        norm_rooms,
        time_config,
        weights=weights,
        instructors=inst_list,
        unavailable_instructor_slots=unavail_inst,
        unavailable_room_slots=unavail_room,
        constraints_config=constraints_config,
        student_preferences=student_preferences,
        instructor_preferences=instructor_preferences,
    )
    return best
