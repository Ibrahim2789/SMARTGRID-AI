# SmartGrid AI — Database Schema Changelog

**Previous Reference Schema:** `supabase/schema.sql`  
**Authoritative Final Schema:** `FINAL_SUPABASE_SCHEMA.sql`  

This changelog documents every defect fixed, constraint added, trigger expanded, default cleaned up, and structural normalization performed when reconstructing `FINAL_SUPABASE_SCHEMA.sql` from `supabase/schema.sql`.

---

## 1. Critical Dependency & Clean-Install Fixes

1. **Fixed Fatal Forward-Reference Foreign Key Order (`timetable_validation_reports` vs `optimization_runs`)**
   - **Previous (`supabase/schema.sql` lines 614–691):** `public.timetable_validation_reports` was created at line 614 with `optimization_run_id TEXT REFERENCES public.optimization_runs(id)`, while `public.optimization_runs` was not created until line 677. Executing `supabase/schema.sql` on an empty PostgreSQL database fails immediately with `ERROR: relation "public.optimization_runs" does not exist`.
   - **Final (`FINAL_SUPABASE_SCHEMA.sql`):** Reordered creation to strictly obey topological FK dependencies: `timetable_versions` → `optimization_runs` → `optimization_scores` → `timetable_validation_reports` → `timetable_entries`, and placed `optimization_poll_traceability` after `polls`, `batches`, `timetable_versions`, and `optimization_runs`.

2. **Removed Hardcoded Sample Tenant & Personal Defaults**
   - **`institutions.registrar_name`:** Replaced hardcoded `'Dr. Robert Alverez'` with neutral `'University Registrar'`.
   - **`batches.institution_id`:** Removed invalid `DEFAULT 'inst-western-poly'` (that synthetic ID does not exist in fresh setups and is actively purged at startup by `backend/database.py`).
   - **`users.institution` & `users.institution_id`:** Replaced `'Western Polytechnic'` and `'inst-western-poly'` defaults with `DEFAULT ''` and no hardcoded tenant FK default.
   - **`polls.institution_id`:** Removed `DEFAULT 'inst-western-poly'`.

3. **Eliminated Redundant ~220-Line Trailing `ALTER TABLE` Sync Blocks**
   - **Previous (`supabase/schema.sql` lines 1005–1220):** Re-declared dozens of columns and dropped/re-created constraints that were already defined earlier in `CREATE TABLE`.
   - **Final (`FINAL_SUPABASE_SCHEMA.sql`):** Consolidated all canonical columns, types, defaults, and `CHECK` constraints directly inside each authoritative `CREATE TABLE IF NOT EXISTS` definition for clean single-pass creation.

4. **Explicitly Enforced Disabled RLS Baseline**
   - Retained RLS disabled (no `ENABLE ROW LEVEL SECURITY` or active `CREATE POLICY` statements, preserving `backend/db_migrate.ts` compatibility) and added explicit `ALTER TABLE IF EXISTS public.<table> DISABLE ROW LEVEL SECURITY;` statements across all 41 tables so clean or re-applied databases consistently keep RLS disabled while backend FastAPI enforces tenant/role security.

---

## 2. Foreign Key, Unique & Check Constraint Enhancements

| Table | Change in `FINAL_SUPABASE_SCHEMA.sql` | Rationale |
| --- | --- | --- |
| `batches` | Added nullable `department_id TEXT REFERENCES public.departments(id) ON DELETE SET NULL`, `CHECK (year >= 1)`, `CHECK (semester BETWEEN 1 AND 16)`, and normalized default `sections_list` to `'A'` (instead of `'A,B'`) | Supports explicit relational department linkage alongside `department_code` without breaking existing payloads; `'A'` matches single-section batch defaults in `catalog.py`. |
| `users` | Added partial unique index `idx_users_inst_reg_unique ON (institution_id, LOWER(registration_number)) WHERE registration_number IS NOT NULL AND registration_number <> ''` | Enforces at DB level the same per-institution registration number uniqueness validated in `backend/app/routers/auth.py`. |
| `course_enrollments` | Added partial unique index `idx_course_enrollments_whole_batch_unique ON (course_id, batch_id, section) WHERE student_id IS NULL` | Prevents duplicate whole-batch enrollment rows where `student_id` is `NULL` (standard `UNIQUE(..., student_id)` treats `NULL != NULL`). |
| `timetable_validation_reports` | Added `CONSTRAINT uq_timetable_validation_reports_version UNIQUE (timetable_version_id)` | Aligns with `timetables.py` 1:1 validation report per timetable version lookup/upsert semantics. |
| `optimization_poll_traceability` | Added `REFERENCES public.polls(id) ON DELETE SET NULL` on `poll_id` and `REFERENCES public.batches(id) ON DELETE SET NULL` on `batch_id`; tightened `low_participation_flag` & `created_at` to `NOT NULL DEFAULT` | Prevents orphaned traceability references while preserving historical run records if a poll/batch is later removed. |
| `br_assignments` | Added partial unique index `idx_br_assignments_active_slot_unique ON (batch_id, gender_role) WHERE is_active = TRUE` | Enforces at most one active Male BR and one active Female BR per batch (`voting.py` deactivates prior active slot before insert). |
| `polls` | Added `CHECK (optimizer_approval_status IN ('pending_review', 'approved_for_optimizer', 'rejected_from_optimizer'))` and `REFERENCES public.users(id) ON DELETE SET NULL` on `optimizer_approved_by`; made `target_batch_ids`, `poll_category`, `is_anonymous`, `allow_multiple_votes`, `optimizer_approval_status` `NOT NULL` with defaults | Matches exact values enforced in `voting.py` and `preference_aggregator.py`. |
| `timetable_feedback` | Tightened `timetable_version_id` and `user_id` to `NOT NULL`, added `REFERENCES public.batches(id) ON DELETE SET NULL` on `batch_id`, and `NOT NULL DEFAULT NOW()` on `created_at` | Matches `on_conflict="timetable_version_id,user_id"` upsert behavior in `voting.py`. |
| `courses` | Added `CHECK (required_room_type IN ('lecture', 'lab', 'seminar', 'auditorium', 'studio'))` and `CHECK (semester_number IS NULL OR semester_number BETWEEN 1 AND 16)` | Prevents invalid room types/semesters while allowing all supported classroom and laboratory room types. |
| `course_sessions` | Added `CHECK (span_slots >= 1)` | Guarantees positive slot spans for atomic lectures/labs. |
| `scheduling_constraints` | Added `CHECK (kind IN ('hard', 'soft'))` | Matches `catalog.py` constraint classification. |
| `timetable_entries` | Added `CHECK (duration_minutes > 0)` and `CHECK (component_type IN ('lecture', 'lab', 'tutorial'))` | Ensures valid slot durations and component classification. |
| `institutions` | Added range `CHECK`s on `default_session_minutes`, `friday_period_length`, `friday_short_break`, `voting_preference_influence`, `low_participation_threshold` | Aligns database bounds with `institutions.py` validation logic. |
| `buildings`, `semesters`, `students`, `instructor_preferences`, `student_preferences` | Added missing numeric range `CHECK` guards (`floors >= 1`, `weeks_count BETWEEN 1 AND 52`, `current_semester BETWEEN 1 AND 16`, etc.) | Guards against invalid negative/zero values. |

---

## 3. Timestamp Triggers & Index Additions

### 3.1 Added `updated_at` Columns & Triggers (9 Tables Added, 22 Total Triggers)
Previous `supabase/schema.sql` had 13 `updated_at` triggers and omitted several mutable tables. Added `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` and `BEFORE UPDATE` triggers using `public.update_updated_at_column()` to:
- `semesters` (`trg_semesters_updated_at`)
- `batches` (`trg_batches_updated_at`)
- `students` (`trg_students_updated_at`)
- `classrooms` (`trg_classrooms_updated_at`)
- `laboratories` (`trg_laboratories_updated_at`)
- `courses` (`trg_courses_updated_at`)
- `course_sessions` (`trg_course_sessions_updated_at`)
- `timetable_validation_reports` (`trg_timetable_validation_reports_updated_at`)
- `disruptions` (`trg_disruptions_updated_at`)

### 3.2 Added Query & Foreign-Key Indexes
Added targeted B-tree indexes covering high-frequency multi-tenant filters and cascade joins:
- `idx_buildings_campus`, `idx_programs_department`, `idx_semesters_inst_status`, `idx_batches_program`, `idx_batches_department`
- `idx_instructors_department`, `idx_instructor_avail_inst`, `idx_instructor_prefs_inst`, `idx_laboratories_department`
- `idx_courses_department`, `idx_courses_semester`, `idx_timetable_versions_inst_created`
- `idx_optimization_runs_version`, `idx_opt_scores_inst`, `idx_timetable_entries_course_code`
- `idx_resched_history_proposal`, `idx_polls_optimizer_ready`, `idx_opt_poll_trace_run`, `idx_opt_poll_trace_version`
- `idx_feedback_inst_category`, `idx_import_history_inst_category`, `idx_audit_logs_entity`, `idx_notifications_role`

---

## 4. Tables & Views Audited and Retained for Compatibility

- **Total Tables Unchanged at 41:** Every table in `supabase/schema.sql` was verified against runtime code or intentional RBAC/compatibility design. No tables were dropped.
- **`public.roles_permissions`:** Currently has zero direct runtime queries (`backend/app/deps.py` enforces roles in Python), but is retained as a documented static RBAC reference matrix.
- **Compatibility Views (`public.universities`, `public.user_profiles`):** Retained as read/pass-through views aliasing `institutions` and `users` for external SQL tooling compatibility.
- **Unused Columns Retained (Non-Breaking / Forward-Compatibility):** `institutions.logo_url`, `users.auth_user_id`, `polls.is_anonymous`, `polls.allow_multiple_votes`, `rescheduling_proposals.review_notes`, `timetable_validation_reports.academic_term_id`. None interfere with runtime writes and each represents planned UI/Supabase Auth integration surface.

---

## 5. Final Blocker Resolution Pass (Schema + Application Hardening)

The following structural blockers were resolved in `FINAL_SUPABASE_SCHEMA.sql` alongside backend/frontend compatibility updates so strict foreign keys and role invariants hold cleanly upon Supabase recreation:

1. **Synthetic Meeting Persistence Replaced with Canonical Session FK + Explicit Meeting Index (`timetable_entries`):**
   - Changed `timetable_entries.course_session_id` to nullable `REFERENCES public.course_sessions(id) ON DELETE SET NULL`.
   - Added `meeting_index INTEGER NOT NULL DEFAULT 0 CHECK (meeting_index >= 0)`, `meeting_code TEXT`, and index `idx_timetable_entries_session_meeting ON (course_session_id, meeting_index)`.
   - Reordered `optimization.py:run_optimization` to persist auto-materialized canonical `course_sessions` **before** inserting `timetable_entries`, and eliminated raw `__mN` / `__syn_N` / `_mN` suffixes from stored DB `course_session_id` values.

2. **Polymorphic `room_id` Replaced by Exclusive Typed Room FKs (`room_equipment_capacities`, `timetable_entries`):**
   - Added `classroom_id TEXT REFERENCES public.classrooms(id)` and `laboratory_id TEXT REFERENCES public.laboratories(id)` (`ON DELETE CASCADE` for `room_equipment_capacities`; `ON DELETE SET NULL` for `timetable_entries`).
   - Enforced mutual exclusivity via `chk_room_equipment_single_target` and `chk_timetable_entries_single_room`.
   - Added trigger functions `sync_room_equipment_room_id()` / `sync_timetable_entry_room_id()` (`trg_room_equipment_sync_room_id`, `trg_timetable_entries_sync_room_id`, bringing total triggers to **24**) to maintain compatibility `room_id` automatically from `COALESCE(classroom_id, laboratory_id)`.
   - Removed `"room-lh-101"` synthetic fallback in `optimization.py`.

3. **Staff & Batch Relational Integrity on `timetable_entries`:**
   - Added nullable FKs on `timetable_entries.batch_id -> public.batches(id)`, `instructor_id -> public.instructors(id)`, `lab_engineer_id -> public.instructors(id)`, and `department_id -> public.departments(id)` (`ON DELETE SET NULL`).
   - Removed unsafe `assignedLabEngineerId` lecture-instructor fallback in `institutions.py:get_institution_workspace`.

4. **Canonical `'faculty'` Role Standardization (`roles_permissions`, `users`):**
   - Removed `'instructor'` from `roles_permissions` (`role_code CHECK` and seed `VALUES`) and `users.role CHECK`, establishing 7 canonical platform roles while normalizing any legacy `'instructor'` inputs to `'faculty'` at the FastAPI/frontend boundary.

5. **Enforceable `term_id` and `building_id` Foreign Keys (`batches`, `course_sessions`, `classrooms`, `laboratories`):**
   - Added `REFERENCES public.semesters(id) ON DELETE SET NULL` on `batches.term_id` and `course_sessions.term_id`.
   - Added `REFERENCES public.buildings(id) ON DELETE SET NULL` on `classrooms.building_id` and `laboratories.building_id`.
   - Eliminated `'term-default'`, `'term-default-1'`, `'term-spring-2026'`, `'bld-main'`, and `f'bld-{inst_id}'` synthetic persistence fallbacks across backend & frontend.

6. **Academic Hierarchy `department_id` Backfill & Documentation (`batches`):**
   - Updated `catalog.py` (`create_batch`, `update_batch`) and `csv_import.py` (`validate_and_stage_import`) to populate `batches.department_id` (and matching `program_id`) consistently, keeping `batches` as the clean Cohort–Program–Section entity (`9` newly added FK/room/meeting indexes → **87** total indexes).

