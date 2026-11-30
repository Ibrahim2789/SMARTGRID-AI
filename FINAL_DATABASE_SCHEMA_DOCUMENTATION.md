# SmartGrid AI — Final Database Schema Documentation

**Authoritative SQL File:** `FINAL_SUPABASE_SCHEMA.sql`  
**Target Database:** Supabase Managed PostgreSQL 15+ (PostgREST compatible)  
**Total Relational Tables:** 41  
**Compatibility Views:** 2 (`public.universities`, `public.user_profiles`)  
**Helper & Trigger Functions:** 5 (`update_updated_at_column`, `current_user_university_id`, `current_user_role`, `sync_room_equipment_room_id`, `sync_timetable_entry_room_id`)  
**Triggers:** 24 (22 automatic `updated_at` triggers + 2 `room_id` compatibility sync triggers)  
**Indexes:** 87  

---

## 1. Architecture & Multi-University Tenant Isolation

SmartGrid AI is a multi-university academic scheduling, optimization, adaptive rescheduling, and student governance platform.

- **Tenant Key:** `institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE` is present on all institution-scoped tables (except `br_assignments`, which scopes to a university through `batch_id -> public.batches(id)` and `user_id -> public.users(id)`, and `poll_options` which scopes through `poll_id -> public.polls(id)`).
- **Cascade Boundary:** Deleting an institution row cascades cleanly through dependent entities, while backend workspace reset (`POST /api/institutions/{id}/reset`) and deletion (`DELETE /api/institutions/{id}`) endpoints also clear dependent tables explicitly in dependency order.
- **Security / RLS Policy:** Row Level Security (RLS) is **intentionally disabled** across all 41 tables (`ALTER TABLE ... DISABLE ROW LEVEL SECURITY`). Authentication, role authorization (`super_admin`, `university_admin`, `admin`, `timetable_manager`, `br`, `faculty`, `student` — with legacy `'instructor'` inputs normalized to `'faculty'`), and `institution_id` tenant scoping are enforced in the Python FastAPI layer (`backend/app/deps.py`) using the Supabase service-role client.

---

## 2. Categorized Table Inventory (41 Tables)

| Category | Count | Tables |
| --- | ---: | --- |
| **1. Multi-University & Configuration** | 2 | `institutions`, `institution_data` |
| **2. Identity, Auth & RBAC** | 2 | `roles_permissions`, `users` |
| **3. Physical Campus & Facilities** | 5 | `campuses`, `buildings`, `classrooms`, `laboratories`, `room_equipment_capacities` |
| **4. Academic Structure & People** | 5 | `departments`, `academic_programs`, `semesters`, `batches`, `students` |
| **5. Staff, Availability & Preferences** | 4 | `instructors`, `instructor_availability`, `instructor_preferences`, `student_preferences` |
| **6. Curriculum & Scheduling Inputs** | 4 | `courses`, `course_enrollments`, `course_sessions`, `scheduling_constraints` |
| **7. Timetable & Optimization Persistence** | 5 | `timetable_versions`, `optimization_runs`, `optimization_scores`, `timetable_validation_reports`, `timetable_entries` |
| **8. Adaptive Rescheduling (Tabu Search)** | 3 | `disruptions`, `rescheduling_proposals`, `rescheduling_history` |
| **9. Student Governance Voting & Traceability** | 5 | `br_assignments`, `polls`, `poll_options`, `poll_votes`, `optimization_poll_traceability` |
| **10. Feedback, Imports & Audit** | 6 | `feedback`, `timetable_feedback`, `schedule_proposals`, `import_history`, `audit_logs`, `notifications` |

Compatibility views:
- `public.universities` → `SELECT * FROM public.institutions`
- `public.user_profiles` → `SELECT * FROM public.users`

---

## 3. Entity-Relationship Diagram (Core Academic, Scheduling & Governance Flow)

```mermaid
erDiagram
    institutions ||--o{ institution_data : "has snapshot"
    institutions ||--o{ campuses : "owns"
    campuses ||--o{ buildings : "contains"
    institutions ||--o{ departments : "organizes"
    departments ||--o{ academic_programs : "offers"
    departments ||--o{ batches : "groups (optional FK)"
    academic_programs ||--o{ batches : "enrolls"
    institutions ||--o{ semesters : "defines"
    institutions ||--o{ users : "authenticates"
    batches ||--o{ users : "assigns students/BRs"
    users ||--o| students : "student profile"
    batches ||--o{ students : "cohort"
    users ||--o| instructors : "faculty link"
    departments ||--o{ instructors : "employs"
    instructors ||--o{ instructor_availability : "blocks slots"
    instructors ||--o| instructor_preferences : "prefers"
    users ||--o| student_preferences : "prefers"
    departments ||--o{ classrooms : "shared space"
    departments ||--o{ laboratories : "owns lab"
    instructors ||--o{ laboratories : "lab engineer"
    departments ||--o{ courses : "teaches"
    courses ||--o{ course_enrollments : "enrolls"
    batches ||--o{ course_enrollments : "enrolled"
    students ||--o{ course_enrollments : "optional individual"
    courses ||--o{ course_sessions : "expands into"
    batches ||--o{ course_sessions : "scheduled for"
    instructors ||--o{ course_sessions : "instructor / lab engineer"
    laboratories ||--o{ course_sessions : "pinned lab"
    institutions ||--o{ scheduling_constraints : "enforces"
    institutions ||--o{ timetable_versions : "publishes"
    semesters ||--o{ timetable_versions : "for term"
    timetable_versions ||--o{ optimization_runs : "generated by"
    optimization_runs ||--o{ optimization_scores : "scored by"
    timetable_versions ||--|| timetable_validation_reports : "validated by"
    timetable_versions ||--o{ timetable_entries : "contains slots"
    institutions ||--o{ disruptions : "reports"
    disruptions ||--o{ rescheduling_proposals : "repairs"
    rescheduling_proposals ||--o{ rescheduling_history : "logs"
    batches ||--o{ br_assignments : "elects BR"
    users ||--o{ br_assignments : "holds BR role"
    batches ||--o{ polls : "targets"
    polls ||--o{ poll_options : "offers"
    polls ||--o{ poll_votes : "records"
    poll_options ||--o{ poll_votes : "selected"
    polls ||--o{ optimization_poll_traceability : "influences"
    optimization_runs ||--o{ optimization_poll_traceability : "traces"
    timetable_versions ||--o{ timetable_feedback : "rated by"
```

---

## 4. Academic & Scheduling Data Flow

### 4.1 Academic Hierarchy
1. **Institution (`institutions`)** stores university metadata, Friday/Jummah timing rules, break rules, `timetable_management_policy` (`whole_university` or `department_wise`), and voting optimization settings (`use_voting_preferences`, `voting_preference_influence`, `low_participation_threshold`).
2. **Physical Campus (`campuses` → `buildings` → `classrooms` / `laboratories` + `room_equipment_capacities`)** separates lecture rooms (`classrooms`) from lab facilities (`laboratories`), links `building_id` via enforceable `REFERENCES public.buildings(id) ON DELETE SET NULL`, assigns lab engineers via `laboratories.assigned_lab_engineer_id`, and stores typed room equipment records (`classroom_id` vs `laboratory_id` with single-target CHECK enforcement and automatic `room_id` compatibility mirror sync).
3. **Academic Tree (`institutions` → `departments` → `academic_programs` / `batches` [Cohort + Program + Section] → `course_sessions` [Lecture vs `A-Lab` / `B-Lab`]):**
   - `batches` models each concrete **Cohort–Program–Section** scheduling unit (e.g., `2K25-CS-A` and `2K25-CS-B`), carrying `department_id` (populated in CRUD & CSV import), `program_id`, `term_id` (FK to `semesters(id)`), `batch_code` (`2K25`), `department_code` (`CS` / `SEECS`), and `section` (`A` / `B`) without introducing a redundant `sections` table.
   - Parent-section linkage for `A-Lab` / `B-Lab` offerings is preserved relationally because both Lecture and Lab `course_sessions` share the same `batch_id` (e.g., `2K25-CS-A`) and parent `course_id`, with `section_code` distinguishing `A` vs `A-Lab` and independent `instructor_id`, `lab_engineer_id`, and `assigned_lab_id`.
4. **Curriculum & Offerings (`courses` → `course_enrollments` → `course_sessions`)** models pure lecture, pure lab, and hybrid lecture+lab courses (`course_type`, `lecture_credit_hours`, `lab_credit_hours`, `lab_session_mode`), pre-assigned staff (`assigned_instructor_id`, `assigned_lab_engineer_id`), and schedulable section/component offerings (`course_sessions` with `component_type IN ('lecture', 'lab', 'tutorial')`, `assigned_lab_id`, `span_slots`, `is_atomic_session`, `assignment_status`, and live published slot columns `assigned_day`, `assigned_start_time`, `assigned_room_id`, `assigned_slot_json`, `is_locked`).

### 4.2 Timetable Generation, Validation & Persistence
1. **Pre-Optimization Readiness & Canonical Ordering:** `backend/app/services/assignment_validation.py` validates every offering in `course_sessions` before running the DSatur + GA + SA solver (`POST /api/optimization/run`), and newly materialized canonical `course_sessions` are persisted **before** `timetable_entries` so every entry references a real `course_sessions(id)` without synthetic `__mN` / `__syn_N` / `_mN` suffixes.
2. **Version Creation (`timetable_versions`):** Created initially as `'draft'` (never auto-published) with aggregate fitness, satisfaction, utilization, and fairness scores.
3. **Run & Score Telemetry (`optimization_runs`, `optimization_scores`, `optimization_poll_traceability`):** Persists algorithm parameters, raw `assignments_snapshot`, multi-objective score breakdown, and per-batch poll influence audit rows.
4. **Normalized Slots (`timetable_entries`):** Stores individual scheduled meetings linked to canonical `course_session_id` + explicit `meeting_index` (`0, 1, 2...`) and `meeting_code` (`'M1'`, `'M2'`, ...), plus enforceable FKs for `batch_id`, `instructor_id`, `lab_engineer_id`, `department_id`, and typed exclusive `classroom_id` / `laboratory_id` (with `room_id` maintained automatically via `BEFORE INSERT OR UPDATE` trigger).
5. **Validation Report (`timetable_validation_reports`):** Strictly 1:1 per `timetable_version_id` (`UNIQUE (timetable_version_id)`), storing post-generation and post-manual-edit hard conflict counts, credit-hour fulfillment summary, staff assignment integrity, and structured diagnostic JSON (`report_data`).
6. **Publish & Manual Edit Synchronization:** Publishing (`POST /api/timetables/{versionId}/publish`), restoring (`POST /api/timetables/{versionId}/restore`), and manual slot edits (`PATCH /api/timetables/{versionId}/entries`) match entries by `entryId`, `(course_session_id, meeting_index)`, or `(course_session_id, previousDay, previousStartTime)` and keep `timetable_entries`, `course_sessions.assigned_*`, `optimization_runs.assignments_snapshot`, and `timetable_validation_reports` synchronized.

### 4.3 Adaptive Rescheduling (Tabu Search)
1. **Disruptions (`disruptions`):** Captures instructor/lab-engineer unavailability, room/lab closures, forced moves, or operating-hour changes.
2. **Proposals (`rescheduling_proposals`):** Stores Tabu Search repair metrics (`stability_percentage`, `changed_sessions_count`, `unchanged_sessions_count`, `remaining_hard_violations`) plus `changes_detail`, `original_assignments`, and `proposed_assignments`.
3. **Approval Lifecycle (`rescheduling_history`):** Approving a proposal archives previously published versions, publishes a new `timetable_versions` snapshot with updated `timetable_entries` (validated against canonical session/room/staff FKs), and logs an immutable history entry + notification.

### 4.4 Users, Roles & Student Governance
- **Authentication & RBAC (`users`, `roles_permissions`):** Both tables strictly enforce the 7 canonical roles: `'super_admin'`, `'university_admin'`, `'admin'`, `'timetable_manager'`, `'br'`, `'faculty'`, `'student'`. `backend/app/deps.py`, `backend/app/routers/auth.py`, and frontend `getNormalizedUserRole()` normalize any legacy `'instructor'` values into canonical `'faculty'`.
- **BR Slot Governance (`br_assignments`):** Enforces at most one active Male BR (`gender_role = 'male'`) and one active Female BR (`gender_role = 'female'`) per batch via partial unique index `idx_br_assignments_active_slot_unique`.
- **Polls & Optimizer Integration (`polls`, `poll_options`, `poll_votes`):** Supports targeted batch scopes (`all_batches`, `submitting_batch`, `selected_batches`), one vote per student per poll (`UNIQUE (poll_id, student_user_id)`), and two-stage governance (`status` lifecycle + `optimizer_approval_status` review before `preference_aggregator.py` feeds closed approved polls into optimization).

---

## 5. Complete Table & Column Reference

### 5.1 Multi-University & Configuration
- **`public.institutions`**: PK `id` (`TEXT`, default `'inst-' || gen_random_uuid()`). Unique `code`. Holds university profile, registrar details (`registrar_name`, `registrar_email`), operating schedule (`working_days`, `day_start_time`, `day_end_time`, `period_length_minutes`, `short_break_*`, `midday_break_*`, `lab_duration_minutes`, `lab_split_allowed`), `timetable_management_policy`, comprehensive Friday/Jummah configuration (`friday_*`), `custom_breaks` (`JSONB`), `active_term_ids` (`JSONB`), voting optimizer weights (`use_voting_preferences`, `voting_preference_influence`, `low_participation_threshold`), `timezone`, `is_sample`, timestamps + `updated_at` trigger.
- **`public.institution_data`**: PK/FK `institution_id` → `institutions(id) ON DELETE CASCADE`. Stores `payload JSONB` (legacy snapshot store + fallback cache) and `updated_at` trigger.

### 5.2 Identity, Auth & RBAC
- **`public.roles_permissions`**: PK `role_code` (`CHECK` across the 7 canonical platform roles: `super_admin`, `university_admin`, `admin`, `timetable_manager`, `br`, `faculty`, `student`). Static seed matrix of role capability booleans.
- **`public.users`**: PK `id` (`TEXT`). Unique `email`, unique `auth_user_id`, partial unique `(institution_id, LOWER(registration_number))`. FK `batch_id` → `batches(id) ON DELETE SET NULL`, `institution_id` → `institutions(id) ON DELETE CASCADE`. Includes `password_hash`, `role` (`CHECK` across the 7 canonical roles), `gender`, `registration_number`, `section`, `is_active`, `must_reset_password`, `credential_hint`, `institution`, timestamps + trigger.

### 5.3 Physical Campus & Facilities
- **`public.campuses`**: PK `id`. FK `institution_id`. `UNIQUE (institution_id, code)`.
- **`public.buildings`**: PK `id`. FK `institution_id`, optional FK `campus_id` → `campuses(id) ON DELETE SET NULL`. `UNIQUE (institution_id, code)`.
- **`public.classrooms`**: PK `id`. FK `institution_id`, `building_id` → `buildings(id) ON DELETE SET NULL`. `room_type CHECK ('lecture','seminar','auditorium','studio')`, `capacity > 0`, `is_available`, `is_accessible`, `UNIQUE (institution_id, code)`, `updated_at` trigger.
- **`public.laboratories`**: PK `id`. FK `institution_id`, `department_id` → `departments(id) ON DELETE SET NULL`, `building_id` → `buildings(id) ON DELETE SET NULL`, `assigned_lab_engineer_id` → `instructors(id) ON DELETE SET NULL`. `equipment TEXT[]`, `capacity > 0`, `UNIQUE (institution_id, code)`, `updated_at` trigger.
- **`public.room_equipment_capacities`**: PK `id` (`UUID`). FK `institution_id`, typed FKs `classroom_id` → `classrooms(id) ON DELETE CASCADE` and `laboratory_id` → `laboratories(id) ON DELETE CASCADE`, compatibility column `room_id` (maintained automatically by `trg_room_equipment_sync_room_id`), `room_kind CHECK ('classroom','laboratory')`, single-target CHECK constraint (`chk_room_equipment_single_target`), `equipment_name`, `quantity >= 0`, hardware flags (`has_projector`, `has_smartboard`, `has_high_performance_pcs`).

### 5.4 Academic Structure & People
- **`public.departments`**: PK `id`. FK `institution_id`. `code`, `name`, `school`, `faculty_name`, `head_of_department`, `color_hex`, `sub_departments JSONB`, `UNIQUE (institution_id, code)`, `updated_at` trigger.
- **`public.academic_programs`**: PK `id`. FK `institution_id`, `department_id` → `departments(id) ON DELETE CASCADE`. `degree_level CHECK`, `duration_years`, `total_semesters`, `UNIQUE (institution_id, code)`, `updated_at` trigger.
- **`public.semesters`**: PK `id`. FK `institution_id`. `code`, `academic_year`, `semester_number`, `weeks_count`, `start_date`, `end_date`, `is_active`, `status CHECK ('draft','active','archived')`, `department_ids JSONB`, `UNIQUE (institution_id, code)`, `updated_at` trigger.
- **`public.batches`**: PK `id`. FK `institution_id`, `department_id` → `departments(id) ON DELETE SET NULL`, `program_id` → `academic_programs(id) ON DELETE SET NULL`, `term_id` → `semesters(id) ON DELETE SET NULL`. `code`, `batch_code`, `department_code`, `year`, `semester`, `student_count > 0`, `section`, `sections_list`, `home_room`, `shared_course_ids JSONB`, `UNIQUE (institution_id, code)`, `updated_at` trigger.
- **`public.students`**: PK `id`. FK `user_id` (`UNIQUE`, `ON DELETE CASCADE`), `institution_id`, `batch_id` (`ON DELETE CASCADE`). `UNIQUE (institution_id, registration_number)`, `updated_at` trigger.

### 5.5 Staff, Availability & Preferences
- **`public.instructors`**: PK `id`. FK `user_id` (`UNIQUE`, `ON DELETE SET NULL`), `institution_id`, `department_id` (`ON DELETE SET NULL`). `staff_role CHECK ('faculty','lab_engineer')`, `staff_code`, `is_active`, `max_weekly_hours (1..45)`, `max_daily_classes (1..10)`, `specializations TEXT[]`, `qualified_course_ids JSONB`, `UNIQUE (institution_id, email)`, `updated_at` trigger.
- **`public.instructor_availability`**: PK `id` (`UUID`). FK `institution_id`, `instructor_id` (`ON DELETE CASCADE`). `UNIQUE (instructor_id, day_of_week, start_time)`.
- **`public.instructor_preferences`**: PK `id` (`UUID`). FK `institution_id`, `instructor_id` (`UNIQUE`, `ON DELETE CASCADE`). Preferred days/times, `avoid_back_to_back_more_than`, `prefer_compact_schedule`, `max_weekly_hours`, `notes`, `updated_at` trigger.
- **`public.student_preferences`**: PK `id` (`UUID`). FK `institution_id`, `user_id` (`ON DELETE CASCADE`), `batch_id` (`ON DELETE CASCADE`). `UNIQUE (institution_id, user_id)`. Includes `preferred_time_window`, `avoid_early_8am`, `avoid_late_after_4pm`, `max_acceptable_gap_minutes`, `max_daily_lectures`, `preferred_free_day`, `ui_preferences JSONB`, `updated_at` trigger.

### 5.6 Curriculum & Scheduling Inputs
- **`public.courses`**: PK `id`. FK `institution_id`, `department_id` (`ON DELETE CASCADE`), `program_id` (`ON DELETE SET NULL`), `semester_id` (`ON DELETE SET NULL`), `assigned_instructor_id`, `assigned_lab_engineer_id`, `assigned_batch_id`. Supports `course_type IN ('lecture','lab','lecture_lab')`, `credit_hours (1..8)`, `lecture_credit_hours (0..6)`, `lab_credit_hours (0..4)`, `lecture_hours_per_week (0..12)`, `lab_hours_per_week (0..12)`, `lab_session_mode`, `is_compulsory`, `is_elective`, `elective_pool_name`, `required_room_type`, `required_equipment TEXT[]`, `UNIQUE (institution_id, code)`, `updated_at` trigger.
- **`public.course_enrollments`**: PK `id` (`UUID`). FK `institution_id`, `course_id`, `batch_id`, nullable `student_id` (`ON DELETE CASCADE`). `UNIQUE (course_id, batch_id, section, student_id)` plus partial unique index on `(course_id, batch_id, section) WHERE student_id IS NULL`.
- **`public.course_sessions`**: PK `id`. FK `institution_id`, `course_id`, `term_id` → `semesters(id) ON DELETE SET NULL`, `program_id`, `instructor_id`, `lab_engineer_id`, `assigned_lab_id` → `laboratories(id)`, `batch_id`. Tracks `session_type`, `component_type`, `lab_split_allowed`, `is_atomic_session`, `span_slots`, `sessions_per_week (1..6)`, `duration_minutes (30..300)`, `expected_students > 0`, `required_room_type`, `assignment_status`, `validation_errors`, live assigned slot columns (`assigned_*`), `is_locked`, `updated_at` trigger.
- **`public.scheduling_constraints`**: PK `id`. FK `institution_id`. `code`, `name`, `kind ('hard'|'soft')`, `category CHECK`, `weight`, `is_enabled`, `parameters JSONB`, `updated_at` trigger.

### 5.7 Timetable & Optimization Persistence
- **`public.timetable_versions`**: PK `id`. FK `institution_id`, `semester_id`, `created_by`, `approved_by`. `status CHECK ('draft','under_review','approved','published','archived')`, quality score columns, `published_at`, `updated_at` trigger.
- **`public.optimization_runs`**: PK `id`. FK `institution_id`, `timetable_version_id` (`ON DELETE SET NULL`), `created_by`. `algorithm CHECK`, `status CHECK ('running','completed','needs_review','failed')`, session counts, `hard_constraint_violations`, `execution_time_ms`, `parameters JSONB`, `assignments_snapshot JSONB`.
- **`public.optimization_scores`**: PK `id` (`UUID`). FK `institution_id`, `optimization_run_id` (`ON DELETE CASCADE`). Detailed multi-objective scores & `batch_satisfaction_breakdown JSONB`.
- **`public.timetable_validation_reports`**: PK `id`. FK `institution_id`, `timetable_version_id` (`UNIQUE`, `ON DELETE CASCADE`), `optimization_run_id` (`ON DELETE SET NULL`). Tracks `validation_status`, session counts, per-category conflict counts, `credit_hour_fulfillment JSONB`, `staff_assignment_integrity JSONB`, `report_data JSONB`, `updated_at` trigger.
- **`public.timetable_entries`**: PK `id` (`UUID`). FKs `institution_id`, `timetable_version_id` (`ON DELETE CASCADE`), `course_session_id` → `course_sessions(id) ON DELETE SET NULL`, `batch_id` → `batches(id) ON DELETE SET NULL`, `instructor_id` → `instructors(id) ON DELETE SET NULL`, `lab_engineer_id` → `instructors(id) ON DELETE SET NULL`, `department_id` → `departments(id) ON DELETE SET NULL`, exclusive typed room FKs `classroom_id` → `classrooms(id) ON DELETE SET NULL` and `laboratory_id` → `laboratories(id) ON DELETE SET NULL` (`chk_timetable_entries_single_room`), plus compatibility `room_id` maintained by `trg_timetable_entries_sync_room_id`. Tracks `meeting_index >= 0`, `meeting_code`, `course_code`, `section_code`, `day_of_week`, `start_time`, `end_time`, `duration_minutes`, `session_type`, `component_type`, `slot_source`, `is_locked`.

### 5.8 Adaptive Rescheduling
- **`public.disruptions`**: PK `id`. FK `institution_id`, `reported_by`. `disruption_type CHECK` (8 disruption modes), `affected_resource_id`, `affected_days TEXT[]`, `affected_start_times TEXT[]`, `status CHECK`, `updated_at` trigger.
- **`public.rescheduling_proposals`**: PK `id`. FK `institution_id`, `disruption_id` (`ON DELETE CASCADE`), `base_timetable_version_id` (`ON DELETE SET NULL`), `reviewed_by`. Stability/fitness metrics + JSONB diffs/snapshots, `updated_at` trigger.
- **`public.rescheduling_history`**: PK `id` (`UUID`). FK `institution_id`, `proposal_id` (`ON DELETE CASCADE`), `actor_user_id`. Immutable action audit trail (`created`, `approved`, `rejected`, `published`).

### 5.9 Student Governance Voting & Traceability
- **`public.br_assignments`**: PK `id`. FK `batch_id` (`ON DELETE CASCADE`), `user_id` (`ON DELETE CASCADE`). `gender_role CHECK ('male','female')`, `is_active`, partial unique index `(batch_id, gender_role) WHERE is_active = TRUE`.
- **`public.polls`**: PK `id`. FK `batch_id`, `submitted_by_user_id`, `optimizer_approved_by` → `users(id) ON DELETE SET NULL`, `institution_id`. `status CHECK`, `optimizer_approval_status CHECK ('pending_review','approved_for_optimizer','rejected_from_optimizer')`, `target_scope CHECK`, `target_batch_ids JSONB`, `updated_at` trigger.
- **`public.poll_options`**: PK `id`. FK `poll_id` (`ON DELETE CASCADE`). `label`, `sort_order`.
- **`public.poll_votes`**: PK `id`. FK `poll_id`, `option_id`, `student_user_id`, `batch_id`. `UNIQUE (poll_id, student_user_id)`.
- **`public.optimization_poll_traceability`**: PK `id`. FK `institution_id`, `optimization_run_id` (`ON DELETE CASCADE`), `timetable_version_id` (`ON DELETE CASCADE`), `poll_id` (`ON DELETE SET NULL`), `batch_id` (`ON DELETE SET NULL`). Stores winning option, participation rate, preference strength, and low-participation flag.

### 5.10 Feedback, Imports, Audit & Notifications
- **`public.feedback`**: PK `id` (`UUID`). FK `institution_id`, `user_id`. Generic category feedback (and legacy runtime fallback store when needed).
- **`public.timetable_feedback`**: PK `id`. FK `institution_id`, `timetable_version_id` (`ON DELETE CASCADE`), `user_id` (`ON DELETE CASCADE`), `batch_id` (`ON DELETE SET NULL`). `UNIQUE (timetable_version_id, user_id)` with 5 rating dimensions (`1..5`) + adjustment note.
- **`public.schedule_proposals`**: PK `id`. FK `institution_id`, `submitted_by_user_id`. Community improvement proposals with `votes_approve`, `votes_revise`, `voters JSONB`, `updated_at` trigger.
- **`public.import_history`**: PK `id`. FK `institution_id`, `user_id`. Tracks CSV import stats, `duplicate_mode`, `status`, `error_summary JSONB`, `response_snapshot JSONB`, `UNIQUE (institution_id, idempotency_key)`.
- **`public.audit_logs`**: PK `id`. FK `institution_id`, `user_id`. Tracks `action`, `entity_type`, `entity_id`, `summary`, `previous_value`, `new_value`.
- **`public.notifications`**: PK `id` (`UUID`). FK `institution_id`, `recipient_user_id` (`ON DELETE CASCADE`). `recipient_role`, `title`, `message`, `notification_type CHECK`, `is_read`.
