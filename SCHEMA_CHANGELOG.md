# SmartGrid AI — Schema Changelog (`main` Branch)

This changelog documents how [`FINAL_SUPABASE_SCHEMA.sql`](./FINAL_SUPABASE_SCHEMA.sql) consolidates [`supabase/schema.sql`](./supabase/schema.sql) and all migrations in `supabase/migrations/` on the `main` branch.

---

## Consolidated Changes in `FINAL_SUPABASE_SCHEMA.sql`

1. **Multi-University Isolation (Removed Legacy Defaults):**
   - Removed hardcoded `DEFAULT 'inst-western-poly'` and `'Western Polytechnic'` defaults from `batches`, `users`, and `polls`.
   - Enforced `institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE` across all tenant tables.

2. **Ordered Physical & Academic Foreign Keys:**
   - Moved `campuses` and `buildings` creation ahead of `classrooms` and `laboratories`, enabling true `building_id REFERENCES public.buildings(id) ON DELETE SET NULL` foreign keys.
   - Added `batches.term_id` and `course_sessions.term_id` foreign keys referencing `public.semesters(id) ON DELETE SET NULL`.

3. **A-Lab / B-Lab Parent Section Relationship:**
   - Added `course_sessions.parent_section_id TEXT REFERENCES public.course_sessions(id) ON DELETE SET NULL` and `idx_course_sessions_parent` to model A-Lab / B-Lab child sections cleanly alongside lecture sections.

4. **Staff Role & Dual Instructor/Lab Engineer Integrity:**
   - Included `instructors.staff_role` (`'faculty'` | `'lab_engineer'`) and `qualified_course_ids`.
   - Enforced `instructor_id` and `lab_engineer_id` foreign keys (`REFERENCES public.instructors(id) ON DELETE SET NULL`) on `courses`, `laboratories`, `course_sessions`, and `timetable_entries`.

5. **Canonical Course-Session & Room References in `timetable_entries`:**
   - Enforced `course_session_id REFERENCES public.course_sessions(id) ON DELETE CASCADE`.
   - Added `meeting_index`, `meeting_code`, `room_kind` (`'classroom'` | `'laboratory'`), `classroom_id`, `laboratory_id`, `batch_id` FK, and `department_id` FK.
   - Added `idx_timetable_entries_session_meeting` for fast lookup by `(timetable_version_id, course_session_id, meeting_index)`.

6. **Single-Published Timetable Separation:**
   - Added partial unique index `idx_one_published_timetable_per_inst ON public.timetable_versions(institution_id) WHERE status = 'published'` to prevent two published timetables for the same university simultaneously.

7. **Consolidated Persistence & Governance Tables:**
   - Merged all additive columns and 7 tables from `20261120000001_complete_persistence_sync.sql` (`campuses`, `buildings`, `optimization_poll_traceability`, `timetable_feedback`, `import_history`, `audit_logs`, `schedule_proposals`) into a single ordered DDL script.

8. **RLS Disabled Consistently:**
   - Removed all `ENABLE ROW LEVEL SECURITY` statements and active RLS policy blocks so backend `SUPABASE_SERVICE_ROLE_KEY` enforcement operates without conflict.
