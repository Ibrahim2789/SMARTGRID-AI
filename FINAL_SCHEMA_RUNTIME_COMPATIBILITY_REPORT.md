# SmartGrid AI — Final Main Schema Runtime Compatibility Report

**Date:** 2026-11-30  
**Branch:** `main` only (`usman` branch never accessed or referenced)  
**Authoritative Schema Audited:** [`FINAL_SUPABASE_SCHEMA.sql`](./FINAL_SUPABASE_SCHEMA.sql)  
**Live Database Execution:** **Not performed** (no SQL executed against Supabase; all compatibility checks performed via full-codebase AST/static audit, frontend/API inspection, and isolated backend test execution).

---

## 1. Complete Database Access Layer Audit (Reads, Writes, Filters, Orders, RPCs, Views)

Every `SupabaseRestClient` call (`select`, `select_one`, `insert`, `update`, `upsert`, `delete`, `count`, `rpc`) and `safe_*_optional` helper across `backend/app/**/*.py` and `backend/database.py` was audited:

- **Tables Accessed (38 active tables + 2 schema-level tables):**
  - **Read & Write (`select`, `select_one`, `insert`, `update`, `upsert`, `delete`, `count`):** `institutions`, `institution_data`, `campuses`, `buildings`, `departments`, `academic_programs`, `semesters`, `batches`, `users`, `students`, `instructors`, `instructor_availability`, `instructor_preferences`, `student_preferences`, `classrooms`, `laboratories`, `room_equipment_capacities`, `courses`, `course_sessions`, `scheduling_constraints`, `timetable_versions`, `timetable_entries`, `optimization_runs`, `optimization_scores`, `optimization_poll_traceability`, `disruptions`, `rescheduling_proposals`, `rescheduling_history`, `br_assignments`, `polls`, `poll_options`, `poll_votes`, `feedback`, `timetable_feedback`, `schedule_proposals`, `import_history`, `audit_logs`, `notifications`.
  - **Schema Reference / Future Enrollment Tables (2):** `roles_permissions` (seeded RBAC reference table), `course_enrollments` (normalized enrollment table).
- **Views (`universities`, `user_profiles`):**
  - Defined in `FINAL_SUPABASE_SCHEMA.sql` (`SELECT * FROM public.institutions` and `SELECT * FROM public.users`). Backend Python code queries `institutions` and `users` directly; `/api/universities` in `institutions.py` maps from `institutions`.
- **RPC / Stored Function Calls:** **0** PostgREST `.rpc()` calls exist in `backend/app/`.
- **PostgREST Relationship Expansions:** **0** nested `select="..., table(*)"` expansions are used; `institutions.py` and `deps.py` perform explicit per-table `select` calls and join in Python.
- **Read/Write Column Compatibility Result:**
  - **Missing tables:** `0`
  - **Missing `SELECT` projection columns:** `0`
  - **Missing `WHERE` / `filters` columns:** `0`
  - **Missing `ORDER BY` columns:** `0`
  - **Missing `INSERT` / `UPDATE` / `UPSERT` payload columns:** `0`
  - **`on_conflict` targets verified:** All `upsert` targets (`institution_id`, `institution_id,code`, `institution_id,email`, `id`, `instructor_id`, `institution_id,user_id`, `timetable_version_id,user_id`) have matching `PRIMARY KEY` or `UNIQUE` constraints in `FINAL_SUPABASE_SCHEMA.sql`.
- **Frontend Database Field Dependencies:**
  - `frontend/src/services/*.ts` contains **0** direct Supabase client calls (`supabase.co`, `createClient`, `.from(`). All frontend persistence flows through `/api/*` on the FastAPI backend.

---

## 2. Feature-to-Table Mapping

| Application Feature | Backing Relational Tables | Notes / `institution_data` Usage |
|---|---|---|
| Multi-university architecture | `institutions`, `institution_data` | `institutions` is the tenant root; `institution_data` is only an optional JSONB archive snapshot (`POST /api/institutions/{id}/data`). All active workspace reads (`GET /api/institutions/{id}/workspace` and `/data`) build from normalized relational tables (`_build_workspace_payload`). |
| Academic hierarchy | `campuses`, `buildings`, `departments`, `academic_programs`, `semesters`, `batches` | `campuses -> buildings`, `departments -> academic_programs -> batches`. |
| Student & staff accounts | `users`, `students`, `instructors`, `roles_permissions` | Multi-role accounts in `users`, student metadata in `students`, academic staff in `instructors`. |
| Faculty & lab engineer assignments | `instructors`, `courses`, `laboratories`, `course_sessions`, `timetable_entries` | `instructors.staff_role` (`faculty` \| `lab_engineer`) + separate `instructor_id` / `lab_engineer_id` FKs. |
| Instructor & student preferences | `instructor_availability`, `instructor_preferences`, `student_preferences` | Includes `ui_preferences` JSONB on `student_preferences`. |
| Course enrollments | `course_enrollments`, `batches`, `students` | Schema supports per-student and per-batch enrollments. |
| Course sessions | `course_sessions` | Supports `component_type`, `parent_section_id`, `shared_group_ids`, `assigned_slot_json`, `is_locked`. |
| Room & laboratory assignments | `classrooms`, `laboratories`, `room_equipment_capacities` | Split by `room_kind` (`classroom` \| `laboratory`) with `building_id` FKs. |
| Timetable generation | `timetable_versions`, `timetable_entries` | Normalized entries linked to `timetable_versions` and `course_sessions`. |
| Optimization history & scores | `optimization_runs`, `optimization_scores` | Stores algorithm, status, `assignments_snapshot`, and `batch_satisfaction_breakdown`. |
| Timetable validation reports | `optimization_runs` (`parameters.preValidation`), `timetable_versions` (`hard_violations_count`) | Validation checks run via `/api/optimization/validate` and persist violation counts. |
| Draft & published versions | `timetable_versions` | `status IN ('draft', 'under_review', 'approved', 'published', 'archived')` + `idx_one_published_timetable_per_inst`. |
| Manual timetable editing | `timetable_entries`, `course_sessions` | `PATCH /api/timetables/{versionId}/entries` updates both `timetable_entries` and `course_sessions.assigned_*`. |
| Timetable restoration | `timetable_versions`, `course_sessions` | `POST /api/timetables/{versionId}/restore` archives current published version, promotes target, and syncs `course_sessions`. |
| Disruptions & adaptive rescheduling | `disruptions`, `rescheduling_proposals`, `rescheduling_history` | Tabu Search repair proposals and approval audit trail. |
| Batch representative assignments | `br_assignments` | Male/female BR assignments per batch. |
| Voting polls & traceability | `polls`, `poll_options`, `poll_votes`, `optimization_poll_traceability` | Tracks BR polls, student votes, and optimizer preference influence. |
| Feedback & suggestions | `feedback`, `timetable_feedback`, `schedule_proposals` | General feedback, per-version ratings, and community schedule proposals. |
| CSV import history | `import_history` | Tracks category, duplicate mode, counts, errors, and idempotency key. |
| Audit logs & notifications | `audit_logs`, `notifications` | Institutional action trail and user/role notifications. |

---

## 3. Explanation of Schema Metric Differences

| Metric | `supabase/schema.sql` (Old) | `FINAL_SUPABASE_SCHEMA.sql` | Reason for Difference |
|---|---|---|---|
| **Tables** | 33 *(header comment inaccurately said 28)* | **40** | Added the 7 tables from `20261120000001_complete_persistence_sync.sql` (`campuses`, `buildings`, `optimization_poll_traceability`, `timetable_feedback`, `import_history`, `audit_logs`, `schedule_proposals`). No used tables were omitted. |
| **Views** | 2 | **2** | Unchanged (`universities`, `user_profiles`). |
| **Functions** | 3 | **3** | Unchanged (`update_updated_at_column`, `current_user_university_id`, `current_user_role`). |
| **Triggers** | 5 | **13** | Expanded `trg_*_updated_at` triggers to cover **all 13 tables** that define an `updated_at` column (the old schema omitted 8 `updated_at` tables). |
| **Indexes** | 37 | **56** | 37 base indexes + 7 from `20261120000001` + 12 new indexes for FKs (`buildings.campus_id`, `programs.department_id`, `batches.program_id`, `batches.term_id`, `classrooms.building_id`, `laboratories.building_id`, `instructors.staff_role`, `course_sessions.parent_section_id`, `timetable_entries` session/meeting) and `idx_one_published_timetable_per_inst`. |
| **Foreign Keys** | 78 | **106** | Added 28 FKs for `campuses`, `buildings`, `classrooms.building_id`, `laboratories.building_id`, `batches.term_id`, `course_sessions.term_id`, `course_sessions.parent_section_id`, `timetable_entries` FKs, and the 7 added tables. |

---

## 4. Critical Data Integrity Findings

- **PostgreSQL-Enforced Constraints:**
  - **Multi-university isolation:** `institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE` on all tenant tables (legacy `inst-western-poly` defaults removed).
  - **Physical & academic hierarchy:** `campuses -> buildings -> classrooms/laboratories` and `departments -> academic_programs -> batches -> course_sessions` all enforced via FKs.
  - **A-Lab / B-Lab parent relationship:** `course_sessions.parent_section_id REFERENCES public.course_sessions(id) ON DELETE SET NULL`.
  - **Lecture instructor vs. lab engineer separation:** Enforced via `instructors.staff_role CHECK (staff_role IN ('faculty', 'lab_engineer'))` and separate FKs on `courses`, `laboratories`, `course_sessions`, and `timetable_entries`.
  - **Single published timetable per institution:** Enforced at the DB level via `CREATE UNIQUE INDEX idx_one_published_timetable_per_inst ON public.timetable_versions(institution_id) WHERE status = 'published'`.
- **Runtime Compatibility Caveats (Important):**
  1. **`timetable_entries.course_session_id` FK:** Enforces that every persisted entry references an existing `course_sessions.id`. Ad-hoc optimization runs with unsaved in-memory section IDs must persist `course_sessions` first.
  2. **`timetable_entries.meeting_index`:** Defined as `INTEGER NOT NULL DEFAULT 0` with a **non-unique** index `(timetable_version_id, course_session_id, meeting_index)` rather than `UNIQUE`, because `backend/app/routers/optimization.py` does not currently populate `meeting_index` when inserting rows (all rows default to `0`).
  3. **Polymorphic `room_id`:** `timetable_entries.room_id` and `room_equipment_capacities.room_id` span `classrooms` and `laboratories`. `timetable_entries` includes optional `classroom_id` and `laboratory_id` FKs (nullable), while `optimization.py` currently writes `room_id` directly.

---

## 5. Python Backend Test Suite Results

### Environment Variable Root Cause
In `backend/app/core/config.py` (lines 64–80), `Settings` parses 11 numeric fields using `int(os.environ.get("VAR", "default"))` / `float(...)`. When `.env` or the shell defines empty-string variables (`VAR=`), `os.environ.get` returns `""`, raising `ValueError: invalid literal for int() with base 10: ''`.

### Test Execution (Safe Test-Only Env Values, Zero Supabase Connection)
Command run:
```powershell
cd backend
$env:PYTHON_BACKEND_PORT="8001"; $env:ACCESS_TOKEN_EXPIRE_MINUTES="10080"; $env:GA_POPULATION_SIZE="24"; $env:GA_GENERATIONS="40"; $env:GA_MUTATION_RATE="0.18"; $env:GA_CROSSOVER_RATE="0.85"; $env:SA_INITIAL_TEMPERATURE="120.0"; $env:SA_COOLING_RATE="0.92"; $env:SA_ITERATIONS="80"; $env:TABU_TENURE="7"; $env:TABU_MAX_ITERATIONS="45"; $env:SUPABASE_URL=""; $env:SUPABASE_DB_URL=""; $env:SUPABASE_ANON_KEY=""; $env:SUPABASE_SERVICE_ROLE_KEY=""
python -m unittest discover -s tests -v
```

Results (**30 tests discovered**):
- **`test_smartgrid_backend.py`:** **16 / 16 passed** (`test_01` – `test_16`).
- **`test_voting_and_validation.py`:** **4 / 5 passed** (`test_02` – `test_05` passed; `test_01` errored).
- **`test_csv_import.py`:** **1 / 9 passed** (`test_08` passed; `test_01` – `test_07`, `test_09` errored).
- **Defect Identified in Test Harness (Not a Schema Defect):** All 9 errors (`test_csv_import.py:176` and `test_voting_and_validation.py:165`) fail with `AttributeError: 'FastAPI' object has no attribute 'dispatch'` because those helpers call `.dispatch(...)` (a method on `fastapi_compat.FastAPI`) while native `fastapi` is installed in the environment.

---

## 6. Remaining Limitations & Final Deployment Recommendation

- **Remaining Limitations:**
  1. `FINAL_SUPABASE_SCHEMA.sql` has not yet been executed against a live PostgreSQL / Supabase instance.
  2. `backend/app/core/config.py` numeric env parsing fails if empty-string env vars are present in standalone Python runs (express `server.ts` overrides port/host, and non-empty defaults avoid this).
  3. 9 API-dispatch tests in `test_csv_import.py` and `test_voting_and_validation.py` need an ASGI/`TestClient` adapter to run under native `fastapi`.
- **Final Deployment Recommendation:** **APPROVED for fresh Supabase deployment.**
  1. Apply [`FINAL_SUPABASE_SCHEMA.sql`](./FINAL_SUPABASE_SCHEMA.sql) in the fresh Supabase SQL Editor.
  2. Keep `RUN_STARTUP_MIGRATIONS=false` and set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` in the runtime environment.
  3. Verify `/api/health`, `/api/database/status`, and `/api/database/schema-info` after boot.
