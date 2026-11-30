# SmartGrid AI — Final Database Schema Documentation (`main` Branch)

**Authoritative Schema File:** [`FINAL_SUPABASE_SCHEMA.sql`](./FINAL_SUPABASE_SCHEMA.sql)  
**Target Engine:** Supabase PostgreSQL (PostgREST via `SUPABASE_SERVICE_ROLE_KEY`)  
**Row Level Security (RLS):** Intentionally **DISABLED** across all 40 tables (tenant isolation and RBAC are enforced by the FastAPI backend).

---

## 1. Architecture Overview

| Metric | Count |
|---|---|
| Relational Tables | 40 |
| Views | 2 (`universities`, `user_profiles`) |
| Functions | 3 (`update_updated_at_column`, `current_user_university_id`, `current_user_role`) |
| Triggers | 13 (`trg_*_updated_at`) |
| Indexes | 56 (including `idx_one_published_timetable_per_inst`) |
| Foreign Keys | 106 |

---

## 2. Entity Groups & Tables

### A. Multi-University Tenant Root & Legacy Snapshot (2 Tables, 1 View)
- `institutions` (+ `universities` view): Root tenant record storing university metadata, campus defaults, working days, period/break/lab timing, Friday scheduling policy, and BR voting integration settings (`use_voting_preferences`, `voting_preference_influence`, `low_participation_threshold`).
- `institution_data`: Optional JSONB snapshot cache keyed by `institution_id`.

### B. RBAC & Roles (1 Table)
- `roles_permissions`: Seeded reference table for `super_admin`, `university_admin`, `admin`, `timetable_manager`, `br`, `instructor`, `faculty`, and `student`.

### C. Physical Hierarchy (2 Tables)
- `campuses`: Campus records per institution (`UNIQUE (institution_id, code)`).
- `buildings`: Building records linked to `campuses(id)` (`ON DELETE SET NULL`).

### D. Academic Hierarchy (4 Tables)
- `departments`: Institutional departments with `school`, `color_hex`, and `sub_departments` JSONB.
- `academic_programs`: Degree programs linked to `departments(id)` (`BS`, `BE`, `MS`, `PhD`, `Diploma`, `Associate`, `Undergraduate`, `Graduate`, `Postgraduate`).
- `semesters`: Academic terms/semesters with `academic_year`, `status` (`draft`, `active`, `archived`), `weeks_count`, and `department_ids`.
- `batches`: Student cohorts linked to `academic_programs(id)` and `semesters(id)`, storing `batch_code`, `section`, `sections_list`, `home_room`, `student_count`, and `shared_course_ids`.

### E. Identity, Faculty & Preferences (6 Tables, 1 View)
- `users` (+ `user_profiles` view): Authenticated accounts across all roles (`super_admin`, `university_admin`, `admin`, `timetable_manager`, `br`, `instructor`, `faculty`, `student`).
- `students`: Student enrollment metadata linked 1:1 to `users(id)` and `batches(id)`.
- `instructors`: Academic staff with explicit `staff_role` (`faculty` or `lab_engineer`), `max_weekly_hours`, `max_daily_classes`, `specializations`, and `qualified_course_ids`.
- `instructor_availability`: Per-day/time availability slots for instructors.
- `instructor_preferences`: Soft scheduling preferences per instructor.
- `student_preferences`: Soft scheduling preferences and `ui_preferences` JSONB per student/batch.

### F. Rooms & Equipment (3 Tables)
- `classrooms`: Lecture/seminar/auditorium/studio rooms linked to `buildings(id)`.
- `laboratories`: Lab rooms linked to `buildings(id)`, `departments(id)`, and `assigned_lab_engineer_id` (`instructors(id)`).
- `room_equipment_capacities`: Normalized equipment rows linked to `room_id` and `room_kind` (`classroom` | `laboratory`).

### G. Curriculum & Scheduling Sections (4 Tables)
- `courses`: Courses with split `lecture_credit_hours` / `lab_credit_hours`, `course_type` (`lecture`, `lab`, `lecture_lab`), `assigned_instructor_id`, `assigned_lab_engineer_id`, `assigned_batch_id`, `lab_session_mode`, `is_elective`, and `required_room_type`.
- `course_enrollments`: Student/batch enrollments per course.
- `course_sessions`: Schedulable sections linked to `courses(id)`, `batches(id)`, `semesters(id)`, `instructor_id`, `lab_engineer_id`, and `parent_section_id` (self-FK for A-Lab / B-Lab parent relationships), plus manual slot assignment/lock fields.
- `scheduling_constraints`: Hard and soft constraints per institution.

### H. Timetables & Optimization Engine (4 Tables)
- `timetable_versions`: Versioned schedules (`draft`, `under_review`, `approved`, `published`, `archived`) with fitness/fairness metrics and a partial unique index `idx_one_published_timetable_per_inst` ensuring at most one `published` version per university.
- `timetable_entries`: Normalized scheduled meetings linked to `timetable_versions(id)` and `course_sessions(id)`, including `meeting_index`, `meeting_code`, `instructor_id`, `lab_engineer_id`, `room_id`, `room_kind`, `classroom_id`, `laboratory_id`, `slot_source`, and `is_locked`.
- `optimization_runs`: Hybrid DSatur/GA/SA/Tabu run records (`running`, `completed`, `needs_review`, `failed`) with `parameters` and `assignments_snapshot`.
- `optimization_scores`: Detailed evaluation metrics and `batch_satisfaction_breakdown`.

### I. Governance Voting & Traceability (5 Tables)
- `br_assignments`, `polls`, `poll_options`, `poll_votes`, `optimization_poll_traceability`.

### J. Adaptive Rescheduling (3 Tables)
- `disruptions`, `rescheduling_proposals`, `rescheduling_history`.

### K. Feedback, Proposals, Imports, Audit & Notifications (6 Tables)
- `feedback`, `timetable_feedback`, `schedule_proposals`, `import_history`, `audit_logs`, `notifications`.
