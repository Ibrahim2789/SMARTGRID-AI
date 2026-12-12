"""Simulated Annealing local refinement targeting zero student gaps and Friday/break compliance."""

from __future__ import annotations

import math
import random
import time
from collections import defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple

from .chromosome import SessionGene, TimetableChromosome
from .constraints import ScheduleSession, TimeSlotConfig
from .fitness import (
    _coerce_slot_dict,
    evaluate_timetable_fitness,
    is_slot_blocked,
    normalize_unavailable_slots_map,
)
from .genetic_algorithm import (
    _build_compatible_rooms_map,
    _slot_pref_penalty,
    propose_fairness_swap_or_relocation,
)


def _generate_gap_aware_neighbor(
    chromo: TimetableChromosome,
    sessions: List[ScheduleSession],
    rooms: List[Dict[str, Any]],
    time_config: TimeSlotConfig,
    rng: random.Random,
    unavail_inst: Optional[Dict[str, List[Any]]] = None,
    unavail_room: Optional[Dict[str, List[Any]]] = None,
    comp_map: Optional[Dict[str, List[Dict[str, Any]]]] = None,
    weights: Optional[Dict[str, float]] = None,
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    constraints_config: Optional[Dict[str, Any]] = None,
) -> Optional[TimetableChromosome]:
    """Propose a valid move (fairness swap/relocation when student_fairness > 0, or gap/preference-aware move) without changing staff."""
    unlocked = [s for s in sessions if not s.is_locked and s.session_id in chromo.genes]
    if not unlocked:
        return None

    c_cfg = constraints_config or {}
    enforce_unavail = bool(c_cfg.get("respect_instructor_unavailability", True))
    enforce_same_day_dup = bool(c_cfg.get("prevent_same_day_duplicate_course", True))
    enforce_friday_policy = bool(c_cfg.get("enforce_friday_policy", True))
    u_inst = (unavail_inst or {}) if enforce_unavail else {}
    u_room = unavail_room or {}
    u_cohort = _coerce_slot_dict(c_cfg.get("unavailable_cohort_slots"))
    room_map = comp_map or _build_compatible_rooms_map(sessions, rooms)

    w = weights or {}
    fair_w = max(0.0, float(w.get("student_fairness", 0.25)))
    pref_w = max(0.0, float(w.get("preferences", 0.15)))

    if fair_w > 0.05 and rng.random() < min(0.65, 0.10 + fair_w * 0.55):
        swap_neighbor = propose_fairness_swap_or_relocation(
            chromo,
            sessions,
            rooms,
            time_config,
            rng,
            unavail_inst=u_inst,
            unavail_room=u_room,
            comp_map=room_map,
            student_preferences=student_preferences,
            constraints_config=c_cfg,
        )
        if swap_neighbor is not None:
            return swap_neighbor

    prefs_by_batch: Dict[str, Dict[str, Any]] = {}
    for sp in student_preferences or []:
        bid = str(sp.get("batch_id") or sp.get("batchId") or "")
        if bid and bid not in prefs_by_batch:
            prefs_by_batch[bid] = sp

    group_day_windows: Dict[tuple, List[tuple]] = defaultdict(list)
    staff_day_windows: Dict[tuple, List[tuple]] = defaultdict(list)
    room_day_windows: Dict[tuple, List[tuple]] = defaultdict(list)
    lecture_section_days: Dict[Tuple[str, str], Set[str]] = defaultdict(set)

    for s in sessions:
        g = chromo.genes.get(s.session_id)
        if not g:
            continue
        for gk in s.student_group_keys:
            group_day_windows[(gk, g.day)].append((g.session_id, g.start_min, g.end_min))
        for st_id in s.staff_ids:
            staff_day_windows[(st_id, g.day)].append((g.session_id, g.start_min, g.end_min))
        room_day_windows[(g.room_id, g.day)].append((g.session_id, g.start_min, g.end_min))
        if not s.is_lab and (s.duration_minutes < 95 or getattr(s, "is_extended_lecture", False)):
            sec_key = f"{s.batch_id}::{s.course_id}::{s.base_section_code}"
            lecture_section_days[(sec_key, g.day)].add(s.session_id)

    sess = rng.choice(unlocked)
    cur_gene = chromo.genes[sess.session_id]
    eligible_days = [d for d in time_config.working_days if not (enforce_friday_policy and d == "Fri" and not sess.friday_eligible)]
    if not eligible_days:
        return None

    sec_key = f"{sess.batch_id}::{sess.course_id}::{sess.base_section_code}"
    enforces_unique_day = enforce_same_day_dup and (not sess.is_lab) and (sess.duration_minutes < 95 or getattr(sess, "is_extended_lecture", False)) and sess.meetings_total <= max(1, len(eligible_days))
    candidate_days = [
        d
        for d in eligible_days
        if not enforces_unique_day
        or d == cur_gene.day
        or not (lecture_section_days[(sec_key, d)] - {sess.session_id})
    ]
    if not candidate_days:
        return None

    primary_gk = sess.student_group_keys[0] if sess.student_group_keys else sess.batch_id
    attended = [d for d in candidate_days if group_day_windows.get((primary_gk, d))]
    target_day = rng.choice(attended) if attended and rng.random() < 0.7 else rng.choice(candidate_days)
    valid_slots = list(time_config.get_valid_start_slots_for_session(sess, target_day))
    if not valid_slots:
        return None

    comp_rooms = list(room_map.get(sess.session_id, []))
    if not comp_rooms:
        return None
    rng.shuffle(valid_slots)
    rng.shuffle(comp_rooms)

    best_move = None
    best_local_cost = 10**9
    cohort_items = [
        (st, en)
        for gk in sess.student_group_keys
        for sid, st, en in group_day_windows.get((gk, target_day), [])
        if sid != sess.session_id
    ]

    for sl_idx in valid_slots[:8]:
        win = time_config.compute_session_window(target_day, sl_idx, sess.duration_minutes, sess.is_lab)
        if not win:
            continue
        st_m, en_m, cov = win

        if any(is_slot_blocked(u_inst.get(st_id, []), target_day, st_m, en_m, cov) for st_id in sess.staff_ids):
            continue
        if any(
            sid != sess.session_id and st_m < ex_e and ex_s < en_m
            for st_id in sess.staff_ids
            for sid, ex_s, ex_e in staff_day_windows[(st_id, target_day)]
        ):
            continue
        if any(
            sid != sess.session_id and st_m < ex_e and ex_s < en_m
            for gk in sess.student_group_keys
            for sid, ex_s, ex_e in group_day_windows[(gk, target_day)]
        ):
            continue
        if u_cohort and any(is_slot_blocked(u_cohort.get(gk, []), target_day, st_m, en_m, cov) for gk in sess.student_group_keys):
            continue

        for room in comp_rooms[:6]:
            r_id = room["id"]
            if is_slot_blocked(u_room.get(r_id, []), target_day, st_m, en_m, cov):
                continue
            if any(
                sid != sess.session_id and st_m < ex_e and ex_s < en_m
                for sid, ex_s, ex_e in room_day_windows[(r_id, target_day)]
            ):
                continue

            if cohort_items:
                gap_c = float(min(min(abs(st_m - ex_e), abs(ex_s - en_m)) for ex_s, ex_e in cohort_items))
            else:
                gap_c = 15.0 + (st_m - time_config.day_start_min) * 0.05
            pref_c = _slot_pref_penalty(sess, target_day, st_m, en_m, prefs_by_batch) * (0.5 + 4.0 * pref_w)
            local_cost = gap_c + pref_c

            if local_cost < best_local_cost:
                best_local_cost = local_cost
                best_move = (target_day, sl_idx, r_id, st_m, en_m, cov)

    if best_move is None:
        return None

    m_day, m_slot, m_room, st_m, en_m, cov = best_move
    neighbor = chromo.clone()
    neighbor.genes[sess.session_id] = SessionGene(
        session_id=sess.session_id,
        day=m_day,
        slot_index=m_slot,
        room_id=m_room,
        duration_slots=len(cov),
        is_lab=sess.is_lab,
        is_locked=False,
        start_min=st_m,
        end_min=en_m,
        covered_slots=cov,
    )
    return neighbor


def run_simulated_annealing(
    initial_chromosome: TimetableChromosome,
    sessions: List[ScheduleSession],
    rooms: List[Dict[str, Any]],
    instructors: List[Dict[str, Any]],
    time_config: TimeSlotConfig,
    weights: Optional[Dict[str, float]] = None,
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    instructor_preferences: Optional[List[Dict[str, Any]]] = None,
    unavailable_instructor_slots: Optional[Dict[str, List[str]]] = None,
    unavailable_room_slots: Optional[Dict[str, List[str]]] = None,
    initial_temp: float = 18.0,
    cooling_rate: float = 0.94,
    max_iterations: int = 70,
    seed: int = 42,
    deadline: Optional[float] = None,
    constraints_config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    rng = random.Random(seed)
    c_cfg = constraints_config or {}
    enforce_unavail = bool(c_cfg.get("respect_instructor_unavailability", True))
    unavail_inst = normalize_unavailable_slots_map(unavailable_instructor_slots, instructors) if enforce_unavail else {}
    unavail_room = normalize_unavailable_slots_map(unavailable_room_slots, None)
    comp_map = _build_compatible_rooms_map(sessions, rooms)

    current = initial_chromosome.clone()
    evaluate_timetable_fitness(
        current,
        sessions,
        rooms,
        instructors,
        time_config,
        weights=weights,
        student_preferences=student_preferences,
        instructor_preferences=instructor_preferences,
        unavailable_instructor_slots=unavail_inst,
        unavailable_room_slots=unavail_room,
        constraints_config=constraints_config,
    )
    best = current.clone()
    temp = max(0.1, float(initial_temp))
    cool = max(0.5, min(0.999, float(cooling_rate)))
    history: List[float] = [best.fitness_score]

    for _ in range(max(1, int(max_iterations))):
        if deadline is not None and time.perf_counter() >= deadline:
            break
        neighbor = _generate_gap_aware_neighbor(
            current,
            sessions,
            rooms,
            time_config,
            rng,
            unavail_inst=unavail_inst,
            unavail_room=unavail_room,
            comp_map=comp_map,
            weights=weights,
            student_preferences=student_preferences,
            constraints_config=constraints_config,
        )
        if neighbor is None:
            temp *= cool
            history.append(best.fitness_score)
            continue

        evaluate_timetable_fitness(
            neighbor,
            sessions,
            rooms,
            instructors,
            time_config,
            weights=weights,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            constraints_config=constraints_config,
        )

        # Never accept an increase in hard violations (including 0 -> >0)
        if neighbor.hard_violations > current.hard_violations or (current.hard_violations == 0 and neighbor.hard_violations > 0):
            temp *= cool
            history.append(best.fitness_score)
            continue

        delta = neighbor.fitness_score - current.fitness_score
        if delta >= 0 or (temp > 0.05 and rng.random() < math.exp(delta / temp)):
            current = neighbor
            if (current.hard_violations, -current.fitness_score) < (best.hard_violations, -best.fitness_score):
                best = current.clone()

        temp *= cool
        history.append(best.fitness_score)

    return {
        "chromosome": best,
        "convergence_history": history,
    }
