# SmartGrid AI — Fresh Supabase PostgreSQL Deployment Guide

**Authoritative Schema File:** `/FINAL_SUPABASE_SCHEMA.sql`  
**Target Engine:** PostgreSQL 15+ (Supabase Managed PostgreSQL / PostgREST)  
**Expected Database Objects:** `2` extensions, `41` tables, `2` compatibility views, `5` functions, `24` triggers, `87` explicit indexes (`+ 41` primary key indexes & `24` table-level unique constraint indexes), `116` foreign keys, `0` active RLS policies (`RLS disabled` across all `41` tables).

> **Important:** Execute `/FINAL_SUPABASE_SCHEMA.sql` against a **fresh, clean Supabase project** (`public` schema empty). Do **not** substitute `/supabase/schema.sql` (`71,637` bytes), which is an older pre-blocker schema file.

---

## 1. Prerequisites & PostgreSQL Version

- **Database Engine:** **PostgreSQL 15 or newer** (Supabase Managed PostgreSQL provisions PG 15+ by default).
  - Relies on core `gen_random_uuid()`, `TIMESTAMPTZ`, `JSONB`, `TEXT[]`, partial unique indexes (`CREATE UNIQUE INDEX ... WHERE ...`), and PostgREST schema reload (`NOTIFY pgrst, 'reload schema'`).
- **Required Extensions:** `"pgcrypto"` and `"uuid-ossp"` (pre-available in Supabase; `/FINAL_SUPABASE_SCHEMA.sql` executes `CREATE EXTENSION IF NOT EXISTS`).
- **Execution Privileges:** Run as the default Supabase SQL Editor owner role (`postgres`) so `CREATE EXTENSION`, `CREATE TABLE`, `CREATE TRIGGER`, `ALTER TABLE ... DISABLE ROW LEVEL SECURITY`, and `NOTIFY pgrst` execute cleanly.

---

## 2. Create a Fresh Supabase Project

1. Sign in to the [Supabase Dashboard](https://supabase.com/dashboard).
2. Select your Organization and click **New project**.
3. Configure the project:
   - **Name:** e.g., `smartgrid-ai-prod` (or your environment name).
   - **Database Password:** Generate a strong unique password and store it in your password manager (required only if you ever connect via direct PostgreSQL URI).
   - **Region:** Choose the region closest to your FastAPI backend host.
   - **PostgreSQL Version:** Confirm the project uses **PostgreSQL 15+**.
4. Wait until the project finishes provisioning and shows a healthy status.

---

## 3. Open the Supabase SQL Editor & Execute `/FINAL_SUPABASE_SCHEMA.sql`

1. In the left navigation bar of your new Supabase project, open **SQL Editor**.
2. Click **+ New query**.
3. Open `/FINAL_SUPABASE_SCHEMA.sql` locally (`1,314` lines, `71,969` bytes, SHA-256 `e352592e8ced10f2c99efc0e8c2ea36aaa26c34c6f17a9e23680335874b57cd1`) and copy the **entire** script from line `1` to line `1314`.
   - Do **not** paste partial sections or reorder tables: all `41` tables are ordered strictly by foreign-key dependency order (`institutions` → `campuses`/`buildings` → `departments`/`academic_programs`/`semesters`/`batches` → `users`/`students`/`instructors` → `courses`/`course_sessions` → `timetable_versions`/`optimization_runs`/`timetable_entries` → governance, feedback, import history, audit logs, triggers, and `DISABLE ROW LEVEL SECURITY`).
4. Paste the full SQL into the SQL Editor window and click **Run** (`Ctrl+Enter` / `Cmd+Enter`).
5. Confirm clean completion:
   - Expected result: **`Success. No rows returned`** (PostgreSQL may emit harmless notices such as `extension "pgcrypto" already exists, skipping` or `trigger "..." does not exist, skipping` from `DROP TRIGGER IF EXISTS`).
   - `public.roles_permissions` is populated with `7` canonical role rows (`super_admin`, `university_admin`, `admin`, `timetable_manager`, `br`, `faculty`, `student`). All institutional, user, academic, timetable, and voting tables start completely empty (`0` rows).

---

## 4. Identifying & Diagnosing SQL Execution Errors

If Supabase SQL Editor stops with an error banner instead of `Success. No rows returned`:

| Error Symptom / SQLSTATE | Root Cause | Resolution |
| --- | --- | --- |
| **`ERROR: 42P01: relation "public.<table>" does not exist`** | Partial paste or running sections out of dependency order (for example, running `timetable_entries` before `course_sessions` or `batches`). | Reset the `public` schema (or use a clean project) and execute the entire `/FINAL_SUPABASE_SCHEMA.sql` from top to bottom in one run. |
| **`ERROR: 42710` (object/constraint/view already exists) or `42P16` (cannot change view column order)** | Executed against a non-empty database containing legacy tables/views (such as an older `/supabase/schema.sql` deployment). | Use a fresh Supabase project, or drop legacy `public` objects before re-running. |
| **`ERROR: 42501: must be owner of table` / `permission denied for schema public`** | Query was executed with a restricted role rather than the Supabase SQL Editor `postgres` role. | Run exclusively in the Supabase Dashboard **SQL Editor** (authenticated as project owner). |
| **`ERROR: 42883: function gen_random_uuid() does not exist`** | PostgreSQL version older than 13 without `pgcrypto` in search path. | Provision a **PostgreSQL 15+** Supabase project. |
| **Syntax truncation error near EOF** | Clipboard copy truncated before line `1314` (`NOTIFY pgrst, 'reload schema';`). | Verify the final line in the editor matches `NOTIFY pgrst, 'reload schema';` and re-run. |

---

## 5. Post-Deployment Verification SQL Queries (Exact Name Checks)

Run each verification query below in the Supabase **SQL Editor** immediately after deploying `/FINAL_SUPABASE_SCHEMA.sql`. These queries check **exact object names**, not just counts, so any missing, misnamed, extra, or invalid object is surfaced immediately.

### 5.1 Master Single-Pass Summary Audit

Run this first to get an at-a-glance Pass/Fail summary across every object category:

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
actual_tables AS (
    SELECT tablename AS name, rowsecurity
    FROM pg_tables
    WHERE schemaname = 'public'
),
actual_views AS (
    SELECT table_name AS name
    FROM information_schema.views
    WHERE table_schema = 'public'
),
actual_functions AS (
    SELECT p.proname AS name
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
          'update_updated_at_column',
          'current_user_university_id',
          'current_user_role',
          'sync_room_equipment_room_id',
          'sync_timetable_entry_room_id'
      )
),
actual_triggers AS (
    SELECT t.tgname AS name
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND NOT t.tgisinternal
),
actual_named_indexes AS (
    SELECT indexname AS name
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname LIKE 'idx_%'
),
actual_pks AS (
    SELECT tc.table_name
    FROM information_schema.table_constraints tc
    WHERE tc.table_schema = 'public' AND tc.constraint_type = 'PRIMARY KEY'
),
actual_fks AS (
    SELECT c.conname, c.convalidated
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE n.nspname = 'public' AND c.contype = 'f'
),
actual_policies AS (
    SELECT policyname FROM pg_policies WHERE schemaname = 'public'
)
SELECT 'Tables (expected 41)' AS check_name,
       (SELECT COUNT(*) FROM actual_tables WHERE name IN (SELECT name FROM expected_tables)) AS actual_count,
       41 AS expected_count,
       ((SELECT COUNT(*) FROM expected_tables e LEFT JOIN actual_tables a USING (name) WHERE a.name IS NULL) = 0
        AND (SELECT COUNT(*) FROM actual_tables a LEFT JOIN expected_tables e USING (name) WHERE e.name IS NULL) = 0) AS passed
UNION ALL
SELECT 'RLS Disabled on All 41 Tables',
       (SELECT COUNT(*) FROM actual_tables WHERE name IN (SELECT name FROM expected_tables) AND rowsecurity = FALSE),
       41,
       ((SELECT COUNT(*) FROM actual_tables WHERE name IN (SELECT name FROM expected_tables) AND rowsecurity = TRUE) = 0
        AND (SELECT COUNT(*) FROM actual_policies) = 0)
UNION ALL
SELECT 'Compatibility Views (expected 2)',
       (SELECT COUNT(*) FROM actual_views WHERE name IN ('universities', 'user_profiles')),
       2,
       (SELECT COUNT(*) FROM actual_views WHERE name IN ('universities', 'user_profiles')) = 2
UNION ALL
SELECT 'Helper/Trigger Functions (expected 5)',
       (SELECT COUNT(*) FROM actual_functions),
       5,
       (SELECT COUNT(*) FROM actual_functions) = 5
UNION ALL
SELECT 'Triggers (expected 24)',
       (SELECT COUNT(*) FROM actual_triggers),
       24,
       (SELECT COUNT(*) FROM actual_triggers) = 24
UNION ALL
SELECT 'Explicit Indexes idx_* (expected 87)',
       (SELECT COUNT(*) FROM actual_named_indexes),
       87,
       (SELECT COUNT(*) FROM actual_named_indexes) = 87
UNION ALL
SELECT 'Primary Keys (expected 41)',
       (SELECT COUNT(*) FROM actual_pks),
       41,
       (SELECT COUNT(*) FROM actual_pks) = 41
UNION ALL
SELECT 'Validated Foreign Keys (expected 116)',
       (SELECT COUNT(*) FROM actual_fks WHERE convalidated = TRUE),
       116,
       (SELECT COUNT(*) FROM actual_fks WHERE convalidated = TRUE) = 116;
```

---

### 5.2 Exact Table Names & RLS Status Check (41 Tables)

Verifies every expected table exists in `public`, flags any unexpected tables, and asserts `relrowsecurity = FALSE` and `relforcerowsecurity = FALSE` on every table:

```sql
WITH expected_tables(table_name) AS (
    VALUES
    ('institutions'),
    ('institution_data'),
    ('roles_permissions'),
    ('campuses'),
    ('buildings'),
    ('departments'),
    ('academic_programs'),
    ('semesters'),
    ('batches'),
    ('users'),
    ('students'),
    ('instructors'),
    ('instructor_availability'),
    ('instructor_preferences'),
    ('student_preferences'),
    ('classrooms'),
    ('laboratories'),
    ('room_equipment_capacities'),
    ('courses'),
    ('course_enrollments'),
    ('course_sessions'),
    ('scheduling_constraints'),
    ('timetable_versions'),
    ('optimization_runs'),
    ('optimization_scores'),
    ('timetable_validation_reports'),
    ('timetable_entries'),
    ('disruptions'),
    ('rescheduling_proposals'),
    ('rescheduling_history'),
    ('br_assignments'),
    ('polls'),
    ('poll_options'),
    ('poll_votes'),
    ('optimization_poll_traceability'),
    ('feedback'),
    ('timetable_feedback'),
    ('schedule_proposals'),
    ('import_history'),
    ('audit_logs'),
    ('notifications')
),
actual_tables AS (
    SELECT
        c.relname AS table_name,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS force_rls_enabled
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
)
SELECT
    COALESCE(e.table_name, a.table_name) AS table_name,
    CASE
        WHEN a.table_name IS NULL THEN 'MISSING_TABLE'
        WHEN e.table_name IS NULL THEN 'UNEXPECTED_TABLE'
        WHEN a.rls_enabled OR a.force_rls_enabled THEN 'RLS_UNEXPECTEDLY_ENABLED'
        ELSE 'OK_RLS_DISABLED'
    END AS status,
    a.rls_enabled,
    a.force_rls_enabled
FROM expected_tables e
FULL OUTER JOIN actual_tables a ON e.table_name = a.table_name
WHERE a.table_name IS NULL
   OR e.table_name IS NULL
   OR a.rls_enabled IS TRUE
   OR a.force_rls_enabled IS TRUE
ORDER BY table_name;
```

*Expected result:* **`0` rows returned** (every row was `OK_RLS_DISABLED` with no missing or unexpected tables). Also confirm `0` active policies:

```sql
SELECT schemaname, tablename, policyname
FROM pg_policies
WHERE schemaname = 'public';
```

*Expected result:* **`0` rows returned**.

---

### 5.3 Exact Compatibility Views Check (2 Views)

```sql
WITH expected_views(view_name) AS (
    VALUES ('universities'), ('user_profiles')
),
actual_views AS (
    SELECT table_name AS view_name
    FROM information_schema.views
    WHERE table_schema = 'public'
)
SELECT
    COALESCE(e.view_name, a.view_name) AS view_name,
    CASE
        WHEN a.view_name IS NULL THEN 'MISSING_VIEW'
        WHEN e.view_name IS NULL THEN 'UNEXPECTED_VIEW'
        ELSE 'OK'
    END AS status
FROM expected_views e
FULL OUTER JOIN actual_views a USING (view_name)
ORDER BY view_name;
```

*Expected result:* `2` rows, both `status = 'OK'`.

---

### 5.4 Exact Functions Check (5 Functions)

```sql
WITH expected_functions(function_name) AS (
    VALUES
    ('update_updated_at_column'),
    ('current_user_university_id'),
    ('current_user_role'),
    ('sync_room_equipment_room_id'),
    ('sync_timetable_entry_room_id')
),
actual_functions AS (
    SELECT p.proname AS function_name, pg_get_function_result(p.oid) AS return_type
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
)
SELECT
    COALESCE(e.function_name, a.function_name) AS function_name,
    a.return_type,
    CASE
        WHEN a.function_name IS NULL THEN 'MISSING_FUNCTION'
        WHEN e.function_name IS NULL THEN 'EXTRA_FUNCTION_IN_PUBLIC'
        ELSE 'OK'
    END AS status
FROM expected_functions e
FULL OUTER JOIN actual_functions a USING (function_name)
ORDER BY function_name;
```

*Expected result:* All `5` expected functions show `status = 'OK'` (`trigger` for the three trigger functions and `text` for the two JWT helper functions).

---

### 5.5 Exact Triggers, Target Tables & Trigger Functions Check (24 Triggers)

```sql
WITH expected_triggers(trigger_name, table_name, function_name) AS (
    VALUES
    ('trg_institutions_updated_at', 'institutions', 'update_updated_at_column'),
    ('trg_institution_data_updated_at', 'institution_data', 'update_updated_at_column'),
    ('trg_departments_updated_at', 'departments', 'update_updated_at_column'),
    ('trg_academic_programs_updated_at', 'academic_programs', 'update_updated_at_column'),
    ('trg_semesters_updated_at', 'semesters', 'update_updated_at_column'),
    ('trg_batches_updated_at', 'batches', 'update_updated_at_column'),
    ('trg_users_updated_at', 'users', 'update_updated_at_column'),
    ('trg_students_updated_at', 'students', 'update_updated_at_column'),
    ('trg_instructors_updated_at', 'instructors', 'update_updated_at_column'),
    ('trg_instructor_prefs_updated_at', 'instructor_preferences', 'update_updated_at_column'),
    ('trg_student_prefs_updated_at', 'student_preferences', 'update_updated_at_column'),
    ('trg_classrooms_updated_at', 'classrooms', 'update_updated_at_column'),
    ('trg_laboratories_updated_at', 'laboratories', 'update_updated_at_column'),
    ('trg_courses_updated_at', 'courses', 'update_updated_at_column'),
    ('trg_course_sessions_updated_at', 'course_sessions', 'update_updated_at_column'),
    ('trg_scheduling_constraints_updated_at', 'scheduling_constraints', 'update_updated_at_column'),
    ('trg_timetable_versions_updated_at', 'timetable_versions', 'update_updated_at_column'),
    ('trg_timetable_validation_reports_updated_at', 'timetable_validation_reports', 'update_updated_at_column'),
    ('trg_disruptions_updated_at', 'disruptions', 'update_updated_at_column'),
    ('trg_resched_proposals_updated_at', 'rescheduling_proposals', 'update_updated_at_column'),
    ('trg_polls_updated_at', 'polls', 'update_updated_at_column'),
    ('trg_schedule_proposals_updated_at', 'schedule_proposals', 'update_updated_at_column'),
    ('trg_room_equipment_sync_room_id', 'room_equipment_capacities', 'sync_room_equipment_room_id'),
    ('trg_timetable_entries_sync_room_id', 'timetable_entries', 'sync_timetable_entry_room_id')
),
actual_triggers AS (
    SELECT
        t.tgname AS trigger_name,
        c.relname AS table_name,
        p.proname AS function_name,
        t.tgenabled
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE n.nspname = 'public'
      AND NOT t.tgisinternal
)
SELECT
    COALESCE(e.trigger_name, a.trigger_name) AS trigger_name,
    COALESCE(e.table_name, a.table_name) AS table_name,
    COALESCE(e.function_name, a.function_name) AS function_name,
    CASE
        WHEN a.trigger_name IS NULL THEN 'MISSING_TRIGGER'
        WHEN e.trigger_name IS NULL THEN 'UNEXPECTED_TRIGGER'
        WHEN a.table_name <> e.table_name OR a.function_name <> e.function_name THEN 'MISMATCHED_TARGET_OR_FUNCTION'
        WHEN a.tgenabled = 'D' THEN 'TRIGGER_DISABLED'
        ELSE 'OK'
    END AS status
FROM expected_triggers e
FULL OUTER JOIN actual_triggers a ON e.trigger_name = a.trigger_name
WHERE a.trigger_name IS NULL
   OR e.trigger_name IS NULL
   OR a.table_name <> e.table_name
   OR a.function_name <> e.function_name
   OR a.tgenabled = 'D'
ORDER BY trigger_name;
```

*Expected result:* **`0` rows returned** (all `24` triggers active and bound to the exact table and function).

---

### 5.6 Exact Named Indexes & Index Validity Check (87 Explicit Indexes)

Verifies all `87` explicit `idx_*` indexes against exact `(index_name, table_name)` pairs AND verifies every index in `public` (including primary key and unique constraint indexes) has `indisvalid = TRUE` and `indisready = TRUE`:

```sql
WITH expected_indexes(index_name, table_name) AS (
    VALUES
    ('idx_campuses_institution', 'campuses'),
    ('idx_buildings_institution', 'buildings'),
    ('idx_buildings_campus', 'buildings'),
    ('idx_departments_institution', 'departments'),
    ('idx_programs_institution', 'academic_programs'),
    ('idx_programs_department', 'academic_programs'),
    ('idx_semesters_institution', 'semesters'),
    ('idx_semesters_inst_status', 'semesters'),
    ('idx_batches_institution_id', 'batches'),
    ('idx_batches_program', 'batches'),
    ('idx_batches_department', 'batches'),
    ('idx_batches_term', 'batches'),
    ('idx_users_email_lower', 'users'),
    ('idx_users_institution_role', 'users'),
    ('idx_users_batch_id', 'users'),
    ('idx_users_inst_reg_unique', 'users'),
    ('idx_students_institution_batch', 'students'),
    ('idx_instructors_institution', 'instructors'),
    ('idx_instructors_department', 'instructors'),
    ('idx_instructors_role_active', 'instructors'),
    ('idx_instructor_avail_lookup', 'instructor_availability'),
    ('idx_instructor_avail_inst', 'instructor_availability'),
    ('idx_instructor_prefs_inst', 'instructor_preferences'),
    ('idx_student_prefs_batch', 'student_preferences'),
    ('idx_classrooms_institution', 'classrooms'),
    ('idx_classrooms_building', 'classrooms'),
    ('idx_laboratories_institution', 'laboratories'),
    ('idx_laboratories_department', 'laboratories'),
    ('idx_laboratories_building', 'laboratories'),
    ('idx_room_equip_room', 'room_equipment_capacities'),
    ('idx_room_equip_classroom', 'room_equipment_capacities'),
    ('idx_room_equip_laboratory', 'room_equipment_capacities'),
    ('idx_courses_institution', 'courses'),
    ('idx_courses_department', 'courses'),
    ('idx_courses_semester', 'courses'),
    ('idx_courses_assigned_staff', 'courses'),
    ('idx_course_enrollments_whole_batch_unique', 'course_enrollments'),
    ('idx_enrollments_batch_course', 'course_enrollments'),
    ('idx_course_sessions_institution', 'course_sessions'),
    ('idx_course_sessions_scope', 'course_sessions'),
    ('idx_course_sessions_staff', 'course_sessions'),
    ('idx_course_sessions_assigned_lab', 'course_sessions'),
    ('idx_constraints_institution', 'scheduling_constraints'),
    ('idx_timetable_versions_inst_status', 'timetable_versions'),
    ('idx_timetable_versions_inst_created', 'timetable_versions'),
    ('idx_optimization_runs_institution', 'optimization_runs'),
    ('idx_optimization_runs_version', 'optimization_runs'),
    ('idx_opt_scores_run', 'optimization_scores'),
    ('idx_opt_scores_inst', 'optimization_scores'),
    ('idx_timetable_validation_reports_inst', 'timetable_validation_reports'),
    ('idx_timetable_validation_reports_version', 'timetable_validation_reports'),
    ('idx_timetable_entries_version', 'timetable_entries'),
    ('idx_timetable_entries_session_meeting', 'timetable_entries'),
    ('idx_timetable_entries_inst_batch', 'timetable_entries'),
    ('idx_timetable_entries_inst_instructor', 'timetable_entries'),
    ('idx_timetable_entries_lab_eng', 'timetable_entries'),
    ('idx_timetable_entries_classroom', 'timetable_entries'),
    ('idx_timetable_entries_laboratory', 'timetable_entries'),
    ('idx_timetable_entries_department', 'timetable_entries'),
    ('idx_timetable_entries_course_code', 'timetable_entries'),
    ('idx_disruptions_institution', 'disruptions'),
    ('idx_resched_proposals_institution', 'rescheduling_proposals'),
    ('idx_resched_history_institution', 'rescheduling_history'),
    ('idx_resched_history_proposal', 'rescheduling_history'),
    ('idx_br_assignments_batch_active', 'br_assignments'),
    ('idx_br_assignments_user_active', 'br_assignments'),
    ('idx_br_assignments_active_slot_unique', 'br_assignments'),
    ('idx_polls_institution_status', 'polls'),
    ('idx_polls_batch_id', 'polls'),
    ('idx_polls_optimizer_ready', 'polls'),
    ('idx_poll_options_poll_id', 'poll_options'),
    ('idx_poll_votes_poll_option', 'poll_votes'),
    ('idx_poll_votes_student', 'poll_votes'),
    ('idx_poll_votes_batch', 'poll_votes'),
    ('idx_opt_poll_trace_inst', 'optimization_poll_traceability'),
    ('idx_opt_poll_trace_run', 'optimization_poll_traceability'),
    ('idx_opt_poll_trace_version', 'optimization_poll_traceability'),
    ('idx_feedback_institution', 'feedback'),
    ('idx_feedback_inst_category', 'feedback'),
    ('idx_tt_feedback_inst', 'timetable_feedback'),
    ('idx_schedule_proposals_institution', 'schedule_proposals'),
    ('idx_import_history_institution_created', 'import_history'),
    ('idx_import_history_inst_category', 'import_history'),
    ('idx_audit_logs_institution_created', 'audit_logs'),
    ('idx_audit_logs_entity', 'audit_logs'),
    ('idx_notifications_recipient', 'notifications'),
    ('idx_notifications_role', 'notifications')
),
actual_indexes AS (
    SELECT
        ic.relname AS index_name,
        tc.relname AS table_name,
        ix.indisvalid,
        ix.indisready
    FROM pg_index ix
    JOIN pg_class ic ON ic.oid = ix.indexrelid
    JOIN pg_class tc ON tc.oid = ix.indrelid
    JOIN pg_namespace n ON n.oid = tc.relnamespace
    WHERE n.nspname = 'public'
)
SELECT
    COALESCE(e.index_name, a.index_name) AS index_name,
    COALESCE(e.table_name, a.table_name) AS table_name,
    CASE
        WHEN a.index_name IS NULL THEN 'MISSING_INDEX'
        WHEN e.index_name IS NULL AND a.index_name LIKE 'idx_%' THEN 'UNEXPECTED_CUSTOM_INDEX'
        WHEN e.table_name IS NOT NULL AND a.table_name <> e.table_name THEN 'WRONG_TABLE'
        WHEN NOT a.indisvalid OR NOT a.indisready THEN 'INVALID_INDEX'
        ELSE 'OK'
    END AS status
FROM expected_indexes e
FULL OUTER JOIN actual_indexes a ON e.index_name = a.index_name
WHERE a.index_name IS NULL
   OR (e.index_name IS NULL AND a.index_name LIKE 'idx_%')
   OR (e.table_name IS NOT NULL AND a.table_name <> e.table_name)
   OR NOT a.indisvalid
   OR NOT a.indisready
ORDER BY index_name;
```

*Expected result:* **`0` rows returned** (all `87` explicit indexes exist on their exact target tables and every index in `public` is valid and ready).

---

### 5.7 Primary Keys, UNIQUE Constraints & Foreign Key Integrity (116 FKs)

Verify all `41` tables have a Primary Key, all `24` table-level `UNIQUE` constraints + `3` partial unique indexes exist, and all `116` Foreign Keys match expected source-to-target mappings with zero invalid/unvalidated references:

```sql
-- A. Verify every one of the 41 tables has a PRIMARY KEY (expected: 0 rows)
SELECT t.tablename AS table_missing_pk
FROM pg_tables t
LEFT JOIN information_schema.table_constraints tc
  ON tc.table_schema = t.schemaname
 AND tc.table_name = t.tablename
 AND tc.constraint_type = 'PRIMARY KEY'
WHERE t.schemaname = 'public'
  AND tc.constraint_name IS NULL;

-- B. Verify exact count of UNIQUE constraints (24) and partial UNIQUE indexes (3)
SELECT
    (SELECT COUNT(*) FROM information_schema.table_constraints
     WHERE table_schema = 'public' AND constraint_type = 'UNIQUE') AS table_unique_constraints_expected_24,
    (SELECT COUNT(*) FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname IN (
           'idx_users_inst_reg_unique',
           'idx_course_enrollments_whole_batch_unique',
           'idx_br_assignments_active_slot_unique'
       )) AS partial_unique_indexes_expected_3;

-- C. Verify all 116 Foreign Keys are valid and match expected source_table -> target_table counts
WITH expected_fk_counts(source_table, expected_fks) AS (
    VALUES
    ('institution_data', 1), ('campuses', 1), ('buildings', 2), ('departments', 1),
    ('academic_programs', 2), ('semesters', 1), ('batches', 4), ('users', 2),
    ('students', 3), ('instructors', 3), ('instructor_availability', 2),
    ('instructor_preferences', 2), ('student_preferences', 3), ('classrooms', 2),
    ('laboratories', 4), ('room_equipment_capacities', 3), ('courses', 7),
    ('course_enrollments', 4), ('course_sessions', 8), ('scheduling_constraints', 1),
    ('timetable_versions', 4), ('optimization_runs', 3), ('optimization_scores', 2),
    ('timetable_validation_reports', 3), ('timetable_entries', 9), ('disruptions', 2),
    ('rescheduling_proposals', 4), ('rescheduling_history', 3), ('br_assignments', 2),
    ('polls', 4), ('poll_options', 1), ('poll_votes', 4),
    ('optimization_poll_traceability', 5), ('feedback', 2), ('timetable_feedback', 4),
    ('schedule_proposals', 2), ('import_history', 2), ('audit_logs', 2), ('notifications', 2)
),
actual_fk_counts AS (
    SELECT
        src.relname AS source_table,
        COUNT(*) FILTER (WHERE con.convalidated) AS valid_fks,
        COUNT(*) FILTER (WHERE NOT con.convalidated) AS invalid_fks
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = src.relnamespace
    WHERE n.nspname = 'public'
      AND con.contype = 'f'
    GROUP BY src.relname
)
SELECT
    COALESCE(e.source_table, a.source_table) AS source_table,
    COALESCE(e.expected_fks, 0) AS expected_fks,
    COALESCE(a.valid_fks, 0) AS actual_valid_fks,
    COALESCE(a.invalid_fks, 0) AS invalid_fks
FROM expected_fk_counts e
FULL OUTER JOIN actual_fk_counts a USING (source_table)
WHERE COALESCE(e.expected_fks, 0) <> COALESCE(a.valid_fks, 0)
   OR COALESCE(a.invalid_fks, 0) > 0
ORDER BY source_table;
```

*Expected result:* Query A returns `0` rows; Query B returns `(24, 3)`; Query C returns `0` rows (all `116` FKs validated).

---

### 5.8 Seed Roles, Clean-State Verification & Dangling Object Check

```sql
-- 1. Confirm 7 canonical roles exist in roles_permissions (no legacy 'instructor' role)
SELECT role_code, display_name
FROM public.roles_permissions
ORDER BY role_code;

-- 2. Confirm clean empty tenant state (all must be 0)
SELECT
    (SELECT COUNT(*) FROM public.institutions) AS institutions_count,
    (SELECT COUNT(*) FROM public.users) AS users_count,
    (SELECT COUNT(*) FROM public.batches) AS batches_count,
    (SELECT COUNT(*) FROM public.courses) AS courses_count,
    (SELECT COUNT(*) FROM public.timetable_versions) AS timetable_versions_count;

-- 3. Confirm zero invalid/dangling views or constraints
SELECT conname, conrelid::regclass
FROM pg_constraint c
JOIN pg_namespace n ON n.oid = c.connamespace
WHERE n.nspname = 'public' AND NOT c.convalidated;
```

---

## 6. Obtain Supabase Project URL & API Keys

Once verification passes:

1. In Supabase Dashboard, navigate to **Project Settings → API** (or **Data API** / **API Keys**).
2. Copy the following values into your **backend-only** `.env` configuration:
   - **Project URL** (`https://<project-ref>.supabase.co`) → `SUPABASE_URL`
   - **Anon / Publishable Key** (`eyJ...` or `sb_publishable_...`) → `SUPABASE_ANON_KEY`
   - **Service Role / Secret Key** (`eyJ...` or `sb_secret_...`) → `SUPABASE_SERVICE_ROLE_KEY`
3. *(Optional, only if using direct Postgres tooling)* Copy **Project Settings → Database → Connection string (URI)** → `SUPABASE_DB_URL`.
   - **Important Note on `SUPABASE_DB_URL`:** See Section 7 below — `backend/db_migrate.ts` currently targets legacy `/supabase/schema.sql` whenever `SUPABASE_DB_URL` is configured. For normal runtime operation, SmartGrid AI FastAPI uses HTTPS PostgREST (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`) and does **not** require `SUPABASE_DB_URL` once `/FINAL_SUPABASE_SCHEMA.sql` is deployed.

---

## 7. Configure Backend Environment Variables & Security Boundaries

SmartGrid AI runs a **Vite + React frontend** proxied through an **Express gateway** (`server.ts` on port `3000`) to a **Python FastAPI backend** (`backend/main.py` on port `8001`). All Supabase queries execute server-side in Python (`backend/app/database/supabase.py`).

### Backend `.env` Configuration (Server-Side Only)

```dotenv
# Required Supabase PostgREST Credentials (Backend Only)
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_OR_SECRET_KEY

# Required Auth Secret (Replace with a unique 32+ character random string)
SMARTGRID_AUTH_SECRET=REPLACE_WITH_LONG_RANDOM_SECRET
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=10080

# Server Runtime
APP_ENV=production
APP_NAME=SmartGrid AI Multi-University API
PYTHON_BACKEND_HOST=127.0.0.1
PYTHON_BACKEND_PORT=8001
```

> **Startup Migration Note (`SUPABASE_DB_URL`):** On server start, `server.ts` calls `runDatabaseMigrations()` (`backend/db_migrate.ts`). If `SUPABASE_DB_URL` (or `DATABASE_URL`) is left **unset**, `db_migrate.ts` safely verifies connectivity via Supabase HTTPS REST API without running `/supabase/schema.sql`. Keep `SUPABASE_DB_URL` unset in runtime `.env` after deploying `/FINAL_SUPABASE_SCHEMA.sql` unless `backend/db_migrate.ts` is updated to point to `/FINAL_SUPABASE_SCHEMA.sql`.

### Credentials That Must NEVER Be Placed in Frontend `VITE_*` Variables

Because Vite inlines `VITE_*` variables into public browser JavaScript bundles:

- **NEVER set in `VITE_*`:**
  - `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SERVICE_KEY` / `SERVICE_ROLE_KEY` (grants unrestricted admin bypass across every table)
  - `SUPABASE_DB_URL` / `DATABASE_URL` (contains direct PostgreSQL admin password)
  - `SMARTGRID_AUTH_SECRET` (allows forging authentication session tokens)
  - `GEMINI_API_KEY` (server-side AI credential)
- **Also keep `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` unset:** The frontend (`frontend/src`) does **not** connect to Supabase directly — all requests go through `/api/*` to FastAPI. Because RLS is intentionally disabled across all `41` tables, never expose Supabase URLs or anon keys in client `VITE_*` bundles.

---

## 8. Post-Configuration Application Connectivity Verification

After setting backend `.env` values and starting SmartGrid AI (`server.ts` + FastAPI), confirm connectivity via the diagnostic endpoints:

1. `GET /api/health` → expect `"status": "ok"`, `"supabaseConfigured": true`, `"usingServiceRoleKey": true`.
2. `GET /api/database/status` → expect `"status": "connected"`, `"serviceRoleConnected": true`, `"supabaseUrlValid": true`, `"supabaseServiceRoleKeyValid": true`, `"rlsWriteCheck.writable": true`.
3. `GET /api/database/schema-info` → expect `"configured": true`, `"allTablesReachable": true`.
4. `GET /api/database/migration-status` → expect `"succeeded": true`.
