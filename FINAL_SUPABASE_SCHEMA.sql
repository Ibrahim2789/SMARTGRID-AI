-- ============================================================================
-- SMARTGRID AI — AUTHORITATIVE FINAL SUPABASE POSTGRESQL SCHEMA
-- File: FINAL_SUPABASE_SCHEMA.sql
-- Target Engine: PostgreSQL 15+ (Supabase Managed PostgreSQL / PostgREST)
-- ============================================================================
-- Authoritative clean-state schema covering the entire SmartGrid AI platform:
--   1. Multi-University Tenancy, Scheduling Policies & Academic Timing
--   2. Physical Campus Hierarchy (Campuses, Buildings, Classrooms, Laboratories,
--      Typed Room Equipment & Capacities)
--   3. Academic Structure (Departments, Programs, Semesters, Batches/Sections)
--   4. Authentication, RBAC Users, Students, Faculty & Lab Engineers,
--      Availability & Preferences
--   5. Courses, Enrollments, Course Sessions (Scheduling Sections) & Constraints
--   6. Timetable Versions, Hybrid AI Optimization Runs, Scores, Poll Preference
--      Traceability, Validation Reports & Timetable Entries
--   7. Adaptive Tabu Search Rescheduling (Disruptions, Proposals, History)
--   8. Student Governance Voting (BR Assignments, Polls, Options, Votes)
--   9. Community Feedback, Timetable Feedback, Schedule Proposals, CSV Import
--      History & Idempotency, Audit Logs & Notifications
--  10. Automatic updated_at Triggers, Performance Indexes & PostgREST Reload
--
-- DESIGN & SECURITY NOTES:
--   - All tables are ordered strictly by foreign-key dependency order so this
--     script executes cleanly from an empty database with zero forward-reference
--     errors.
--   - Row Level Security (RLS) is intentionally NOT enabled in this schema.
--     Authentication, RBAC, and institution_id tenant isolation are enforced on
--     the trusted backend API layer (service-role Supabase access). Deferred RLS
--     activation templates are preserved exclusively as comments at the bottom.
--   - No hardcoded sample tenant IDs (such as legacy test institutions) or
--     fabricated personal registrar names appear in column defaults.
-- ============================================================================

-- ============================================================================
-- 0. EXTENSIONS & HELPER FUNCTIONS
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.current_user_university_id()
RETURNS TEXT AS $$
BEGIN
    RETURN COALESCE(
        current_setting('request.jwt.claims', true)::jsonb -> 'user_metadata' ->> 'institution_id',
        current_setting('request.jwt.claims', true)::jsonb ->> 'institution_id'
    );
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT AS $$
BEGIN
    RETURN COALESCE(
        current_setting('request.jwt.claims', true)::jsonb -> 'user_metadata' ->> 'role',
        current_setting('request.jwt.claims', true)::jsonb ->> 'role',
        'student'
    );
EXCEPTION WHEN OTHERS THEN
    RETURN 'student';
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION public.sync_room_equipment_room_id()
RETURNS TRIGGER AS $$
BEGIN
    NEW.room_id := COALESCE(NEW.classroom_id, NEW.laboratory_id);
    IF NEW.classroom_id IS NOT NULL THEN
        NEW.room_kind := 'classroom';
    ELSIF NEW.laboratory_id IS NOT NULL THEN
        NEW.room_kind := 'laboratory';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.sync_timetable_entry_room_id()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.classroom_id IS NOT NULL OR NEW.laboratory_id IS NOT NULL THEN
        NEW.room_id := COALESCE(NEW.classroom_id, NEW.laboratory_id);
    ELSE
        NEW.room_id := NULL;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. INSTITUTIONS (UNIVERSITIES) & SNAPSHOT ARCHIVE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.institutions (
    id TEXT PRIMARY KEY DEFAULT ('inst-' || gen_random_uuid()::text),
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    logo_url TEXT,
    campus_code TEXT DEFAULT 'MAIN',
    campus_name TEXT NOT NULL DEFAULT 'Main Campus',
    accreditation TEXT NOT NULL DEFAULT 'Accredited University',
    registrar_name TEXT DEFAULT 'University Registrar',
    registrar_email TEXT DEFAULT 'registrar@university.edu',
    academic_year TEXT NOT NULL DEFAULT '2026–2027',
    current_term TEXT NOT NULL DEFAULT 'Fall Semester 2026',
    working_days TEXT NOT NULL DEFAULT 'Mon,Tue,Wed,Thu,Fri',
    day_start_time TEXT NOT NULL DEFAULT '09:00',
    day_end_time TEXT NOT NULL DEFAULT '17:00',
    period_length_minutes INTEGER NOT NULL DEFAULT 50 CHECK (period_length_minutes BETWEEN 30 AND 180),
    short_break_minutes INTEGER NOT NULL DEFAULT 10 CHECK (short_break_minutes BETWEEN 0 AND 60),
    short_break_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    include_break_after_last_slot BOOLEAN NOT NULL DEFAULT FALSE,
    midday_break_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    midday_break_mode TEXT NOT NULL DEFAULT 'fixed',
    midday_break_start TEXT NOT NULL DEFAULT '13:00',
    midday_break_duration INTEGER NOT NULL DEFAULT 60 CHECK (midday_break_duration BETWEEN 0 AND 180),
    lab_duration_minutes INTEGER NOT NULL DEFAULT 180 CHECK (lab_duration_minutes BETWEEN 60 AND 300),
    lab_split_allowed BOOLEAN NOT NULL DEFAULT FALSE,
    extended_lecture_split_allowed BOOLEAN NOT NULL DEFAULT FALSE,
    extended_lecture_session_durations JSONB NOT NULL DEFAULT '[180]'::jsonb,
    auto_conflict_sweep BOOLEAN NOT NULL DEFAULT TRUE,
    default_session_minutes INTEGER NOT NULL DEFAULT 50 CHECK (default_session_minutes BETWEEN 30 AND 180),
    timetable_management_policy TEXT NOT NULL DEFAULT 'whole_university'
        CHECK (timetable_management_policy IN ('whole_university', 'department_wise')),
    friday_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    friday_mode TEXT NOT NULL DEFAULT 'jummah_break',
    friday_start_time TEXT,
    friday_end_time TEXT,
    friday_break_start TEXT DEFAULT '13:00',
    friday_break_end TEXT DEFAULT '14:30',
    friday_closing_time TEXT DEFAULT '13:00',
    friday_compression_scope TEXT DEFAULT 'after_jummah',
    friday_period_length INTEGER DEFAULT 45 CHECK (friday_period_length IS NULL OR friday_period_length BETWEEN 25 AND 180),
    friday_short_break INTEGER DEFAULT 5 CHECK (friday_short_break IS NULL OR friday_short_break BETWEEN 0 AND 60),
    friday_allowed_batches JSONB NOT NULL DEFAULT '[]'::jsonb,
    friday_allowed_departments JSONB NOT NULL DEFAULT '[]'::jsonb,
    friday_afternoon_shift_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    friday_afternoon_start_time TEXT DEFAULT '14:30',
    custom_breaks JSONB NOT NULL DEFAULT '[]'::jsonb,
    active_term_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    use_voting_preferences BOOLEAN NOT NULL DEFAULT TRUE,
    voting_preference_influence NUMERIC(4,2) DEFAULT 0.65 CHECK (voting_preference_influence IS NULL OR voting_preference_influence BETWEEN 0.00 AND 1.00),
    low_participation_threshold NUMERIC(5,2) DEFAULT 25.0 CHECK (low_participation_threshold IS NULL OR low_participation_threshold BETWEEN 1.00 AND 100.00),
    timezone TEXT NOT NULL DEFAULT 'UTC',
    is_sample BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Legacy compatibility view preserved for SQL consumers referencing "universities"
CREATE OR REPLACE VIEW public.universities AS SELECT * FROM public.institutions;

CREATE TABLE IF NOT EXISTS public.institution_data (
    institution_id TEXT PRIMARY KEY REFERENCES public.institutions(id) ON DELETE CASCADE,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. ROLES & PERMISSIONS REFERENCE MATRIX
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.roles_permissions (
    role_code TEXT PRIMARY KEY CHECK (role_code IN (
        'super_admin', 'university_admin', 'admin', 'timetable_manager',
        'br', 'faculty', 'student'
    )),
    display_name TEXT NOT NULL,
    can_manage_universities BOOLEAN NOT NULL DEFAULT FALSE,
    can_manage_academic_structure BOOLEAN NOT NULL DEFAULT FALSE,
    can_generate_timetables BOOLEAN NOT NULL DEFAULT FALSE,
    can_publish_timetables BOOLEAN NOT NULL DEFAULT FALSE,
    can_approve_rescheduling BOOLEAN NOT NULL DEFAULT FALSE,
    can_submit_preferences BOOLEAN NOT NULL DEFAULT TRUE,
    can_participate_voting BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.roles_permissions (
    role_code, display_name, can_manage_universities, can_manage_academic_structure,
    can_generate_timetables, can_publish_timetables, can_approve_rescheduling,
    can_submit_preferences, can_participate_voting
) VALUES
    ('super_admin', 'Super Admin', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE),
    ('university_admin', 'University Admin', FALSE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE),
    ('admin', 'University Registrar / Admin', FALSE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE),
    ('timetable_manager', 'Timetable Manager', FALSE, TRUE, TRUE, FALSE, FALSE, TRUE, FALSE),
    ('br', 'Batch Representative', FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, TRUE),
    ('faculty', 'Faculty Member', FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, FALSE),
    ('student', 'Student', FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, TRUE)
ON CONFLICT (role_code) DO NOTHING;

-- ============================================================================
-- 3. PHYSICAL CAMPUS HIERARCHY (CAMPUSES & BUILDINGS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.campuses (
    id TEXT PRIMARY KEY DEFAULT ('camp-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    address TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_campuses_institution ON public.campuses(institution_id);

CREATE TABLE IF NOT EXISTS public.buildings (
    id TEXT PRIMARY KEY DEFAULT ('bld-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    campus_id TEXT REFERENCES public.campuses(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    floors INTEGER NOT NULL DEFAULT 1 CHECK (floors >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_buildings_institution ON public.buildings(institution_id);
CREATE INDEX IF NOT EXISTS idx_buildings_campus ON public.buildings(institution_id, campus_id);

-- ============================================================================
-- 4. DEPARTMENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.departments (
    id TEXT PRIMARY KEY DEFAULT ('dept-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    school TEXT,
    faculty_name TEXT,
    head_of_department TEXT,
    color_hex TEXT NOT NULL DEFAULT '#171717',
    sub_departments JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_departments_institution ON public.departments(institution_id);

-- ============================================================================
-- 5. ACADEMIC PROGRAMS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.academic_programs (
    id TEXT PRIMARY KEY DEFAULT ('prog-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    department_id TEXT REFERENCES public.departments(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    degree_level TEXT NOT NULL DEFAULT 'BS' CHECK (degree_level IN (
        'BS', 'BE', 'MS', 'PhD', 'Diploma', 'Associate', 'Undergraduate', 'Graduate', 'Postgraduate'
    )),
    duration_years INTEGER NOT NULL DEFAULT 4 CHECK (duration_years BETWEEN 1 AND 8),
    total_semesters INTEGER NOT NULL DEFAULT 8 CHECK (total_semesters BETWEEN 1 AND 16),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_programs_institution ON public.academic_programs(institution_id);
CREATE INDEX IF NOT EXISTS idx_programs_department ON public.academic_programs(institution_id, department_id);

-- ============================================================================
-- 6. SEMESTERS (ACADEMIC TERMS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.semesters (
    id TEXT PRIMARY KEY DEFAULT ('sem-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    academic_year TEXT NOT NULL DEFAULT '2026–2027',
    semester_number INTEGER NOT NULL DEFAULT 1 CHECK (semester_number BETWEEN 1 AND 16),
    weeks_count INTEGER NOT NULL DEFAULT 16 CHECK (weeks_count BETWEEN 1 AND 52),
    start_date DATE,
    end_date DATE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'archived')),
    department_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_semesters_institution ON public.semesters(institution_id);
CREATE INDEX IF NOT EXISTS idx_semesters_inst_status ON public.semesters(institution_id, status);

-- ============================================================================
-- 7. ACADEMIC BATCHES (PARENT COHORTS) & SECTION BATCHES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.academic_batches (
    id TEXT PRIMARY KEY DEFAULT ('ab-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    department_id TEXT REFERENCES public.departments(id) ON DELETE SET NULL,
    program_id TEXT NOT NULL REFERENCES public.academic_programs(id) ON DELETE CASCADE,
    term_id TEXT REFERENCES public.semesters(id) ON DELETE SET NULL,
    batch_code TEXT NOT NULL,
    name TEXT NOT NULL,
    year INTEGER NOT NULL DEFAULT 1 CHECK (year >= 1),
    semester INTEGER NOT NULL DEFAULT 1 CHECK (semester BETWEEN 1 AND 16),
    academic_year INTEGER DEFAULT 2026,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, program_id, batch_code)
);

CREATE INDEX IF NOT EXISTS idx_academic_batches_institution ON public.academic_batches(institution_id);
CREATE INDEX IF NOT EXISTS idx_academic_batches_program ON public.academic_batches(institution_id, program_id);
CREATE INDEX IF NOT EXISTS idx_academic_batches_department ON public.academic_batches(institution_id, department_id);
CREATE INDEX IF NOT EXISTS idx_academic_batches_term ON public.academic_batches(institution_id, term_id);

CREATE TABLE IF NOT EXISTS public.batches (
    id TEXT PRIMARY KEY DEFAULT ('batch-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    department_id TEXT REFERENCES public.departments(id) ON DELETE SET NULL,
    program_id TEXT REFERENCES public.academic_programs(id) ON DELETE SET NULL,
    academic_batch_id TEXT REFERENCES public.academic_batches(id) ON DELETE SET NULL,
    code TEXT NOT NULL,
    batch_code TEXT,
    name TEXT NOT NULL,
    department_code TEXT NOT NULL,
    term_id TEXT REFERENCES public.semesters(id) ON DELETE SET NULL,
    academic_year INTEGER DEFAULT 2026,
    year INTEGER NOT NULL DEFAULT 1 CHECK (year >= 1),
    semester INTEGER NOT NULL DEFAULT 1 CHECK (semester BETWEEN 1 AND 16),
    student_count INTEGER NOT NULL DEFAULT 60 CHECK (student_count > 0),
    section TEXT DEFAULT 'A',
    sections_list TEXT NOT NULL DEFAULT 'A',
    home_room TEXT,
    shared_course_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_batches_institution_id ON public.batches(institution_id);
CREATE INDEX IF NOT EXISTS idx_batches_program ON public.batches(institution_id, program_id);
CREATE INDEX IF NOT EXISTS idx_batches_academic_batch ON public.batches(institution_id, academic_batch_id);
CREATE INDEX IF NOT EXISTS idx_batches_department ON public.batches(institution_id, department_id);
CREATE INDEX IF NOT EXISTS idx_batches_term ON public.batches(institution_id, term_id);

-- ============================================================================
-- 8. USERS (AUTH, RBAC & INSTITUTIONAL PROFILES)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.users (
    id TEXT PRIMARY KEY DEFAULT ('user-' || gen_random_uuid()::text),
    auth_user_id UUID UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN (
        'super_admin', 'university_admin', 'admin', 'timetable_manager',
        'br', 'faculty', 'student'
    )),
    gender TEXT CHECK (gender IN ('male', 'female') OR gender IS NULL),
    batch_id TEXT REFERENCES public.batches(id) ON DELETE SET NULL,
    registration_number TEXT,
    section TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    must_reset_password BOOLEAN NOT NULL DEFAULT FALSE,
    credential_hint TEXT,
    institution TEXT NOT NULL DEFAULT '',
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Legacy compatibility view preserved for SQL consumers referencing "user_profiles"
CREATE OR REPLACE VIEW public.user_profiles AS SELECT * FROM public.users;

CREATE INDEX IF NOT EXISTS idx_users_email_lower ON public.users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_institution_role ON public.users (institution_id, role);
CREATE INDEX IF NOT EXISTS idx_users_batch_id ON public.users (batch_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_inst_reg_unique
    ON public.users (institution_id, LOWER(registration_number))
    WHERE registration_number IS NOT NULL AND registration_number <> '';

-- ============================================================================
-- 9. STUDENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.students (
    id TEXT PRIMARY KEY DEFAULT ('stu-' || gen_random_uuid()::text),
    user_id TEXT UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
    registration_number TEXT NOT NULL,
    section TEXT NOT NULL DEFAULT 'A',
    current_semester INTEGER NOT NULL DEFAULT 1 CHECK (current_semester BETWEEN 1 AND 16),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, registration_number)
);

CREATE INDEX IF NOT EXISTS idx_students_institution_batch ON public.students(institution_id, batch_id);

-- ============================================================================
-- 10. INSTRUCTORS (FACULTY & LAB ENGINEERS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.instructors (
    id TEXT PRIMARY KEY DEFAULT ('inst-fac-' || gen_random_uuid()::text),
    user_id TEXT UNIQUE REFERENCES public.users(id) ON DELETE SET NULL,
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    department_id TEXT REFERENCES public.departments(id) ON DELETE SET NULL,
    sub_department TEXT,
    name TEXT NOT NULL,
    email TEXT,
    designation TEXT NOT NULL DEFAULT 'Assistant Professor',
    staff_role TEXT NOT NULL DEFAULT 'faculty' CHECK (staff_role IN ('faculty', 'lab_engineer')),
    staff_code TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    max_weekly_hours INTEGER NOT NULL DEFAULT 30 CHECK (max_weekly_hours BETWEEN 1 AND 50),
    max_daily_classes INTEGER NOT NULL DEFAULT 4 CHECK (max_daily_classes BETWEEN 1 AND 10),
    specializations TEXT[] DEFAULT ARRAY[]::TEXT[],
    qualified_course_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instructors_institution ON public.instructors(institution_id);
CREATE INDEX IF NOT EXISTS idx_instructors_department ON public.instructors(institution_id, department_id);
CREATE INDEX IF NOT EXISTS idx_instructors_role_active ON public.instructors(institution_id, staff_role, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS uq_instructors_institution_email_not_empty
    ON public.instructors (institution_id, lower(email))
    WHERE email IS NOT NULL AND btrim(email) <> '';

-- ============================================================================
-- 11. INSTRUCTOR AVAILABILITY
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.instructor_availability (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    instructor_id TEXT NOT NULL REFERENCES public.instructors(id) ON DELETE CASCADE,
    day_of_week TEXT NOT NULL CHECK (day_of_week IN ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (instructor_id, day_of_week, start_time)
);

CREATE INDEX IF NOT EXISTS idx_instructor_avail_lookup ON public.instructor_availability(instructor_id, day_of_week);
CREATE INDEX IF NOT EXISTS idx_instructor_avail_inst ON public.instructor_availability(institution_id);

-- ============================================================================
-- 12. INSTRUCTOR PREFERENCES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.instructor_preferences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    instructor_id TEXT NOT NULL UNIQUE REFERENCES public.instructors(id) ON DELETE CASCADE,
    preferred_days TEXT[] DEFAULT ARRAY['Mon','Tue','Wed','Thu','Fri'],
    preferred_start_time TEXT DEFAULT '09:00',
    preferred_end_time TEXT DEFAULT '16:00',
    avoid_back_to_back_more_than INTEGER NOT NULL DEFAULT 2 CHECK (avoid_back_to_back_more_than BETWEEN 1 AND 10),
    prefer_compact_schedule BOOLEAN NOT NULL DEFAULT TRUE,
    max_weekly_hours INTEGER DEFAULT 30 CHECK (max_weekly_hours IS NULL OR max_weekly_hours BETWEEN 1 AND 50),
    notes TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instructor_prefs_inst ON public.instructor_preferences(institution_id);

-- ============================================================================
-- 13. STUDENT PREFERENCES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.student_preferences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    batch_id TEXT REFERENCES public.batches(id) ON DELETE CASCADE,
    preferred_time_window TEXT NOT NULL DEFAULT 'morning'
        CHECK (preferred_time_window IN ('morning', 'midday', 'afternoon', 'balanced')),
    avoid_early_8am BOOLEAN NOT NULL DEFAULT TRUE,
    avoid_late_after_4pm BOOLEAN NOT NULL DEFAULT TRUE,
    max_acceptable_gap_minutes INTEGER NOT NULL DEFAULT 60 CHECK (max_acceptable_gap_minutes >= 0),
    max_daily_lectures INTEGER NOT NULL DEFAULT 4 CHECK (max_daily_lectures BETWEEN 1 AND 12),
    preferred_free_day TEXT,
    ui_preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_student_prefs_batch ON public.student_preferences(institution_id, batch_id);

-- ============================================================================
-- 14. CLASSROOMS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.classrooms (
    id TEXT PRIMARY KEY DEFAULT ('room-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    building TEXT NOT NULL DEFAULT 'Academic Block A',
    building_id TEXT REFERENCES public.buildings(id) ON DELETE SET NULL,
    floor INTEGER NOT NULL DEFAULT 1,
    capacity INTEGER NOT NULL DEFAULT 60 CHECK (capacity > 0),
    room_type TEXT NOT NULL DEFAULT 'lecture' CHECK (room_type IN ('lecture', 'seminar', 'auditorium', 'studio')),
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    is_accessible BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_classrooms_institution ON public.classrooms(institution_id);
CREATE INDEX IF NOT EXISTS idx_classrooms_building ON public.classrooms(institution_id, building_id);

-- ============================================================================
-- 15. LABORATORIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.laboratories (
    id TEXT PRIMARY KEY DEFAULT ('lab-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    department_id TEXT REFERENCES public.departments(id) ON DELETE SET NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    building TEXT NOT NULL DEFAULT 'Engineering Lab Complex',
    building_id TEXT REFERENCES public.buildings(id) ON DELETE SET NULL,
    capacity INTEGER NOT NULL DEFAULT 40 CHECK (capacity > 0),
    lab_category TEXT NOT NULL DEFAULT 'Computing',
    assigned_lab_engineer_id TEXT REFERENCES public.instructors(id) ON DELETE SET NULL,
    equipment TEXT[] DEFAULT ARRAY[]::TEXT[],
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    is_accessible BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_laboratories_institution ON public.laboratories(institution_id);
CREATE INDEX IF NOT EXISTS idx_laboratories_department ON public.laboratories(institution_id, department_id);
CREATE INDEX IF NOT EXISTS idx_laboratories_building ON public.laboratories(institution_id, building_id);

-- ============================================================================
-- 16. ROOM EQUIPMENT AND CAPACITIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.room_equipment_capacities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    classroom_id TEXT REFERENCES public.classrooms(id) ON DELETE CASCADE,
    laboratory_id TEXT REFERENCES public.laboratories(id) ON DELETE CASCADE,
    room_id TEXT NOT NULL, -- Compatibility mirror synced automatically from COALESCE(classroom_id, laboratory_id)
    room_kind TEXT NOT NULL DEFAULT 'classroom' CHECK (room_kind IN ('classroom', 'laboratory')),
    equipment_name TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0),
    has_projector BOOLEAN NOT NULL DEFAULT TRUE,
    has_smartboard BOOLEAN NOT NULL DEFAULT FALSE,
    has_high_performance_pcs BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_room_equipment_single_target CHECK (
        (room_kind = 'classroom' AND classroom_id IS NOT NULL AND laboratory_id IS NULL)
        OR (room_kind = 'laboratory' AND laboratory_id IS NOT NULL AND classroom_id IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_room_equip_room ON public.room_equipment_capacities(institution_id, room_id);
CREATE INDEX IF NOT EXISTS idx_room_equip_classroom ON public.room_equipment_capacities(institution_id, classroom_id);
CREATE INDEX IF NOT EXISTS idx_room_equip_laboratory ON public.room_equipment_capacities(institution_id, laboratory_id);

-- ============================================================================
-- 17. COURSES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.courses (
    id TEXT PRIMARY KEY DEFAULT ('crs-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    department_id TEXT REFERENCES public.departments(id) ON DELETE CASCADE,
    sub_department TEXT,
    program_id TEXT REFERENCES public.academic_programs(id) ON DELETE SET NULL,
    semester_id TEXT REFERENCES public.semesters(id) ON DELETE SET NULL,
    semester_number INTEGER CHECK (semester_number IS NULL OR semester_number BETWEEN 1 AND 16),
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    credit_hours INTEGER NOT NULL DEFAULT 3 CHECK (credit_hours BETWEEN 1 AND 8),
    course_type TEXT NOT NULL DEFAULT 'lecture' CHECK (course_type IN ('lecture', 'lab', 'lecture_lab', 'extended_lecture')),
    lecture_credit_hours INTEGER NOT NULL DEFAULT 3 CHECK (lecture_credit_hours BETWEEN 0 AND 6),
    lab_credit_hours INTEGER NOT NULL DEFAULT 0 CHECK (lab_credit_hours BETWEEN 0 AND 4),
    lecture_hours_per_week INTEGER NOT NULL DEFAULT 3 CHECK (lecture_hours_per_week BETWEEN 0 AND 24),
    lab_hours_per_week INTEGER NOT NULL DEFAULT 0 CHECK (lab_hours_per_week BETWEEN 0 AND 12),
    assigned_instructor_id TEXT REFERENCES public.instructors(id) ON DELETE SET NULL,
    assigned_lab_engineer_id TEXT REFERENCES public.instructors(id) ON DELETE SET NULL,
    assigned_batch_id TEXT REFERENCES public.batches(id) ON DELETE SET NULL,
    lab_session_mode TEXT NOT NULL DEFAULT 'continuous' CHECK (lab_session_mode IN ('continuous', 'split_allowed')),
    is_compulsory BOOLEAN NOT NULL DEFAULT TRUE,
    is_elective BOOLEAN NOT NULL DEFAULT FALSE,
    elective_pool_name TEXT,
    required_room_type TEXT NOT NULL DEFAULT 'lecture'
        CHECK (required_room_type IN ('lecture', 'lab', 'seminar', 'auditorium', 'studio')),
    required_equipment TEXT[] DEFAULT ARRAY[]::TEXT[],
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE INDEX IF NOT EXISTS idx_courses_institution ON public.courses(institution_id);
CREATE INDEX IF NOT EXISTS idx_courses_department ON public.courses(institution_id, department_id);
CREATE INDEX IF NOT EXISTS idx_courses_semester ON public.courses(institution_id, semester_number);
CREATE INDEX IF NOT EXISTS idx_courses_assigned_staff
    ON public.courses(institution_id, assigned_instructor_id, assigned_lab_engineer_id);

-- ============================================================================
-- 18. COURSE ENROLLMENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.course_enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    course_id TEXT NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
    student_id TEXT REFERENCES public.students(id) ON DELETE CASCADE,
    section TEXT NOT NULL DEFAULT 'A',
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (course_id, batch_id, section, student_id)
);

-- Enforce uniqueness for whole-batch enrollments where student_id IS NULL
CREATE UNIQUE INDEX IF NOT EXISTS idx_course_enrollments_whole_batch_unique
    ON public.course_enrollments (course_id, batch_id, section)
    WHERE student_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_enrollments_batch_course ON public.course_enrollments(institution_id, batch_id, course_id);

-- ============================================================================
-- 19. COURSE SESSIONS (SCHEDULING SECTIONS / OFFERINGS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.course_sessions (
    id TEXT PRIMARY KEY DEFAULT ('sec-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    course_id TEXT NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    term_id TEXT REFERENCES public.semesters(id) ON DELETE SET NULL,
    program_id TEXT REFERENCES public.academic_programs(id) ON DELETE SET NULL,
    instructor_id TEXT REFERENCES public.instructors(id) ON DELETE SET NULL,
    lab_engineer_id TEXT REFERENCES public.instructors(id) ON DELETE SET NULL,
    assigned_lab_id TEXT REFERENCES public.laboratories(id) ON DELETE SET NULL,
    batch_id TEXT NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
    shared_group_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    section_code TEXT NOT NULL DEFAULT 'A',
    session_type TEXT NOT NULL DEFAULT 'Theory' CHECK (session_type IN ('Theory', 'Lab', 'Tutorial', 'Extended Lecture')),
    component_type TEXT NOT NULL DEFAULT 'lecture' CHECK (component_type IN ('lecture', 'lab', 'tutorial', 'extended_lecture')),
    lab_split_allowed BOOLEAN NOT NULL DEFAULT FALSE,
    is_atomic_session BOOLEAN NOT NULL DEFAULT FALSE,
    span_slots INTEGER NOT NULL DEFAULT 1 CHECK (span_slots >= 1),
    sessions_per_week INTEGER NOT NULL DEFAULT 3 CHECK (sessions_per_week BETWEEN 1 AND 12),
    duration_minutes INTEGER NOT NULL DEFAULT 50 CHECK (duration_minutes BETWEEN 30 AND 300),
    expected_students INTEGER NOT NULL DEFAULT 50 CHECK (expected_students > 0),
    required_room_type TEXT NOT NULL DEFAULT 'lecture' CHECK (required_room_type IN ('lecture', 'lab', 'seminar')),
    required_equipment TEXT[] DEFAULT ARRAY[]::TEXT[],
    assignment_status TEXT NOT NULL DEFAULT 'unassigned'
        CHECK (assignment_status IN ('unassigned', 'partial', 'assigned', 'invalid')),
    validation_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
    assigned_by TEXT,
    assigned_at TIMESTAMPTZ,
    assigned_day TEXT,
    assigned_start_time TEXT,
    assigned_room_id TEXT,
    assigned_slot_json JSONB,
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_course_sessions_institution ON public.course_sessions(institution_id);
CREATE INDEX IF NOT EXISTS idx_course_sessions_scope
    ON public.course_sessions(institution_id, term_id, course_id, batch_id, component_type);
CREATE INDEX IF NOT EXISTS idx_course_sessions_staff
    ON public.course_sessions(institution_id, instructor_id, lab_engineer_id);
CREATE INDEX IF NOT EXISTS idx_course_sessions_assigned_lab
    ON public.course_sessions(institution_id, assigned_lab_id);

-- ============================================================================
-- 20. SCHEDULING CONSTRAINTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.scheduling_constraints (
    id TEXT PRIMARY KEY DEFAULT ('const-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    code TEXT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'soft' CHECK (kind IN ('hard', 'soft')),
    category TEXT NOT NULL CHECK (category IN (
        'hard', 'soft_student', 'soft_instructor', 'soft_room', 'soft_fairness',
        'instructor', 'room', 'student', 'facility', 'temporal'
    )),
    description TEXT DEFAULT '',
    weight NUMERIC(5,2) NOT NULL DEFAULT 1.00,
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_constraints_institution ON public.scheduling_constraints(institution_id);

-- ============================================================================
-- 21. TIMETABLE VERSIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.timetable_versions (
    id TEXT PRIMARY KEY DEFAULT ('ttv-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    semester_id TEXT REFERENCES public.semesters(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    version_number TEXT NOT NULL DEFAULT '1.0.0',
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'under_review', 'approved', 'published', 'archived')),
    algorithm_used TEXT NOT NULL DEFAULT 'hybrid_dsatur_ga_sa',
    hard_violations_count INTEGER NOT NULL DEFAULT 0,
    overall_fitness_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    student_satisfaction_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    instructor_satisfaction_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    room_utilization_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    fairness_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    created_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    approved_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_timetable_versions_inst_status ON public.timetable_versions(institution_id, status);
CREATE INDEX IF NOT EXISTS idx_timetable_versions_inst_created ON public.timetable_versions(institution_id, created_at DESC);

-- ============================================================================
-- 22. OPTIMIZATION RUNS (Created BEFORE dependent scores, traceability & validation reports)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.optimization_runs (
    id TEXT PRIMARY KEY DEFAULT ('opt-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    timetable_version_id TEXT REFERENCES public.timetable_versions(id) ON DELETE SET NULL,
    algorithm TEXT NOT NULL CHECK (algorithm IN (
        'dsatur_only', 'ga_only', 'ga_sa', 'hybrid_dsatur_ga_sa', 'tabu_reschedule'
    )),
    status TEXT NOT NULL DEFAULT 'completed'
        CHECK (status IN ('running', 'completed', 'needs_review', 'failed')),
    total_sessions INTEGER NOT NULL DEFAULT 0,
    placed_sessions INTEGER NOT NULL DEFAULT 0,
    hard_constraint_violations INTEGER NOT NULL DEFAULT 0,
    execution_time_ms NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
    assignments_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_optimization_runs_institution ON public.optimization_runs(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_optimization_runs_version ON public.optimization_runs(timetable_version_id);

-- ============================================================================
-- 23. OPTIMIZATION SCORES & EVALUATION METRICS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.optimization_scores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    optimization_run_id TEXT NOT NULL REFERENCES public.optimization_runs(id) ON DELETE CASCADE,
    total_fitness_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    student_satisfaction_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    instructor_satisfaction_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    compactness_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    student_gap_penalty NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    workload_balance_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    fairness_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    least_satisfied_batch_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    room_utilization_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    batch_satisfaction_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opt_scores_run ON public.optimization_scores(optimization_run_id);
CREATE INDEX IF NOT EXISTS idx_opt_scores_inst ON public.optimization_scores(institution_id, created_at DESC);

-- ============================================================================
-- 24. TIMETABLE VALIDATION REPORTS (Created AFTER optimization_runs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.timetable_validation_reports (
    id TEXT PRIMARY KEY DEFAULT ('tvr-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    timetable_version_id TEXT NOT NULL REFERENCES public.timetable_versions(id) ON DELETE CASCADE,
    optimization_run_id TEXT REFERENCES public.optimization_runs(id) ON DELETE SET NULL,
    academic_term_id TEXT,
    validation_status TEXT NOT NULL DEFAULT 'INVALID'
        CHECK (validation_status IN ('VALID', 'VALID WITH WARNINGS', 'INVALID', 'INCOMPLETE', 'VALIDATION FAILED')),
    total_required_sessions INTEGER NOT NULL DEFAULT 0,
    total_scheduled_sessions INTEGER NOT NULL DEFAULT 0,
    total_unscheduled_sessions INTEGER NOT NULL DEFAULT 0,
    section_conflict_count INTEGER NOT NULL DEFAULT 0,
    instructor_conflict_count INTEGER NOT NULL DEFAULT 0,
    lab_engineer_conflict_count INTEGER NOT NULL DEFAULT 0,
    room_conflict_count INTEGER NOT NULL DEFAULT 0,
    invalid_duration_count INTEGER NOT NULL DEFAULT 0,
    credit_hour_fulfillment JSONB NOT NULL DEFAULT '{}'::jsonb,
    staff_assignment_integrity JSONB NOT NULL DEFAULT '{}'::jsonb,
    total_hard_violations INTEGER NOT NULL DEFAULT 0,
    total_warnings INTEGER NOT NULL DEFAULT 0,
    validation_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    report_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_timetable_validation_reports_version UNIQUE (timetable_version_id)
);

CREATE INDEX IF NOT EXISTS idx_timetable_validation_reports_inst
    ON public.timetable_validation_reports(institution_id, validation_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_timetable_validation_reports_version
    ON public.timetable_validation_reports(timetable_version_id);

-- ============================================================================
-- 25. TIMETABLE ENTRIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.timetable_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    timetable_version_id TEXT NOT NULL REFERENCES public.timetable_versions(id) ON DELETE CASCADE,
    course_session_id TEXT REFERENCES public.course_sessions(id) ON DELETE SET NULL,
    meeting_index INTEGER NOT NULL DEFAULT 0 CHECK (meeting_index >= 0),
    meeting_code TEXT,
    course_code TEXT NOT NULL,
    course_title TEXT,
    batch_id TEXT REFERENCES public.batches(id) ON DELETE SET NULL,
    section_code TEXT NOT NULL DEFAULT 'A',
    instructor_id TEXT REFERENCES public.instructors(id) ON DELETE SET NULL,
    lab_engineer_id TEXT REFERENCES public.instructors(id) ON DELETE SET NULL,
    classroom_id TEXT REFERENCES public.classrooms(id) ON DELETE SET NULL,
    laboratory_id TEXT REFERENCES public.laboratories(id) ON DELETE SET NULL,
    room_id TEXT, -- Compatibility mirror synced automatically from COALESCE(classroom_id, laboratory_id)
    day_of_week TEXT NOT NULL CHECK (day_of_week IN ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 50 CHECK (duration_minutes > 0),
    session_type TEXT NOT NULL DEFAULT 'Theory',
    component_type TEXT NOT NULL DEFAULT 'lecture' CHECK (component_type IN ('lecture', 'lab', 'tutorial', 'extended_lecture')),
    department_id TEXT REFERENCES public.departments(id) ON DELETE SET NULL,
    slot_source TEXT NOT NULL DEFAULT 'regular',
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_timetable_entries_single_room CHECK (
        NOT (classroom_id IS NOT NULL AND laboratory_id IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_timetable_entries_version ON public.timetable_entries(timetable_version_id);
CREATE INDEX IF NOT EXISTS idx_timetable_entries_session_meeting ON public.timetable_entries(course_session_id, meeting_index);
CREATE INDEX IF NOT EXISTS idx_timetable_entries_inst_batch ON public.timetable_entries(institution_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_timetable_entries_inst_instructor ON public.timetable_entries(institution_id, instructor_id);
CREATE INDEX IF NOT EXISTS idx_timetable_entries_lab_eng ON public.timetable_entries(institution_id, lab_engineer_id);
CREATE INDEX IF NOT EXISTS idx_timetable_entries_classroom ON public.timetable_entries(institution_id, classroom_id);
CREATE INDEX IF NOT EXISTS idx_timetable_entries_laboratory ON public.timetable_entries(institution_id, laboratory_id);
CREATE INDEX IF NOT EXISTS idx_timetable_entries_department ON public.timetable_entries(institution_id, department_id);
CREATE INDEX IF NOT EXISTS idx_timetable_entries_course_code ON public.timetable_entries(timetable_version_id, course_code);

-- ============================================================================
-- 26. DISRUPTIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.disruptions (
    id TEXT PRIMARY KEY DEFAULT ('disr-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    disruption_type TEXT NOT NULL CHECK (disruption_type IN (
        'instructor_unavailable',
        'lab_engineer_unavailable',
        'room_unavailable',
        'lab_unavailable',
        'forced_course_move',
        'operating_hours_changed',
        'capacity_or_equipment_changed',
        'admin_slot_adjustment'
    )),
    affected_resource_id TEXT NOT NULL,
    affected_days TEXT[] DEFAULT ARRAY[]::TEXT[],
    affected_start_times TEXT[] DEFAULT ARRAY[]::TEXT[],
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'proposal_generated', 'resolved', 'dismissed')),
    reported_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_disruptions_institution ON public.disruptions(institution_id, status);

-- ============================================================================
-- 27. RESCHEDULING PROPOSALS (ADAPTIVE TABU SEARCH)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.rescheduling_proposals (
    id TEXT PRIMARY KEY DEFAULT ('prop-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    disruption_id TEXT REFERENCES public.disruptions(id) ON DELETE CASCADE,
    base_timetable_version_id TEXT REFERENCES public.timetable_versions(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending_approval'
        CHECK (status IN ('pending_approval', 'approved', 'rejected', 'published')),
    algorithm_used TEXT NOT NULL DEFAULT 'tabu_search',
    affected_sessions_count INTEGER NOT NULL DEFAULT 0,
    changed_sessions_count INTEGER NOT NULL DEFAULT 0,
    unchanged_sessions_count INTEGER NOT NULL DEFAULT 0,
    stability_percentage NUMERIC(5,2) NOT NULL DEFAULT 100.00,
    remaining_hard_violations INTEGER NOT NULL DEFAULT 0,
    original_quality_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    proposed_quality_score NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    repair_execution_time_ms NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    changes_detail JSONB NOT NULL DEFAULT '[]'::jsonb,
    original_assignments JSONB NOT NULL DEFAULT '{}'::jsonb,
    proposed_assignments JSONB NOT NULL DEFAULT '{}'::jsonb,
    reviewed_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    review_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resched_proposals_institution ON public.rescheduling_proposals(institution_id, status);

-- ============================================================================
-- 28. RESCHEDULING HISTORY
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.rescheduling_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    proposal_id TEXT NOT NULL REFERENCES public.rescheduling_proposals(id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('created', 'approved', 'rejected', 'published')),
    actor_user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    actor_name TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resched_history_institution ON public.rescheduling_history(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resched_history_proposal ON public.rescheduling_history(proposal_id);

-- ============================================================================
-- 29. GOVERNANCE VOTING (BR ASSIGNMENTS, POLLS, OPTIONS, VOTES & TRACEABILITY)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.br_assignments (
    id TEXT PRIMARY KEY DEFAULT ('assign-' || gen_random_uuid()::text),
    batch_id TEXT NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
    academic_batch_id TEXT REFERENCES public.academic_batches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    gender_role TEXT NOT NULL CHECK (gender_role IN ('male', 'female')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    assigned_by TEXT NOT NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_br_assignments_batch_active ON public.br_assignments(batch_id, is_active);
CREATE INDEX IF NOT EXISTS idx_br_assignments_academic_batch_active ON public.br_assignments(academic_batch_id, is_active);
CREATE INDEX IF NOT EXISTS idx_br_assignments_user_active ON public.br_assignments(user_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_br_assignments_active_slot_unique
    ON public.br_assignments (batch_id, gender_role)
    WHERE is_active = TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_br_assignments_active_parent_slot_unique
    ON public.br_assignments (academic_batch_id, gender_role)
    WHERE is_active = TRUE AND academic_batch_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.polls (
    id TEXT PRIMARY KEY DEFAULT ('poll-' || gen_random_uuid()::text),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    batch_id TEXT NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
    academic_batch_id TEXT REFERENCES public.academic_batches(id) ON DELETE SET NULL,
    term_id TEXT REFERENCES public.semesters(id) ON DELETE SET NULL,
    target_scope TEXT NOT NULL DEFAULT 'submitting_batch'
        CHECK (target_scope IN ('all_batches', 'submitting_batch', 'selected_batches')),
    target_batch_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    poll_category TEXT NOT NULL DEFAULT 'general_suggestion',
    is_anonymous BOOLEAN NOT NULL DEFAULT TRUE,
    allow_multiple_votes BOOLEAN NOT NULL DEFAULT FALSE,
    submitted_by_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    submitted_by_name TEXT NOT NULL,
    br_gender_role TEXT NOT NULL CHECK (br_gender_role IN ('male', 'female')),
    status TEXT NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Approved', 'Needs Correction', 'Rejected', 'Published', 'Closed')),
    correction_note TEXT,
    rejection_reason TEXT,
    optimizer_approval_status TEXT NOT NULL DEFAULT 'pending_review'
        CHECK (optimizer_approval_status IN ('pending_review', 'approved_for_optimizer', 'rejected_from_optimizer')),
    optimizer_approved_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    optimizer_approved_at TIMESTAMPTZ,
    optimizer_rejection_reason TEXT,
    result_visibility TEXT NOT NULL DEFAULT 'after_vote'
        CHECK (result_visibility IN ('after_vote', 'after_close', 'always')),
    start_at TIMESTAMPTZ,
    end_at TIMESTAMPTZ,
    published_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ,
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_polls_institution_status ON public.polls(institution_id, status);
CREATE INDEX IF NOT EXISTS idx_polls_batch_id ON public.polls(batch_id);
CREATE INDEX IF NOT EXISTS idx_polls_academic_batch_id ON public.polls(academic_batch_id);
CREATE INDEX IF NOT EXISTS idx_polls_optimizer_ready
    ON public.polls(institution_id, status, optimizer_approval_status);

CREATE TABLE IF NOT EXISTS public.poll_options (
    id TEXT PRIMARY KEY DEFAULT ('opt-' || gen_random_uuid()::text),
    poll_id TEXT NOT NULL REFERENCES public.polls(id) ON DELETE CASCADE,
    option_key TEXT,
    label TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_poll_options_poll_id ON public.poll_options(poll_id, sort_order);

CREATE TABLE IF NOT EXISTS public.poll_votes (
    id TEXT PRIMARY KEY DEFAULT ('vote-' || gen_random_uuid()::text),
    poll_id TEXT NOT NULL REFERENCES public.polls(id) ON DELETE CASCADE,
    option_id TEXT NOT NULL REFERENCES public.poll_options(id) ON DELETE CASCADE,
    student_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (poll_id, student_user_id)
);

CREATE INDEX IF NOT EXISTS idx_poll_votes_poll_option ON public.poll_votes(poll_id, option_id);
CREATE INDEX IF NOT EXISTS idx_poll_votes_student ON public.poll_votes(student_user_id);
CREATE INDEX IF NOT EXISTS idx_poll_votes_batch ON public.poll_votes(batch_id);

-- Created AFTER optimization_runs, timetable_versions, polls, and batches
CREATE TABLE IF NOT EXISTS public.optimization_poll_traceability (
    id TEXT PRIMARY KEY DEFAULT ('opt-trace-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    optimization_run_id TEXT REFERENCES public.optimization_runs(id) ON DELETE CASCADE,
    timetable_version_id TEXT REFERENCES public.timetable_versions(id) ON DELETE CASCADE,
    poll_id TEXT REFERENCES public.polls(id) ON DELETE SET NULL,
    batch_id TEXT REFERENCES public.batches(id) ON DELETE SET NULL,
    academic_batch_id TEXT REFERENCES public.academic_batches(id) ON DELETE SET NULL,
    sections_included JSONB NOT NULL DEFAULT '[]'::jsonb,
    poll_category TEXT,
    selected_preference_key TEXT,
    selected_preference_value TEXT,
    winning_option TEXT,
    win_percentage NUMERIC(5,2),
    participation_percentage NUMERIC(5,2),
    preference_strength NUMERIC(4,3),
    normalized_weight NUMERIC(4,3),
    low_participation_flag BOOLEAN NOT NULL DEFAULT FALSE,
    fulfillment_status TEXT CHECK (fulfillment_status IS NULL OR fulfillment_status IN ('satisfied', 'partially_satisfied', 'not_satisfied')),
    fulfillment_score NUMERIC(5,2),
    hard_constraint_blocked BOOLEAN NOT NULL DEFAULT FALSE,
    fulfillment_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opt_poll_trace_inst ON public.optimization_poll_traceability(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_opt_poll_trace_run ON public.optimization_poll_traceability(optimization_run_id);
CREATE INDEX IF NOT EXISTS idx_opt_poll_trace_version ON public.optimization_poll_traceability(timetable_version_id);
CREATE INDEX IF NOT EXISTS idx_opt_poll_trace_academic_batch ON public.optimization_poll_traceability(academic_batch_id);

-- ============================================================================
-- 30. FEEDBACK, TIMETABLE FEEDBACK & COMMUNITY SCHEDULE PROPOSALS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    category TEXT NOT NULL DEFAULT 'schedule_quality',
    rating INTEGER NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feedback_institution ON public.feedback(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_inst_category ON public.feedback(institution_id, category);

CREATE TABLE IF NOT EXISTS public.timetable_feedback (
    id TEXT PRIMARY KEY DEFAULT ('fb-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    timetable_version_id TEXT NOT NULL REFERENCES public.timetable_versions(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    batch_id TEXT REFERENCES public.batches(id) ON DELETE SET NULL,
    section_code TEXT,
    timings_rating INTEGER CHECK (timings_rating IS NULL OR timings_rating BETWEEN 1 AND 5),
    compactness_rating INTEGER CHECK (compactness_rating IS NULL OR compactness_rating BETWEEN 1 AND 5),
    gaps_rating INTEGER CHECK (gaps_rating IS NULL OR gaps_rating BETWEEN 1 AND 5),
    free_day_rating INTEGER CHECK (free_day_rating IS NULL OR free_day_rating BETWEEN 1 AND 5),
    overall_rating INTEGER CHECK (overall_rating IS NULL OR overall_rating BETWEEN 1 AND 5),
    preferred_adjustment_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT unique_user_timetable_feedback UNIQUE (timetable_version_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_tt_feedback_inst ON public.timetable_feedback(institution_id, timetable_version_id);

CREATE TABLE IF NOT EXISTS public.schedule_proposals (
    id TEXT PRIMARY KEY DEFAULT ('sprop-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    description TEXT NOT NULL,
    target_slot TEXT DEFAULT '',
    submitted_by TEXT NOT NULL DEFAULT 'Campus Community',
    submitted_by_user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Under Review', 'Adopted', 'Archived')),
    votes_approve INTEGER NOT NULL DEFAULT 0,
    votes_revise INTEGER NOT NULL DEFAULT 0,
    voters JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_schedule_proposals_institution ON public.schedule_proposals(institution_id, created_at DESC);

-- ============================================================================
-- 31. CSV IMPORT HISTORY & IDEMPOTENCY TRACKING
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.import_history (
    id TEXT PRIMARY KEY DEFAULT ('imp-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    user_name TEXT,
    user_email TEXT,
    category TEXT NOT NULL,
    file_name TEXT NOT NULL,
    duplicate_mode TEXT NOT NULL DEFAULT 'skip' CHECK (duplicate_mode IN ('skip', 'update', 'stop')),
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'partial', 'failed', 'rolled_back')),
    idempotency_key TEXT,
    total_rows INTEGER NOT NULL DEFAULT 0,
    created_count INTEGER NOT NULL DEFAULT 0,
    updated_count INTEGER NOT NULL DEFAULT 0,
    skipped_count INTEGER NOT NULL DEFAULT 0,
    failed_count INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    error_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
    response_snapshot JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_import_history_institution_created ON public.import_history(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_history_inst_category ON public.import_history(institution_id, category);

-- ============================================================================
-- 32. AUDIT LOGS & NOTIFICATIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id TEXT PRIMARY KEY DEFAULT ('aud-' || gen_random_uuid()::text),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
    user_name TEXT NOT NULL DEFAULT 'System',
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    summary TEXT NOT NULL,
    previous_value TEXT,
    new_value TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_institution_created ON public.audit_logs(institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs(institution_id, entity_type, entity_id);

CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
    recipient_user_id TEXT REFERENCES public.users(id) ON DELETE CASCADE,
    recipient_role TEXT,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    notification_type TEXT NOT NULL DEFAULT 'timetable_update' CHECK (notification_type IN (
        'timetable_published',
        'timetable_update',
        'disruption_alert',
        'preference_reminder',
        'voting_update'
    )),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON public.notifications(institution_id, recipient_user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_role ON public.notifications(institution_id, recipient_role, is_read);

-- ============================================================================
-- 33. AUTOMATIC TIMESTAMP TRIGGERS
-- ============================================================================
DROP TRIGGER IF EXISTS trg_institutions_updated_at ON public.institutions;
CREATE TRIGGER trg_institutions_updated_at
    BEFORE UPDATE ON public.institutions
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_institution_data_updated_at ON public.institution_data;
CREATE TRIGGER trg_institution_data_updated_at
    BEFORE UPDATE ON public.institution_data
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_departments_updated_at ON public.departments;
CREATE TRIGGER trg_departments_updated_at
    BEFORE UPDATE ON public.departments
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_academic_programs_updated_at ON public.academic_programs;
CREATE TRIGGER trg_academic_programs_updated_at
    BEFORE UPDATE ON public.academic_programs
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_semesters_updated_at ON public.semesters;
CREATE TRIGGER trg_semesters_updated_at
    BEFORE UPDATE ON public.semesters
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_batches_updated_at ON public.batches;
CREATE TRIGGER trg_batches_updated_at
    BEFORE UPDATE ON public.batches
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_students_updated_at ON public.students;
CREATE TRIGGER trg_students_updated_at
    BEFORE UPDATE ON public.students
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_instructors_updated_at ON public.instructors;
CREATE TRIGGER trg_instructors_updated_at
    BEFORE UPDATE ON public.instructors
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_instructor_prefs_updated_at ON public.instructor_preferences;
CREATE TRIGGER trg_instructor_prefs_updated_at
    BEFORE UPDATE ON public.instructor_preferences
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_student_prefs_updated_at ON public.student_preferences;
CREATE TRIGGER trg_student_prefs_updated_at
    BEFORE UPDATE ON public.student_preferences
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_classrooms_updated_at ON public.classrooms;
CREATE TRIGGER trg_classrooms_updated_at
    BEFORE UPDATE ON public.classrooms
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_laboratories_updated_at ON public.laboratories;
CREATE TRIGGER trg_laboratories_updated_at
    BEFORE UPDATE ON public.laboratories
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_courses_updated_at ON public.courses;
CREATE TRIGGER trg_courses_updated_at
    BEFORE UPDATE ON public.courses
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_course_sessions_updated_at ON public.course_sessions;
CREATE TRIGGER trg_course_sessions_updated_at
    BEFORE UPDATE ON public.course_sessions
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_scheduling_constraints_updated_at ON public.scheduling_constraints;
CREATE TRIGGER trg_scheduling_constraints_updated_at
    BEFORE UPDATE ON public.scheduling_constraints
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_timetable_versions_updated_at ON public.timetable_versions;
CREATE TRIGGER trg_timetable_versions_updated_at
    BEFORE UPDATE ON public.timetable_versions
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_timetable_validation_reports_updated_at ON public.timetable_validation_reports;
CREATE TRIGGER trg_timetable_validation_reports_updated_at
    BEFORE UPDATE ON public.timetable_validation_reports
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_disruptions_updated_at ON public.disruptions;
CREATE TRIGGER trg_disruptions_updated_at
    BEFORE UPDATE ON public.disruptions
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_resched_proposals_updated_at ON public.rescheduling_proposals;
CREATE TRIGGER trg_resched_proposals_updated_at
    BEFORE UPDATE ON public.rescheduling_proposals
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_academic_batches_updated_at ON public.academic_batches;
CREATE TRIGGER trg_academic_batches_updated_at
    BEFORE UPDATE ON public.academic_batches
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_polls_updated_at ON public.polls;
CREATE TRIGGER trg_polls_updated_at
    BEFORE UPDATE ON public.polls
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_schedule_proposals_updated_at ON public.schedule_proposals;
CREATE TRIGGER trg_schedule_proposals_updated_at
    BEFORE UPDATE ON public.schedule_proposals
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_room_equipment_sync_room_id ON public.room_equipment_capacities;
CREATE TRIGGER trg_room_equipment_sync_room_id
    BEFORE INSERT OR UPDATE ON public.room_equipment_capacities
    FOR EACH ROW EXECUTE FUNCTION public.sync_room_equipment_room_id();

DROP TRIGGER IF EXISTS trg_timetable_entries_sync_room_id ON public.timetable_entries;
CREATE TRIGGER trg_timetable_entries_sync_room_id
    BEFORE INSERT OR UPDATE ON public.timetable_entries
    FOR EACH ROW EXECUTE FUNCTION public.sync_timetable_entry_room_id();

-- ============================================================================
-- 34. EXPLICITLY KEEP ROW LEVEL SECURITY (RLS) DISABLED
-- ============================================================================
-- Row Level Security is intentionally disabled across all tables because the
-- Python FastAPI backend executes queries using the trusted service-role API
-- layer and enforces RBAC + institution_id tenant isolation directly.
ALTER TABLE IF EXISTS public.institutions DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.institution_data DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.roles_permissions DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.campuses DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.buildings DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.departments DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.academic_programs DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.semesters DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.academic_batches DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.batches DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.users DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.students DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.instructors DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.instructor_availability DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.instructor_preferences DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.student_preferences DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.classrooms DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.laboratories DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.room_equipment_capacities DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.courses DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.course_enrollments DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.course_sessions DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.scheduling_constraints DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.timetable_versions DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.optimization_runs DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.optimization_scores DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.timetable_validation_reports DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.timetable_entries DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.disruptions DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.rescheduling_proposals DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.rescheduling_history DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.br_assignments DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.polls DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.poll_options DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.poll_votes DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.optimization_poll_traceability DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.feedback DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.timetable_feedback DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.schedule_proposals DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.import_history DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.audit_logs DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.notifications DISABLE ROW LEVEL SECURITY;

-- ============================================================================
-- DEFERRED ROW LEVEL SECURITY (RLS) REFERENCE TEMPLATES (COMMENTED ONLY)
-- ============================================================================
-- To enable RLS later for direct browser Supabase Auth JWT access:
--   ALTER TABLE public.<table_name> ENABLE ROW LEVEL SECURITY;
--   CREATE POLICY "Tenant isolation" ON public.<table_name> FOR ALL
--     USING (institution_id = public.current_user_university_id()
--            OR public.current_user_role() = 'super_admin');
--   CREATE POLICY "Published timetable visibility" ON public.timetable_versions FOR SELECT
--     USING (institution_id = public.current_user_university_id()
--            AND (status = 'published'
--                 OR public.current_user_role() IN ('super_admin', 'university_admin', 'admin', 'timetable_manager')));
-- ============================================================================

-- Reload PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
