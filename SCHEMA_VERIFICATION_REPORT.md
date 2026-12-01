# SmartGrid AI — Database Schema Verification Report

**Audit Scope:** Full static code-to-database audit across backend FastAPI routers, services, optimization modules, database migration runner, frontend TypeScript types/services/store, and `supabase/schema.sql`.  
**Authoritative Deliverable Verified:** `FINAL_SUPABASE_SCHEMA.sql`  

---

## 1. Sources Inspected (Read-Only Audit)

### 1.1 Existing Schema & Migration Infrastructure
- `supabase/schema.sql` (1,323 lines; only SQL schema/migration file present under `/supabase/`)
- `backend/db_migrate.ts` (Startup SQL parser/executor — rejects active `ENABLE ROW LEVEL SECURITY` statements)
- `backend/database.py` (Password hashing, timestamp helpers, startup legacy sample cleanup)
- `backend/app/database/supabase.py` (`SupabaseRestClient` PostgREST OpenAPI drift-masking behavior)

### 1.2 Backend API, Services & Optimization Modules
- `backend/main.py`
- `backend/app/deps.py` (Auth context, RBAC role guards, optimization input loader, `write_audit_log`)
- `backend/app/routers/health.py` (`expected_tables` schema-info check)
- `backend/app/routers/auth.py` (Login, university detection, student registration, faculty activation, profile update)
- `backend/app/routers/institutions.py` (University CRUD, workspace aggregation, reset/delete cascade, sample loader)
- `backend/app/routers/catalog.py` (Campuses, buildings, semesters, departments, programs, batches, courses, instructors, classrooms, laboratories, room equipment, course sessions, constraints, audit logs, students)
- `backend/app/routers/assignments.py` (Staff assignment & readiness diagnostics)
- `backend/app/routers/preferences.py` (Instructor availability/preferences & student preferences)
- `backend/app/routers/optimization.py` (DSatur + GA + SA pipeline persistence: `timetable_versions`, `timetable_entries`, `course_sessions`, `optimization_runs`, `optimization_scores`, `optimization_poll_traceability`, `timetable_validation_reports`)
- `backend/app/routers/timetables.py` (Version listing, publish, restore, manual entry edits, validation reports, `institution_data` fallback)
- `backend/app/routers/rescheduling.py` (`disruptions`, `rescheduling_proposals`, `rescheduling_history`, notifications, version publishing)
- `backend/app/routers/voting.py` (`br_assignments`, `polls`, `poll_options`, `poll_votes`, `timetable_feedback`, `schedule_proposals`, `feedback` fallback paths)
- `backend/app/routers/imports.py` (`import_history` tracking & rollback)
- `backend/app/routers/analytics.py`
- `backend/app/services/csv_import.py` (Multi-category CSV validation, batch/department/room/lab/instructor/course/enrollment/session persistence, `import_history`)
- `backend/app/services/assignment_validation.py`
- `backend/app/optimization/preference_aggregator.py`
- `backend/app/optimization/validator.py`
- `server.ts`

### 1.3 Frontend Types & Services
- `frontend/src/types/institutional.ts`
- `frontend/src/services/importApi.ts`
- `frontend/src/services/votingApi.ts`
- `frontend/src/data/store.ts`
- `frontend/src/components/UniversityOnboardingModal.tsx` (Building ID handling inspection)

---

## 2. Backend Query & Column Reconciliation

### 2.1 AST Verification Across All Backend Modules
An AST cross-check across all non-test `.py` files under `backend/` mapped every `client.select`, `client.select_one`, `client.insert`, `client.update`, `client.delete`, `client.count`, and `safe_*_optional` payload/filter/select column against `FINAL_SUPABASE_SCHEMA.sql`:
- **Result:** 0 missing tables and 0 missing columns across all 41 tables.
- **Hidden Schema-Drift Risk Identified:** `backend/app/database/supabase.py` (`_filter_payload` / `_filter_select`) inspects PostgREST's OpenAPI schema and silently strips columns missing in a live Supabase instance, while `voting.py` and `timetables.py` write fallback JSON payloads into `feedback` (`poll_meta:*`, `timetable_feedback:*`, `schedule_proposal`) and `institution_data` (`validationReports`) if tables/columns are missing. Applying `FINAL_SUPABASE_SCHEMA.sql` cleanly eliminates this drift so all canonical tables and columns exist natively.

### 2.2 Health Endpoint Coverage Note
`backend/app/routers/health.py` (`GET /api/database/schema-info`) checks 38 `expected_tables`, intentionally omitting `institution_data`, `roles_permissions`, and `timetable_validation_reports` (while `timetable_validation_reports` is actively used by `timetables.py` and `optimization.py`). All 41 tables exist in `FINAL_SUPABASE_SCHEMA.sql`.

---

## 3. Structural Blocker Resolution Status (Code vs. Database)

All previously identified structural conflicts between application code and strict relational constraints have been resolved across `FINAL_SUPABASE_SCHEMA.sql`, FastAPI backend modules, and React/TypeScript frontend modules (see `FINAL_SCHEMA_BLOCKER_RESOLUTION_REPORT.md` for full file-by-file detail):

1. **Canonical Faculty Role (`'faculty'`):**
   - `roles_permissions` and `users.role` now strictly permit the 7 canonical roles (`super_admin`, `university_admin`, `admin`, `timetable_manager`, `br`, `faculty`, `student`). Legacy `'instructor'` tokens/records are normalized to `'faculty'` in `deps.py`, `auth.py`, and `userTimetableScope.ts`.

2. **Enforceable `term_id` Foreign Keys (`batches.term_id`, `course_sessions.term_id`):**
   - Both columns now enforce `REFERENCES public.semesters(id) ON DELETE SET NULL`. Synthetic `'term-default'`, `'term-default-1'`, and `'term-spring-2026'` placeholder strings are sanitized to `NULL`/empty unless matching an active `semesters` row.

3. **Enforceable `building_id` Foreign Keys (`classrooms.building_id`, `laboratories.building_id`):**
   - Both columns now enforce `REFERENCES public.buildings(id) ON DELETE SET NULL`. Synthetic `'bld-main'` and `f'bld-{inst_id}'` placeholders were removed from frontend onboarding/import and backend workspace/catalog paths.

4. **Typed Room FKs & Canonical Session/Meeting Linkage (`room_equipment_capacities`, `timetable_entries`):**
   - `room_equipment_capacities` uses exclusive `classroom_id` / `laboratory_id` FKs (`chk_room_equipment_single_target`) with automatic trigger sync into `room_id`.
   - `timetable_entries` links to canonical `course_sessions(id)` (`ON DELETE SET NULL`) + `meeting_index` + `meeting_code`, enforces FKs on `batch_id`, `instructor_id`, `lab_engineer_id`, `department_id`, and exclusive `classroom_id` / `laboratory_id` (`chk_timetable_entries_single_room`), and removes the fake `'room-lh-101'` fallback.

5. **Unused Reference Objects Retained (`roles_permissions`, Compatibility Views, Reserved Columns):**
   - `public.roles_permissions`, views `public.universities` & `public.user_profiles`, and reserved columns (`institutions.logo_url`, `users.auth_user_id`, `polls.is_anonymous`, `polls.allow_multiple_votes`, `rescheduling_proposals.review_notes`, `timetable_validation_reports.academic_term_id`) are retained cleanly for external SQL tooling and forward compatibility.

---

## 4. Static DDL & Integrity Verification

Because PostgreSQL (`psql` / `postgres` / `pg_ctl`) is **not installed** in this container environment, `FINAL_SUPABASE_SCHEMA.sql` was **not executed against a live or clean local PostgreSQL engine**. Instead, automated static SQL/DDL verification and Python/TypeScript checks were executed after the final blocker edits:
- Verified **41 tables**, **2 compatibility views**, **5 functions**, **24 triggers** (22 `updated_at` + 2 `room_id` compatibility sync triggers), **87 indexes**, and **41 `DISABLE ROW LEVEL SECURITY` statements** (0 active `ENABLE ROW LEVEL SECURITY` statements).
- Topological foreign-key creation order verification confirming **0 forward-referenced tables**.
- Full backend AST table/column parity check across `backend/` confirming 0 missing tables/columns against `FINAL_SUPABASE_SCHEMA.sql`.
- Frontend TypeScript (`npx --prefix frontend tsc --noEmit`) verification.

### Clean Supabase Readiness
`FINAL_SUPABASE_SCHEMA.sql` is ready for clean-state execution in a fresh Supabase PostgreSQL 15+ database (via Supabase SQL Editor or `psql`), subject to final live SQL execution verification in your Supabase project since local PostgreSQL CLI tools are absent in this container.

