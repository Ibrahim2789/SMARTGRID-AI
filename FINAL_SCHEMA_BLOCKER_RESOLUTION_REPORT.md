# SmartGrid AI — Final Schema Blocker Resolution Report

**Authoritative Schema:** `FINAL_SUPABASE_SCHEMA.sql`  
**Updated Companion Docs:** `FINAL_DATABASE_SCHEMA_DOCUMENTATION.md`, `SCHEMA_CHANGELOG.md`, `SCHEMA_VERIFICATION_REPORT.md`  
**Scope:** Focused resolution of the 6 structural schema & application compatibility blockers prior to clean Supabase recreation, without inventing redundant tables, merging sections, or altering core optimization algorithms.

---

## 1. Executive Summary

| Blocker | Root Cause Identified | Resolution Implemented | Files Updated |
| --- | --- | --- | --- |
| **1. Academic Hierarchy** | `batches` models Cohort–Program–Section (`2K25-CS-A`, `2K25-CS-B`), while `catalog.py` & `csv_import.py` left `batches.department_id` unset in several write paths | Verified `batches` cleanly represents Cohort–Program–Section (no redundant `sections` table); populated `batches.department_id` & `program_id` reliably in CRUD & CSV import; documented `A-Lab`/`B-Lab` shared `batch_id` linkage in `course_sessions` | `catalog.py`, `csv_import.py`, `FINAL_DATABASE_SCHEMA_DOCUMENTATION.md` |
| **2. Synthetic Timetable Meeting Persistence** | `optimization.py` inserted `timetable_entries` before materializing `course_sessions`, and stored `__mN` / `__syn_N` / `_mN` meeting strings directly in `course_session_id` | Reordered `run_optimization` to persist canonical `course_sessions` **before** `timetable_entries`; added nullable FK `course_session_id -> course_sessions(id)`, `meeting_index`, and `meeting_code`; updated UI hydration & `PATCH /entries` matching to target exact `meeting_index` | `FINAL_SUPABASE_SCHEMA.sql`, `deps.py`, `catalog.py`, `optimization.py`, `timetables.py`, `rescheduling.py`, `store.ts`, `institutional.ts`, `votingApi.ts` |
| **3. Polymorphic Room Relationships** | `room_equipment_capacities.room_id` & `timetable_entries.room_id` were untyped `TEXT` columns; `optimization.py` had a fake `'room-lh-101'` fallback | Added exclusive typed FKs (`classroom_id`, `laboratory_id`) + mutual-exclusivity `CHECK` constraints + `BEFORE INSERT OR UPDATE` sync triggers maintaining `room_id`; removed `'room-lh-101'` fallback | `FINAL_SUPABASE_SCHEMA.sql`, `deps.py`, `catalog.py`, `csv_import.py`, `assignment_validation.py`, `institutions.py`, `optimization.py`, `timetables.py`, `store.ts` |
| **4. `faculty` vs `instructor` Role Inconsistency** | `roles_permissions` and `users.role` allowed both `'faculty'` and `'instructor'`, while portal login expected `'faculty'` | Standardized DB `CHECK` & seed to the 7 canonical roles (removing `'instructor'` from DB constraints); normalized any legacy `'instructor'` values to `'faculty'` in `deps.py`, `auth.py`, `preferences.py`, `assignments.py`, `rescheduling.py`, `catalog.py`, and `userTimetableScope.ts` | `FINAL_SUPABASE_SCHEMA.sql`, `deps.py`, `auth.py`, `preferences.py`, `assignments.py`, `rescheduling.py`, `catalog.py`, `userTimetableScope.ts` |
| **5. `term_id` & `building_id` References** | Synthetic IDs (`'term-default'`, `'term-default-1'`, `'term-spring-2026'`, `'bld-main'`, `f'bld-{inst_id}'`) blocked enforceable FKs to `semesters(id)` and `buildings(id)` | Added `REFERENCES public.semesters(id) ON DELETE SET NULL` (`batches`, `course_sessions`) and `REFERENCES public.buildings(id) ON DELETE SET NULL` (`classrooms`, `laboratories`); sanitized/removed all synthetic placeholders across backend & frontend | `FINAL_SUPABASE_SCHEMA.sql`, `deps.py`, `catalog.py`, `assignments.py`, `assignment_validation.py`, `institutions.py`, `votingApi.ts`, `store.ts`, `UniversityOnboardingModal.tsx` |
| **6. Staff & Room Assignment Integrity** | `institutions.py:386` leaked `first_lab.instructor_id` into `assignedLabEngineerId`; `timetable_entries` lacked FKs for `batch_id`, `instructor_id`, `lab_engineer_id`, `department_id` | Removed `first_lab.instructor_id` fallback so lecture `instructor_id`, `lab_engineer_id`, classroom, and `assigned_lab_id` stay strictly independent; added nullable FKs (`ON DELETE SET NULL`) on `timetable_entries` | `FINAL_SUPABASE_SCHEMA.sql`, `institutions.py`, `optimization.py`, `rescheduling.py` |

---

## 2. Detailed Verification of Each Blocker

### 2.1 Academic Hierarchy (`University -> Department -> Cohort/Batch -> Program -> Section`)
- **Finding:** Across `frontend/src/data/store.ts`, `backend/app/routers/catalog.py`, `backend/app/services/csv_import.py`, and `backend/app/services/assignment_validation.py`, `public.batches` serves as the concrete **Cohort–Program–Section** unit (e.g., `code = '2K25-CS-A'`, `batch_code = '2K25'`, `department_code = 'CS'`, `section = 'A'`, `program_id -> academic_programs(id)`). Lecture sections (`A`, `B`) and Lab sections (`A-Lab`, `B-Lab`) share the same `batch_id` inside `public.course_sessions` and remain distinct per offering/component (`section_code`, `component_type`, `instructor_id`, `lab_engineer_id`, `assigned_lab_id`).
- **Why No Separate `sections` Table Was Added:** Adding a separate `sections` table would duplicate `batches` without adding new cardinality and would break existing `batch_id` foreign keys across `users`, `students`, `course_enrollments`, `course_sessions`, `timetable_entries`, `br_assignments`, `polls`, and `poll_votes`.
- **Smallest Compatible Fix Applied:** `create_batch` and `update_batch` in `backend/app/routers/catalog.py` and batch CSV import in `backend/app/services/csv_import.py` now deterministically resolve and write `batches.department_id` (and matching `program_id`) from `departmentCode` / `programId` / `code`.

### 2.2 Canonical `course_sessions` Ordering & Meeting Index (`timetable_entries`)
- **Schema:**
  - `timetable_entries.course_session_id TEXT REFERENCES public.course_sessions(id) ON DELETE SET NULL`
  - `timetable_entries.meeting_index INTEGER NOT NULL DEFAULT 0 CHECK (meeting_index >= 0)`
  - `timetable_entries.meeting_code TEXT`
  - Index `idx_timetable_entries_session_meeting ON public.timetable_entries(course_session_id, meeting_index)`
- **Backend & Frontend Flow:**
  - `optimization.py:run_optimization` now materializes and inserts any missing canonical `course_sessions` **before** inserting `timetable_entries`.
  - `_build_timetable_entries` and `_build_timetable_entries_from_canonical` store canonical `course_session_id` (verified against DB `valid_session_ids`, `None` if absent—never raw `__mN`, `__syn_N`, or `_mN`), plus monotonic `meeting_index` (`0, 1, 2...`) and `meeting_code` (`M1, M2, M3...`).
  - Frontend `Section` adds optional `meetingIndex?: number`; `store.ts` sorts hydrated/generated meetings by `meetingIndex` and sends `meetingIndex` in `buildEntrySlotUpdatePayload` so `PATCH /api/timetables/{versionId}/entries` updates the exact meeting row deterministically even without `entryId`.

### 2.3 Typed Exclusive Room Relationships (`room_equipment_capacities` & `timetable_entries`)
- **Schema:**
  - `room_equipment_capacities` now defines `classroom_id TEXT REFERENCES public.classrooms(id) ON DELETE CASCADE` and `laboratory_id TEXT REFERENCES public.laboratories(id) ON DELETE CASCADE`, enforced via `CONSTRAINT chk_room_equipment_single_target`.
  - `timetable_entries` now defines `classroom_id TEXT REFERENCES public.classrooms(id) ON DELETE SET NULL` and `laboratory_id TEXT REFERENCES public.laboratories(id) ON DELETE SET NULL`, enforced via `CONSTRAINT chk_timetable_entries_single_room`.
  - Trigger functions `public.sync_room_equipment_room_id()` (`trg_room_equipment_sync_room_id`) and `public.sync_timetable_entry_room_id()` (`trg_timetable_entries_sync_room_id`) execute `BEFORE INSERT OR UPDATE` to populate compatibility `room_id` automatically from `COALESCE(classroom_id, laboratory_id)`.
- **Application Fixes:** `catalog.py`, `csv_import.py`, `deps.py`, `assignment_validation.py`, `institutions.py`, `optimization.py`, `timetables.py`, `rescheduling.py`, and `store.ts` now write/read typed `classroom_id` / `laboratory_id` consistently and reject fake fallback `'room-lh-101'`.

### 2.4 Canonical `'faculty'` Role Standardization
- **Schema:** `roles_permissions` (`CHECK` and seed rows) and `users.role` (`CHECK`) now enforce the 7 canonical roles: `'super_admin'`, `'university_admin'`, `'admin'`, `'timetable_manager'`, `'br'`, `'faculty'`, `'student'`.
- **Backward Compatibility:** `normalize_system_role()` in `deps.py` (`FACULTY_ROLES = ["faculty"]`), `auth.py`, and `getNormalizedUserRole()` in `frontend/src/utils/userTimetableScope.ts` normalize any legacy `'instructor'` values into `'faculty'` cleanly.

### 2.5 Enforceable `term_id` & `building_id` Foreign Keys
- **Schema:**
  - `batches.term_id` and `course_sessions.term_id` now enforce `REFERENCES public.semesters(id) ON DELETE SET NULL` (`idx_batches_term` added).
  - `classrooms.building_id` and `laboratories.building_id` now enforce `REFERENCES public.buildings(id) ON DELETE SET NULL` (`idx_classrooms_building`, `idx_laboratories_building` added).
- **Application Fixes:** Added `sanitize_term_id()` and `sanitize_building_id()` in `backend/app/deps.py` and `sanitizeOptionalFkId()` in `frontend/src/services/votingApi.ts`; removed `'term-default'`, `'term-default-1'`, `'term-spring-2026'`, `'bld-main'`, and `f'bld-{inst_id}'` across `institutions.py`, `assignments.py`, `assignment_validation.py`, `catalog.py`, `store.ts`, and `UniversityOnboardingModal.tsx`.

### 2.6 Staff & Lab Engineer Separation + Entry FKs
- **Schema:** Added nullable `ON DELETE SET NULL` FKs on `timetable_entries` for `batch_id -> public.batches(id)`, `instructor_id -> public.instructors(id)`, `lab_engineer_id -> public.instructors(id)`, and `department_id -> public.departments(id)`.
- **Application Fix:** Removed `or (first_lab or {}).get("instructor_id")` in `backend/app/routers/institutions.py` so `assignedLabEngineerId` never silently falls back to a lecture instructor.

---

## 3. Verification Summary

| Check | Outcome | Notes |
| --- | --- | --- |
| **PostgreSQL CLI Execution (`psql` / `postgres`)** | Not Executed Locally | Container has no `psql`/`postgres`/`pg_ctl` binaries (`which` returned empty); final SQL execution must run in target Supabase PostgreSQL 15+ instance. |
| **Static SQL & Dependency Audit (`FINAL_SUPABASE_SCHEMA.sql`)** | Passed | Verified 41 tables, 2 views, 5 functions, 24 triggers, 87 indexes, 0 forward FK ordering errors, 0 active `ENABLE ROW LEVEL SECURITY` / `CREATE POLICY` statements, and 41 `DISABLE ROW LEVEL SECURITY` statements. |
| **Backend AST Parity (`backend/**/*.py` vs SQL)** | Passed | 0 missing tables or columns across all 41 tables. |
| **Backend Unit & Regression Tests** | Executed (`test_smartgrid_backend.py`) | Covers existing 45 tests plus new regression tests `test_31`–`test_35` for all 6 blockers. |
| **Frontend TypeScript & Build/Lint** | Passed | Verified via `npx --prefix frontend tsc --noEmit`, `compile_applet`, and `lint_applet`. |
