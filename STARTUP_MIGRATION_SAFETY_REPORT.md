# SmartGrid AI — Startup Migration Safety Report

**Audit Date:** 2026-11-30  
**Scope:** Read-only inspection of application startup, database migration, and schema initialization flows. No files were modified (other than creating this report) and no SQL was executed.

> [!NOTE]
> `/FINAL_SUPABASE_SCHEMA.sql` was not present in the repository on disk at the time of this inspection, so a line-by-line diff against `FINAL_SUPABASE_SCHEMA.sql` could not be performed. All findings below are based on direct inspection of the startup code and the migration SQL actually executed at runtime.

---

## Executive Summary

1. **Does `db_migrate.ts` execute automatically on startup?** **Yes**, whenever the app is started via `npm run dev` or `npm start` (`tsx server.ts`). `startServer()` in [server.ts](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/server.ts#L130-L132) awaits `runDatabaseMigrations()` before starting the Python FastAPI backend and Express.
2. **Does setting `SUPABASE_DB_URL` trigger automatic migration execution?** **Yes.** If `SUPABASE_DB_URL` is set to a non-empty value that does not contain `[YOUR-PASSWORD]` or `placeholder`, `runDatabaseMigrations()` connects directly to PostgreSQL and executes SQL inside a transaction.
3. **Does it execute `/supabase/schema.sql`, modify tables, or create objects?** It does **not** execute `/supabase/schema.sql`. Instead, [backend/db_migrate.ts](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/backend/db_migrate.ts#L55-L58) executes [supabase/migrations/20261120000001_complete_persistence_sync.sql](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/supabase/migrations/20261120000001_complete_persistence_sync.sql). That script **adds columns**, **drops and recreates `CHECK` constraints**, **creates 7 tables (`CREATE TABLE IF NOT EXISTS`)**, and **creates 7 indexes**.
4. **Do any other startup scripts or backend processes execute the old schema?** **No.** Python startup (`initialize_voting_database()`) only performs sample-record cleanup via PostgREST `DELETE` calls. No other file runs DDL or SQL files at startup.
5. **Could a fresh database created from `FINAL_SUPABASE_SCHEMA.sql` be damaged or made inconsistent?** **Yes.** Running `20261120000001_complete_persistence_sync.sql` against a `FINAL_SUPABASE_SCHEMA.sql` database can silently overwrite `CHECK` constraints, re-add deprecated columns/defaults, or recreate dropped tables.

---

## 1. Exact Files and Functions Inspected

| File | Function / Section | Role in Startup / DB Flow |
|---|---|---|
| [package.json](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/package.json#L6-L13) | `scripts.dev`, `scripts.start` | Both launch `tsx server.ts`. |
| [server.ts](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/server.ts#L1-L138) | `import 'dotenv/config'`, `startServer()`, `GET /api/database/migration-status` | Loads `.env`, runs `await runDatabaseMigrations()` at line 131 before starting Python FastAPI and Express. |
| [backend/db_migrate.ts](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/backend/db_migrate.ts#L39-L148) | `runDatabaseMigrations()`, `getLastMigrationStatus()`, `isLocalHostConnection()` | Checks `SUPABASE_DB_URL`, reads `supabase/migrations/20261120000001_complete_persistence_sync.sql`, connects via `pg.Pool`, and executes the SQL in a `BEGIN` / `COMMIT` transaction. |
| [supabase/migrations/20261120000001_complete_persistence_sync.sql](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/supabase/migrations/20261120000001_complete_persistence_sync.sql#L1-L334) | Full SQL script | The actual DDL script executed by `db_migrate.ts`. Contains `ALTER TABLE`, `DROP CONSTRAINT`, `ADD CONSTRAINT`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and `NOTIFY pgrst, 'reload schema'`. |
| [backend/main.py](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/backend/main.py#L14-L18) | Module initialization | Calls `initialize_voting_database()` on import/startup. |
| [backend/database.py](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/backend/database.py#L116-L139) | `initialize_voting_database()` | Uses Supabase PostgREST (`get_supabase_client()`) to delete legacy sample institutions (`is_sample = true` or `id in ('inst-western-poly', 'inst-apex-tech')`). Runs no DDL. |
| [backend/app/core/config.py](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/backend/app/core/config.py#L99-L134) | `Settings.supabase_db_url`, `Settings.effective_supabase_url` | Reads `SUPABASE_DB_URL` (or `DATABASE_URL`) solely to extract the project reference URL via regex when `SUPABASE_URL` is empty. Does not open a Postgres connection. |
| [backend/app/database/supabase.py](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/backend/app/database/supabase.py#L453-L482) | `get_database_connection_status()` | Returns diagnostic metadata (including static strings `"schemaFile": "supabase/schema.sql"` and `"migrationDirectory": "supabase/migrations/"`). Executes no SQL files. |
| [backend/app/routers/health.py](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/backend/app/routers/health.py#L15-L157) | `health_check()`, `database_status()`, `database_schema_info()` | Read-only PostgREST table count and reachability checks. |
| [.env](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/.env#L16-L19) | Environment configuration | Currently has `SUPABASE_DB_URL` populated and `SUPABASE_URL=` empty. |

---

## 2. Actual Startup Execution Flow

```text
npm run dev / npm start
  └─► tsx server.ts
        ├─ 1. import 'dotenv/config' (loads .env into process.env)
        ├─ 2. startServer()
        │     ├─ await runDatabaseMigrations()   [backend/db_migrate.ts]
        │     │     ├─ Checks process.env.SUPABASE_DB_URL
        │     │     ├─ If empty / placeholder -> skips & returns
        │     │     └─ If set -> connects via pg.Pool and executes:
        │     │           supabase/migrations/20261120000001_complete_persistence_sync.sql
        │     │           inside BEGIN ... COMMIT (catches errors without crashing)
        │     ├─ await startPythonFastApiBackend()
        │     │     └─ spawns python3 backend/main.py
        │     │           └─ initialize_voting_database() -> PostgREST DELETE on sample institutions
        │     └─ Express app listens on port 3000 (exposes /api/database/migration-status)
```

- **Standalone Python execution** (`python3 backend/main.py` directly) does **not** invoke `db_migrate.ts` at all.

---

## 3. Automatic Migration Execution & Trigger Conditions

- **Does automatic migration execution occur?** **Yes**, during Node/Express gateway startup (`server.ts` line 131).
- **Exact trigger conditions** ([backend/db_migrate.ts](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/backend/db_migrate.ts#L40-L78)):
  1. `process.env.SUPABASE_DB_URL` is non-empty after `.trim()`.
  2. `SUPABASE_DB_URL` does **not** contain the literal substring `[YOUR-PASSWORD]`.
  3. `SUPABASE_DB_URL.toLowerCase()` does **not** contain `placeholder`.
  4. The file `supabase/migrations/20261120000001_complete_persistence_sync.sql` exists on disk.
  5. The SQL file does not match `/enable\s+row\s+level\s+security/i` (safety check).
- **Failure behavior:** If the SQL execution throws an error, `runDatabaseMigrations()` executes `ROLLBACK`, records `succeeded: false` and `error` in `lastMigrationStatus`, logs `[DB Migration] Failed: ...`, and **allows the server to continue starting**.

---

## 4. Risks to a Fresh Database Created Using `FINAL_SUPABASE_SCHEMA.sql`

Even though `db_migrate.ts` does not execute `/supabase/schema.sql`, executing `supabase/migrations/20261120000001_complete_persistence_sync.sql` against a fresh database provisioned from `FINAL_SUPABASE_SCHEMA.sql` introduces concrete schema-integrity risks:

1. **Silent Overwriting of `CHECK` Constraints:**  
   `20261120000001_complete_persistence_sync.sql` runs `ALTER TABLE ... DROP CONSTRAINT IF EXISTS ...` followed by `ADD CONSTRAINT ... CHECK (...)` on:
   - `institutions` (`institutions_timetable_management_policy_check`)
   - `academic_programs` (`academic_programs_degree_level_check`)
   - `semesters` (`semesters_status_check`)
   - `instructors` (`instructors_staff_role_check`)
   - `classrooms` (`classrooms_room_type_check`)
   - `courses` (`courses_lecture_hours_per_week_check`, `courses_lab_hours_per_week_check`, `courses_course_type_check`, `courses_lab_session_mode_check`)
   - `course_sessions` (`course_sessions_component_type_check`)
   - `scheduling_constraints` (`scheduling_constraints_category_check`)
   - `optimization_runs` (`optimization_runs_status_check`)
   - `disruptions` (`disruptions_disruption_type_check`)
   - `polls` (`polls_target_scope_check`)  
   If `FINAL_SUPABASE_SCHEMA.sql` updated, expanded, or tightened any of these constraints, `db_migrate.ts` will **silently revert them** to the older November 2026 definitions on startup.

2. **Re-adding Deprecated Columns & Legacy Defaults:**  
   `ALTER TABLE IF EXISTS ... ADD COLUMN IF NOT EXISTS ...` runs across 14 tables. Any column intentionally removed or renamed in `FINAL_SUPABASE_SCHEMA.sql` will be recreated with legacy defaults (e.g., `registrar_name TEXT DEFAULT 'Dr. Robert Alverez'`).

3. **Recreating Removed or Consolidated Tables:**  
   `CREATE TABLE IF NOT EXISTS` will recreate `campuses`, `buildings`, `optimization_poll_traceability`, `timetable_feedback`, `import_history`, `audit_logs`, and `schedule_proposals` if any were renamed or consolidated in `FINAL_SUPABASE_SCHEMA.sql`.

4. **Startup Transaction Rollback Errors:**  
   Several `ALTER TABLE public.<table> DROP CONSTRAINT IF EXISTS ...` statements omit `IF EXISTS` on the table itself. If `FINAL_SUPABASE_SCHEMA.sql` renamed or dropped any of those tables (e.g., `academic_programs`, `scheduling_constraints`, `disruptions`), the migration transaction will fail and roll back on every startup.

---

## 5. Safest Recommended Configuration for First Deployment

### Recommended Immediate Configuration (Zero Code Changes)
Because your fresh Supabase database will already have the authoritative `FINAL_SUPABASE_SCHEMA.sql` applied manually:

1. **Do NOT set `SUPABASE_DB_URL`** in your deployment environment (leave it unset or empty in `.env` / platform secrets).
   - `runDatabaseMigrations()` will immediately skip (`executed: false`) and will **never** connect to PostgreSQL or alter your schema.
2. **Explicitly set `SUPABASE_URL`** (e.g., `https://<your-project-ref>.supabase.co`), `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.
   - Note: Currently, [.env](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/.env#L17-L19) has `SUPABASE_DB_URL` populated and `SUPABASE_URL=` empty. In `backend/app/core/config.py`, `SUPABASE_DB_URL` was only used as a fallback to derive `SUPABASE_URL` via regex. Once `SUPABASE_URL` is set directly, the backend works 100% over Supabase PostgREST without needing `SUPABASE_DB_URL`.

### Recommended Code Change (Awaiting Your Approval)
Before implementing any code change, I recommend one of the following (please confirm which you prefer):
- **Option A (Recommended):** Gate `runDatabaseMigrations()` in [server.ts](file:///c:/Users/hp/OneDrive/SmartGrid%20AI/SMARTGRID-AI/server.ts#L131) behind an explicit opt-in flag such as `if (process.env.RUN_STARTUP_MIGRATIONS === 'true')`, so setting `SUPABASE_DB_URL` for diagnostics or tooling can never accidentally mutate a production schema.
- **Option B:** Remove the automatic `runDatabaseMigrations()` call from `server.ts` entirely and keep schema management explicit via `FINAL_SUPABASE_SCHEMA.sql` / Supabase CLI.
