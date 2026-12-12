"""
Hybrid AI Timetable Generation Pipeline (scheduler.py).
Combines:
1. Credit-hour expansion & pre-generation input validation
2. DSatur Graph Coloring heuristic with student-gap compaction
3. Genetic Algorithm population evolution (preserving immutable instructor/lab-engineer bindings)
4. Simulated Annealing local refinement
5. Strict Hard-Constraint Validation (zero clashes, Friday/break compliance)
6. Student-Centric Multi-Objective Fitness & Canonical Time-Based Entry Generation
"""

from __future__ import annotations

import time
from typing import Any, Dict, List, Optional

from .chromosome import SessionGene, TimetableChromosome
from .constraints import (
    ScheduleSession,
    TimeSlotConfig,
    diagnose_unplaceable_session,
    expand_sections_to_sessions,
    format_minutes_24h,
    normalize_rooms_input,
    parse_time_to_minutes,
    validate_pre_generation_inputs,
)
from .fitness import OptimizationWeights, evaluate_timetable_fitness, normalize_unavailable_slots_map
from .genetic_algorithm import run_genetic_algorithm
from .graph_coloring import dsatur_construct_schedule
from .simulated_annealing import run_simulated_annealing
from .tabu_search import run_tabu_search_reschedule
from .validator import validate_timetable_assignments


def convert_chromosome_to_canonical_entries(
    chromosome: TimetableChromosome,
    sessions: List[ScheduleSession],
    rooms: List[Dict[str, Any]],
    time_config: TimeSlotConfig,
) -> List[Dict[str, Any]]:
    """Build exact canonical time-based session entries for UI matrix, DB persistence, and exports."""
    room_by_id = {r["id"]: r for r in rooms if r.get("id")}
    entries: List[Dict[str, Any]] = []

    for sess in sessions:
        gene = chromosome.genes.get(sess.session_id)
        if not gene:
            continue
        gene.sync_timing(sess, time_config)
        room = room_by_id.get(gene.room_id, {})
        start_24 = format_minutes_24h(gene.start_min)
        end_24 = format_minutes_24h(gene.end_min)
        dur = max(1, gene.end_min - gene.start_min)
        anchor = time_config.get_slot(gene.day, gene.slot_index)

        entries.append(
            {
                "sessionId": sess.session_id,
                "sectionId": sess.section_id,
                "courseId": sess.course_id,
                "courseCode": sess.course_code,
                "courseTitle": sess.course_title,
                "sessionType": sess.session_type,
                "componentType": sess.component_type,
                "courseType": sess.course_type,
                "lectureCreditHours": sess.lecture_credit_hours,
                "labCreditHours": sess.lab_credit_hours,
                "creditHours": sess.credit_hours,
                "meetingIndex": sess.meeting_index,
                "meetingsTotal": sess.meetings_total,
                "isLab": sess.is_lab,
                "isSplitLab": sess.is_split_lab,
                "isExtendedLecture": sess.is_extended_lecture,
                "isSplitExtendedLecture": sess.is_split_extended_lecture,
                "batchId": None if sess.elective_group_id else sess.batch_id,
                "batchCode": sess.batch_code,
                "departmentId": sess.department_id,
                "departmentCode": sess.department_code,
                "sectionCode": sess.section_code,
                "electiveGroupId": sess.elective_group_id,
                "electiveGroupName": sess.elective_group_name,
                "electiveGroupCode": sess.elective_group_code,
                "enrolledCount": sess.enrolled_count,
                "enrolledStudentIds": list(sess.enrolled_student_ids),
                "instructorId": sess.instructor_id,
                "instructorName": sess.instructor_name,
                "labEngineerId": sess.lab_engineer_id,
                "labEngineerName": sess.lab_engineer_name,
                "roomId": gene.room_id,
                "roomCode": room.get("code") or gene.room_id,
                "roomName": room.get("name") or room.get("code") or gene.room_id,
                "day": gene.day,
                "slotIndex": gene.slot_index,
                "coveredSlots": list(gene.covered_slots),
                "startTime": start_24,
                "endTime": end_24,
                "startMinutes": gene.start_min,
                "endMinutes": gene.end_min,
                "durationMinutes": dur,
                "isLocked": sess.is_locked or gene.is_locked,
                "slotSource": anchor.slot_source if anchor else ("friday_special" if gene.day == "Fri" else "regular"),
                "sharedGroupIds": list(sess.shared_group_ids),
            }
        )

    day_rank = {d: idx for idx, d in enumerate(time_config.working_days)}
    entries.sort(key=lambda e: (day_rank.get(e["day"], 99), e["startMinutes"], e["courseCode"], e["sectionCode"]))
    return entries


def convert_chromosome_to_section_assignments(
    chromosome: TimetableChromosome,
    sessions: List[ScheduleSession],
    time_config: Optional[TimeSlotConfig] = None,
) -> Dict[str, Dict[str, Any]]:
    cfg = time_config or TimeSlotConfig()
    section_assignments: Dict[str, Dict[str, Any]] = {}
    for sess in sessions:
        gene = chromosome.genes.get(sess.session_id)
        if not gene:
            continue
        gene.sync_timing(sess, cfg)
        start_time = format_minutes_24h(gene.start_min)
        end_time = format_minutes_24h(gene.end_min)
        entry = section_assignments.setdefault(
            sess.section_id,
            {
                "roomId": gene.room_id,
                "day": gene.day,
                "startTime": start_time,
                "endTime": end_time,
                "startMinutes": gene.start_min,
                "endMinutes": gene.end_min,
                "durationMinutes": max(1, gene.end_min - gene.start_min),
                "instructorId": sess.instructor_id,
                "labEngineerId": sess.lab_engineer_id,
                "componentType": sess.component_type,
                "meetings": [],
            },
        )
        entry["meetings"].append(
            {
                "sessionId": sess.session_id,
                "meetingIndex": sess.meeting_index,
                "day": gene.day,
                "startTime": start_time,
                "endTime": end_time,
                "durationMinutes": max(1, gene.end_min - gene.start_min),
                "roomId": gene.room_id,
            }
        )
        if sess.meeting_index == 0:
            entry["roomId"] = gene.room_id
            entry["day"] = gene.day
            entry["startTime"] = start_time
            entry["endTime"] = end_time
            entry["startMinutes"] = gene.start_min
            entry["endMinutes"] = gene.end_min
            entry["durationMinutes"] = max(1, gene.end_min - gene.start_min)
        elif sess.meeting_index == 1:
            entry["secondDay"] = gene.day
            entry["secondStartTime"] = start_time
            entry["secondEndTime"] = end_time
        elif sess.meeting_index == 2:
            entry["thirdDay"] = gene.day
            entry["thirdStartTime"] = start_time
            entry["thirdEndTime"] = end_time
    return section_assignments


def _extract_seed_tuples_for_tabu(
    current_assignments: Any,
    sessions: List[ScheduleSession],
    norm_rooms: List[Dict[str, Any]],
    time_config: TimeSlotConfig,
) -> Dict[str, tuple[str, str, str]]:
    """Extract (day, start_hhmm, room_id) per session_id from current assignments if supplied."""
    orig: Dict[str, tuple[str, str, str]] = {}
    default_room = str(norm_rooms[0]["id"]) if norm_rooms else "room-1"
    default_day = time_config.working_days[0] if time_config.working_days else "Mon"

    if isinstance(current_assignments, list):
        by_sid = {
            str(ent.get("sessionId")): ent
            for ent in current_assignments
            if isinstance(ent, dict) and ent.get("sessionId")
        }
        for sess in sessions:
            ent = by_sid.get(sess.session_id)
            if ent:
                day = str(ent.get("day") or default_day)[:3].capitalize()
                st = str(ent.get("startTime") or "09:00").split("-")[0].strip()
                try:
                    st = format_minutes_24h(parse_time_to_minutes(st))
                except Exception:
                    pass
                orig[sess.session_id] = (day, st, str(ent.get("roomId") or default_room))
    elif isinstance(current_assignments, dict):
        for sess in sessions:
            raw = current_assignments.get(sess.session_id)
            if isinstance(raw, tuple) and len(raw) >= 3:
                orig[sess.session_id] = (str(raw[0]), str(raw[1]), str(raw[2]))
                continue
            sec_assign = current_assignments.get(sess.section_id)
            if not isinstance(sec_assign, dict):
                continue
            meetings = sec_assign.get("meetings")
            matched = None
            if isinstance(meetings, list):
                for m in meetings:
                    if isinstance(m, dict) and (m.get("sessionId") == sess.session_id or m.get("meetingIndex") == sess.meeting_index):
                        matched = m
                        break
            if matched is not None:
                day = str(matched.get("day") or sec_assign.get("day") or default_day)[:3].capitalize()
                st = str(matched.get("startTime") or sec_assign.get("startTime") or "09:00")
                rm = str(matched.get("roomId") or sec_assign.get("roomId") or default_room)
            else:
                rm = str(sec_assign.get("roomId") or default_room)
                if sess.meeting_index == 0:
                    day = str(sec_assign.get("day") or default_day)[:3].capitalize()
                    st = str(sec_assign.get("startTime") or "09:00")
                elif sess.meeting_index == 1:
                    day = str(sec_assign.get("secondDay") or sec_assign.get("day") or default_day)[:3].capitalize()
                    st = str(sec_assign.get("secondStartTime") or sec_assign.get("startTime") or "09:00")
                else:
                    day = str(sec_assign.get("thirdDay") or sec_assign.get("day") or default_day)[:3].capitalize()
                    st = str(sec_assign.get("thirdStartTime") or sec_assign.get("startTime") or "09:00")
            try:
                st = format_minutes_24h(parse_time_to_minutes(st.split("-")[0].strip()))
            except Exception:
                pass
            orig[sess.session_id] = (day, st, rm)
    return orig


def run_hybrid_timetable_pipeline(
    sections: List[Dict[str, Any]],
    courses: List[Dict[str, Any]],
    rooms_raw: List[Any],
    student_groups: Optional[List[Dict[str, Any]]] = None,
    instructors: Optional[List[Dict[str, Any]]] = None,
    time_config: Optional[TimeSlotConfig] = None,
    weights: Optional[Any] = None,
    algorithm: str = "hybrid_dsatur_ga_sa",
    student_preferences: Optional[List[Dict[str, Any]]] = None,
    instructor_preferences: Optional[List[Dict[str, Any]]] = None,
    unavailable_instructor_slots: Optional[Any] = None,
    unavailable_room_slots: Optional[Any] = None,
    seed: int = 42,
    constraints_config: Optional[Dict[str, Any]] = None,
    hyperparameters: Optional[Dict[str, Any]] = None,
    current_assignments: Optional[Any] = None,
) -> Dict[str, Any]:
    t0 = time.perf_counter()
    cfg = time_config or TimeSlotConfig()
    norm_rooms = normalize_rooms_input(rooms_raw)
    w_dict = weights.to_dict() if hasattr(weights, "to_dict") else (weights if isinstance(weights, dict) else OptimizationWeights().to_dict())
    inst_list = instructors or []
    unavail_inst = normalize_unavailable_slots_map(unavailable_instructor_slots, inst_list)
    unavail_room = normalize_unavailable_slots_map(unavailable_room_slots, None)
    hp = hyperparameters if isinstance(hyperparameters, dict) else {}

    # Merge student group metadata into sections where batchCode / enrollment may be missing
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

    sessions = expand_sections_to_sessions(
        courses=courses,
        sections=enriched_sections,
        rooms=norm_rooms,
        instructors=inst_list,
        time_config=cfg,
    )
    pre_validation = validate_pre_generation_inputs(
        sessions=sessions,
        rooms=norm_rooms,
        instructors=inst_list,
        time_config=cfg,
        unavailable_instructor_slots=unavail_inst,
        unavailable_room_slots=unavail_room,
        constraints_config=constraints_config,
    )

    n_sess = len(sessions)
    if n_sess > 1500:
        default_pop, default_gen, default_sa = 4, 4, 20
        ga_deadline: Optional[float] = t0 + 6.0
        sa_deadline: Optional[float] = t0 + 9.0
    elif n_sess > 400:
        default_pop, default_gen, default_sa = 6, 6, 35
        ga_deadline = t0 + 8.0
        sa_deadline = t0 + 12.0
    else:
        default_pop = 12 if algorithm == "hybrid_dsatur_ga_sa" else 10
        default_gen = 12 if algorithm == "hybrid_dsatur_ga_sa" else 10
        default_sa = 70
        ga_deadline = None
        sa_deadline = None

    ga_pop = max(2, min(40, int(hp.get("populationSize") or hp.get("population_size") or default_pop)))
    ga_gen = max(1, min(40, int(hp.get("generations") or hp.get("gaGenerations") or default_gen)))
    crossover_rate = max(0.0, min(1.0, float(hp.get("crossoverRate") if hp.get("crossoverRate") is not None else (hp.get("crossover_rate") if hp.get("crossover_rate") is not None else 0.70))))
    mutation_rate = max(0.0, min(1.0, float(hp.get("mutationRate") if hp.get("mutationRate") is not None else (hp.get("mutation_rate") if hp.get("mutation_rate") is not None else 0.22))))
    elitism_count = max(1, min(ga_pop, int(hp.get("elitismCount") or hp.get("elitism_count") or 2)))
    sa_iters = max(1, min(300, int(hp.get("saIterations") or hp.get("sa_iterations") or default_sa)))
    initial_temp = max(1.0, min(100.0, float(hp.get("initialTemp") or hp.get("initial_temp") or 18.0)))
    cooling_rate = max(0.80, min(0.995, float(hp.get("coolingRate") or hp.get("cooling_rate") or 0.94)))
    tabu_iters = max(1, min(100, int(hp.get("tabuIterations") or hp.get("maxIterations") or 25)))
    tabu_tenure = max(1, min(30, int(hp.get("tabuTenure") or hp.get("tabu_tenure") or 7)))

    fitness_history: List[float] = []
    stages: List[Dict[str, Any]] = []

    if algorithm == "dsatur_only":
        s0 = time.perf_counter()
        best_chrom = dsatur_construct_schedule(
            sessions=sessions,
            rooms=norm_rooms,
            instructors=inst_list,
            time_config=cfg,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            student_preferences=student_preferences,
            weights=w_dict,
            seed=seed,
            constraints_config=constraints_config,
        )
        m0 = evaluate_timetable_fitness(
            best_chrom,
            sessions,
            norm_rooms,
            inst_list,
            cfg,
            weights=w_dict,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            constraints_config=constraints_config,
        )
        fitness_history = [best_chrom.fitness_score]
        stages.append({
            "stage": "DSatur Graph Coloring",
            "score": round(float(m0["totalScore"]), 2),
            "hardViolations": int(m0["hardViolations"]),
            "elapsedMs": round((time.perf_counter() - s0) * 1000.0, 2),
        })
    elif algorithm == "ga_only":
        s0 = time.perf_counter()
        ga_res = run_genetic_algorithm(
            sessions=sessions,
            rooms=norm_rooms,
            instructors=inst_list,
            time_config=cfg,
            weights=w_dict,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            seed_with_dsatur=False,
            population_size=ga_pop,
            generations=ga_gen,
            crossover_rate=crossover_rate,
            mutation_rate=mutation_rate,
            elitism_count=elitism_count,
            seed=seed,
            deadline=ga_deadline,
            constraints_config=constraints_config,
        )
        best_chrom = ga_res["chromosome"]
        fitness_history = ga_res["convergence_history"]
        stages.append({
            "stage": "Genetic Algorithm",
            "score": round(float(best_chrom.fitness_score), 2),
            "hardViolations": int(best_chrom.hard_violations),
            "elapsedMs": round((time.perf_counter() - s0) * 1000.0, 2),
        })
    elif algorithm == "ga_sa":
        s0 = time.perf_counter()
        ga_res = run_genetic_algorithm(
            sessions=sessions,
            rooms=norm_rooms,
            instructors=inst_list,
            time_config=cfg,
            weights=w_dict,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            seed_with_dsatur=False,
            population_size=ga_pop,
            generations=ga_gen,
            crossover_rate=crossover_rate,
            mutation_rate=mutation_rate,
            elitism_count=elitism_count,
            seed=seed,
            deadline=ga_deadline,
            constraints_config=constraints_config,
        )
        stages.append({
            "stage": "Genetic Algorithm",
            "score": round(float(ga_res["chromosome"].fitness_score), 2),
            "hardViolations": int(ga_res["chromosome"].hard_violations),
            "elapsedMs": round((time.perf_counter() - s0) * 1000.0, 2),
        })
        s1 = time.perf_counter()
        sa_res = run_simulated_annealing(
            initial_chromosome=ga_res["chromosome"],
            sessions=sessions,
            rooms=norm_rooms,
            instructors=inst_list,
            time_config=cfg,
            weights=w_dict,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            max_iterations=sa_iters,
            initial_temp=initial_temp,
            cooling_rate=cooling_rate,
            seed=seed + 1,
            deadline=sa_deadline,
            constraints_config=constraints_config,
        )
        best_chrom = sa_res["chromosome"]
        fitness_history = ga_res["convergence_history"] + sa_res["convergence_history"]
        stages.append({
            "stage": "Simulated Annealing",
            "score": round(float(best_chrom.fitness_score), 2),
            "hardViolations": int(best_chrom.hard_violations),
            "elapsedMs": round((time.perf_counter() - s1) * 1000.0, 2),
        })
    elif algorithm == "tabu_reschedule":
        s0 = time.perf_counter()
        orig_tuples = _extract_seed_tuples_for_tabu(current_assignments, sessions, norm_rooms, cfg)
        if len(orig_tuples) < len(sessions):
            seed_chrom = dsatur_construct_schedule(
                sessions=sessions,
                rooms=norm_rooms,
                instructors=inst_list,
                time_config=cfg,
                unavailable_instructor_slots=unavail_inst,
                unavailable_room_slots=unavail_room,
                student_preferences=student_preferences,
                weights=w_dict,
                seed=seed,
                constraints_config=constraints_config,
            )
            for sid, g in seed_chrom.genes.items():
                if sid not in orig_tuples:
                    orig_tuples[sid] = (g.day, format_minutes_24h(g.start_min), g.room_id)
        pre_val = validate_timetable_assignments(
            orig_tuples,
            sessions,
            norm_rooms,
            cfg,
            instructors=inst_list,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            constraints_config=constraints_config,
        )
        affected_sids = {sid for v in pre_val.violations for sid in v.session_ids}
        if not affected_sids:
            affected_sids = {s.session_id for s in sessions if not s.is_locked}
        repaired = run_tabu_search_reschedule(
            original_genes=orig_tuples,
            affected_session_ids=affected_sids,
            sessions=sessions,
            rooms=norm_rooms,
            time_config=cfg,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            weights=w_dict,
            instructors=inst_list,
            max_iterations=tabu_iters,
            tabu_tenure=tabu_tenure,
            constraints_config=constraints_config,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
        )
        # Convert tuple genes back into SessionGene objects so canonical/metric builders work uniformly
        best_chrom = TimetableChromosome()
        sess_by_id = {s.session_id: s for s in sessions}
        for sid, val in repaired.genes.items():
            sess = sess_by_id.get(sid)
            if isinstance(val, SessionGene):
                if sess:
                    val.sync_timing(sess, cfg)
                best_chrom.genes[sid] = val
            elif isinstance(val, tuple) and len(val) >= 3:
                day, start_t, rm_id = str(val[0]), str(val[1]), str(val[2])
                t_min = parse_time_to_minutes(start_t)
                day_slots = cfg.get_day_slots(day)
                slot_idx = 0
                best_diff = 10**9
                for sl in day_slots:
                    diff = abs(sl.start_min - t_min)
                    if diff < best_diff:
                        best_diff = diff
                        slot_idx = sl.slot_index
                gene = SessionGene(
                    session_id=sid,
                    day=day,
                    slot_index=slot_idx,
                    room_id=rm_id,
                    is_lab=sess.is_lab if sess else False,
                    is_locked=sess.is_locked if sess else False,
                )
                if sess:
                    gene.sync_timing(sess, cfg)
                best_chrom.genes[sid] = gene
        fitness_history = [float(repaired.fitness_score or 0.0)]
        stages.append({
            "stage": "Tabu Search Repair",
            "score": round(float(repaired.fitness_score or 0.0), 2),
            "hardViolations": int(repaired.hard_violations or 0),
            "elapsedMs": round((time.perf_counter() - s0) * 1000.0, 2),
        })
    else:
        # Default: hybrid_dsatur_ga_sa
        s0 = time.perf_counter()
        seed_chrom = dsatur_construct_schedule(
            sessions=sessions,
            rooms=norm_rooms,
            instructors=inst_list,
            time_config=cfg,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            student_preferences=student_preferences,
            weights=w_dict,
            seed=seed,
            constraints_config=constraints_config,
        )
        m_dsatur = evaluate_timetable_fitness(
            seed_chrom,
            sessions,
            norm_rooms,
            inst_list,
            cfg,
            weights=w_dict,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            constraints_config=constraints_config,
        )
        stages.append({
            "stage": "DSatur Seed",
            "score": round(float(m_dsatur["totalScore"]), 2),
            "hardViolations": int(m_dsatur["hardViolations"]),
            "elapsedMs": round((time.perf_counter() - s0) * 1000.0, 2),
        })
        s1 = time.perf_counter()
        ga_res = run_genetic_algorithm(
            sessions=sessions,
            rooms=norm_rooms,
            instructors=inst_list,
            time_config=cfg,
            weights=w_dict,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            initial_seed_chromo=seed_chrom,
            seed_with_dsatur=True,
            population_size=ga_pop,
            generations=ga_gen,
            crossover_rate=crossover_rate,
            mutation_rate=mutation_rate,
            elitism_count=elitism_count,
            seed=seed + 1,
            deadline=ga_deadline,
            constraints_config=constraints_config,
        )
        stages.append({
            "stage": "Genetic Algorithm",
            "score": round(float(ga_res["chromosome"].fitness_score), 2),
            "hardViolations": int(ga_res["chromosome"].hard_violations),
            "elapsedMs": round((time.perf_counter() - s1) * 1000.0, 2),
        })
        s2 = time.perf_counter()
        sa_res = run_simulated_annealing(
            initial_chromosome=ga_res["chromosome"],
            sessions=sessions,
            rooms=norm_rooms,
            instructors=inst_list,
            time_config=cfg,
            weights=w_dict,
            student_preferences=student_preferences,
            instructor_preferences=instructor_preferences,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
            max_iterations=sa_iters,
            initial_temp=initial_temp,
            cooling_rate=cooling_rate,
            seed=seed + 2,
            deadline=sa_deadline,
            constraints_config=constraints_config,
        )
        best_chrom = sa_res["chromosome"]
        fitness_history = ga_res["convergence_history"] + sa_res["convergence_history"]
        stages.append({
            "stage": "Simulated Annealing",
            "score": round(float(best_chrom.fitness_score), 2),
            "hardViolations": int(best_chrom.hard_violations),
            "elapsedMs": round((time.perf_counter() - s2) * 1000.0, 2),
        })

    fitness_metrics = evaluate_timetable_fitness(
        best_chrom,
        sessions,
        norm_rooms,
        inst_list,
        cfg,
        weights=w_dict,
        student_preferences=student_preferences,
        instructor_preferences=instructor_preferences,
        unavailable_instructor_slots=unavail_inst,
        unavailable_room_slots=unavail_room,
        constraints_config=constraints_config,
    )
    validation = validate_timetable_assignments(
        best_chrom,
        sessions,
        norm_rooms,
        cfg,
        instructors=inst_list,
        unavailable_instructor_slots=unavail_inst,
        unavailable_room_slots=unavail_room,
        constraints_config=constraints_config,
    )

    canonical_entries = convert_chromosome_to_canonical_entries(best_chrom, sessions, norm_rooms, cfg)
    section_assignments = convert_chromosome_to_section_assignments(best_chrom, sessions, cfg)

    # Accurate section completion tracking & unplaced diagnostics
    sessions_by_sec: Dict[str, List[ScheduleSession]] = {}
    for sess in sessions:
        sessions_by_sec.setdefault(sess.section_id, []).append(sess)
    fully_placed_sections: List[str] = []
    partial_sections: List[Dict[str, Any]] = []
    for sec_id, sec_list in sessions_by_sec.items():
        placed_in_sec = sum(1 for s in sec_list if s.session_id in best_chrom.genes)
        if placed_in_sec == len(sec_list):
            fully_placed_sections.append(sec_id)
        elif placed_in_sec > 0:
            partial_sections.append({
                "sectionId": sec_id,
                "placedMeetings": placed_in_sec,
                "requiredMeetings": len(sec_list),
            })

    unplaced_sessions: List[str] = [s.session_id for s in sessions if s.session_id not in best_chrom.genes]
    unplaced_diagnostics: List[Dict[str, Any]] = [
        diagnose_unplaceable_session(
            sess=s,
            rooms=norm_rooms,
            time_config=cfg,
            unavailable_instructor_slots=unavail_inst,
            unavailable_room_slots=unavail_room,
        )
        for s in sessions
        if s.session_id not in best_chrom.genes
    ]

    placed_count = len(fully_placed_sections)
    total_sections = len(sections)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    algorithm_execution = {
        "algorithm": algorithm,
        "seed": seed,
        "hyperparameters": {
            "populationSize": ga_pop,
            "generations": ga_gen,
            "crossoverRate": crossover_rate,
            "mutationRate": mutation_rate,
            "elitismCount": elitism_count,
            "saIterations": sa_iters,
            "initialTemp": initial_temp,
            "coolingRate": cooling_rate,
            "tabuIterations": tabu_iters,
            "tabuTenure": tabu_tenure,
        },
        "stages": stages,
        "totalElapsedMs": elapsed_ms,
    }

    return {
        "algorithm": algorithm,
        "feasible": validation.is_valid,
        "hardConstraintViolations": validation.hard_violation_count,
        "totalSessions": len(sessions),
        "placedSessions": len(best_chrom.genes),
        "placedCount": placed_count,
        "unplacedCount": max(0, total_sections - placed_count),
        "fullyPlacedSections": placed_count,
        "partialSections": partial_sections,
        "unplacedSessions": unplaced_sessions,
        "unplacedDiagnostics": unplaced_diagnostics,
        "softPenaltyTotal": fitness_metrics.get("softPenaltyTotal", 0.0),
        "softPenaltyBreakdown": fitness_metrics.get("softPenaltyBreakdown", {}),
        "algorithmExecution": algorithm_execution,
        "executionTimeMs": elapsed_ms,
        "timeConfig": cfg.to_metadata(),
        "preValidation": pre_validation,
        "fitness": fitness_metrics,
        "fitnessHistory": [round(val, 2) for val in fitness_history],
        "validationReport": validation.to_dict(),
        "entries": canonical_entries,
        "assignments": section_assignments,
    }
