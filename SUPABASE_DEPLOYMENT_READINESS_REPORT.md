# SmartGrid AI — Supabase Deployment Readiness Report

**Audit Date:** 2026-11-30  
**Scope:** Static Pre-Deployment Audit, Object Inventory, Exact-Name SQL Verification Suite, Backend/Frontend Connection Readiness, and Deployment Risk Assessment  
**Live Database Execution Status:** **NOT EXECUTED** (no `psql`/PostgreSQL server binary or live Supabase credentials exist in this environment, and no live Supabase project was created or modified).

---

## 1. Schema File Inspected & Pre-Deployment Verification

- **Authoritative Schema File:** `/FINAL_SUPABASE_SCHEMA.sql`
- **File Metrics:** `1,314` lines, `71,969` bytes
- **SHA-256 Checksum:** `e352592e8ced10f2c99efc0e8c2ea36aaa26c34c6f17a9e23680335874b57cd1`
- **Comparison Against Legacy Schema (`/supabase/schema.sql`):** Confirmed `/FINAL_SUPABASE_SCHEMA.sql` is the latest authoritative version (`71,969` bytes vs `/supabase/schema.sql` at `71,637` bytes) incorporating all six resolved compatibility blockers (`batches` hierarchy, canonical `course_sessions` before `timetable_entries` with `meeting_index`/`meeting_code`, typed exclusive `classroom_id`/`laboratory_id` + sync triggers, canonical 7-role `'faculty'` normalization, enforceable `semesters(id)`/`buildings(id)` FKs, and separated `instructor_id`/`lab_engineer_id` + entry FKs).

### Pre-Deployment Verification Checklist (Static Analysis)

| Check | Result | Findings |
| --- | --- | --- |
| **PostgreSQL Target Compatibility** | Passed | Written for **PostgreSQL 15+** (`gen_random_uuid()`, `TIMESTAMPTZ`, `JSONB`, `TEXT[]`, partial unique indexes, `NOTIFY pgrst, 'reload schema'`). |
| **RLS Explicitly Disabled Across All 41 Tables** | Passed | `41/41` tables have explicit `ALTER TABLE IF EXISTS public.<table> DISABLE ROW LEVEL SECURITY;`. `0` active `ENABLE ROW LEVEL SECURITY` statements and `0` active `CREATE POLICY` statements (only commented-out reference templates at lines `1296–1308`). |
| **Dependency & Creation Ordering** | Passed | All `116` foreign keys reference tables defined earlier in the file (`0` forward-reference ordering errors). All `5` functions precede the `24` triggers. |
| **Zero Sample Institutions or Hardcoded Credentials** | Passed | `0` sample university rows, `0` hardcoded test users, `0` passwords/API keys/JWTs. Neutral column defaults only (`registrar_name = 'University Registrar'`, `registrar_email = 'registrar@university.edu'`, `is_sample = FALSE`). Only idempotent reference seed is `7` canonical role rows in `public.roles_permissions` (`ON CONFLICT DO NOTHING`). |
| **No Destructive Operations Against Existing DBs** | Passed | `0` `DROP TABLE`, `DROP VIEW`, `DROP FUNCTION`, `DROP SCHEMA`, `TRUNCATE`, or `DELETE FROM` statements. Only `DROP TRIGGER IF EXISTS` immediately preceding `CREATE TRIGGER` (`24` triggers) for PostgreSQL idempotency. |

---

## 2. Exact Deployment Requirements

1. **Fresh Supabase Project:** Provision a brand-new Supabase project with an empty `public` schema.
2. **PostgreSQL Version:** **PostgreSQL 15+** (Supabase Managed PostgreSQL default).
3. **Privileged Execution:** Paste and run the entire `/FINAL_SUPABASE_SCHEMA.sql` in one pass via **Supabase Dashboard → SQL Editor** (owner `postgres` role).
4. **Backend Access Model:** FastAPI backend accesses Supabase over HTTPS PostgREST (`<SUPABASE_URL>/rest/v1/`) using **`SUPABASE_SERVICE_ROLE_KEY`** (with `SUPABASE_ANON_KEY` also validated by `require_supabase_client()`).

---

## 3. Expected Database Object Counts & Complete Inventories

| Object Category | Expected Count | Verification Details |
| --- | ---: | --- |
| **Extensions** | `2` | `pgcrypto`, `uuid-ossp` |
| **Tables** | `41` | All in `public` schema; `41/41` with `PRIMARY KEY`; `41/41` with RLS disabled |
| **Compatibility Views** | `2` | `public.universities`, `public.user_profiles` |
| **Functions** | `5` | `update_updated_at_column`, `current_user_university_id`, `current_user_role`, `sync_room_equipment_room_id`, `sync_timetable_entry_room_id` |
| **Triggers** | `24` | `22` `BEFORE UPDATE` `updated_at` triggers + `2` `BEFORE INSERT OR UPDATE` `room_id` sync triggers |
| **Explicit Indexes (`idx_*`)** | `87` | `84` standard/composite indexes + `3` partial/expression unique indexes (plus implicit PG indexes for `41` PKs and `24` table-level `UNIQUE` constraints) |
| **Primary Keys** | `41` | One per table |
| **Table-Level `UNIQUE` Constraints** | `24` | Across `21` tables (`users`, `students`, `instructors` each have `2`; `18` tables have `1`) |
| **Foreign Key Constraints** | `116` | Across `39` child tables (`institutions` and `roles_permissions` are root tables with `0` outbound FKs) |
| **Seeded Reference Rows** | `7` | `public.roles_permissions` (`super_admin`, `university_admin`, `admin`, `timetable_manager`, `br`, `faculty`, `student`) |

### Complete Inventories

- **41 Tables (Dependency Order):**
  `institutions`, `institution_data`, `roles_permissions`, `campuses`, `buildings`, `departments`, `academic_programs`, `semesters`, `batches`, `users`, `students`, `instructors`, `instructor_availability`, `instructor_preferences`, `student_preferences`, `classrooms`, `laboratories`, `room_equipment_capacities`, `courses`, `course_enrollments`, `course_sessions`, `scheduling_constraints`, `timetable_versions`, `optimization_runs`, `optimization_scores`, `timetable_validation_reports`, `timetable_entries`, `disruptions`, `rescheduling_proposals`, `rescheduling_history`, `br_assignments`, `polls`, `poll_options`, `poll_votes`, `optimization_poll_traceability`, `feedback`, `timetable_feedback`, `schedule_proposals`, `import_history`, `audit_logs`, `notifications`.
- **2 Compatibility Views:**
  `universities` (`SELECT * FROM public.institutions`), `user_profiles` (`SELECT * FROM public.users`).
- **5 Functions:**
  `update_updated_at_column()`, `current_user_university_id()`, `current_user_role()`, `sync_room_equipment_room_id()`, `sync_timetable_entry_room_id()`.
- **24 Triggers (`trigger_name` → `table_name` → `function_name`):**
  1–22 (`update_updated_at_column`): `trg_institutions_updated_at` (`institutions`), `trg_institution_data_updated_at` (`institution_data`), `trg_departments_updated_at` (`departments`), `trg_academic_programs_updated_at` (`academic_programs`), `trg_semesters_updated_at` (`semesters`), `trg_batches_updated_at` (`batches`), `trg_users_updated_at` (`users`), `trg_students_updated_at` (`students`), `trg_instructors_updated_at` (`instructors`), `trg_instructor_prefs_updated_at` (`instructor_preferences`), `trg_student_prefs_updated_at` (`student_preferences`), `trg_classrooms_updated_at` (`classrooms`), `trg_laboratories_updated_at` (`laboratories`), `trg_courses_updated_at` (`courses`), `trg_course_sessions_updated_at` (`course_sessions`), `trg_scheduling_constraints_updated_at` (`scheduling_constraints`), `trg_timetable_versions_updated_at` (`timetable_versions`), `trg_timetable_validation_reports_updated_at` (`timetable_validation_reports`), `trg_disruptions_updated_at` (`disruptions`), `trg_resched_proposals_updated_at` (`rescheduling_proposals`), `trg_polls_updated_at` (`polls`), `trg_schedule_proposals_updated_at` (`schedule_proposals`).  
  23 (`sync_room_equipment_room_id`): `trg_room_equipment_sync_room_id` (`room_equipment_capacities`).  
  24 (`sync_timetable_entry_room_id`): `trg_timetable_entries_sync_room_id` (`timetable_entries`).
- **3 Partial/Expression Unique Indexes (within the `87` explicit indexes):**
  `idx_users_inst_reg_unique` (`users`), `idx_course_enrollments_whole_batch_unique` (`course_enrollments`), `idx_br_assignments_active_slot_unique` (`br_assignments`).
- **Complete 87 Explicit Indexes (`idx_*`):**
  `idx_campuses_institution`, `idx_buildings_institution`, `idx_buildings_campus`, `idx_departments_institution`, `idx_programs_institution`, `idx_programs_department`, `idx_semesters_institution`, `idx_semesters_inst_status`, `idx_batches_institution_id`, `idx_batches_program`, `idx_batches_department`, `idx_batches_term`, `idx_users_email_lower`, `idx_users_institution_role`, `idx_users_batch_id`, `idx_users_inst_reg_unique`, `idx_students_institution_batch`, `idx_instructors_institution`, `idx_instructors_department`, `idx_instructors_role_active`, `idx_instructor_avail_lookup`, `idx_instructor_avail_inst`, `idx_instructor_prefs_inst`, `idx_student_prefs_batch`, `idx_classrooms_institution`, `idx_classrooms_building`, `idx_laboratories_institution`, `idx_laboratories_department`, `idx_laboratories_building`, `idx_room_equip_room`, `idx_room_equip_classroom`, `idx_room_equip_laboratory`, `idx_courses_institution`, `idx_courses_department`, `idx_courses_semester`, `idx_courses_assigned_staff`, `idx_course_enrollments_whole_batch_unique`, `idx_enrollments_batch_course`, `idx_course_sessions_institution`, `idx_course_sessions_scope`, `idx_course_sessions_staff`, `idx_course_sessions_assigned_lab`, `idx_constraints_institution`, `idx_timetable_versions_inst_status`, `idx_timetable_versions_inst_created`, `idx_optimization_runs_institution`, `idx_optimization_runs_version`, `idx_opt_scores_run`, `idx_opt_scores_inst`, `idx_timetable_validation_reports_inst`, `idx_timetable_validation_reports_version`, `idx_timetable_entries_version`, `idx_timetable_entries_session_meeting`, `idx_timetable_entries_inst_batch`, `idx_timetable_entries_inst_instructor`, `idx_timetable_entries_lab_eng`, `idx_timetable_entries_classroom`, `idx_timetable_entries_laboratory`, `idx_timetable_entries_department`, `idx_timetable_entries_course_code`, `idx_disruptions_institution`, `idx_resched_proposals_institution`, `idx_resched_history_institution`, `idx_resched_history_proposal`, `idx_br_assignments_batch_active`, `idx_br_assignments_user_active`, `idx_br_assignments_active_slot_unique`, `idx_polls_institution_status`, `idx_polls_batch_id`, `idx_polls_optimizer_ready`, `idx_poll_options_poll_id`, `idx_poll_votes_poll_option`, `idx_poll_votes_student`, `idx_poll_votes_batch`, `idx_opt_poll_trace_inst`, `idx_opt_poll_trace_run`, `idx_opt_poll_trace_version`, `idx_feedback_institution`, `idx_feedback_inst_category`, `idx_tt_feedback_inst`, `idx_schedule_proposals_institution`, `idx_import_history_institution_created`, `idx_import_history_inst_category`, `idx_audit_logs_institution_created`, `idx_audit_logs_entity`, `idx_notifications_recipient`, `idx_notifications_role`.

---

## 4. Exact-Name Verification SQL Queries

Full step-by-step exact-name verification queries for tables, RLS, views, functions, triggers, indexes, primary/unique constraints, foreign keys, and dangling references are documented in **`/SUPABASE_DEPLOYMENT_GUIDE.md` (Section 5)**.

Run this master name-and-integrity check in the Supabase SQL Editor immediately after executing `/FINAL_SUPABASE_SCHEMA.sql` (expected: `0` failure rows returned):

```sql
WITH expected_tables(name) AS (
    VALUES
    ('institutions'), ('institution_data'), ('roles_permissions'), ('campuses'),
    ('buildings'), ('departments'), ('academic_programs'), ('semesters'),
    ('batches'), ('users'), ('students'), ('instructors'),
    ('instructor_availability'), ('instructor_preferences'), ('student_preferences'),
    ('classrooms'), ('laboratories'), ('room_equipment_capacities'),
    ('courses'), ('course_enrollments'), ('course_sessions'), ('scheduling_constraints'),
    ('timetable_versions'), ('optimization_runs'), ('optimization_scores'),
    ('timetable_validation_reports'), ('timetable_entries'), ('disruptions'),
    ('rescheduling_proposals'), ('rescheduling_history'), ('br_assignments'),
    ('polls'), ('poll_options'), ('poll_votes'), ('optimization_poll_traceability'),
    ('feedback'), ('timetable_feedback'), ('schedule_proposals'),
    ('import_history'), ('audit_logs'), ('notifications')
),
expected_views(name) AS (VALUES ('universities'), ('user_profiles')),
expected_functions(name) AS (
    VALUES
    ('update_updated_at_column'), ('current_user_university_id'),
    ('current_user_role'), ('sync_room_equipment_room_id'),
    ('sync_timetable_entry_room_id')
)
SELECT 'MISSING_OR_RLS_ENABLED_TABLE' AS issue_type, e.name AS object_name
FROM expected_tables e
LEFT JOIN pg_class c ON c.relname = e.name
  AND c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
WHERE c.oid IS NULL OR c.relrowsecurity IS TRUE OR c.relforcerowsecurity IS TRUE
UNION ALL
SELECT 'MISSING_VIEW', v.name
FROM expected_views v
LEFT JOIN information_schema.views iv
  ON iv.table_schema = 'public' AND iv.table_name = v.name
WHERE iv.table_name IS NULL
UNION ALL
SELECT 'MISSING_FUNCTION', f.name
FROM expected_functions f
LEFT JOIN pg_proc p
  ON p.proname = f.name AND p.pronamespace = 'public'::regnamespace
WHERE p.oid IS NULL
UNION ALL
SELECT 'UNEXPECTED_RLS_POLICY', policyname
FROM pg_policies WHERE schemaname = 'public'
UNION ALL
SELECT 'INVALID_INDEX', ic.relname
FROM pg_index ix
JOIN pg_class ic ON ic.oid = ix.indexrelid
JOIN pg_class tc ON tc.oid = ix.indrelid
WHERE tc.relnamespace = 'public'::regnamespace AND (NOT ix.indisvalid OR NOT ix.indisready)
UNION ALL
SELECT 'UNVALIDATED_CONSTRAINT', conname
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace AND NOT convalidated;
```

*(Run Section 5.5 and Section 5.6 of `/SUPABASE_DEPLOYMENT_GUIDE.md` alongside this query to validate every one of the `24` trigger tuples and `87` index names explicitly.)*

---

## 5. Application Connection Preparation & Environment Variables

Inspected modules: `/.env.example`, `/server.ts`, `/backend/main.py`, `/backend/app/core/config.py`, `/backend/app/database/supabase.py`, `/backend/database.py`, `/backend/db_migrate.ts`, `/backend/app/routers/health.py`, and `/frontend/src`.

### Architecture Summary
- **Express Gateway (`/server.ts`):** Listens on port `3000`, runs `runDatabaseMigrations()`, spawns Python FastAPI (`backend/main.py` on `127.0.0.1:8001`), and proxies `/api/*` requests directly to FastAPI.
- **FastAPI Backend (`/backend/app/database/supabase.py`):** Uses Python `urllib.request` against `<SUPABASE_URL>/rest/v1/` (PostgREST). Supports both legacy JWT Supabase keys (`eyJ...` with `apikey` + `Authorization: Bearer`) and modern opaque keys (`sb_secret_...` / `sb_publishable_...` with `apikey` header). Dynamically refreshes OpenAPI table/column maps every `300s`.
- **Frontend (`/frontend/src`):** Calls `/api/*` exclusively; does **not** import `@supabase/supabase-js` or read any `VITE_SUPABASE_*` variables.

### Required & Optional Environment Variables

| Variable | Scope | Required? | Purpose / Notes |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Backend Only | **Yes** | Project HTTPS URL (`https://<ref>.supabase.co`). Derivable from `SUPABASE_DB_URL`, but set explicitly. |
| `SUPABASE_ANON_KEY` | Backend Only | **Yes** | Required by `require_supabase_client()` preflight message (`supabase.py:428`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend Only | **Yes** | Preferred runtime key (`effective_supabase_key`) used for PostgREST CRUD (`SUPABASE_SERVICE_KEY` / `SERVICE_ROLE_KEY` also read as fallbacks). |
| `SMARTGRID_AUTH_SECRET` | Backend Only | **Yes (Prod)** | HMAC/JWT signing secret (`config.py:67`, `database.py:20`). **Must be set** to override hardcoded dev fallback. |
| `SUPABASE_DB_URL` | Backend Only | Optional | Direct PostgreSQL URI (`DATABASE_URL` fallback). Keep unset during standard PostgREST runtime unless `/backend/db_migrate.ts` is aligned (see Risk 1). |
| `PYTHON_BACKEND_HOST` / `PYTHON_BACKEND_PORT` | Backend Only | Optional | Defaults to `127.0.0.1` and `8001`. |
| `JWT_ALGORITHM` / `ACCESS_TOKEN_EXPIRE_MINUTES` | Backend Only | Optional | Defaults to `HS256` and `10080` (7 days). |
| `APP_ENV` / `APP_NAME` | Backend Only | Optional | Defaults to `development` / `SmartGrid AI Multi-University API`. |
| `GA_*`, `SA_*`, `TABU_*` | Backend Only | Optional | Optimization solver defaults defined in `config.py`. |
| `GEMINI_API_KEY` | Backend Only | Optional | Server-side AI key; never expose to frontend. |
| `VITE_API_BASE_URL` / `VITE_ENABLE_DEMO_ACCOUNTS` | Frontend (`VITE_*`) | Optional | Listed in `.env.example`; currently unused in `frontend/src` (API routes use relative `/api/*`). |

### Frontend `VITE_*` Credential Boundary
- **NEVER** put `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SERVICE_KEY`, `SUPABASE_DB_URL`, `DATABASE_URL`, `SMARTGRID_AUTH_SECRET`, or `GEMINI_API_KEY` in any `VITE_*` variable.
- **Do NOT** populate `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` either: while RLS is disabled across all `41` tables, exposing Supabase project URLs or anon keys to browser bundles creates unnecessary direct-PostgREST exposure risk.

---

## 6. Known Deployment Risks

1. **Medium–High — `backend/db_migrate.ts` Executes Legacy `/supabase/schema.sql` When `SUPABASE_DB_URL` Is Set:**  
   `server.ts:131` runs `runDatabaseMigrations()` on startup. If `SUPABASE_DB_URL` (or `DATABASE_URL`) is populated, `backend/db_migrate.ts:234-280` connects directly to Postgres and executes `/supabase/schema.sql` (`71,637` bytes, older pre-blocker schema containing `ALTER TABLE ... DROP/ADD CONSTRAINT` statements) rather than `/FINAL_SUPABASE_SCHEMA.sql`. Likewise, `backend/app/database/supabase.py:530` still reports `"schemaFile": "supabase/schema.sql"`.  
   *Mitigation:* Deploy `/FINAL_SUPABASE_SCHEMA.sql` via Supabase SQL Editor and leave `SUPABASE_DB_URL` unset in runtime `.env` (FastAPI uses HTTPS PostgREST, and `db_migrate.ts` cleanly falls back to a read-only REST check when `SUPABASE_DB_URL` is absent) until `db_migrate.ts` is updated to target `/FINAL_SUPABASE_SCHEMA.sql`.

2. **High (If Unset) — `SMARTGRID_AUTH_SECRET` Hardcoded Fallback:**  
   Both `backend/app/core/config.py:67` and `backend/database.py:20` fall back to `"smartgrid-institutional-secret-key-2026"` when `SMARTGRID_AUTH_SECRET` is missing. Always configure a strong random secret before accepting real users.

3. **High (If Misconfigured) — RLS Intentionally Disabled Across All 41 Tables:**  
   Because `DISABLE ROW LEVEL SECURITY` is applied to all `41` tables, anyone holding a valid Supabase key (`service_role` or `anon`) could query PostgREST directly if leaked. Keep `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` strictly on the backend server.

4. **Low — `VITE_*` Fallback Alias Lookup in Backend Config:**  
   `config.py:84-88` and `db_migrate.ts:154-165` accept `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` as fallback names. Use `SUPABASE_URL` and `SUPABASE_ANON_KEY` only so Vite never treats them as client-bundle variables.

5. **Low — `/api/database/schema-info` Checks 38 of 41 Tables:**  
   `backend/app/routers/health.py:87-126` probes `38` named tables (omitting `institution_data`, `roles_permissions`, and `timetable_validation_reports`). Use the SQL queries in Section 5 of `/SUPABASE_DEPLOYMENT_GUIDE.md` as the authoritative verification of all `41` tables.

---

## 7. Remaining Unresolved Issues

1. **Live PostgreSQL 15+ Execution Pending:** `/FINAL_SUPABASE_SCHEMA.sql` has been thoroughly verified via static SQL/AST/dependency inspection, **not** executed against a running PostgreSQL 15+ / Supabase instance yet. Live SQL execution and PostgREST OpenAPI schema probing await your deployment in Supabase.
2. **Legacy File Alignment Deferred:** `/supabase/schema.sql`, `/backend/db_migrate.ts`, `/backend/app/database/supabase.py:530`, and `/backend/app/routers/health.py:87-126` still reference the legacy `supabase/schema.sql` path or `38`-table probe list (left untouched during this deployment-preparation phase per non-modification constraints).
