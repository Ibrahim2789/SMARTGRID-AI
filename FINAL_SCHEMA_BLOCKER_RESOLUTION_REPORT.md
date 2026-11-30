# SmartGrid AI — Final Schema Blocker Resolution Report (`main` Branch)

This report documents the schema blockers identified on the `main` branch and how [`FINAL_SUPABASE_SCHEMA.sql`](./FINAL_SUPABASE_SCHEMA.sql) resolves each one.

| # | Blocker on `main` | Resolution in `FINAL_SUPABASE_SCHEMA.sql` |
|---|---|---|
| 1 | **Split schema across `schema.sql` + 5 migrations**, with `20261117000002` and `20261119000001` enabling RLS while `20261120000001` expected RLS disabled. | Unified all 40 tables into one idempotent DDL file with **0** `ENABLE ROW LEVEL SECURITY` statements. |
| 2 | **Missing `building_id` FKs on `classrooms` & `laboratories`** because `buildings` was created in a later migration. | Created `campuses` and `buildings` before `classrooms` and `laboratories` with `building_id REFERENCES public.buildings(id) ON DELETE SET NULL`. |
| 3 | **Missing `term_id` FK on `batches` and `course_sessions`**. | Added `REFERENCES public.semesters(id) ON DELETE SET NULL` on both `batches.term_id` and `course_sessions.term_id`. |
| 4 | **No explicit A-Lab / B-Lab parent section link** on `course_sessions`. | Added `parent_section_id TEXT REFERENCES public.course_sessions(id) ON DELETE SET NULL` and `idx_course_sessions_parent`. |
| 5 | **Unconstrained `timetable_entries` references** (`course_session_id`, `instructor_id`, `lab_engineer_id`, `batch_id`, `department_id`, room references, and missing `meeting_index` / `meeting_code`). | Enforced `course_session_id` FK, added `meeting_index` and `meeting_code`, added `instructor_id` / `lab_engineer_id` / `batch_id` / `department_id` FKs, and added `room_kind`, `classroom_id`, and `laboratory_id` FKs. |
| 6 | **Hardcoded legacy institution defaults** (`inst-western-poly`) in `batches`, `users`, and `polls`. | Removed hardcoded legacy defaults; `institution_id` is `NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE`. |
| 7 | **No DB-level guard against multiple `published` timetables per university.** | Added partial unique index `idx_one_published_timetable_per_inst ON public.timetable_versions(institution_id) WHERE status = 'published'`. |
| 8 | **Startup auto-migration risk** (`backend/db_migrate.ts` running `20261120000001` whenever `SUPABASE_DB_URL` was set). | Already mitigated on `main`: `RUN_STARTUP_MIGRATIONS` defaults to `false` (opt-in only). |
