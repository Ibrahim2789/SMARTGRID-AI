# SmartGrid AI — Phase 1: Data Foundation Implementation Plan

**Mode:** Planning & Investigation Only (no code, schema, or database records modified)  
**Target Architecture:** FastAPI + Supabase PostgreSQL (`FINAL_SUPABASE_SCHEMA.sql`) + React/TypeScript SPA  
**Constraint Baseline:** Preserve existing architecture and working features; no sample data, no ML additions, no parallel systems.

---

## Executive Summary

A static code audit of the existing timetable optimization, catalog, assignment, import, validation, and publishing flows reveals five structural data-foundation gaps:

1. **Client Payload Override:** `load_university_optimization_inputs` (`/backend/app/deps.py:1242-1259`) queries Supabase first, then replaces DB-loaded `courses`, `sections`, `rooms_raw`, `student_groups`, `instructors`, `student_preferences`, `instructor_preferences`, and unavailable slots whenever the frontend sends those arrays. All three frontend generation triggers (`GenerateScreen.tsx`, `HomeScreen.tsx`, `TimetableMatrix.tsx`) unconditionally send those arrays.
2. **Missing Term & Scope Isolation:** Neither `load_university_optimization_inputs` nor `_generate_and_store_validation_report` filters by academic term (`termId`/`termIds`), `departmentId`, or selected `batchIds`. Out-of-scope `published` timetable entries in the same term are not injected as occupied instructor/room constraints, and publishing/restoring/rescheduling a single timetable archives **all** `published` timetables institution-wide.
3. **Conflated Academic Hierarchy (`Department` vs. `Program` vs. `Cohort/Batch` vs. `Section`):** `batches` currently stores section-level cohorts (`batch_code="2K25"`, `program_id`, `department_id`, `section="A"`). However, `resolve_batch_department_id` (`deps.py:611-654`), `csv_import.py:884-898`, and frontend helpers (`store.ts:154-254`) fall back to comparing `department_code` against `program` names and stripping degree prefixes (`BSCS <-> CS`), breaking whenever a multi-program department exists (e.g., `Department = SEECS`, `Program = CS`, `Cohort = 2K25`, `Section = A/B`).
4. **Unscoped Validation Reports:** `_generate_and_store_validation_report` (`/backend/app/routers/timetables.py:636-813`) validates every version against the entire university's un-scoped DB catalog, causing valid department-wise or batch-wise schedules to be flagged `INCOMPLETE` and blocked from publishing.
5. **Silent Error Masking & Unprotected Mutations:** Failed Supabase queries on `course_enrollments`, FK lookups, `course_sessions` sync, `optimization_poll_traceability`, and `timetable_validation_reports` are swallowed via `try/except`; `POST` catalog endpoints silently overwrite existing codes via `upsert=True`; `DELETE /api/timetables/{versionId}` permits deleting active `published` versions; and `PATCH /api/timetables/{versionId}/entries` mutates live `course_sessions` before validation succeeds.

---

## 1. Database as the Authoritative Source of Truth

### 1.1 Request Fields Inventory: Override vs. Configuration

| Payload Key | Current Usage (`deps.py` / `optimization.py` / Frontend) | Classification | Phase 1 Rule |
| :--- | :--- | :--- | :--- |
| `universityId` / `institutionId` | `optimization.py:292` | **Configuration (Scope Root)** | Retain; enforced via `scoped_uni_id(auth_user, ...)`. |
| `versionName` | `optimization.py:344` | **Configuration** | Retain. |
| `algorithm` | `optimization.py:316-317` | **Configuration** | Retain (`ALLOWED_ALGORITHMS`). |
| `scope` (`mode`, `termIds`, `departmentId`, `batchIds`, `sectionIds`) | Currently omitted by frontend & unread by `deps.py` | **Configuration (Scope)** | **Add & enforce.** Controls DB filtering only. |
| `forceRescheduleAll` | UI toggle in `GenerateScreen.tsx:1385` (never sent cleanly / respected in DB mode) | **Configuration** | Retain as boolean; controls whether `course_sessions.is_locked` (and active published/draft locked slots) are pinned during solve. |
| `weights` / `hyperparameters` | `deps.py:1233-1240`, `optimization.py:314-315` | **Configuration** | Retain. |
| `useVotingPreferences`, `votingPreferenceInfluence`, `lowParticipationThreshold` | `deps.py:816-830` | **Configuration** | Retain as run-level overrides over `institutions` defaults. |
| `timeStructure` / `timeConfig` | `deps.py:909-911, 1162-1231` | **Configuration (Hybrid)** | Default from `institutions` row in Supabase; allow explicit timing experiment parameters only if flagged or explicitly passed as run timing config, persisted to `optimization_runs.parameters["timeConfig"]`. |
| `courses`, `sections`, `classrooms`, `studentGroups`, `instructors` | Sent by `GenerateScreen.tsx:450-517`, `HomeScreen.tsx:99-137`, `TimetableMatrix.tsx:445-476`; override DB in `deps.py:1242-1246` | **Authoritative DB Academic Data** | **Remove from `/api/optimization/run` and persisted validation.** Ignored (or rejected with `400` if caller tries to mutate academic data without `simulationMode=true` on `/compare` or stateless `/validate`). |
| `studentPreferences`, `instructorPreferences` | Override DB in `deps.py:1247-1248` | **Authoritative DB Academic Data** | **Remove override in authoritative `/run` & DB validation.** Always fetch from `student_preferences`, `instructor_preferences`, and approved `polls`/`poll_votes`. |
| `unavailableInstructorSlots`, `unavailableRoomSlots` | Override DB in `deps.py:1258-1259` | **Authoritative DB + Cross-Scope Occupied Slots** | Build on backend from `instructor_availability` **plus** occupied slots from out-of-scope `published` `timetable_entries` in the same term(s). Only allow optional additive unavailability blocks in stateless simulation. |
| `assignments` | Passed to `POST /api/optimization/validate` (`optimization.py:616`) | **Candidate Evaluation Input** | Allow **only** on `POST /api/optimization/validate` when validating an unsaved candidate map (or validate from `versionId` DB rows when `versionId` is supplied). |

### 1.2 Direct Supabase Loading in Authoritative Mode

Normal timetable generation (`POST /api/optimization/run`) and all timetable lifecycle operations (`/api/timetables/{versionId}/validate`, `/validation`, `/publish`, `/restore`, `PATCH /entries`) must load all academic entities exclusively from Supabase via `load_university_optimization_inputs(..., allow_payload_overrides=False)`:

- **`courses`**: Loaded from `courses` for `institution_id`, filtered by scope (`termIds` via `semester_id` / `semester_number` matching scoped batches or offerings; `departmentId` via `courses.department_id` or scoped `course_sessions`). Include `program_id`, `semester_id`, `semester_number`, `credit_hours`, `lecture_credit_hours`, `lab_credit_hours`, `course_type`, `lab_session_mode`, `required_room_type`, `required_equipment`, `is_elective`.
- **`course_sessions`**: Loaded from `course_sessions` for `institution_id`. Filtered strictly by normalized `scope` (`term_id`, `batch_id`, `program_id`, department ownership). **Crucial fix:** Auto-expansion for courses lacking `course_sessions` rows (`deps.py:1020-1115`) must ONLY run for in-scope courses/batches and must respect `scope.termIds` and `course_enrollments` rather than scanning every batch in the university.
- **`batches`**: Loaded from `batches` for `institution_id` (filtered by `term_id`, `department_id`, or `batchIds` when scoped).
- **`instructors`**: Loaded from `instructors` for `institution_id`. Keep the full institution faculty directory available so cross-department / shared-faculty assignments on in-scope `course_sessions` always resolve cleanly (even if the instructor's home `department_id` differs from the scoped department!).
- **`classrooms` & `laboratories` & `room_equipment_capacities`**: Loaded from Supabase for `institution_id` (`is_available = true` respected by scheduler/validator). Rooms/labs are shared university-wide resources unless restricted by equipment/lab assignment, while occupancy from already-published out-of-scope schedules blocks double-booking.
- **`course_enrollments`**: Loaded from `course_enrollments` for `institution_id` (fail fast on `SupabaseQueryError` — never swallow into `[]`). Used to resolve elective/cross-batch enrollment and verify student-to-course-section scoping.
- **`student_preferences`, `instructor_preferences`, `instructor_availability`**: Loaded directly from Supabase; `student_preferences` filtered to in-scope `batch_id`s (and approved BR `polls` / `poll_options` / `poll_votes` scoped via `batch_id` / `target_batch_ids`); `instructor_preferences` and `instructor_availability` joined to active instructors.
- **`semesters`**: Loaded from `semesters` to validate active `termIds`, resolve `semester_number` mappings, and set `timetable_versions.semester_id` and `timetable_validation_reports.academic_term_id`.

### 1.3 Legitimate Stateless Simulation / Benchmark Use Cases

Two endpoints have legitimate stateless use cases where payload-supplied entities are intentionally evaluated without mutating DB academic tables:
1. **`POST /api/optimization/compare` (`/backend/app/routers/optimization.py:632-652`)**: Used by `compareOptimizationAlgorithmsBackend` (`votingApi.ts:976-988`) and benchmark/research scripts to compare `dsatur_only`, `ga_only`, `ga_sa`, and `hybrid_dsatur_ga_sa` on a fixed dataset without persisting a `timetable_versions` record. Keep `allow_payload_overrides=True` here *only* when request arrays are explicitly provided, while defaulting to authoritative DB + `scope` when they are omitted.
2. **`POST /api/optimization/validate` (`/backend/app/routers/optimization.py:601-629`)**: Currently unused by active TS components (all UI calls go through `/api/timetables/{id}/validate`), but kept for stateless solver matrix validation / tests. Support two explicit modes:
   - If `versionId` is passed: load entries + persisted scope from Supabase (`allow_payload_overrides=False`).
   - If explicit `simulationMode=True` (or stateless `assignments` + catalog arrays in unit tests): pass `allow_payload_overrides=True` while tagging response `"validationMode": "stateless_simulation"`.

---

## 2. Academic Term and Generation Scope Model

### 2.1 Canonical Scope Contract

Define a canonical `GenerationScope` schema shared across `/api/optimization/run`, `optimization_runs.parameters["scope"]`, `timetable_versions.semester_id`, `_generate_and_store_validation_report`, and publish/restore/reschedule checks:

```json
{
  "mode": "whole_university | department_wise | custom_cohorts",
  "termIds": ["term-..."],
  "primaryTermId": "term-...",
  "departmentId": "dept-... | null",
  "programIds": ["prog-..."],
  "batchIds": ["batch-..."]
}
```

**Normalization & Validation Rules:**
- `mode = "whole_university"`: `departmentId = null`; all active `batches` matching `termIds` (or all active terms if `termIds` is empty) are in scope.
- `mode = "department_wise"`: `departmentId` is **required** (verified to exist in `departments` for `uni_id`); `batchIds` is derived authoritatively on the backend from `batches` belonging to `departmentId` (and filtered by `termIds`).
- `mode = "custom_cohorts"`: `batchIds` is **required** and non-empty (verified to exist in `batches` for `uni_id` and match `termIds` if specified); `departmentId` may be null or derived if all selected batches belong to one department.
- `termIds`: Verified against `semesters` for `institution_id`. If omitted by caller, resolve from `institutions.active_term_ids` or active `semesters` rows (`status='active'` or `is_active=True`). Wait — if a university has NO `semesters` rows created yet, allow `termIds = []` cleanly without breaking, treating un-termed (`term_id IS NULL`) legacy records as eligible.

### 2.2 Filtering Academic Records by Scope & Term

1. **Batches (`batches`):**
   - Filter by `term_id`: Include row if `termIds` is empty, OR `batch.term_id in termIds`, OR (`batch.term_id IS NULL` when matched to a course/session in the active semester parity — i.e., if `semesters` specifies `semester_number`, or if university has not assigned `batches.term_id` yet). *Best practice:* whenever `termId` is assigned on `batches`, enforce strict `batch.term_id in termIds`.
   - Filter by `mode`:
     - `department_wise`: `resolve_batch_department_id(...) == departmentId`.
     - `custom_cohorts`: `batch.id in batchIds`.
2. **Courses (`courses`):**
   - Term filter: If `courses.semester_id` is set and `termIds` is non-empty, require `course.semester_id in termIds`.
   - Department/Batch scope: When `mode == "department_wise"`, include courses where `course.department_id == departmentId` **OR** courses that have in-scope `course_sessions` / `course_enrollments` for an in-scope batch (crucial for cross-department service courses like Calculus or English taught by Science/Humanities to CS batches!).
   - When `mode == "custom_cohorts"`, include courses referenced by in-scope `course_sessions`, `course_enrollments` of selected `batchIds`, `assigned_batch_id in batchIds`, or matching department + semester of selected batches.
3. **Course Sessions (`course_sessions`):**
   - Primary scoping anchor! Include session if:
     - `(not termIds or not s.term_id or s.term_id in termIds)` AND
     - `(s.batch_id in scoped_batch_ids OR any(gid in scoped_batch_ids for gid in (s.shared_group_ids or [])))`.
   - Note: Only auto-synthesize missing `course_sessions` (`deps.py:1020-1115`) for `(course, batch)` pairs where **both** `course` and `batch` are in scope! (Never generate sessions for out-of-scope batches.)
4. **Course Enrollments (`course_enrollments`):**
   - Filter to `batch_id in scoped_batch_ids` (plus `course_id in scoped_course_ids`). Note `course_enrollments` has no `term_id` column in schema, so scoping by `batch_id` + `course_id` scopes enrollments cleanly without schema changes.
5. **Instructors & Assignments:**
   - Do **not** drop out-of-department instructors if they are assigned (`instructor_id`, `lab_engineer_id`, `assigned_instructor_id`, `assigned_lab_engineer_id`) to any in-scope `course_sessions` or `courses`! Instead, retain all active instructors referenced by in-scope offerings plus all instructors in scoped department(s).
6. **Student Preferences & Approved BR Polls:**
   - Filter `student_preferences` to `batch_id in scoped_batch_ids` (or users whose `batch_id` is in `scoped_batch_ids`).
   - In `aggregate_approved_voting_preferences` (`preference_aggregator.py:275-363`), accept `scoped_batch_ids: Optional[Set[str]]` and `scoped_term_start/end` (derived from `semesters.start_date` / `end_date` when `termIds` are provided, since `polls` has no `term_id` column in `FINAL_SUPABASE_SCHEMA.sql:86-117`):
     - Filter batch vote/preference expansion strictly to `scoped_batch_ids` when provided.
     - Note schema gap: `polls` has no `term_id` / `semester_id` column; until optionally added later, filter `polls` by `target_scope` / `batch_id` / `target_batch_ids` matching `scoped_batch_ids`, and optionally exclude polls closed prior to the selected semester window only when explicit date bounds exist (default: include closed admin-approved polls targeting in-scope batches, logging `poll_id` in `optimization_poll_traceability`).
7. **Instructor Preferences & Availability:**
   - Filter to active instructors participating in in-scope offerings (keeping their full weekly/daily caps reduced by any out-of-scope published hours — see §2.3).

### 2.3 Cross-Scope Shared Instructors & Already-Published Schedules (Same Term)

When generating a **partial** scope (e.g., `department_wise` for `CS` or `custom_cohorts` for `2K25-CS-A`) while other departments/batches already have `published` schedules in the same term (`semester_id`):

1. **Query sibling `published` versions** in `timetable_versions` for `institution_id`:
   - Match overlapping terms (`v.semester_id in termIds` OR `v.semester_id IS NULL` if untagged).
   - Exclude versions whose persisted `scope` is an **exact subset/replacement** of the new run's `scoped_batch_ids` (or if replacing a prior published schedule of the *exact same* department/batches, only treat entries belonging to **out-of-scope batches/sessions** as fixed occupied slots!).
2. **Fetch `timetable_entries` for those out-of-scope `published` sessions** (`batch_id not in scoped_batch_ids` and `course_session_id not in scoped_session_ids`):
   - **Occupied Instructor/Lab-Engineer Slots (`unavailable_instructor_slots`)**: For every `(instructor_id, day_of_week, start_time..end_time)` and `(lab_engineer_id, day_of_week, start_time..end_time)`, expand across all period slots covered by `[start_time, end_time)` and merge into `unavailable_instructor_slots`. Also compute `already_scheduled_weekly_hours[inst_id]` and `already_scheduled_daily_counts[inst_id][day]` so shared instructors do not exceed `max_weekly_hours` or `max_daily_classes` across departments!
   - **Occupied Room/Laboratory Slots (`unavailable_room_slots`)**: For every `(classroom_id / laboratory_id / room_id, day_of_week, start_time..end_time)`, expand covered periods and merge into `unavailable_room_slots` so CS cannot book `LH-101` or `GPU-Lab` during a slot already published for EE.

### 2.4 Scoped Publishing, Restoring & Rescheduling Archival

Currently `publish_timetable_version` (`timetables.py:229-233`), `restore_timetable_version` (`timetables.py:319-323`), and `approve_rescheduling_proposal` (`rescheduling.py:309-313`) archive **all** `status='published'` rows for `institution_id`.
- **Required behavior:** Before publishing/restoring a version `V` with persisted `scope` (`termIds`, `scopedBatchIds`, `mode`):
  - Only archive existing `published` versions whose `(term, scope)` **replaces or overlaps** `V`'s `scopedBatchIds` in the same term (e.g., a prior `whole_university` timetable, or a prior `department_wise` timetable for the *same* department/term, or a prior `custom_cohorts` timetable covering the same batches).
  - Preserve active `published` schedules for **disjoint departments/batches** (e.g., publishing `SEECS-CS` must NOT archive `SEECS-EE`'s active published timetable!).
  - Validate `V` against any remaining non-archived disjoint `published` schedules in the same term before flipping `status='published'`, rejecting with `422` if a cross-scope instructor or room clash occurred since `V` was drafted.

---

## 3. Academic Hierarchy Verification (`University → Department → Cohort → Program → Section`)

### 3.1 How the Current Code & Schema Represent the Hierarchy

Based on `/FINAL_SUPABASE_SCHEMA.sql` and `/backend/app`:

```
institutions (University)
  └── departments (e.g. SEECS, code="SEECS")
        └── academic_programs (e.g. BS Computer Science, code="CS" or "BSCS", department_id -> departments.id)
        └── batches (Sectioned Cohort Instance)
              ├── batch_code   = Cohort label (e.g. "2K25")
              ├── program_id   = FK -> academic_programs.id (e.g. prog-cs)
              ├── department_id= FK -> departments.id (e.g. dept-seecs)
              ├── section      = Section label (e.g. "A", "B")
              ├── code         = Composite unique slug per university (e.g. "2K25-CS-A", "2K25-CS-B")
              └── term_id      = FK -> semesters.id
```

**Answer to "What does `batches` represent?":**  
In the live codebase (`catalog.py:529-647`, `csv_import.py:1469-1577, 2298-2347`, `assignments.py`, `store.ts`), **`batches` represents Section-level Cohort Instances** — one `batches` row per `(Cohort, Program, Section)` tuple (e.g., `2K25-CS-A` with `batch_code="2K25"`, `section="A"`, `student_count=45`, and `2K25-CS-B` with `batch_code="2K25"`, `section="B"`). Meanwhile:
- `course_sessions` links a `course_id` + `batch_id` + `component_type` (`lecture` | `lab` | `tutorial`) + `section_code` (e.g. `A`, `B`, or lab sub-sections `A-Lab`, `B-Lab`).
- Parent-section linkage for `A-Lab` / `B-Lab` is currently normalized dynamically by `normalize_base_section_code` (`constraints.py`) and `strip_lab_suffix` (`assignment_validation.py:30`) combined with shared `batch_id` + `course_id`.

### 3.2 Genuine Design Flaws Found in Hierarchy Resolution

1. **Conflating Program Codes with Department Codes:**
   - `deps.py:611-654` (`resolve_batch_department_id`) checks `batch.department_code` against `departments.code`, then splits `batch.code` segments (`2K25`, `CS`, `A`) against `departments.code`, checks `program_id` only 3rd, and then strips degree prefixes (`_strip_degree_prefix`: `BSCS -> CS`).
   - Example failure: Under `University → Department (SEECS) → Cohort (2K25) → Program (CS) → Sections (A, B)`:
     - `departments` has `code = "SEECS"`.
     - `academic_programs` has `code = "CS"`, `department_id = dept-seecs`.
     - `batches` has `code = "2K25-CS-A"`, `batch_code = "2K25"`, `program_id = prog-cs`, and often `department_code = "CS"` (in fact `csv_import.py:178` maps CSV `program_code` synonym to `departmentCode`!).
     - `resolve_batch_department_id` fails step 1 (`"CS"` not in `dept_by_code` since dept is `"SEECS"`), fails step 2, only succeeds in step 3 *if* `program_id` was populated — AND `catalog.py:559` & `csv_import.py:895` auto-pick `next(p for p in programs if p.department_id == dept_id)` (arbitrarily picking the FIRST program in `SEECS`, e.g. `EE` instead of `CS`!).
   - Worse, `store.ts:154-254` (`resolveGroupDepartmentId`, `doesGroupMatchDepartment`, `doesCourseMatchDepartment`) has the exact same flawed priority and `stripDegreePrefix` guessing, and `courses` in `catalog.py:792` never even stores `program_id` even though `courses.program_id` exists in `FINAL_SUPABASE_SCHEMA.sql:548`!
2. **Program Resolution in `assignment_validation.py:58-101` (`_infer_cohort_and_program`)**:
   - Infers program code by regex-splitting `batch.code` (taking token `[1]`) instead of reading `academic_programs` via `batch.program_id` first.

### 3.3 Verdict: Do We Need a Separate `sections` or `cohorts` Table?

**No new `sections` or `cohorts` table is necessary for Phase 1.** Introducing new tables now would break `br_assignments`, `poll_votes`, `course_enrollments`, `course_sessions`, `students`, `users.batch_id`, and `timetable_entries.batch_id` across 41 tables without solving the actual bug. `batches` already cleanly models a schedulable Section of a Cohort+Program when its existing FK columns (`department_id`, `program_id`, `term_id`) and attributes (`batch_code`, `section`, `code`) are populated and trusted in strict FK order.

**However, the following schema limitations exist and are explicitly documented below:**

| Limitation in Current `FINAL_SUPABASE_SCHEMA.sql` | Can Phase 1 Solve Without Schema Change? | Impact / Optional Future Additive Migration |
| :--- | :--- | :--- |
| `batches.department_id` and `batches.program_id` are nullable (`ON DELETE SET NULL`), while `batches.department_code` is `NOT NULL` | **Yes (via application enforcement & backfill on save/import)** | Enforce non-null `department_id` & `program_id` resolution in `catalog.py` and `csv_import.py`; optionally make `department_id` `NOT NULL` + `ON DELETE RESTRICT` in a later migration. |
| `batches` uniqueness is `UNIQUE (institution_id, code)` rather than term-scoped `(institution_id, term_id, department_id, program_id, batch_code, section)` | **Mostly yes (via app-level check + convention)** | Same intake cohort `2K25-CS-A` moving from Fall to Spring currently either updates `term_id`/`semester` or needs a term suffix in `code` (e.g. `2K25-CS-A-S2`). Optional future migration can relax `code` uniqueness to include `term_id`. |
| `A-Lab` / `B-Lab` split lab sub-sections have no `parent_session_id` / `parent_batch_id` FK | **Yes** | Kept linked via shared `(batch_id, course_id)` + normalized base `section_code` (`normalize_base_section_code("A-Lab") == "A"`). |
| `courses.program_id` exists (`line 548`) but `courses` CRUD & CSV import ignore it | **Yes (zero schema change)** | Wire `programId` / `program_id` in `catalog.py`, `csv_import.py`, `deps.py`, and `store.ts`. |
| `timetable_versions` has `semester_id` (`line 677`) but no dedicated `scope_mode`/`department_id`/`batch_ids` columns | **Yes (zero schema change)** | Store canonical `scope` JSON in `optimization_runs.parameters["scope"]` and populate `timetable_versions.semester_id` + `timetable_validation_reports.academic_term_id` (both columns ALREADY exist in `FINAL_SUPABASE_SCHEMA.sql`!). |
| `polls` (`lines 86-117`) has no `term_id` / `semester_id` column | **Workaround in Phase 1** | Filter polls via `batch_id`/`target_batch_ids` ∈ scoped batches; optional future `ALTER TABLE polls ADD COLUMN term_id ...` would make multi-term poll archival exact. |

### 3.4 Authoritative Resolution Precedence (Strict Hierarchy)

Update `resolve_batch_department_id` (`deps.py`), `resolve_dept_and_program` (`csv_import.py`), `_infer_cohort_and_program` (`assignment_validation.py`), and `resolveGroupDepartmentId` / `doesCourseMatchDepartment` (`store.ts`) to resolve in this exact order:
1. **`batch.department_id`** (when valid in `departments`) — authoritative explicit FK.
2. **`academic_programs[batch.program_id].department_id`** — authoritative `Program → Department` link.
3. **Only during legacy backfill / unlinked import**: match `batch.department_code` against `departments.code` (explicit dept code only — **never** match `program.code` as a `department.code`, and **never** use `_strip_degree_prefix` to conflate `BSCS` with `CS` or `CS` with `SEECS` unless a department literally has that exact code!).
4. Look up `program` separately via `batch.program_id` -> `academic_programs` (and in CSV import, accept an explicit `programCode` column mapped to `academic_programs.code` inside the resolved department instead of mapping `program_code` to `departmentCode`!).

---

## 4. Validation Consistency Across Solver, Reports, Drafts, Publish & Restore

### 4.1 Current Gap

- `POST /api/optimization/run` computes `preValidation`, runs solver, and calls `_generate_and_store_validation_report(client, uni_id, version_id)`.
- `_generate_and_store_validation_report` (`timetables.py:642`) calls `load_university_optimization_inputs(uni_id, {}, client=client)` with **no scope and no term**, expanding **every** course and batch in the entire university.
- Consequently:
  - A CS-only timetable (`scopeMode = "department_wise"`) has fewer scheduled entries than university-wide expanded sessions → `total_unscheduled_sessions > 0` → `validation_status = "INCOMPLETE"`!
  - `publish_timetable_version` (`timetables.py:215`) and `restore_timetable_version` (`timetables.py:305`) block publishing/restoring with HTTP `422` whenever status is `INCOMPLETE`.
  - If `timetable_validation_reports` insert fails, `timetables.py:810-811` silently hides the failure inside `institution_data` JSON!

### 4.2 Required Behavior

1. **Persist Scope With Every Run/Version:**
   - In `POST /api/optimization/run` (`optimization.py`), write `timetable_versions.semester_id = scope.primaryTermId` and store `"scope": normalized_scope` inside `optimization_runs.parameters`.
   - In `POST /api/rescheduling/proposals/{proposalId}/approve` (`rescheduling.py`), copy `semester_id` and `optimization_runs.parameters["scope"]` from the `base_timetable_version_id` onto the new rescheduled `timetable_versions` and `optimization_runs` rows.
2. **Scope Resolution Helper for Any Existing `versionId`:**
   - Add `load_version_generation_scope(client, uni_id, version_id) -> Dict[str, Any]`:
     1. Read `optimization_runs.parameters["scope"]` for `timetable_version_id == version_id` + `timetable_versions.semester_id`.
     2. Fallback for legacy versions created before Phase 1: infer exact `batchIds` and `departmentId` from existing `timetable_entries` (`distinct batch_id`, `distinct department_id`, and `course_session_id -> course_sessions.term_id`) if `parameters.scope` is absent, **never** silently widening a partial schedule to whole-university when entries belong to a strict subset with no missing batches recorded! (Better yet, mark `"scopeSource": "persisted" | "inferred_from_entries"` inside `report_data`.)
3. **Scoped Validation Pipeline:**
   - `_generate_and_store_validation_report` passes `scope` to `load_university_optimization_inputs(uni_id, {"scope": scope}, client=client, allow_payload_overrides=False)`.
   - Validation compares `timetable_entries` against **in-scope** expanded sessions only (so `total_required_sessions` reflects the scoped workload accurately).
   - Hard constraint validation checks:
     - Intra-version clashes (section, instructor, lab engineer, classroom/lab, operating hours, breaks, Friday rules, duration, credit-hour fulfillment).
     - **Cross-scope clashes** via `unavailable_instructor_slots` and `unavailable_room_slots` loaded from *other non-overlapping `published` versions in the same term*!
   - Populate `timetable_validation_reports.academic_term_id = scope.primaryTermId` (column already exists in `FINAL_SUPABASE_SCHEMA.sql:755`) and store `report_data["scope"] = scope`.
4. **End-to-End Lifecycle Consistency:**
   - `POST /api/timetables/{id}/validate`, `GET /api/timetables/{id}/validation`, `GET /api/timetables/validation-reports`, `PATCH /api/timetables/{id}/entries`, `POST /api/timetables/{id}/publish`, and `POST /api/timetables/{id}/restore` all share `_generate_and_store_validation_report` with persisted scope.

---

## 5. Protecting Existing Academic Data & Published Timetables

Complete inventory of unsafe, destructive, overwriting, or silent-failure paths discovered across the backend and frontend:

### 5.1 Silent Query Error Swallowing & Stale Fallback Data

| Location | Current Unsafe Behavior | Required Protection |
| :--- | :--- | :--- |
| `backend/app/deps.py:801-804` (`load_university_optimization_inputs`) | `except Exception: db_enrollments = []` silently drops all student/batch enrollments on DB failure. | Catch `SupabaseQueryError` and raise via `raise_supabase_http_error(err)` so solver never generates un-enrolled/wrongly scoped sections on transient DB errors. |
| `backend/app/optimization/preference_aggregator.py:352-353` | `except SupabaseQueryError: return {"batchPreferences": {}, ...}` silently discards voting preferences on DB failure. | Raise `SupabaseQueryError` when called from optimization/overview paths (or propagate explicit degraded warning only if caller opts in). |
| `backend/app/routers/optimization.py:414-415` | `try ... except Exception: pass` around FK reference loading leaves `valid_*_ids = set()` — causing `_build_timetable_entries_from_canonical` (`lines 239-252`) to insert `timetable_entries` with **all FKs wiped to `None`** (`batch_id=None, instructor_id=None, classroom_id=None, course_session_id=None`)! | Remove broad `except Exception: pass`; surface `SupabaseQueryError` via `raise_supabase_http_error(err)` and abort before inserting corrupt null-FK entries. |
| `backend/app/routers/optimization.py:475-476, 573, 586-587` | Prints warning or swallows errors when `course_sessions` sync, `optimization_poll_traceability`, or `_generate_and_store_validation_report` fails; can leave partial orphaned `timetable_versions` rows. | Validate/persist in deterministic order; roll back inserted `timetable_versions`/`timetable_entries` if `optimization_runs` or `validation_report` persistence fails critically, and never silently swallow FK/table write errors on tables guaranteed by `FINAL_SUPABASE_SCHEMA.sql`. |
| `backend/app/routers/timetables.py:600-633, 810-811, 839-840, 851-852` | Swallows `SupabaseQueryError` on `timetable_validation_reports` and falls back to `institution_data` blob (`validationReports` JSON), or ignores report generation exceptions in `list_validation_reports`. | `timetable_validation_reports` is a core table in `FINAL_SUPABASE_SCHEMA.sql`. Fail explicitly via `raise_supabase_http_error(err)` instead of writing orphaned shadows into `institution_data`. |
| `backend/app/services/csv_import.py:644-648` (`_safe_select`) | Swallows `SupabaseQueryError` into `[]` for **all** 12 tables during `load_institution_context`! If `courses` or `batches` query fails transiently, validator thinks nothing exists in DB and plans duplicate inserts or misses FK errors! | Only allow optional suppression for non-existent migration tables (if ever needed); raise `SupabaseQueryError` for all core catalog tables (`departments`, `academic_programs`, `courses`, `batches`, `instructors`, `classrooms`, `laboratories`, `course_enrollments`, `course_sessions`, `students`). |
| `backend/app/routers/catalog.py:1556-1559` | `except Exception: enrollments = []` in `/api/sections/auto-generate`. | Raise `SupabaseQueryError` via `raise_supabase_http_error(err)`. |

### 5.2 Overwriting Live Assignments, Stale Snapshots & Unsafe Deletes

| Location | Current Unsafe Behavior | Required Protection |
| :--- | :--- | :--- |
| `backend/app/routers/timetables.py:505-510` (`PATCH /api/timetables/{versionId}/entries`) | Mutates `timetable_entries` and `course_sessions.assigned_*` (even on `published` versions!) **before** running `_generate_and_store_validation_report`, and does not roll back if the edit creates hard conflicts or targets a locked published slot. | Snapshot affected `timetable_entries` and `course_sessions`; validate candidate changes *first* (including cross-scope published conflicts); for `published` versions reject edits that introduce hard violations (`422`) or modify `is_locked=True` entries without explicit `unlock=true`, and compensate/rollback on failure. |
| `backend/app/routers/timetables.py:573-597` (`DELETE /api/timetables/{versionId}`) | Allows deleting any `timetable_versions` row including `status == "published"`! Leaves `course_sessions.assigned_*` pointing to deleted schedule and destroys live university timetable. | Block deletion when `existing.get("status") == "published"` with `409 Conflict` ("Archive or unpublish before deleting"). Also clean up/check `rescheduling_proposals` / `optimization_runs` integrity. |
| `backend/app/routers/timetables.py:229-233, 319-323` & `rescheduling.py:309-313` | Archives ALL `published` timetables institution-wide regardless of term/scope. | Archive only overlapping term/scope published versions (§2.4). |
| `backend/app/routers/catalog.py:126, 184, 257, 389, 489, 583, 817, 1044, 1245, 1268` | `POST` endpoints (`campuses`, `buildings`, `semesters`, `departments`, `programs`, `batches`, `courses`, `instructors`, `classrooms`) use `upsert=True, on_conflict="institution_id,code/email"` — creating a department/course/batch/instructor with an existing code silently **overwrites** the existing record! | Return `409 Conflict` if an entity with the same `(institution_id, code)` or `(institution_id, email)` already exists on `POST` (unless an explicit `id` match for intentional idempotent save is passed, or caller uses `PATCH /{id}`). |
| `backend/app/routers/catalog.py:43-85` (`_sync_instructor_availability`) | Deletes all `instructor_availability` rows first, then inserts new rows with no rollback if `insert` fails. | Snapshot old rows before delete and restore them in an `except` block if `insert` fails. |
| `backend/app/routers/catalog.py:136, 194, 314, 430, 499, 650, 929, 1147, 1369, 1656` (`DELETE` endpoints) | Deletes departments, programs, batches, courses, instructors, classrooms/labs, semesters, or `course_sessions` directly without checking if they are referenced by an active `published` timetable or `course_sessions` (`ON DELETE SET NULL` silently orphans active schedule entries!). | Guard deletes against active `published` `timetable_entries` / `course_sessions` dependencies (return `409 Conflict` listing affected offerings/published version unless `?force=true` or references are reassigned first). |
| `backend/app/routers/catalog.py:1466-1535` (`/api/sections/{id}/slot`, `/lock`, `/swap`) | Mutates `course_sessions.assigned_*` directly without checking or updating the active `published` `timetable_entries` — causing `course_sessions` and `timetable_entries` to diverge! | Synchronize edits against draft/published context or mark clearly; never allow `/slot` or `/swap` to silently desync `published` `timetable_entries` without validation. |
| `backend/app/routers/institutions.py:869-893` (`/api/institutions/{id}/data`) | Accepts arbitrary JSON blob and upserts `institution_data` (legacy snapshot store). Currently unused by active TS components (all state reads `/workspace`), but exposed as stale overwrite risk. | Deprecate/restrict or reject writes containing stale academic catalog arrays in favor of normalized relational endpoints; do not read `institution_data` as authoritative catalog anywhere. |
| `backend/app/routers/institutions.py:1051-1130` (`POST /api/institutions/{id}/reset`) | Wipes **every table** for an institution with zero confirmation guard (and catches/continues without transaction). | Require explicit confirmation payload (`{"confirmReset": true, "institutionName": ...}` or `X-Confirm-Reset`) so accidental/automated calls cannot wipe university data. |

---

## 6. Per-Change Detailed Specification

### Change 1: Authoritative Scope & DB-Only Optimization Input Loader

- **Exact file & function:** `/backend/app/deps.py` — `load_university_optimization_inputs`, plus new helper `normalize_generation_scope` & `collect_cross_scope_published_locks`.
- **Current behavior:** Loads all university rows (`courses`, `course_sessions`, `batches`, `instructors`, `classrooms`, `laboratories`, `course_enrollments`, `student_preferences`, `instructor_preferences`, `instructor_availability`), silently swallows `course_enrollments` exceptions into `[]` (`lines 801-804`), auto-creates sessions across all university batches (`lines 1020-1115`), and replaces DB datasets with `body["courses"]`, `body["sections"]`, `body["classrooms"]`, `body["studentGroups"]`, `body["instructors"]`, `body["studentPreferences"]`, `body["instructorPreferences"]` (`lines 1242-1259`).
- **Required behavior:**
  - Add `allow_payload_overrides: bool = False` parameter (default `False`).
  - Raise `SupabaseQueryError` via `raise_supabase_http_error` if `course_enrollments` query fails (no silent `[]`).
  - Parse `scope = normalize_generation_scope(uni_id, body, client=client)` supporting `whole_university`, `department_wise`, and `custom_cohorts` with `termIds`.
  - Filter `batches`, `courses`, `course_sessions`, `course_enrollments`, `student_preferences`, and `aggregate_approved_voting_preferences` to the normalized scope & terms.
  - Only auto-synthesize missing `course_sessions` for in-scope `(course, batch)` pairs.
  - Keep shared cross-department instructors referenced by in-scope offerings.
  - Call `collect_cross_scope_published_locks(client, uni_id, scope)` to populate `unavailable_instructor_slots`, `unavailable_room_slots`, and prior instructor weekly/daily load offsets from `published` `timetable_entries` in overlapping terms belonging to out-of-scope batches/sessions.
  - Ignore request-supplied academic arrays when `allow_payload_overrides=False` (only accept config fields: `timeStructure`, `weights`, `votingConfig` overrides, `forceRescheduleAll`).
  - Return `"scope": scope` and `"occupiedExternalSummary"` in the returned dict.
- **Dependencies:** Change 3 (`resolve_batch_department_id` fix), Change 2 (`/api/optimization/run` and `/validate`), Change 4 (`preference_aggregator.py` scope filtering).
- **Potential regression risks:** Existing pytest tests (`test_smartgrid_backend.py`, `test_voting_and_validation.py`, `audit_benchmark.py`) might call `load_university_optimization_inputs` or `/api/optimization/run` with inline JSON fixtures. Must verify whether tests mock Supabase tables or pass stateless arrays (routing stateless tests to `allow_payload_overrides=True` on `/compare` or `/validate` with `simulationMode=True`, or updating fixture setup in tests).
- **Tests required:** Unit & integration tests verifying: (a) DB rows take precedence over tampered request arrays on `/run`; (b) `department_wise` & `custom_cohorts` exclude out-of-scope courses/batches; (c) cross-department shared instructor + room already scheduled in another published department's schedule are blocked; (d) `course_enrollments` query failure raises HTTP 500/502/503 rather than silently dropping enrollments.
- **DB schema change necessary?** **No.** Uses existing columns (`batches.term_id`, `courses.semester_id`, `course_sessions.term_id`, `timetable_versions.semester_id`, `timetable_entries.*`).

---

### Change 2: Authoritative Hierarchy Resolution (Stop Conflating Program & Department Codes)

- **Exact file & functions:**
  - `/backend/app/deps.py`: `resolve_batch_department_id`, `resolve_matching_batches_for_course`, `_strip_degree_prefix`
  - `/backend/app/services/assignment_validation.py`: `_infer_cohort_and_program`
  - `/backend/app/routers/catalog.py`: `create_batch`, `update_batch`, `create_course`, `update_course`
  - `/backend/app/services/csv_import.py`: `CATEGORY_FIELDS`, `FIELD_SYNONYMS`, `resolve_dept_and_program`, `cohorts` / `courses` / `all` handlers
  - `/frontend/src/data/store.ts`: `resolveGroupDepartmentId`, `doesGroupMatchDepartment`, `doesCourseMatchDepartment`
- **Current behavior:**
  - `resolve_batch_department_id` prioritizes `batch.department_code` + code token splitting + `_strip_degree_prefix` (`BSCS <-> CS`) before `program_id`, and never checks `batch.department_id` first!
  - `catalog.py:559` & `csv_import.py:895` pick the *first* program under a department (`next(p for p in programs if p.department_id == dept_id)`) ignoring program code (`CS` vs `EE` inside `SEECS`).
  - `csv_import.py:178` maps CSV header `program_code` into `departmentCode`.
  - `catalog.py:792` omits `courses.program_id`.
  - `store.ts:154-254` prioritizes `departmentCode` and `stripDegreePrefix` before `departmentId` and `programId`.
- **Required behavior:**
  - In `resolve_batch_department_id` & `resolveGroupDepartmentId`:
    1. Check `batch.department_id` against valid `departments.id` **first**.
    2. Check `batch.program_id -> academic_programs.department_id` **second**.
    3. Only if both FKs are null/unset: check `batch.department_code` against explicit `departments.code` (remove blind `program_code` guessing and remove `_strip_degree_prefix` cross-matching; keep legacy exact-match fallback only when `len(departments) == 1` and `department_code in ("", "GEN")`).
  - In `catalog.py` (`create_batch`, `update_batch`) & `csv_import.py` (`resolve_dept_and_program`):
    - Add explicit `programCode` field support (`program_id` resolved by matching `academic_programs.code` within `department_id`, e.g., `2K25-CS-A` matches `CS` program under `SEECS`, not the first program in `SEECS`!). Remove `program_code` from `departmentCode` synonym list when explicit `programCode` is used (or match department first, then program if `departmentCode` actually names a program whose `department_id` is known).
    - Validate that `program_id` belongs to `resolved_dept_id` when both are provided (return `400`/`invalid_fk` if mismatched).
    - Wire `programId` -> `courses.program_id` in `create_course` / `update_course` / CSV `courses` import.
  - In `assignment_validation.py` (`_infer_cohort_and_program`): resolve program from `academic_programs[batch.program_id].code` first, falling back to `batch.code` segment only if `program_id` is missing.
- **Dependencies:** None (foundational helper change).
- **Potential regression risks:** Legacy institutions whose `batches` rows lack `department_id` and `program_id` (only `department_code="BSCS"` while `departments.code="CS"`). Mitigate by checking exact `departments.code` AND checking `academic_programs.code == b_dept_code` -> `program.department_id` (real relational lookup instead of blind prefix stripping!), so `BSCS` program under `CS` or `SEECS` resolves cleanly whenever `academic_programs` exists.
- **Tests required:** Test `SEECS` department with `CS` and `EE` programs and `2K25-CS-A`, `2K25-CS-B`, `2K25-CS-A-Lab` sections verifying department, cohort, program, and parent section resolution in both backend and frontend tests.
- **DB schema change necessary?** **No.** Uses existing `batches.department_id`, `batches.program_id`, `batches.batch_code`, `batches.section`, `courses.program_id`. *(Optional post-Phase-1 hardening: backfill null FKs and add `NOT NULL` / composite term uniqueness constraint later.)*

---

### Change 3: Term-Scoped BR Poll Preference Aggregation

- **Exact file & functions:** `/backend/app/optimization/preference_aggregator.py` — `compute_batch_preferences_from_records`, `aggregate_approved_voting_preferences`.
- **Current behavior:** Loads all institution `polls`, `poll_options`, `poll_votes`, and `batches` without scope filtering; catches `SupabaseQueryError` and silently returns empty `{}` (`line 352-353`).
- **Required behavior:**
  - Add optional `scoped_batch_ids: Optional[Set[str]] = None` and `raise_on_error: bool = False` parameters.
  - When `scoped_batch_ids` is set, filter target batch resolution and `traceability` / `batchPreferences` output exclusively to `b_id in scoped_batch_ids` (so `whole_university` or `all_batches` polls don't inflate traceability with out-of-scope cohorts).
  - When `raise_on_error=True` (used by `load_university_optimization_inputs`), propagate `SupabaseQueryError` cleanly instead of returning empty preferences silently.
- **Dependencies:** Change 1.
- **Potential regression risks:** `/api/voting/admin/active-preferences` (`voting.py:931-952`) calls `aggregate_approved_voting_preferences` without `scoped_batch_ids` — must keep `scoped_batch_ids=None` default behavior working for admin overview.
- **Tests required:** Verify scoped run for `CS` batches only produces `optimization_poll_traceability` entries for `CS` batches; verify DB query failure raises error in optimization path.
- **DB schema change necessary?** **No** (note: `polls` lacks a `term_id` column in `FINAL_SUPABASE_SCHEMA.sql`; documented as an optional future schema enhancement if multi-term historical polls need hard term isolation).

---

### Change 4: Optimization Run, Compare & Validate Endpoints

- **Exact file & functions:** `/backend/app/routers/optimization.py` — `run_optimization`, `validate_timetable_endpoint`, `compare_optimization`, `_build_timetable_entries_from_canonical`.
- **Current behavior:**
  - `run_optimization` calls `load_university_optimization_inputs(uni_id, body)` allowing payload overrides; omits `semester_id` on `timetable_versions` insert (`lines 352-370`); omits `scope` in `optimization_runs.parameters` (`lines 513-523`); swallows FK loading exceptions (`lines 414-415`) and validation report failures (`lines 586-587`); creates `course_sessions` on the fly from payload (`lines 422-476`).
  - `validate_timetable_endpoint` and `compare_optimization` both accept unguarded payload overrides.
- **Required behavior:**
  - In `run_optimization`:
    - Call `load_university_optimization_inputs(uni_id, body, allow_payload_overrides=False)`.
    - Fail immediately (`raise_supabase_http_error`) if FK reference queries fail (remove `except Exception: pass` at line `414-415`).
    - Do not invent `course_sessions` from tampered client input; only persist synthesized missing canonical sessions derived from DB `courses` + `batches` inside `load_university_optimization_inputs` (and fail explicitly if insert fails rather than printing to stderr).
    - Set `timetable_versions.semester_id = scope["primaryTermId"]` (validated against `valid_term_ids`).
    - Persist `"scope": inputs["scope"]` inside `optimization_runs.parameters`.
    - Respect `forceRescheduleAll`: when `False`, preserve `is_locked` slots from in-scope `course_sessions` / active schedule; when `True`, unlock non-external sessions for full re-optimization (while still honoring out-of-scope published locks via `unavailable_*_slots`).
    - Require `_generate_and_store_validation_report` to succeed (or roll back the partial draft cleanly on DB write error).
  - In `validate_timetable_endpoint`:
    - If `body.get("versionId")` is supplied, load DB entries + persisted scope (`allow_payload_overrides=False`).
    - Only allow payload catalog overrides when `bool(body.get("simulationMode"))` is explicitly `True`.
  - In `compare_optimization`:
    - Keep `allow_payload_overrides=bool(body.get("simulationMode") or any(k in body for k in ("courses", "sections", "classrooms", "studentGroups")))` for legitimate stateless algorithm benchmarking, tagging `"simulationMode"` in the response.
- **Dependencies:** Changes 1, 2, 3, 5.
- **Potential regression risks:** Any caller still relying on `/run` to auto-seed catalog rows from JSON payload will now get `422` ("no courses/batches/sessions in DB") — which is the intended source-of-truth behavior. Frontend triggers (Change 7) must stop relying on stale local catalog state and ensure catalog entities are saved to Supabase first.
- **Tests required:** End-to-end mocked Supabase tests for `/api/optimization/run` verifying persisted `semester_id`, `parameters.scope`, scoped `timetable_entries`, locked slot preservation, and rollback on persistence failure.
- **DB schema change necessary?** **No.** `timetable_versions.semester_id` and `optimization_runs.parameters` JSONB already exist in `FINAL_SUPABASE_SCHEMA.sql`.

---

### Change 5: Consistent Scoped Validation, Publishing, Restoring, Editing & Deleting

- **Exact file & functions:**
  - `/backend/app/routers/timetables.py`: `_generate_and_store_validation_report`, `publish_timetable_version`, `restore_timetable_version`, `update_timetable_version_entries`, `delete_timetable_version`, `list_validation_reports`, `get_timetable_validation_report`, `run_timetable_validation`
  - `/backend/app/routers/rescheduling.py`: `approve_rescheduling_proposal`
- **Current behavior:**
  - `_generate_and_store_validation_report` loads entire university un-scoped (`timetables.py:642`), leaves `academic_term_id` null, and masks DB write failures into `institution_data` (`line 811`).
  - `publish_timetable_version` (`line 229-233`), `restore_timetable_version` (`line 319-323`), and `approve_rescheduling_proposal` (`line 309-313`) archive **all** `published` versions institution-wide.
  - `update_timetable_version_entries` updates `timetable_entries` and `course_sessions` (`line 505-510`) *before* validation and leaves conflicting edits persisted.
  - `delete_timetable_version` deletes `published` versions without restriction (`line 574-597`).
- **Required behavior:**
  - Add `load_version_generation_scope(client, uni_id, version_id)` and pass it into `load_university_optimization_inputs(uni_id, {"scope": scope}, client=client, allow_payload_overrides=False)` inside `_generate_and_store_validation_report`.
  - Set `"academic_term_id": scope.get("primaryTermId")` and `"report_data": {**report_dict, "scope": scope}` in `timetable_validation_reports`.
  - Remove `_store_validation_report_in_institution_data` / `_load_validation_reports_from_institution_data` fallback masking; raise `SupabaseQueryError` properly via `raise_supabase_http_error`.
  - Replace blind institution-wide archival in `publish_timetable_version`, `restore_timetable_version`, and `approve_rescheduling_proposal` with `archive_overlapping_published_versions(client, uni_id, version_id, scope, current_iso)`: archive only `published` versions in overlapping term(s) whose `batch_id`s overlap `scope["batchIds"]` (or legacy un-scoped whole-university versions). Propagate `semester_id` + `parameters["scope"]` in `approve_rescheduling_proposal`.
  - In `update_timetable_version_entries`: validate proposed edits in-memory first (against in-version entries **and** cross-scope `published` `unavailable_*_slots`); reject `422` if `version.status == "published"` and the edit causes hard violations or tries to move a locked entry without explicit `unlock=True`; only write `course_sessions.assigned_*` after entry updates & validation succeed, with compensating rollback if DB writes fail partway.
  - In `delete_timetable_version`: reject `409 Conflict` if `existing["status"] == "published"`.
- **Dependencies:** Changes 1 and 4.
- **Potential regression risks:** Legacy versions in DB prior to Phase 1 have no `parameters["scope"]` — `load_version_generation_scope` must fall back to inferring `batchIds` and `semester_id` from `timetable_entries` of that version so historical versions don't falsely turn `INCOMPLETE`.
- **Tests required:** Test publishing CS Dept then EE Dept sequentially in same term -> BOTH remain `published`; test re-publishing CS Dept -> archives only old CS Dept version, keeps EE Dept active; test cross-dept room/instructor clash during publish returns `422`; test deleting `published` version returns `409`.
- **DB schema change necessary?** **No.** `timetable_validation_reports.academic_term_id` and `timetable_versions.semester_id` already exist in `FINAL_SUPABASE_SCHEMA.sql`.

---

### Change 6: Catalog & Institution Data Protection Guards

- **Exact file & functions:**
  - `/backend/app/routers/catalog.py`: `_sync_instructor_availability`, `create_campus`, `create_building`, `create_semester`, `create_department`, `create_program`, `create_batch`, `create_course`, `create_instructor`, `create_classroom`, `delete_semester`, `delete_department`, `delete_program`, `delete_batch`, `delete_course`, `delete_instructor`, `delete_classroom`, `delete_section`, `update_section_slot`, `swap_section_slots`, `auto_generate_sections`
  - `/backend/app/routers/institutions.py`: `save_institution_data`, `reset_institution_workspace`
- **Current behavior:**
  - `POST` catalog creators use `upsert=True, on_conflict="institution_id,code"` (or `email`), silently overwriting existing records.
  - `_sync_instructor_availability` deletes existing availability before inserting new rows without rollback.
  - `DELETE` endpoints delete catalog items even when referenced by `published` `timetable_entries` or `course_sessions`.
  - `auto_generate_sections` swallows `course_enrollments` query errors into `[]` and doesn't filter by `termId`.
  - `reset_institution_workspace` wipes the entire university without explicit confirmation; `save_institution_data` overwrites arbitrary `institution_data` snapshots.
- **Required behavior:**
  - On `POST` catalog endpoints: check if `(institution_id, code)` (or `email` for instructors) already exists; if so and caller didn't supply matching `id` with explicit overwrite flag, return `409 Conflict` directing caller to `PATCH /{id}`.
  - Wrap `_sync_instructor_availability` with snapshot + compensating restore if `insert` fails.
  - Before `delete_department`, `delete_program`, `delete_batch`, `delete_course`, `delete_instructor`, `delete_classroom`, or `delete_semester`: query active `published` `timetable_entries` / `course_sessions` referencing that ID; if referenced, return `409 Conflict` with dependency details unless dependencies are reassigned/removed first.
  - In `auto_generate_sections`: propagate `course_enrollments` query errors cleanly and apply `termId` filtering to `courses` (`semester_id`) and `batches` (`term_id`) when `termId` is supplied.
  - In `update_section_slot` / `swap_section_slots`: guard if session belongs to a `published` timetable (require going through `PATCH /api/timetables/{versionId}/entries` or re-validating).
  - In `reset_institution_workspace`: require `confirmReset: true` (and/or matching `institutionId`) in request body; deprecate `save_institution_data` catalog array writes (reject or strip stale `courses`/`sections`/`batches` arrays from `institution_data` so stale snapshots cannot re-enter).
- **Dependencies:** None (can be implemented right after hierarchy fix or in parallel).
- **Potential regression risks:** Frontend `SetupFlow` or import helpers might call `POST /api/courses` or `POST /api/batches` expecting idempotent upsert when `id` is already known — allow `upsert` **only** when `id` is provided AND matches the existing row's `id`, rejecting conflicting `code`/`email` collisions with `409`.
- **Tests required:** Duplicate `POST` returns `409`; deleting a course/room/instructor in a `published` schedule returns `409`; `_sync_instructor_availability` failure restores prior availability; `/reset` without `confirmReset=true` returns `400`.
- **DB schema change necessary?** **No.**

---

### Change 7: Frontend Optimization Payload & Hierarchy Cleanup

- **Exact file & functions:**
  - `/frontend/src/components/GenerateScreen.tsx`: `buildFullBackendPayload`, `handleStartGeneration`
  - `/frontend/src/components/HomeScreen.tsx`: `handleQuickGenerate`
  - `/frontend/src/components/TimetableMatrix.tsx`: `handleRunOptimization` (lines `425-505`)
  - `/frontend/src/data/store.ts`: `resolveGroupDepartmentId`, `doesGroupMatchDepartment`, `doesCourseMatchDepartment`
  - `/frontend/src/services/votingApi.ts`: `solveOptimizationApi` & scope DTO types
- **Current behavior:**
  - `GenerateScreen.tsx:438-517`, `HomeScreen.tsx:94-138`, and `TimetableMatrix.tsx:430-477` construct and send `instructors`, `courses`, `classrooms`, `studentGroups`, `sections` on `/api/optimization/run`, omit `scope` (`mode`, `termIds`, `departmentId`, `batchIds`), and `GenerateScreen.tsx:590-610` does **not** filter `freshGroups`/`freshCourses`/`freshSections` by `selectedTermIds` before calculating UI counts or calling `solveOptimizationApi`!
  - `store.ts:154-254` uses `departmentCode` and `stripDegreePrefix` before `departmentId`/`programId`.
- **Required behavior:**
  - Update `GenerateScreen.tsx` (`scopedGroups`, `scopedCourses`, `scopedSections` memoization & `handleStartGeneration`): filter by `selectedTermIds` (via `termId` / `semester_id` when assigned) in addition to `scopeMode` (`whole_university`, `department_wise`, `custom_cohorts`).
  - Replace heavyweight catalog arrays in `GenerateScreen.tsx`, `HomeScreen.tsx`, and `TimetableMatrix.tsx` with clean configuration-only payloads:
    ```ts
    {
      universityId,
      versionName,
      algorithm,
      forceRescheduleAll,
      scope: { mode, termIds, primaryTermId, departmentId, batchIds },
      timeStructure,
      weights
    }
    ```
  - Before calling `/api/optimization/run`, ensure any unsaved local `timeStructure` edits are persisted via `updateUniversitySettingsBackend`, and refresh workspace cleanly from `fetchInstitutionWorkspace` afterward (which already happens at `GenerateScreen.tsx:743`, `HomeScreen.tsx:159`, `TimetableMatrix.tsx:503`).
  - Align `store.ts` (`resolveGroupDepartmentId`, `doesCourseMatchDepartment`) to use the exact same strict `departmentId -> programId.departmentId -> departmentCode` hierarchy as backend `deps.py`.
- **Dependencies:** Backend Changes 1, 2, 4, 5 must be deployed together with or immediately before this frontend update.
- **Potential regression risks:** If a user edits a course/section locally without saving to Supabase first, optimization uses DB state (good — eliminates silent client/DB drift!). Ensure `SetupFlow` / `CourseAssignmentsWorkspace` confirm DB persistence errors visibly.
- **Tests required:** TypeScript check (`npx tsc --noEmit`), Vite build (`npm run build`), `npm run lint`, and unit/UI verification that `GenerateScreen`, `HomeScreen`, and `TimetableMatrix` send `scope` + config only without overriding catalog arrays.
- **DB schema change necessary?** **No.**

---

## 7. Step-by-Step Implementation Order (Small, Independently Verifiable Steps)

Execute changes in 6 incremental steps; verify tests & build after each step before moving to the next:

1. **Step 1 — Authoritative Hierarchy Resolution (Backend + Frontend Helpers)**
   - Update `deps.py` (`resolve_batch_department_id`, `resolve_matching_batches_for_course`), `assignment_validation.py` (`_infer_cohort_and_program`), `catalog.py` (wire `courses.program_id`, fix `create_batch` program selection), `csv_import.py` (`programCode` support & `resolve_dept_and_program`), and `store.ts` (`resolveGroupDepartmentId`, `doesCourseMatchDepartment`).
   - *Verify:* Add hierarchy unit tests (`SEECS -> 2K25 -> CS -> A/B & A-Lab/B-Lab`); run `pytest` + `tsc --noEmit`.

2. **Step 2 — Canonical Scope, Term Filtering & Cross-Scope Published Locks**
   - Implement `normalize_generation_scope` and `collect_cross_scope_published_locks` in `deps.py`.
   - Update `aggregate_approved_voting_preferences` (`preference_aggregator.py`) with `scoped_batch_ids` + `raise_on_error`.
   - Enforce `allow_payload_overrides=False` in `load_university_optimization_inputs` (removing silent `course_enrollments` swallowing and filtering `batches`/`courses`/`course_sessions`/`enrollments`/`preferences` by scope & term).
   - *Verify:* Unit tests for `whole_university`, `department_wise`, `custom_cohorts`, cross-department shared instructor/room locking, and enrollment error propagation.

3. **Step 3 — Scoped Optimization Persistence & Simulation Boundaries**
   - Update `optimization.py` (`/run`, `/validate`, `/compare`): remove FK-lookup `except Exception: pass`, persist `semester_id` + `parameters["scope"]`, respect `forceRescheduleAll`, enforce DB-only mode on `/run`, and restrict payload overrides to explicit simulation mode on `/compare` and `/validate`.
   - *Verify:* Integration tests against mocked Supabase client confirming tampered request `courses`/`sections` are ignored by `/run`, `semester_id` + `scope` are persisted, and FK/persistence failures roll back cleanly.

4. **Step 4 — Scoped Validation Reports, Safe Publish/Restore/Edit & Delete Guards**
   - Implement `load_version_generation_scope` and scoped `_generate_and_store_validation_report` in `timetables.py` (removing `institution_data` fallback masking and populating `academic_term_id`).
   - Replace institution-wide archival with `archive_overlapping_published_versions` in `timetables.py` (`publish`, `restore`) and `rescheduling.py` (`approve`).
   - Harden `PATCH /api/timetables/{versionId}/entries` (pre-validation + rollback) and `DELETE /api/timetables/{versionId}` (block deleting `published` versions).
   - *Verify:* Tests for multi-department independent publishing (`CS` + `EE`), scoped validation (`VALID` instead of false `INCOMPLETE`), cross-dept clash rejection (`422`), and `409` on deleting `published` timetable.

5. **Step 5 — Catalog Overwrite/Delete Protection & Institution Reset Guards**
   - Update `catalog.py` (`409` on duplicate `POST`, rollback in `_sync_instructor_availability`, dependency checks on `DELETE` against `published` entries/sessions, `termId` + enrollment error propagation in `auto_generate_sections`) and `institutions.py` (`confirmReset` guard on `/reset`, deprecate catalog array writes in `/data`).
   - *Verify:* `pytest` covering `test_smartgrid_backend.py`, `test_csv_import.py`, `test_voting_and_validation.py`, plus new protection tests.

6. **Step 6 — Frontend Payload Cleanup & Term/Scope UI Sync**
   - Update `GenerateScreen.tsx`, `HomeScreen.tsx`, `TimetableMatrix.tsx`, and `votingApi.ts` to filter by `selectedTermIds`, send canonical `scope` + config fields only (no catalog array overrides), and align types.
   - *Verify:* `npx tsc --noEmit`, `npm run lint`, `npm run build`, and full Python `pytest` regression run.

---

## 8. Database Schema Change Assessment

- **Is any database schema modification required for Phase 1?** **No.** All 7 steps can be implemented against the existing 41 tables in `/FINAL_SUPABASE_SCHEMA.sql` (`timetable_versions.semester_id`, `optimization_runs.parameters`, `timetable_validation_reports.academic_term_id`, `batches.department_id`, `batches.program_id`, `batches.term_id`, `courses.semester_id`, `courses.program_id`, `course_sessions.term_id`, `course_sessions.program_id` already exist).
- **Optional Future Schema Enhancements (Deferred Beyond Phase 1):**
  1. Add `term_id` FK on `polls` for multi-term poll isolation.
  2. Add dedicated `scope_mode`, `department_id`, and `scoped_batch_ids` columns on `timetable_versions` (for SQL-level indexing instead of reading `optimization_runs.parameters["scope"]`).
  3. Tighten `batches` constraints (`department_id NOT NULL`, term-scoped uniqueness instead of global `(institution_id, code)`).
