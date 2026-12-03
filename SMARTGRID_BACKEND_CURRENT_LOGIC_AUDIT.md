# SmartGrid AI — Complete Backend Logic Audit Report

**Audit Scope:** Strictly read-only code-level investigation of the existing SmartGrid AI timetable generation, optimization, validation, BR/student voting, faculty workflows, and Supabase persistence architecture.  
**Audit Ground Truth:** Derived exclusively from direct static inspection of the current backend (`backend/app/**`), database schema (`FINAL_SUPABASE_SCHEMA.sql`), and connected frontend API consumers (`frontend/src/**`). Zero files were modified, no sample data was generated, no timetable runs were executed, and the `usman` git branch was not accessed.

**Legend Used Throughout This Report:**
- **[Fully Implemented]** — End-to-end logic exists across API, solver/service, and database persistence as written.
- **[Partial / Fragile]** — Implemented for standard paths but contains edge-case flaws, silent fallbacks, or partial enforcement.
- **[Bypassed / Disconnected]** — Data or UI controls exist in storage/API, but the downstream solver or workflow never reads or enforces them.
- **[Missing]** — Expected logic or safeguard does not exist in the codebase.

---

## Executive Summary Pipeline Matrix

| Pipeline Stage | Entry Function / Location | Status | Key Reality Check |
| :--- | :--- | :--- | :--- |
| **1. Request Auth & Scoping** | `run_optimization` (`backend/app/routers/optimization.py:288`) | [Partial / Fragile] | Institution-scoped via `scoped_uni_id`, but backend ignores `term_id` and accepts client-supplied `courses`/`sections`/`groups` that override DB rows (`deps.py:1242-1248`). |
| **2. Readiness Gate (HTTP 422)** | `validate_sections_for_optimization` (`backend/app/services/assignment_validation.py:1245`) | [Partial / Fragile] | Blocks missing staff/unavailable pinned lab, but lets `instructorId` substitute for `labEngineerId` on lab sessions (`line 1277`). |
| **3. Session Expansion** | `expand_sections_to_sessions` (`backend/app/optimization/constraints.py:815`) | [Partial / Fragile] | Expands `1 CR lec = 1h`, `1 CR lab = 3h`. Overwrites `ScheduleSession.instructor_id` on lab sessions with `lab_engineer_id`, erasing supervising lecture faculty from `timetable_entries` (`lines 1011-1013`). |
| **4. Pre-Gen Feasibility Check** | `validate_pre_generation_inputs` (`constraints.py:1153`) | [Partial / Fragile] | Non-blocking: only writes warnings/errors into `optimization_runs.parameters["preValidation"]`; never aborts generation (`scheduler.py:217-222`). |
| **5. Constructive Solver** | `dsatur_construct_schedule` (`graph_coloring.py:214`) | [Partial / Fragile] | Single-pass greedy priority heuristic (`heapq`) with zero backtracking or CSP propagation; unplaceable sessions are silently skipped (`lines 462-466`). |
| **6. Metaheuristic Refinement** | `run_genetic_algorithm` / `run_simulated_annealing` (`scheduler.py:224-366`) | [Partial / Fragile] | Hardcoded iteration budgets (`12/12/70`, `6/6/35`, or `4/4/20`); ignores request `hyperparameters` and DB `scheduling_constraints`. Route `tabu_reschedule` silently falls back to `hybrid_dsatur_ga_sa`. |
| **7. Adaptive Rescheduling** | `report_disruption_and_reschedule` (`rescheduling.py:42`) | [Partial / Fragile] | Uses genuine Tabu Search (`tabu_search.py`), but falls back to hardcoded `"inst-turing"` / `"room-1"` and `approve_rescheduling_proposal` bypasses hard-conflict checks & validation reports. |
| **8. Voting Aggregation** | `aggregate_approved_voting_preferences` (`preference_aggregator.py:275`) | [Partial / Fragile] | Integrates closed admin-approved polls via `deps.py:839-875`, but injects synthetic default preferences for unvoted categories, uses substring keyword matching, and lacks term/consumption expiry. |
| **9. Validation & Persistence** | `run_optimization` & `_generate_and_store_validation_report` (`timetables.py:636`) | [Partial / Fragile] | Persists normalized `timetable_entries` as `draft`. However, `PATCH /entries` permits saving conflicts onto `published` timetables, and DB errors silently mask into `institution_data` JSON. |

---

## PART 1 — Current Timetable Generation Pipeline

When an administrator clicks **Generate Timetable** in `frontend/src/components/GenerateScreen.tsx:536` (`handleStartGeneration`), the frontend sends `POST /api/optimization/run` via `solveOptimizationApi` (`GenerateScreen.tsx:685`). Below is the exact step-by-step execution trace across all 18 operational dimensions.

### 1. Where Academic Data Is Fetched (`backend/app/deps.py:719-1266`)
`run_optimization` (`optimization.py:294`) calls `load_university_optimization_inputs(uni_id, body)`:
1. **Direct Supabase queries (`deps.py:745-814, 876-877`)** read:
   - `institutions` (1 row by `id`)
   - `courses`, `course_sessions`, `classrooms`, `laboratories`, `room_equipment_capacities`, `batches`, `instructors`, `departments`, `academic_programs`
   - `course_enrollments` (swallows exceptions silently to `[]` at `deps.py:803-804`)
   - `student_preferences`, `instructor_preferences`, `instructor_availability`
   - Approved BR voting polls via `aggregate_approved_voting_preferences` (`deps.py:839-844`)
2. **Client Override Precedence (`deps.py:1242-1248`) — [Partial / Fragile]**:
   - After loading and normalizing everything from Supabase, `load_university_optimization_inputs` checks if the HTTP request `body` sent non-empty lists for `courses`, `sections`, `classrooms`, `studentGroups`, or `instructors`.
   - If non-empty arrays are provided by the frontend (`GenerateScreen.tsx:438-517` sends full arrays every time!), **the request body replaces the DB-loaded `courses`, `sections`, `rooms_raw`, `student_groups`, and `instructors` verbatim** (`deps.py:1242-1246`). Similarly, `studentPreferences` and `instructorPreferences` override DB even if passed as an empty list `[]` (`deps.py:1247-1248`).
   - Consequently, backend generation runs primarily on client-assembled state rather than authoritative server DB queries unless those keys are omitted.

### 2. How Universities and Departments Are Scoping-Controlled
- **Institution Scoping — [Fully Implemented]**: `scoped_uni_id(auth_user, body.get("universityId"))` (`deps.py:63-75`) restricts non-`super_admin` callers to `auth_user["institutionId"]` and returns HTTP `403` on mismatch. All Supabase queries inside `load_university_optimization_inputs` filter by `institution_id = eq.{university_id}`.
- **Department & Term Scoping — [Missing] in Backend**:
  - `load_university_optimization_inputs` has **zero `term_id` or `department_id` filtering** (`deps.py:751-795`). Even though `GenerateScreen.tsx` lets admins select `selectedTermIds` and switch between `whole_university`, `department_wise`, and `custom_cohorts` (`GenerateScreen.tsx:67, 83-107`), `buildFullBackendPayload` (`GenerateScreen.tsx:438-517`) **does not even include `termId` or `scopeMode` in the JSON payload**!
  - Department filtering only happens client-side inside `GenerateScreen.tsx:590-609` before sending the `studentGroups`, `courses`, and `sections` override lists. If someone calls `POST /api/optimization/run` without client arrays, the backend loads all courses and sessions across **every department and every academic term** in the university.
  - Because `GenerateScreen.tsx:450` sends *all* `targetStore.instructors` even in `department_wise` mode, cross-department shared instructors appear in `inputs["instructors"]`, whereas cross-department occupied timetables from other already-scheduled departments are **not** passed as busy intervals (`unavailable_instructor_slots` / `unavailable_room_slots` do not block previously published sessions of non-selected departments).

### 3. How Cohorts, Programs, Batches, and Sections Are Represented
- **Schema Overloading — [Partial / Fragile]**: `FINAL_SUPABASE_SCHEMA.sql` contains `departments`, `academic_programs` (`263-293`), `batches` (`295-321`), and `course_sessions` (`451-499`), with **no `cohorts` table and no `sections` table**.
- **`batches` Represents Individual Student Sections**: Each `batches` row stores a cohort-program-section tuple (`batch_code="2K25"`, `program_id`, `section="A"`, `code="2K25-CS-A"`). `resolve_batch_department_id` (`deps.py:611-654`) infers a batch's department via a 5-tier fallback chain (exact `department_code` -> splitting `batch.code` by `-` -> `program_id` -> stripping degree prefixes like `BSCS -> CS` -> single-department fallback).
- **Multi-Section Splitting Heuristic (`constraints.py:900-917, 1079-1104`)**:
  - Inside `expand_sections_to_sessions`, the solver pre-scans `sections` by `batch_id`. Only if a single `batch_id` appears with more than 1 distinct `sectionCode` does it generate composite `cohort_keys` of the form `f"{batch_id}::sec::{base_sc}"` (expanding `"ALL"` to all seen sections, or `"A+B"` / `"A/B"` to multiple keys).
  - If `batch_id` already corresponds 1-to-1 with a single section (e.g., `2K25-CS-A`), `cohort_keys` is simply `[batch_id, *shared_group_ids]`.

### 4. How Courses and Credit Hours Are Interpreted (`constraints.py:775-812`)
- `_infer_course_components(course)` enforces the Pakistani/HEC credit-hour convention:
  - **Lecture**: `1 credit hour = 1 hour/week` (1 weekly meeting of `period_length_minutes`, default `50m`).
  - **Lab**: `1 credit hour = 3 hours/week` (1 weekly continuous block of `lab_duration_minutes`, default `180m`).
- Precedence when inferring credits (`constraints.py:786-801`):
  1. `lectureCredits` / `lecture_credit_hours` and `labCredits` / `lab_credit_hours`
  2. `lectureHours` / `lecture_hours_per_week` and `labHours` / `lab_hours_per_week` (lab credits computed as `round(lab_h / 3)`)
  3. Total `creditHours` fallback (`lec_cr = credits, lab_cr = 0` unless `courseType == "lab"` or code ends with `"-L"`).
- **DB-Path Course-to-Batch Matching (`deps.py:1020-1115` & `657-716`)**:
  - When `course_sessions` already exist for a non-elective course, `deps.py` preserves them and backfills any missing lecture or lab companion record in memory (`sec-{c_id}-{b_id}-{base_sec}-lec/lab`).
  - When a non-elective course has **no** `course_sessions` rows, `resolve_matching_batches_for_course` (`deps.py:657-716`) matches via `assigned_batch_id` -> `course_enrollments` -> department + semester match (falling back to all batches in single-department or unmapped setups).
  - During `run_optimization` (`optimization.py:422-474`), any newly synthesized canonical `course_sessions` records are upserted into Supabase `course_sessions` before `timetable_entries` are inserted.

### 5. How Lecture and Laboratory Sessions Are Expanded (`constraints.py:815-1150`)
`expand_sections_to_sessions` turns each section offering into atomic `ScheduleSession` objects:
- **Pre-Expanded Atomic Sections (`lines 949-956`)**: If `isAtomicSession=True` (for example after `collapseSplitSectionsForSolver` or hydrated single-meeting sections) or `sessionsPerWeek == 1`, creates **1** `ScheduleSession` keeping `section.id` unchanged (`sess_id = sec_id`). Note: `meetings_count` is 1, so `sessionsPerWeek` on split/atomic sections skips multi-meeting expansion.
- **Labs (`lines 957-970`)**:
  - Calculates `blocks_needed = max(1, round(total_lab_hours / 3))` (minimum `explicit_meetings` if higher).
  - If `allow_split` (`lab_split_allowed` or `labSessionMode == "split_allowed"`) **AND** `sec.get("preferSplitLab")` is truthy, splits each 3h lab into **two 90-minute blocks** (`is_split_lab = True`, `sess_id = f"{sec_id}_m{m_idx}"`). Otherwise creates continuous `cfg.lab_duration_minutes` (default 180m) blocks (`is_split_lab = False`).
- **Lectures (`lines 971-992`)**:
  - Creates `lec_hours` separate single-period sessions (`durations = [unit_dur] * meetings_count`) unless `preferDoubleLecture` is enabled (`cfg.period_length_minutes * 2 + cfg.short_break_minutes`).
  - Multi-meeting sessions get synthetic IDs `{sec_id}_m0`, `{sec_id}_m1`, `{sec_id}_m2` (`line 1052`).

### 6. How Instructors, Lab Engineers, and Rooms Are Assigned
- **Fixed Assignment / No Autonomous Staff Reassignment — [Fully Implemented]**: Neither DSatur, GA, SA, nor Tabu Search ever modifies `ScheduleSession.instructor_id` or `lab_engineer_id` (`chromosome.py:60`). Rooms are chosen strictly from `get_compatible_rooms` / `_is_room_compatible` (`constraints.py:724-772`, `graph_coloring.py:130-147`) enforcing `is_available`, room type (`"lab"` vs non-`"lab"`), `capacity >= expected_students`, `required_equipment` subset match, and pinned `assigned_lab_id`.
- **CRITICAL DEFECT 1 — Lab `instructor_id` Overwrite (`constraints.py:1011-1013` & `optimization.py:242-270`)**:
  - Inside `expand_sections_to_sessions`:
    ```python
    if is_lab:
        primary_staff_id = str(assigned_course_lab_eng or assigned_course_inst or "")
        lab_eng_id = str(assigned_course_lab_eng or primary_staff_id or "") or None
    ```
  - This **overwrites `ScheduleSession.instructor_id` with the Lab Engineer's ID** (or copies `instructor_id` into `lab_eng_id` if no lab engineer was assigned).
  - When `_build_timetable_entries_from_canonical` persists to `timetable_entries` (`optimization.py:242-270`), both `timetable_entries.instructor_id` and `timetable_entries.lab_engineer_id` store the Lab Engineer's ID, **losing the supervising course faculty's `instructor_id` on lab `timetable_entries` rows**. Furthermore, `validate_sections_for_optimization` (`assignment_validation.py:1277`) allows a Lecture Instructor to satisfy the Lab Engineer check (`staff_id = eng_id or inst_id`), masking unassigned lab engineers.

### 7. Available Days and Time Slots (`constraints.py:20-589`)
- `canonicalize_working_days` (`constraints.py:20-31`) enforces `Mon -> Tue -> Wed -> Thu -> Fri -> Sat -> Sun` with **Friday always rightmost among Mon–Fri**.
- `_build_day_slots` (`constraints.py:249-288`) generates sequential slots from `day_start_time` (default `09:00`) to `day_end_time` (default `17:00`) using `step_minutes = period_length_minutes + short_break_minutes` (default `50 + 10 = 60`), skipping across the single `midday_break_start`..`midday_break_end` (`13:00`..`14:00`).
- **Continuous Block Placement (`compute_session_window`, `constraints.py:426-489`)**:
  - Labs require contiguous slots all sharing the same `session` (`"Morning"` or `"Afternoon"`, blocking spans across midday/Jummah break at `lines 454-456`).
  - For labs `>= 165m` on non-compressed days (`lines 460-462`), `end_min` is extended to `max(end_min, start_min + duration_minutes)` so a 3h lab starting at `09:00` with 60m slot steps ends cleanly at `12:00` rather than `11:50`, provided `end_min <= day_close` and it does not intersect any break.
- **[Bypassed / Disconnected] Custom Breaks**: `institutions.custom_breaks` is exposed in workspace API payloads (`institutions.py:39-66`), **but `load_university_optimization_inputs` (`deps.py:1169-1231`) and `TimeSlotConfig` completely ignore `custom_breaks`**—only a single `midday_break` per regular day is modeled.

### 8. Friday Configuration Handling (`constraints.py:137-177, 290-399`)
- Supports three `friday_mode` values: `"jummah_break"` (Morning slots -> Jummah break `[friday_break_start, friday_break_end]` -> Afternoon slots), `"morning_only"` (closes at `friday_closing_time`), and `"standard"`.
- Supports `friday_compression_scope` (`"none"`, `"before_jummah"`, `"after_jummah"`, `"all_day"`), shrinking slots to `friday_period_length` (default `40m`, clamped `<= period_length_minutes`) and `friday_short_break` (`5m`).
- Supports allowlists `friday_allowed_batches` and `friday_allowed_departments` (`is_friday_eligible`, `lines 381-398`). If non-empty, non-matching batches/departments get zero valid Friday slots (`get_valid_start_slots_for_session` returns `[]`), and placing them on Friday triggers a `friday_policy_violation` hard error (`validator.py:168-176`).

### 9. Student Conflict Detection
- Each session has `student_group_keys` (`[batch_id]` or `[f"{batch_id}::sec::{sec}"]`, plus `shared_group_ids` for combined/elective sections, `constraints.py:641-648`).
- Both solvers (`graph_coloring.py:493`, `genetic_algorithm.py:97, 138`, `simulated_annealing.py:140`, `tabu_search.py:226`) and evaluators (`fitness.py:448-452`, `validator.py:392-406`) detect student conflicts using **exact minute-interval overlap**: `start_a < end_b and start_b < end_a` per `(group_key, day)`.
- **Limitation**: Student-level elective cross-registration (`course_enrollments` at the individual student level) does not exist in `FINAL_SUPABASE_SCHEMA.sql` (`course_enrollments` maps `(course_id, batch_id)` only), and `cohort_keys` only isolates sections if multiple sections share the exact same `batch_id` (`constraints.py:900-917, 1081-1082`).

### 10. Staff and Room Conflict Detection
- **Staff Overlap & Unavailability**:
  - Tracked across all IDs in `sess.staff_ids` (`[instructor_id, lab_engineer_id]`). Minute-interval overlaps checked per `(staff_id, day)`.
  - `instructor_availability` (`is_available = false`) + inline `unavailableSlots` are normalized (`fitness.py:141-160`) into `preparse_unavailable_map` and checked via `is_parsed_slot_blocked` (`fitness.py:98-118`). Note a **subtle edge case**: `_parse_slot_token` (`fitness.py:12-69`) extracts only the **start minute** of a string like `"Mon-14:00"` or `"Mon - 9:00 - 9:50 AM"` (`start_min <= b_val < end_min`), so if an unavailability entry only gives a single start timestamp inside a slot or has malformed range text, partial overlaps before `b_val` can be missed if not slot-aligned.
- **Room Overlap, Availability & Pinning**:
  - Minute-interval overlap checked per `(room_id, day)`.
  - `is_available`, room type, `expected_students <= capacity`, `required_equipment`, and `assigned_lab_id` are all checked.
  - **Gap**: `unavailable_room_slots` is initialized empty `{}` in `deps.py:1259` unless passed in the HTTP request body; there is **no `room_availability` DB table** in `FINAL_SUPABASE_SCHEMA.sql` or loaded from Supabase.

### 11. Candidate Schedule Generation
- **`dsatur_only` (`scheduler.py:242-266`)**: Single deterministic run of `dsatur_construct_schedule(..., randomize_ties=False)`.
- **`hybrid_dsatur_ga_sa` (default, `scheduler.py:321-366`)**:
  1. Generates 1 deterministic DSatur seed (`seed=42`).
  2. Builds remaining initial GA population (`ga_pop - 1`) using randomized DSatur (`randomize_ties=True`) in `run_genetic_algorithm` (`genetic_algorithm.py:889-906`).
  3. Evolves for `ga_gen` generations, then refines the best individual with `run_simulated_annealing` for `sa_iters` steps.
- **`ga_only` / `ga_sa` (`scheduler.py:267-319`)**: Initializes population with `_construct_random_individual` (`genetic_algorithm.py:778-847`), which picks random days/slots/rooms and calls `_repair_conflicts`, then runs GA (and optional SA).
- **Hardcoded Budgets & Ignored Inputs (`scheduler.py:224-238`, `optimization.py:314`)**:
  - Iteration sizes are hardcoded by session count:
    - `<= 400` sessions: `ga_pop = 12` (10 for `ga_only`/`ga_sa`), `ga_gen = 12` (10), `sa_iters = 70`, no deadline.
    - `401–1500` sessions: `ga_pop = 6, ga_gen = 6, sa_iters = 35`, GA deadline `+8.0s`, SA deadline `+12.0s`.
    - `> 1500` sessions: `ga_pop = 4, ga_gen = 4, sa_iters = 20`, GA deadline `+6.0s`, SA deadline `+9.0s`.
  - `hyperparameters` from the HTTP request (`optimization.py:314`) is saved into `optimization_runs.parameters` JSON **and never passed to `run_hybrid_timetable_pipeline`**!

### 12. Optimization Algorithms Used
- `ALLOWED_ALGORITHMS = {"dsatur_only", "ga_only", "ga_sa", "hybrid_dsatur_ga_sa", "tabu_reschedule"}` (`optimization.py:38`).
- **Dead Route Bug**: `"tabu_reschedule"` is accepted by `/api/optimization/run`, **but `scheduler.py:242-366` has no branch for `"tabu_reschedule"`**—it hits the `else:` block and silently runs `hybrid_dsatur_ga_sa` while recording `algorithm_used = "tabu_reschedule"` in `timetable_versions` and `optimization_runs` (`optimization.py:360, 507`)! Genuine Tabu Search is **only** invoked via `/api/rescheduling/disruptions` (`rescheduling.py:107 -> rescheduler.py:199 -> tabu_search.py:58`).
- `/api/optimization/compare` (`optimization.py:632` -> `evaluation.py:19`) compares `dsatur_only`, `ga_only`, `ga_sa`, and `hybrid_dsatur_ga_sa` in memory without persisting DB rows.

### 13. Hard and Soft Constraints
- **Hard Constraints Checked (`fitness.py:328-456` & `validator.py:146-407`)**:
  1. Unplaced sessions (`session_id not in chromosome.genes`)
  2. Non-working day or Friday policy violation (`not sess.friday_eligible`)
  3. Outside operating hours / closing time / break intersection (`compute_session_window(...) is None`)
  4. Missing or unavailable room (`is_available == False`)
  5. Room type mismatch (`is_lab` vs `"lab" in r_type`)
  6. Room capacity exceeded (`expected_students > capacity`)
  7. Pinned lab mismatch (`sess.assigned_lab_id and gene.room_id != sess.assigned_lab_id`)
  8. Missing required room equipment (`required_equipment` not subset of `room.equipment`)
  9. Staff unavailability slot overlap (`parsed_unavail_inst`)
  10. Room unavailability slot overlap (`parsed_unavail_room`)
  11. Multiple single-period (`<95m`) lectures of the same course-section on the same day (`same_day_duplicate_course_meeting`, when `meetings_total <= eligible_days`)
  12. Staff interval collision (instructor & lab engineer)
  13. Room interval collision
  14. Student cohort / shared group interval collision
  *(Plus post-persistence `entry_metadata` checks in `validator.py:197-238`.)*
- **Soft Objectives (`fitness.py:457-710`)**:
  - Student gap minimization (`totalIdleMinutes`, `gapCount`, `longestGapMinutes > 90`, `overlongRuns > 240m`, early `<08:30`, late `>=16:45`, compactness ratio, attendance day count for small loads `<=8` sessions)
  - Rawlsian student fairness (`least_satisfied_batch * 0.80 + bottom_pair_mean * 0.20`, idle & score spread across batches)
  - Student voted/submitted preferences (`preferred_time_window`, `avoid_early_8am`, `avoid_late_after_4pm`, `max_acceptable_gap_minutes`, `preferred_free_day`, `preferred_lab_window`, `break_schedule_preference`)
  - Same-course daily spread soft penalty (`same_course_bunching * 2.5` at `fitness.py:579`, *even when not covered by #11 above*)
  - Instructor workload & preference balance (`max_weekly_hours`, `max_daily_classes`, `preferred_days`)
  - Room utilization (`55.0 + raw_util * 0.9`)
- **[Bypassed / Disconnected] `scheduling_constraints` Table**:
  - The database has a full `scheduling_constraints` table (`FINAL_SUPABASE_SCHEMA.sql:651`), CRUD endpoints in `catalog.py:1680-1763`, workspace serialization in `institutions.py:138, 462-481`, and UI toggles (`GenerateScreen.tsx:26`). **However, `load_university_optimization_inputs` never queries `scheduling_constraints`, and no solver/validator reads custom rule rows or enabled/weight flags from it.**

### 14. Fitness and Satisfaction Evaluation (`fitness.py:296-761`)
- Soft total combines weighted normalized terms (`fitness.py:691-709`), then subtracts **`18.0` per hard violation** (`total_score = round(max(0.0, normalized_soft - hard_violations * 18.0), 2)` at `line 712`).
- **Two Concrete Fitness Bugs Found**:
  1. **Overlong-Run Loop Bug (`fitness.py:227-255`)**: In `evaluate_student_gaps`, when consecutive classes overlap or touch (`curr_s <= prev_e` at `line 232`), `continue` jumps to the next iteration *before* line 253 (`if run_mins > 240: batch_overlong_runs += 1`). If a day's classes are back-to-back with `0` gap or touch on the last class, `>240` min marathons can miss being counted!
  2. **Early `<08:30` / Late Double-Counting & Unvoted Category Defaults (`fitness.py:483-484, 500-541`)**: Every batch already loses `-2.5` per `<08:30` class and `-3.0` per `>=16:45` class (`lines 483-484`), **and** if any student preference exists (even only a `preferred_free_day` poll), `_cat_mult` falls back to full `base_mult` for unvoted categories (`line 502`) and `avoid_early` / `avoid_late` default to `True` using `base_mult` (`lines 505-506, 526-529`).

### 15. Handling of Unscheduled Sessions
- **Constructive Drop**: In `dsatur_construct_schedule`, if a session has 0 compatible rooms (`graph_coloring.py:462-466`) or 0 clash-free slots (`best_choice is None`, `line 545`), it is silently omitted from `chromo.genes`. Similarly in GA `_repair_conflicts` (`genetic_algorithm.py:113-114`), sessions without rooms/slots stay unplaced.
- **Pipeline Tolerance**: `validate_pre_generation_inputs` does not abort generation (`scheduler.py:217-222`). `evaluate_timetable_fitness` counts unplaced sessions as hard violations (`fitness.py:328-329`), and `validate_timetable_assignments` emits `unassigned_session` violations (`validator.py:148-157`).
- **Draft Creation Succeeds**: Even when `placedCount < totalSessions` or `hardConstraintViolations > 0`, `POST /api/optimization/run` persists the partial/conflicting schedule as a `draft` (`optimization.py:341-371`). It only blocks later at `/publish` or `/restore` (`timetables.py:215, 305`) if `total_unscheduled_sessions > 0` or `hard_violations > 0`.

### 16. Final Validation (`validator.py` & `timetables.py:636-813`)
- Immediately after optimization (`scheduler.py:380-388`) and again when saving (`optimization.py:585`), publishing (`timetables.py:211`), restoring (`timetables.py:301`), or manually editing entries (`timetables.py:547`), the backend calls `_generate_and_store_validation_report(client, uni_id, version_id)`.
- **Critical Validation Re-Mapping Fragility (`timetables.py:642-705`)**:
  - `_generate_and_store_validation_report` calls `load_university_optimization_inputs(uni_id, {}, client=client)` (with **empty `{}` override body**!) and expands `sessions = expand_sections_to_sessions(...)`, then tries to map DB `timetable_entries` back to those expanded `sessions` by `course_session_id` + `meeting_index`.
  - **Failure Mode 1 (Scoped Generation Marked `INCOMPLETE`)**: If an admin ran `department_wise` or `custom_cohorts` generation in UI, `entries` only exist for that subset, while `load_university_optimization_inputs(uni_id, {})` loads **all** university courses/sessions across all departments—so all un-generated departments count as `total_unscheduled_sessions > 0`, flipping the validation report to **`INCOMPLETE`** and **blocking publication (`timetables.py:215`)**!
  - **Failure Mode 2 (FK Drop)**: If `course_sessions` sync failed/skipped (`optimization.py:475-476`) or an entry had `course_session_id=None`, `entries_by_sid` misses it completely, falsely counting placed sessions as unscheduled.
- **Silent Fallback Storage (`timetables.py:810-811`)**: On `SupabaseQueryError` inserting into `timetable_validation_reports`, it silently writes the report into `institution_data.payload["validationReports"]`.

### 17. Database Persistence (`optimization.py:350-589`)
In order during `POST /api/optimization/run`:
1. `timetable_versions` (`status="draft"`, `published_at=None`, fitness & violation counts).
2. `course_sessions` (`upsert` on `id` ONLY for genuinely new canonical session IDs that did not already exist in `existing_sessions_by_id`; explicitly skips updating existing `course_sessions.assigned_*` slots so published live slots aren't overwritten during draft generation). Exception swallowed at `lines 475-476`.
3. `timetable_entries` (one row per scheduled meeting with `course_session_id`, `meeting_index`, `meeting_code`, `instructor_id`, `lab_engineer_id`, `classroom_id`, `laboratory_id`, `room_id`, `day_of_week`, `start_time`, `end_time`, `duration_minutes`, `slot_source`, `is_locked`).
4. `optimization_runs` (`algorithm`, `total_sessions`, `placed_sessions`, `hard_constraint_violations`, `execution_time_ms`, `parameters` JSON, `assignments_snapshot` — canonical list if `<=400` entries else section dict).
5. `optimization_scores` (breakdown + `batch_satisfaction_breakdown`).
6. `optimization_poll_traceability` (via `safe_insert_optional` at `lines 553-573`, if voting polls influenced run).
7. `audit_logs` (`action="generate"`, `entity_type="scenario"`).
8. `timetable_validation_reports` (via `_generate_and_store_validation_report`, exception swallowed to stderr at `lines 586-587`).

### 18. Draft vs Published Handling
- **Draft Generation (`optimization.py:351-369`)**: Always creates `status="draft"`; never archives active published versions.
- **Publish / Restore (`timetables.py:178-351`)**: Admin-only (`ADMIN_ROLES`). Enforces `hard_violations_count == 0`, non-empty `timetable_entries`, and `_generate_and_store_validation_report` status not in `("INVALID", "INCOMPLETE", "VALIDATION FAILED")` with `0` unscheduled sessions. Archives existing `published` rows (`lines 229-233`), sets version to `"published"`, calls `_sync_sections_from_version_entries` (`course_sessions.assigned_*`), inserts broadcast `notifications`, and logs audit trail.
- **CRITICAL DEFECT 2 — Unvalidated Manual Edits on Published Timetables (`timetables.py:354-570`)**: `PATCH /api/timetables/{versionId}/entries` allows `CATALOG_MANAGER_ROLES` to move any slot in **draft or published** versions. It writes `timetable_entries` (`lines 489-503`), overwrites `course_sessions` immediately if `status == "published"` (`lines 505-510`), runs `_generate_and_store_validation_report` (`line 547`) **AFTER persisting**, and updates `hard_violations_count` **without raising 422 or rolling back conflicts**!
- **CRITICAL DEFECT 3 — Rescheduling Approval Bypass (`rescheduling.py:287-428`)**: `POST /api/rescheduling/proposals/{proposalId}/approve` archives active published versions (`lines 309-313`), creates a new `"published"` `timetable_versions` row **without checking `remaining_hard_violations == 0`**, **without running `_generate_and_store_validation_report`**, **without calling `_sync_sections_from_version_entries`**, and calls legacy `_build_timetable_entries` (`line 343`, only if `proposed_assignments` is a `dict`).

---

## PART 2 — Optimization Algorithms Deep-Dive

### 1. DSatur Graph Coloring (`backend/app/optimization/graph_coloring.py:1-623`)
- **What Is Genuinely Implemented**:
  - Builds an explicit undirected conflict graph (`build_conflict_graph`, `lines 150-209`) linking every pair of `ScheduleSession` nodes that share any `staff_id` (`instructor_id` or `lab_engineer_id`), any `student_group_key`, or any identical base section key (`batch_id::course_id::base_section_code` when multi-day spread applies).
  - Runs greedy priority-queue DSatur (`dsatur_construct_schedule`, `lines 214-590`) using `heapq` keyed by:
    `(-saturation[sid], -(1 if is_lab else 0), -duration_minutes, -degree, compatible_rooms_count, session_order[sid], sid)` (`lines 413-420`).
  - Places locked/pinned sessions first (`lines 334-363`), pre-filters compatible rooms sorted by tightest capacity fit (`lines 370-374`), tracks scarcity-moderated morning/afternoon preference quotas and per-batch `batch_hardship` (`lines 384-456`), and scores candidate `(day, slot)` using `_student_slot_heuristic_score` (rewarding zero-gap adjacency, penalizing unnecessary idle gaps, `avoid_early`, `avoid_late`, preferred free day, same-day course duplication, and excessive weekly attendance days).
  - Supports `randomize_ties=True` with `random` jitter `[0.0, 1.5]` (`lines 528-529`) to diversify GA initial seeds.
- **Limitations / Shortcuts**:
  - **Zero backtracking or Kempe-chain recoloring**: Once a session is placed, it is never reconsidered during DSatur. If all valid slots or rooms are taken (`lines 462-466` or `best_choice is None` at `545`), the session is permanently skipped/unplaced.
  - **Deadline `fast_mode` (`lines 473, 497, 533, 540-543`)**: Once `time.perf_counter() >= deadline`, DSatur stops computing `_student_slot_heuristic_score` (`slot_h = 0.0`) and exits on the very first clash-free slot+room.

### 2. Genetic Algorithm (`backend/app/optimization/genetic_algorithm.py:1-1003`)
- **Chromosome Encoding (`chromosome.py:12-92`)**: Maps `session_id -> SessionGene(day, slot_index, room_id, duration_slots, is_lab, is_locked, start_min, end_min, covered_slots)`.
- **What Is Genuinely Implemented**:
  - **Population Initialization (`lines 880-917`)**: Uses `initial_seed_chromo` + randomized DSatur individuals (when `seed_with_dsatur=True`) or `_construct_random_individual` + `_repair_conflicts` (when `False`).
  - **Selection (`lines 947-948`)**: Tournament selection of size 3 sorting by `(c.hard_violations, -c.fitness_score)`, with elitism preserving the top 2 individuals (`lines 940-942`).
  - **Crossover (`crossover_chromosomes`, `lines 177-210`)**: Uniform per-session gene coin flip (`50/50`) preserving locked genes, followed unconditionally by `_repair_conflicts` (`lines 35-174`).
  - **Mutation (`mutate_chromosome` + `propose_fairness_swap_or_relocation`, `lines 255-775`)**: Gap-closing relocation (sampling `8` valid slots × `4` rooms per chosen day, preferring days the cohort already attends) plus targeted **fairness swap/relocation** focusing on high-hardship/gap-heavy batches when `student_fairness > 0`, followed again by `_repair_conflicts`.
- **Shortcuts, Flaws & Limitations**:
  - **Very Small Iteration Budgets**: Hardcoded max `12` individuals × `12` generations (`6×6` over 400 sessions, `4×4` over 1500 sessions) in `scheduler.py:224-238`, limiting evolutionary exploration.
  - **`_repair_conflicts` Pass-1 Relaxation (`lines 120-121`)**: If pass 0 (`relax_dup=False`) cannot place a lecture session without duplicating that course on the same day, pass 1 (`relax_dup=True`) **explicitly introduces a `same_day_duplicate_course_meeting` hard violation**, which can make GA children infeasible compared to DSatur seeds (saved only because elitism/tournament sorts by `hard_violations`).
  - **`crossover_chromosomes` + `_repair_conflicts` Destroy-and-Reconstruct Bias**: Uniform 50% mixing across coupled lectures causes heavy collisions, meaning `_repair_conflicts` strips and randomly re-places large fractions of the schedule greedily rather than preserving good building blocks.

### 3. Simulated Annealing (`backend/app/optimization/simulated_annealing.py:1-278`)
- **What Is Genuinely Implemented**:
  - Starts from GA best chromosome (`scheduler.py:303, 350`), `initial_temp = 18.0`, geometric cooling `cooling_rate = 0.94`, `max_iterations = 70` (or `35`/`20` for larger datasets).
  - Generates neighbors via `_generate_gap_aware_neighbor` (`lines 21-184`): either calls `propose_fairness_swap_or_relocation` or selects one random unlocked session, filters days without same-day duplicate lectures (when enforced), picks an attended day 70% of the time, evaluates up to `valid_slots[:8] × comp_rooms[:6]` using local gap+preference proxy, and applies the best single move.
  - Strictly rejects any neighbor that increases `hard_violations > current.hard_violations` (`line 260`), then applies Metropolis acceptance (`delta >= 0 or rng.random() < math.exp(delta / temp)` at `line 266`).
- **Limitations**:
  - Only `70` iterations (and capped at `20–35` for >400 sessions), cooling temperature only reaches `18 * 0.94^70 ≈ 0.24`.
  - Neighbor generator only searches **one** random day (`target_day`) and capped random slices `valid_slots[:8]` and `comp_rooms[:6]`, returning `None` (wasting cooling iterations at `lines 241-244`) if that single random day has no free slot even when other days are open.

### 4. Tabu Search & Adaptive Rescheduling (`tabu_search.py:1-267`, `rescheduler.py:1-335`, `rescheduling.py:1-471`)
- **Where It Actually Runs**: Runs **only** on disruption reports (`POST /api/rescheduling/disruptions`), **never** during normal timetable generation (`"tabu_reschedule"` in `optimization.py` is bypassed by `scheduler.py`!).
- **How It Works**:
  - `generate_rescheduling_proposal` converts current assignments into `original_genes` tuples `(day, HH:MM, room_id)`, augments unavailability constraints for the reported disruption (`disruption_type`, `affected_resource_id`, `affected_days`, `affected_start_times`), identifies directly collided `affected_session_ids`, and invokes `run_tabu_search_reschedule(..., max_iterations=25, tabu_tenure=7)`.
  - Each Tabu iteration (`tabu_search.py:111-255`) calls `validate_timetable_assignments` to collect all currently `violating_sids`, prioritizes `affected_session_ids`, generates feasible single-session moves `(cand_day, cand_slot, cand_room)` (trying same day/time alternate room -> same day alternate time -> other days), evaluates `total_score + 0.5 * stability_pct - 40.0 * hard_violations`, maintains a FIFO `deque(maxlen=7)` of `(sid, day, slot, room)` moves, and supports an **aspiration criterion** (`neighbor.hard_violations == 0 and n_obj > best_obj` at `line 235`).
- **Bugs & Limitations**:
  - **Early Exit on First Valid Fix vs. Objective Tradeoff (`lines 121-123`)**: Stops immediately as soon as `val_report.is_valid` is True (`break`), returning after finding the first feasible state.
  - **Only Single-Session Moves (No Swap / Kempe Chain)**: Cannot displace an unaffected session (`ordered_violating` excludes non-violating sessions), so if all alternative slots for an impacted session are full, Tabu returns `best_neighbor is None` (`line 241`) and terminates **without resolving the conflict**.
  - **Missing `disruption_type` Validation & Hardcoded Fallbacks**: `rescheduling.py:102` defaults missing `affectedResourceId` to `"inst-turing"`, and `rescheduler.py:106, 124, 126` defaults missing rooms to `"room-1"`.
  - **No `operating_hours_changed` / `capacity_or_equipment_changed` Logic (`rescheduler.py:164-196`)**: Although `ALLOWED_DISRUPTION_TYPES` lists those 8 types (`rescheduling.py:30-39`), `generate_rescheduling_proposal` only handles `instructor_unavailable`, `lab_engineer_unavailable`, `room_unavailable`, `lab_unavailable`, `forced_course_move`, and `admin_slot_adjustment`—other types find `0` affected sessions (`affected_session_ids = set()`).

### 5. CSP / Constraint Propagation / Backtracking
- **[Missing]**: There is **no** CSP solver, forward checking, arc consistency (AC-3 / MAC), SAT/ILP/CP-SAT solver, or chronological backtracking anywhere in `backend/app/optimization/`. Despite UI copy in `GeneratorStudio.tsx:102-108` referring to a `"Deterministic SAT solver • 0 hard clashes • 1.24ms mean search time"`, that screen is static mockup UI. Real hard constraints are handled via greedy exclusion in DSatur and destroy-and-repair in GA.

---

## PART 3 — BR & Student Voting Workflow

### End-to-End Execution Trace (`backend/app/routers/voting.py`, `deps.py:395-600`, `preference_aggregator.py`)
1. **BR Assignment (`voting.py:536-762`)**:
   - Admin (`ADMIN_ROLES`) creates/assigns `br` users (`role="br"`, `gender="male"|"female"`, `batch_id`) and inserts active rows into `br_assignments` (`batch_id`, `user_id`, `gender_role`, `is_active=True`). Enforces 1 active Male BR and 1 active Female BR per batch unless `replaceExisting=True` deactivates the prior slot.
   - *(Security note: plaintext `credential_hint = clean_password` is stored in `users.credential_hint` and returned to Admins at `lines 189, 627, 716`.)*
2. **BR Poll Creation (`POST /api/voting/br/polls`, `voting.py:316-476`)**:
   - Restricted to `role == "br"` with an active `br_assignments` row (`lines 318-328`).
   - Validates `pollCategory` against `ALLOWED_POLL_CATEGORIES` (`preferred_lecture_timing`, `preferred_free_day`, `lab_timing_preferences`, `break_schedule_preference`, `break_and_daily_schedule_preferences`, `general_suggestion`).
   - Sets initial `status="Pending"` and `optimizer_approval_status="pending_review"`. Supports `targetScope`: `"submitting_batch"`, `"selected_batches"`, or `"all_batches"`.
3. **Admin Review & Publishing (`voting.py:765-927`)**:
   - `PATCH /api/voting/admin/polls/{pollId}/status`: Admin transitions poll status (`"Published"`, `"Closed"`, `"Rejected"` with required reason).
   - `PATCH /api/voting/admin/polls/{pollId}/optimizer-approval`: Admin sets `optimizer_approval_status` to `"pending_review"`, `"approved_for_optimizer"`, or `"rejected_from_optimizer"` (requires reason).
4. **Student Voting (`POST /api/voting/polls/{pollId}/vote`, `voting.py:203-313`)**:
   - Restricted strictly to `allowed_roles=["student"]` (`line 205` — **BRs, faculty, and admins cannot vote on BR polls**).
   - Verifies poll is `"Published"`, within `[start_at, end_at]` (auto-closes poll to `"Closed"` if `end_at < now_iso()`), checks duplicate vote against `poll_votes` (`UNIQUE(poll_id, student_user_id)` in `FINAL_SUPABASE_SCHEMA.sql:974` — single-shot ballot, **cannot edit/change vote**), and inserts `poll_votes`.
   - **Batch Scoping Bypass Bug (`voting.py:252-258, 282`)**: If `target_scope == "selected_batches"` and `target_batch_ids` is empty `[]`, `if allowed_batches` evaluates `False` and **allows any student in the institution to vote**. Also at `line 282`, if a student lacks `auth_user["batchId"]`, their vote is stamped with `poll["batch_id"]` (crediting the BR's batch instead of the student's).
5. **Participation & Preference Aggregation (`preference_aggregator.py:25-362`)**:
   - When `load_university_optimization_inputs` runs (`deps.py:816-875`), if `use_voting_preferences` is True and `voting_preference_influence > 0.0`, it calls `aggregate_approved_voting_preferences`:
     - Filters strictly to `status == "Closed"` AND `optimizer_approval_status == "approved_for_optimizer"` (`lines 72-88`).
     - Aggregates **per-batch** (`eligible_bids`), preventing large batches from drowning out small ones; batches with `0` votes are excluded (`zero_votes_in_batch`, `lines 150-158`).
     - Computes per-batch participation `part_pct = min(100.0, parts / student_count * 100)`. If `< low_participation_threshold` (default `25%`), marks `isLowParticipation=True` and multiplies confidence by `0.45`:
       `confidence = min(1.0, (0.15 + 0.85 * part_pct/100) * (0.45 if is_low else 1.0))` (`lines 175-176`), and `effective_strength = round(confidence * (win_percentage/100) * weights_influence, 3)`.
     - Resolves multiple polls in the same normalized category for the same batch by keeping the highest `effective_strength` (`lines 180-191`).
6. **Optimizer Integration & Traceability (`deps.py:846-874`, `optimization.py:553-573`, `fitness.py:488-542`)**:
   - Merges category winners into `student_preferences` (combining with manual `student_preferences` rows as `source="manual+voting_poll"`, or appending new batch dicts).
   - Writes audit traceability rows into `optimization_poll_traceability` (`poll_id`, `batch_id`, `poll_category`, `winning_option`, `win_percentage`, `participation_percentage`, `preference_strength`, `normalized_weight`, `low_participation_flag`).

### Concrete Voting Logic Bugs Identified
1. **Default Preference Injection for Unvoted Categories (`preference_aggregator.py:193-208` & `fitness.py:499-541`)**: Every winning batch entry initializes `avoid_early_8am=True`, `avoid_late_after_4pm=True`, `preferred_lab_window="afternoon"`, `break_schedule_preference="compact"`, and `max_acceptable_gap_minutes=60`. In `fitness.py:500-502, 526-529`, if a category was **not** voted on, `_cat_mult(cat_key)` returns full `base_mult` instead of `0.0`, and `avoid_early`/`avoid_late` always use `base_mult`! Thus, voting only on `preferred_free_day` or even `general_suggestion` (`line 243` sets `preferenceStrength > 0`) silently imposes penalties against morning labs, compact breaks, `<9:00` classes, and `>16:15` classes that students never voted for.
2. **Brittle Substring Matching (`preference_aggregator.py:214-242`)**: Option parsing uses plain substrings (`"9" in label_lower`, `"8" in label_lower`, `"2" in label_lower`, `"mon"`..`"fri"`). For example, `"8:00 AM - 2:00 PM"` matches `"8"` -> `"morning"` before reaching `"2"`; `"Friday off"` or `"Monday morning"` in a non-free-day wording can misclassify; and `"general_suggestion"` creates a traceability record (`line 249`) while generating zero semantic rules.
3. **No Term Scoping or Poll Expiry/Consumption**: `polls` has no `term_id` and no consumption flag. Closed + approved polls from previous semesters keep influencing every future optimization run indefinitely unless an admin manually sets `optimizer_approval_status` back to `rejected_from_optimizer`.
4. **Falsy `0.0` Config Bug (`voting.py:940-941, 967-968`)**: `float(inst.get("voting_preference_influence") or 0.65)` turns stored `0.0` back into `0.65` in the admin voting overview/config endpoints (whereas `deps.py:824` checks `is not None`).

### Separate Non-Optimizer Feedback Flows (`voting.py:996-1324`)
- **Schedule Proposals (`schedule_proposals` / `feedback` fallback, `voting.py:1115-1324`)**: Open to **any** authenticated role (students, BR, faculty, admin) for submitting suggestions and voting `approve`/`revise`.
- **Timetable Feedback (`POST /api/timetables/{versionId}/feedback`, `voting.py:996-1108`)**: Collects 5 star ratings (`timings`, `compactness`, `gaps`, `freeDay`, `overall`) + note per version.
- **[Bypassed / Disconnected]**: Neither `schedule_proposals` nor `timetable_feedback` is read by `load_university_optimization_inputs`, `preference_aggregator.py`, or any optimizer.

---

## PART 4 — Faculty Role Functionality

### 1. Viewing Own vs Others' Schedules — [Partial / Fragile] (Frontend-Only Isolation)
- **Backend Endpoints Leak Full Institution Data**:
  - `GET /api/institutions/{instId}/workspace` (`institutions.py:118-598`) and `GET /api/timetables` (`timetables.py:118-175`) require only authentication (`require_auth_user`), with **zero role-based filtering**. Every authenticated `faculty`, `student`, or `br` user receives **all** `draft`, `published`, and `archived` `timetable_versions` (with full `timetableEntries`), all instructors' private unavailability slots, all `optimizationRuns`, and all `auditLogs`.
- **Authoritative Workload Endpoint (`GET /api/assignments/my-load`, `assignments.py:1100-1139`)**:
  - Correctly filters `course_sessions` (`offerings`) on the server to ONLY `instructorId == inst_id or labEngineerId == inst_id` (`line 1129`).
- **Frontend Views (`FacultyDashboardPage.tsx`, `TimetableMatrix.tsx`, `store.ts`)**:
  - `store.ts:3615-3619`: `hydrateFromWorkspacePayload` sets `canViewDrafts = ['admin', 'university_admin', 'super_admin', 'timetable_manager']`. For `faculty`, `displayScenario` is strictly `hydratedScenarios.find(s => s.status === 'published')`; if none is published, `assignedSlot` on `hydratedSections` is cleared (`line 3778`).
  - `TimetableMatrix.tsx:226-237, 281-284`: Forces `effectivePerspective = 'instructor'` and `effectiveInstructorId = matchedFaculty?.id` for `isFaculty`, locking out cohort/master/room perspectives in the UI.

### 2. Faculty Availability & Preferences (`preferences.py:139-304`, `FacultyDashboardPage.tsx:184-235, 569-752`)
- **Persistence — [Fully Implemented]**:
  - `GET /api/preferences/instructor` (`preferences.py:139-186`) filters to the matching instructor (`user_id` or case-insensitive `email`) for `faculty` role.
  - `POST /api/preferences/instructor` (`preferences.py:189-303`) validates faculty ownership (returning `403` if attempting to edit someone else's `instructorId`), auto-provisions an `instructors` profile if missing (`lines 229-247`), updates `instructors.max_weekly_hours`, upserts `instructor_preferences`, and calls `_sync_instructor_availability` (`instructor_availability` rows with `is_available=False`).
- **Hardcoded Initial Placeholder Defect (`FacultyDashboardPage.tsx:80-84`)**:
  - Before `matchedInstructor` resolves (or if no instructor profile matches yet), component state initializes `unavailableSlots` with a fake sample entry: `{ day: 'Wed', timeSlot: '14:00 – 14:50', reason: 'Department Research Colloquium' }`! (`useEffect` at `line 117` overwrites it once `matchedInstructor` is found.)
- **Discrepancies Between Saved Faculty Fields and Optimizer Enforcement**:
  - **Enforced as Hard Constraints**: `instructor_availability` (`unavailable_slots`) IS loaded into `unavail_inst` (`deps.py:885-888`) and enforced as a hard constraint across DSatur, GA, SA, Tabu, and Validator.
  - **Enforced as Soft Preferences**: `preferred_days` IS read in `fitness.py:608-613` (`-4.0` per class scheduled on a non-preferred day), and `instructors.max_weekly_hours` / `max_daily_classes` are penalized at `fitness.py:598-605`.
  - **[Bypassed / Disconnected] Ignored Faculty Fields**: `preferred_start_time`, `preferred_end_time`, `prefer_compact_schedule`, and `avoid_back_to_back_more_than` (`maxConsecutiveHours`) are saved to `instructor_preferences` (`preferences.py:274-278`) **but NEVER evaluated in `fitness.py` (`581-617`), DSatur, GA, or SA**. Also in `FacultyDashboardPage.tsx:197-205`, clicking Save omits `maxWeeklyHours` from `saveInstructorPreferenceBackend(...)` (so server keeps existing `max_weekly_hours` while updating `preferredDays` & `maxConsecutiveHours` only in DB, updating `maxWeeklyHours` only in local client store!).

### 3. Voting Inclusion / Exclusion
- `POST /api/voting/polls/{pollId}/vote` (`voting.py:205`) enforces `allowed_roles=["student"]`; faculty cannot submit BR polls or cast votes on BR polls (`require_auth_user` returns HTTP `403`).
- `build_enriched_polls_for_user` (`deps.py:395-600`) still returns institution polls in `/api/voting/overview` when faculty/other authenticated users call it.
- Faculty *are* permitted to submit and vote on community `schedule_proposals` (`voting.py:1131-1324`), submit `timetable_feedback` (`voting.py:997`), and report disruption events to `/api/rescheduling/disruptions` (`rescheduling.py:46` includes `FACULTY_ROLES`).

### 4. Assignment Immutability During Optimization
- **[Fully Implemented] in Optimizer**: Every `ScheduleSession` freezes `instructor_id`, `lab_engineer_id`, and `assigned_instructor_locked=True` (`constraints.py:1138`). No chromosome or mutation operator changes staff IDs.
- **Staff Split/Overwrite Defect on Lab Sessions (Directly Affects Faculty!)**: As detailed in Part 1 §6 (`constraints.py:1011-1013` & `optimization.py:242-270`), on Lab sessions, `ScheduleSession.instructor_id` is overwritten by `lab_engineer_id`, and `timetable_entries.instructor_id` persists the Lab Engineer instead of the supervising Lecture Faculty. Consequently:
  - `FacultyDashboardPage` shows the lab course in `Assigned Course Offerings` (which queries `course_sessions` via `/api/assignments/my-load` at `assignments.py:1129`), **while omitting or misattributing the scheduled lab slot in `Assigned Teaching Schedule` and `TimetableMatrix`**, which read reconciled `timetable_entries` (`store.ts:3725`)!

### 5. Reflection of Timetable Updates in Faculty Views
- **Draft vs Publish Delay**: Draft generation updates `timetable_versions (draft)` and `timetable_entries` without modifying `course_sessions.assigned_*`, so `FacultyDashboardPage` and `TimetableMatrix` for `faculty` remain unchanged until an Admin calls `/api/timetables/{versionId}/publish` (or `/restore`).
- **Stale Client State Bug After Publish (`rescheduling.py:287-428` vs `timetables.py:178-278`)**: Normal `publish` updates `course_sessions` (`_sync_sections_from_version_entries`) and `timetable_versions`, which reflects on reload via `fetchInstitutionWorkspace`. However, `approve_rescheduling_proposal` (`rescheduling.py:287-428`) publishes a new `timetable_versions` row **without** updating `course_sessions` (`_sync_sections_from_version_entries` is never called) and builds entries via legacy `_build_timetable_entries`, risking stale section data if entries fall out of sync.

---

## PART 5 — Data Integrity & Real-Data Behavior

### 1. Hardcoded & Synthetic Fallbacks Found in Code
| Component | File & Lines | Exact Fallback / Mock Behavior |
| :--- | :--- | :--- |
| **Auto-Scheduler Mock Screen** | `frontend/src/components/GeneratorStudio.tsx:31-50, 99-120, 263-336` | Entire component uses `setTimeout(1000)` + static numbers (`"99.98% optimal"`, `"4,120"`, `"1.24 ms"`, `"1,420 sections"`, `"42 facilities"`). Never calls backend APIs. *(Real generation uses `GenerateScreen.tsx`.)* |
| **Disruption Resource Fallback** | `backend/app/routers/rescheduling.py:98-105` | If `affectedResourceId` / `instructorId` / `roomId` is omitted, silently substitutes **`"inst-turing"`**, `["Mon"]`, and `["09:00", "10:00"]`. |
| **Rescheduler Room Fallback** | `backend/app/optimization/rescheduler.py:106, 124, 126` & `tabu_search.py:171` | If `rooms` is empty or `roomId` missing, substitutes synthetic **`"room-1"`**. |
| **Faculty Dashboard Initial Placeholder** | `frontend/src/components/FacultyDashboardPage.tsx:80-89` | Initializes `unavailableSlots` state to `[ { day: 'Wed', timeSlot: '14:00 – 14:50', reason: 'Department Research Colloquium' } ]` until `matchedInstructor` hydrates. |
| **Voting Preference Defaults** | `backend/app/optimization/preference_aggregator.py:193-209` | Injects synthetic defaults (`avoid_early_8am=True`, `avoid_late_after_4pm=True`, `preferred_lab_window="afternoon"`, `break_schedule_preference="compact"`) for every batch that won *any* poll, even unrelated categories. |
| **Silent Single-Room Fallback in UI** | `frontend/src/data/store.ts:3979` & `solverAdapter.ts:145` | `applyBackendOptimizationResult` assigns `currentStore.rooms[0]?.id` if `roomIdRaw` is missing; `buildMatrixSchedule` displays `"Hall A1"` if room lookup misses, `"CRS-101"` if course misses, `"All-STEM"` if group misses. |
| **Legacy Room Filter Escape Hatch** | `backend/app/routers/optimization.py:72-73` | Hardcoded check `if r_id == "room-lh-101": return None, None, None`. |

### 2. Silent Substitutions & Masked Database Failures
- **`institution_data` JSON Blob Masking (`timetables.py:600-633, 810-811, 839-840`)**: If `timetable_validation_reports` operations fail with `SupabaseQueryError`, errors are swallowed and validation reports are written/read inside `institution_data` JSON instead of surfacing the schema/permission failure.
- **Swallowed Exceptions in Critical Persistence (`optimization.py:414-415, 475-476, 586-587`)**: Failures loading FK reference sets, upserting synthesized `course_sessions`, or writing `timetable_validation_reports` are caught and printed to `stderr` while returning HTTP `200`. Also `course_enrollments` errors in `deps.py:803-804` silently degrade to `[]`.
- **`optimization_poll_traceability` Swallowed Insert (`optimization.py:573`)**: Uses `safe_insert_optional`, silently ignoring missing-table or permission errors on audit traceability.
- **Silent Legacy `feedback` Fallback (`voting.py:886-918, 1145-1159` & `institutions.py:143-167`)**: Falls back to encoding poll metadata and community `schedule_proposals` as JSON strings inside the `feedback` table if `polls` columns or `schedule_proposals` are missing.

### 3. Unscoped or Under-Scoped Queries
1. **Unscoped Read Endpoints by Role**: `GET /api/institutions/{instId}/workspace` (`institutions.py:118`), `GET /api/timetables` (`timetables.py:118`), `GET /api/timetables/validation-reports` (`timetables.py:816`), `GET /api/optimization/runs` (`optimization.py:655`), and `GET /api/voting/overview` (`voting.py:34`) return full institution data—including **unpublished drafts, archived timetables, other sections/faculty schedules, and admin audit logs**—to students, BRs, and faculty without server-side stripping.
2. **Missing `term_id` Filtering Across Pipeline**: `load_university_optimization_inputs` (`deps.py:719`), `GenerateScreen.tsx` payload (`lines 438-517`), `aggregate_approved_voting_preferences` (`preference_aggregator.py:291`), and `_generate_and_store_validation_report` (`timetables.py:642`) do not filter courses, sessions, batches, or polls by `term_id` / `semester_id`.
3. **Unintended Body Replacement (`deps.py:1242-1248`)**: Request body lists overwrite server DB lists wholesale, enabling stale/partial client caches to dictate solver inputs while `_generate_and_store_validation_report` immediately re-validates the resulting version against full DB tables (`timetables.py:642`)—creating an inevitable mismatch for scoped runs.

### 4. Hierarchy & Semantic Overloading
- **`batches` Overloads Cohort + Program + Section**: No `cohorts` or `sections` table exists. `batches` rows carry both cohort identifiers (`batch_code="2K25"`) and section codes (`section="A"`). Downstream code (`constraints.py:900-917, 1081-1095`) then applies string heuristics (`"::sec::"`) assuming multiple sections might still share one `batch_id`, while `deps.py:611-654` guesses departments by splitting `batches.code` on `"-"` and stripping `"BS"`/`"MS"` prefixes.
- **`course_sessions` vs `timetable_entries` Staff Role Conflation**: `course_sessions` preserves `instructor_id` (Lecture Faculty) and `lab_engineer_id` (Lab Engineer), whereas `expand_sections_to_sessions` collapses `ScheduleSession.instructor_id` on labs to `lab_engineer_id`, corrupting `timetable_entries.instructor_id` on lab rows.

---

## PART 6 — Prioritized Findings & Recommendations

| Priority | Title & Location | Concrete Impact | Recommended Remediation |
| :--- | :--- | :--- | :--- |
| **Critical** | **1. Scoped Generation Validation Mismatch Marks Valid Timetables `INCOMPLETE`** (`timetables.py:642-720`, `GenerateScreen.tsx:438-517`, `deps.py:719`) | Running Department-Wise or Custom-Cohort optimization generates entries only for that scope, yet `_generate_and_store_validation_report` loads *all* DB sessions for the university, flagging un-generated departments as `total_unscheduled_sessions > 0` (`INCOMPLETE`) and blocking `/publish` (`timetables.py:215`). | Persist generation scope (`term_id`, `department_id`, `batch_ids`) on `timetable_versions` / `optimization_runs` and pass matching scope filters into both `load_university_optimization_inputs` and `_generate_and_store_validation_report`. |
| **Critical** | **2. Lab Session `instructor_id` Overwritten by `lab_engineer_id`** (`constraints.py:1011-1013`, `optimization.py:242-270`, `assignment_validation.py:1277`) | Lab `timetable_entries` lose supervising Lecture Faculty IDs; Lab Engineers are persisted in *both* `instructor_id` and `lab_engineer_id`. Causes mismatches between `FacultyDashboardPage` (`/assignments/my-load`) and scheduled lab rows (`TimetableMatrix` / `store.ts:3725`), and lets Lecture Instructors bypass missing Lab Engineer validation. | Keep `ScheduleSession.instructor_id` as Lecture Faculty (or `None` if pure lab without faculty) and `lab_engineer_id` strictly for Lab Engineer; `staff_ids` already unions both for collision checks without overwriting `instructor_id`. Enforce `lab_engineer_id` separately in `validate_sections_for_optimization`. |
| **Critical** | **3. Unvalidated Conflict Edits & Reschedule Publish Bypass** (`timetables.py:354-570`, `rescheduling.py:287-428`) | `PATCH /entries` permits saving double-booked rooms/staff/students directly onto `published` `timetable_versions` and `course_sessions`. `approve_rescheduling_proposal` directly publishes a new version without verifying `remaining_hard_violations == 0`, generating a validation report, or syncing `course_sessions`. | Enforce dry-run `validate_timetable_assignments` before committing `PATCH /entries` on `published` versions (return HTTP `422` on conflict). Require `remaining_hard_violations == 0`, `_generate_and_store_validation_report`, and `_sync_sections_from_version_entries` inside `approve_rescheduling_proposal`. |
| **High** | **4. Voting Aggregation Injects Unvoted Preference Defaults & Never Expires Polls** (`preference_aggregator.py:193-248`, `fitness.py:500-541`, `voting.py:252-258`) | Voting in one category (or `general_suggestion`) triggers penalties for early/late windows, morning labs, and compact breaks via `_cat_mult` fallback (`base_mult`) and hardcoded defaults. Approved polls also apply forever across terms; `selected_batches` with `[]` skips batch restriction check (`voting.py:254`). | Initialize unvoted preference keys to `None`, return `0.0` from `_cat_mult` when `cat_key not in cat_strengths`, guard `avoid_early`/`avoid_late` with explicit `"preferred_lecture_timing" in cats`, reject empty `target_batch_ids` when `target_scope == "selected_batches"`, replace substring matching with structured option codes, and scope/expire polls by `term_id`. |
| **High** | **5. `scheduling_constraints`, `custom_breaks`, `hyperparameters`, and `tabu_reschedule` Are Disconnected** (`deps.py:1169-1231`, `optimization.py:314-317`, `scheduler.py:224-366`) | Admin changes to `scheduling_constraints` table rows, extra `institutions.custom_breaks`, request `hyperparameters`, and selecting `algorithm="tabu_reschedule"` appear configurable/selectable in API/UI but are silently ignored or fall back to `hybrid_dsatur_ga_sa`. | Wire `scheduling_constraints` weights/toggles into `OptimizationWeights` and constraint checks, pass `custom_breaks` into `TimeSlotConfig.breaks_by_day`, pass bounded `hyperparameters` into `scheduler.py`, and remove `"tabu_reschedule"` from `ALLOWED_ALGORITHMS` (or implement an explicit post-DSatur Tabu refinement branch). |
| **High** | **6. Client Payload Overrides Authoritative DB + No `term_id` Filtering** (`deps.py:751-795, 1242-1248`, `GenerateScreen.tsx:438-517`) | Backend relies on client arrays (`courses`, `sections`, `studentGroups`, `instructors`) overriding Supabase DB tables, and omits `term_id` filtering when reading DB directly—risking multi-semester overload or stale client state. | Shift to scope parameters (`termId`, `departmentId`, `batchIds`) in `/api/optimization/run`, load authoritative filtered records server-side, and ignore raw client entity arrays unless running explicit stateless simulation (`/compare`). |
| **High** | **7. Workspace & Timetable APIs Leak Unpublished Drafts & Cross-Role Data** (`institutions.py:118-598`, `timetables.py:118-175`) | Students, BRs, and Faculty receive all `draft`/`archived` schedules, audit logs, and other staff/cohort data over the wire; draft hiding relies purely on frontend `store.ts`. | Filter `timetable_versions`, `timetable_entries`, `optimization_runs`, `audit_logs`, and `instructors.unavailableSlots` server-side based on caller role (`student`/`br` -> `published` & own batch; `faculty` -> `published` & own schedule/profile). |
| **Medium** | **8. `evaluate_student_gaps` Overlong-Run Skip & GA `_repair_conflicts` Duplicate-Day Relaxation** (`fitness.py:232-254`, `genetic_algorithm.py:121-125`) | Adjacent `0`-gap sessions (`curr_s <= prev_e`) hit `continue` before checking `run_mins > 240`, missing marathon penalties. GA `_repair_conflicts` pass 1 (`relax_dup=True`) can inject same-day duplicate lecture hard violations, while `dsatur_construct_schedule` silently drops unplaceable sessions with zero backtracking. | Move `if run_mins > 240` check cleanly before `continue` (or compute per contiguous block at block end). Add limited conflict-directed swap/kempe relocation for unplaced sessions in DSatur/`_repair_conflicts`, and expose unplaced session diagnostics directly in API response. |
| **Medium** | **9. Faculty Preferences (`preferred_start/end_time`, `maxConsecutiveHours`) Unused & Dashboard Placeholder** (`preferences.py:274-278`, `fitness.py:581-617`, `FacultyDashboardPage.tsx:80-84, 197-205`) | Faculty configure `maxConsecutiveHours` and save `preferred_start_time`/`preferred_end_time`, which the optimizer never evaluates; `FacultyDashboardPage` also omits `maxWeeklyHours` from its preference-save payload and shows a hardcoded research colloquium string before hydration. | Evaluate consecutive teaching stretches (`avoid_back_to_back_more_than`) and `preferred_start/end_time` in `fitness.py`, send `maxWeeklyHours` in `saveInstructorPreferenceBackend`, and initialize `unavailableSlots` state to `[]`. |
| **Medium** | **10. Silent Fallback Strings, `or 0.65` Falsy-Zero Bug & Dead UI** (`rescheduling.py:102`, `rescheduler.py:106`, `voting.py:940,967`, `GeneratorStudio.tsx`) | Hardcoded `"inst-turing"` / `"room-1"` / `"room-lh-101"` fallbacks risk creating invalid FK/phantom audit records on missing inputs; `or 0.65` turns voting influence `0.0` back into `0.65` in config endpoints; `GeneratorStudio.tsx` renders static fake solver numbers. | Validate required `affectedResourceId` and non-empty `rooms` with HTTP `400`/`422`; replace `or 0.65` with `is not None`; remove or clearly retire `GeneratorStudio.tsx` so only `GenerateScreen.tsx` represents solver execution. |
| **Low** | **11. `tabu_search.py` Gene-Type Assumption & Validation Swallowing** (`tabu_search.py:142`, `optimization.py:475, 586`, `timetables.py:810`) | `tabu_search.py:142` ignores `SessionGene` instances (works only when tuples are passed); DB failures on `timetable_validation_reports`, `course_sessions`, and `course_enrollments` fail silently into logs or `institution_data` JSON. | Support both `SessionGene` and `tuple` in `tabu_search.py`, and surface DB persistence errors explicitly rather than silently falling back to `institution_data`. |

---

## Verification Boundary

- **Statically Verified From Source Code (Directly Inspected in Full):**
  - All optimization engine modules (`backend/app/optimization/scheduler.py`, `constraints.py`, `chromosome.py`, `graph_coloring.py`, `genetic_algorithm.py`, `simulated_annealing.py`, `tabu_search.py`, `rescheduler.py`, `fitness.py`, `validator.py`, `preference_aggregator.py`, `evaluation.py`).
  - Core routers and dependencies (`backend/app/deps.py`, `backend/app/routers/optimization.py`, `timetables.py`, `rescheduling.py`, `voting.py`, `preferences.py`, `institutions.py`, `assignments.py`, `backend/app/services/assignment_validation.py`).
  - Frontend solver callers & role views (`frontend/src/components/GenerateScreen.tsx`, `GeneratorStudio.tsx`, `TimetableMatrix.tsx`, `FacultyDashboardPage.tsx`, `frontend/src/data/store.ts`, `solverAdapter.ts`).
  - Schema definitions in `FINAL_SUPABASE_SCHEMA.sql`.
- **Not Executed / Requires Live PostgreSQL & Runtime Verification:**
  - Live Supabase HTTP/PostgREST query behavior (`has_column` schema cache detection, FK constraint rejections on `timetable_entries` / `course_sessions` / `disruptions`, `UNIQUE(poll_id, student_user_id)` error payload matching).
  - End-to-end execution of `pytest` / live timetable generation runs on real university datasets (explicitly prohibited by audit rules: no test runs, no timetable generation, no sample data insertion).
  - Real solver runtime latency, convergence behavior under >400 / >1500 sessions, and PostgreSQL row locking / concurrency under simultaneous admin edits or student votes.
