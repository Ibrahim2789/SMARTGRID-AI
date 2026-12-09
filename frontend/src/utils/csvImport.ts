import type {
  Course,
  CourseType,
  Department,
  Instructor,
  Room,
  RoomType,
  Section,
  SessionKind,
  StaffRole,
  StudentGroup
} from '../types/institutional';

function normalizeCsvCourseType(raw?: string): CourseType | undefined {
  const norm = (raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!norm) return undefined;
  if (norm === 'extended_lecture' || norm === 'extendedlecture' || norm === 'extended') {
    return 'extended_lecture';
  }
  if (norm === 'lab' || norm === 'laboratory') return 'lab';
  if (norm === 'lecture_lab' || norm === 'lecture+lab' || norm === 'both') return 'lecture_lab';
  if (norm === 'lecture' || norm === 'theory') return 'lecture';
  return undefined;
}

function normalizeCsvSessionKind(raw?: string): SessionKind {
  const norm = (raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (norm === 'extended_lecture' || norm === 'extendedlecture' || norm === 'extended') {
    return 'Extended Lecture';
  }
  if (norm === 'lab' || norm === 'laboratory') return 'Lab';
  return 'Lecture';
}

export type ImportCategory =
  | 'all'
  | 'departments'
  | 'rooms'
  | 'laboratories'
  | 'instructors'
  | 'courses'
  | 'cohorts'
  | 'enrollments'
  | 'course_assignments';

export type DuplicateHandlingMode = 'skip' | 'update' | 'stop';

export interface ImportFieldDef {
  key: string;
  label: string;
  group: string;
  required: boolean;
  type: string;
  sample: string;
  synonyms: string[];
}

export interface CategorySchemaDef {
  id: ImportCategory;
  title: string;
  shortLabel: string;
  description: string;
  stableKeyLabel: string;
  fields: ImportFieldDef[];
  templateHeaders: string[];
  templateRows: string[][];
}

export type MappingConfidence = 'exact' | 'synonym' | 'uncertain' | 'manual' | 'unmapped';

export interface ColumnMappingDetail {
  header: string;
  targetField: string;
  confidence: MappingConfidence;
  reason: string;
}

export interface ColumnMappingResult {
  mapping: Record<string, string>;
  details: ColumnMappingDetail[];
  missingRequiredFields: Array<{ key: string; label: string }>;
  conflictingMappings: Array<{ targetField: string; headers: string[] }>;
}

export interface ValidationIssue {
  column: string;
  targetField: string;
  kind: 'missing_required' | 'invalid_type' | 'invalid_fk' | 'duplicate' | 'warning';
  message: string;
  suggestion: string;
}

export type ValidatedRowStatus =
  | 'ready'
  | 'warning'
  | 'duplicate_skip'
  | 'duplicate_update'
  | 'error';

export interface FieldDiffEntry {
  row: number;
  identifier: string;
  entity: string;
  diffs: Array<{
    field: string;
    label: string;
    before: string | number | boolean | null | undefined;
    after: string | number | boolean | null | undefined;
  }>;
}

export interface ValidatedRow {
  rowNumber: number;
  identifier: string;
  status: ValidatedRowStatus;
  action: 'create' | 'update' | 'skip' | 'failed';
  originalData: Record<string, string>;
  mappedData: Record<string, string>;
  errors: ValidationIssue[];
  warnings: Array<{ column: string; targetField: string; message: string }>;
}

export interface PreviewStaffEntry {
  name: string;
  email: string;
  role: 'faculty' | 'lab_engineer' | string;
}

export interface PreviewOfferingEntry {
  rowNumber: number;
  courseCode: string;
  courseTitle: string;
  courseStatus: 'new' | 'matched' | 'error' | 'none' | string;
  departmentCode: string;
  programCode: string;
  termLabel: string;
  semesterNumber?: number | null;
  batchCode: string;
  section: string;
  instructorName: string;
  instructorEmail: string;
  instructorStatus: 'new' | 'matched' | 'conflict' | 'error' | 'none' | string;
  labEngineerName: string;
  labEngineerEmail: string;
  labEngineerStatus: 'new' | 'matched' | 'conflict' | 'error' | 'none' | string;
  offeringStatus: 'create' | 'update' | 'match' | 'error' | 'none' | string;
  issues: string[];
}

export interface PreviewInsights {
  staffSummary: {
    newFacultyCount: number;
    matchedFacultyCount: number;
    newLabEngineerCount: number;
    matchedLabEngineerCount: number;
    newFaculty: PreviewStaffEntry[];
    matchedFaculty: PreviewStaffEntry[];
    newLabEngineers: PreviewStaffEntry[];
    matchedLabEngineers: PreviewStaffEntry[];
  };
  courseSummary: {
    newCatalogCoursesCount: number;
    matchedCatalogCoursesCount: number;
    newOfferingsCount: number;
    matchedOfferingsCount: number;
    updatedOfferingsCount: number;
    newProgramsCount: number;
    newTermsCount: number;
    newSectionsCount: number;
    newPrograms: Array<{ code: string; name: string }>;
    newTerms: Array<{ code: string; name: string }>;
    newSections: Array<{ code: string; batchCode: string; section: string }>;
  };
  offerings: PreviewOfferingEntry[];
  conflictCount: number;
}

export interface ValidationSummary {
  totalRows: number;
  validRows: number;
  warningRows: number;
  errorRows: number;
  duplicateRows: number;
  createCount: number;
  updateCount: number;
  skipCount: number;
  matchedCount?: number;
  missingRequiredCount: number;
  invalidTypeCount: number;
  invalidFkCount: number;
}

export interface ValidationReport {
  category: ImportCategory;
  duplicateMode: DuplicateHandlingMode;
  headers: string[];
  mappingInfo: ColumnMappingResult;
  canProceed: boolean;
  blockingReason: string | null;
  summary: ValidationSummary;
  rows: ValidatedRow[];
  fieldDiffs: FieldDiffEntry[];
  previewInsights?: PreviewInsights | null;
}

export interface ExistingStoreSnapshot {
  departments: Department[];
  rooms: Room[];
  courses: Course[];
  instructors: Instructor[];
  studentGroups: StudentGroup[];
  sections: Section[];
}

export const MAX_CSV_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROW_COUNT = 10_000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeHeaderName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export const CATEGORY_SCHEMAS: Record<ImportCategory, CategorySchemaDef> = {
  departments: {
    id: 'departments',
    title: 'Departments',
    shortLabel: 'Departments',
    description: 'Academic departments, school/faculty groups, department heads, and internal tracks.',
    stableKeyLabel: 'Department Code',
    fields: [
      { key: 'code', label: 'Department Code', group: 'Departments', required: true, type: 'string', sample: 'CS', synonyms: ['dept_code', 'department_code', 'code', 'dept', 'department_id'] },
      { key: 'name', label: 'Department Name', group: 'Departments', required: true, type: 'string', sample: 'Computer Science', synonyms: ['dept_name', 'department_name', 'name', 'department', 'title'] },
      { key: 'school', label: 'School / Faculty', group: 'Departments', required: false, type: 'string', sample: 'School of Computing', synonyms: ['school', 'faculty', 'faculty_name', 'faculty_group', 'division', 'college'] },
      { key: 'headOfDepartment', label: 'Head of Department', group: 'Departments', required: false, type: 'string', sample: 'Dr. Alan Turing', synonyms: ['head_of_department', 'hod', 'chair', 'chairperson', 'head'] },
      { key: 'subDepartments', label: 'Sub-Departments / Tracks', group: 'Departments', required: false, type: 'list', sample: 'AI; Systems', synonyms: ['sub_departments', 'sub_department', 'subdepartments', 'tracks', 'wings', 'specializations'] }
    ],
    templateHeaders: ['code', 'name', 'school', 'head_of_department', 'sub_departments'],
    templateRows: [
      ['CS', 'Computer Science', 'School of Computing', 'Dr. Alan Turing', 'Artificial Intelligence; Systems; Software Engineering'],
      ['EE', 'Electrical Engineering', 'School of Engineering', 'Dr. Nikola Tesla', 'Power Systems; Electronics']
    ]
  },
  rooms: {
    id: 'rooms',
    title: 'Classrooms & Lecture Halls',
    shortLabel: 'Rooms',
    description: 'Physical classrooms, seminar rooms, and lecture auditoriums with capacities and equipment.',
    stableKeyLabel: 'Room Code',
    fields: [
      { key: 'code', label: 'Room Code', group: 'Classrooms', required: true, type: 'string', sample: 'HALL-101', synonyms: ['room_code', 'code', 'room', 'classroom', 'classroom_code', 'hall', 'room_no', 'room_number'] },
      { key: 'name', label: 'Room Name', group: 'Classrooms', required: false, type: 'string', sample: 'Turing Lecture Hall', synonyms: ['room_name', 'name', 'hall_name', 'title', 'classroom_name'] },
      { key: 'capacity', label: 'Seating Capacity', group: 'Classrooms', required: true, type: 'int', sample: '60', synonyms: ['capacity', 'room_capacity', 'seats', 'max_students', 'cap'] },
      { key: 'type', label: 'Room Type (lecture/seminar/auditorium)', group: 'Classrooms', required: false, type: 'enum', sample: 'lecture', synonyms: ['room_type', 'type', 'kind', 'classroom_type'] },
      { key: 'building', label: 'Building Name', group: 'Classrooms', required: false, type: 'string', sample: 'Academic Block A', synonyms: ['building', 'building_name', 'block', 'location', 'wing'] },
      { key: 'floor', label: 'Floor Number', group: 'Classrooms', required: false, type: 'int', sample: '1', synonyms: ['floor', 'floor_no', 'level'] },
      { key: 'equipment', label: 'Equipment List', group: 'Classrooms', required: false, type: 'list', sample: 'Projector; Whiteboard', synonyms: ['equipment', 'features', 'amenities', 'facilities', 'resources'] },
      { key: 'isAvailable', label: 'Is Available (yes/no)', group: 'Classrooms', required: false, type: 'bool', sample: 'yes', synonyms: ['is_available', 'available', 'active', 'status'] }
    ],
    templateHeaders: ['code', 'name', 'building', 'floor', 'capacity', 'type', 'equipment', 'is_available'],
    templateRows: [
      ['HALL-101', 'Alan Turing Lecture Hall', 'Academic Block A', '1', '70', 'lecture', 'Projector; Whiteboard; Audio System', 'yes'],
      ['SEM-204', 'Euler Seminar Room', 'Academic Block A', '2', '35', 'seminar', 'SmartBoard; Projector', 'yes']
    ]
  },
  laboratories: {
    id: 'laboratories',
    title: 'Laboratories',
    shortLabel: 'Laboratories',
    description: 'Computing, engineering, and hardware laboratories with workstation capacity and assigned lab engineers.',
    stableKeyLabel: 'Lab Code',
    fields: [
      { key: 'code', label: 'Lab Code', group: 'Laboratories', required: true, type: 'string', sample: 'LAB-201', synonyms: ['lab_code', 'code', 'room_code', 'laboratory_code', 'lab', 'facility_code'] },
      { key: 'name', label: 'Laboratory Name', group: 'Laboratories', required: true, type: 'string', sample: 'Computing Lab 1', synonyms: ['lab_name', 'name', 'laboratory_name', 'facility_name', 'title'] },
      { key: 'capacity', label: 'Lab Seating Capacity', group: 'Laboratories', required: true, type: 'int', sample: '45', synonyms: ['capacity', 'seats', 'workstations', 'lab_capacity', 'max_students'] },
      { key: 'building', label: 'Building Name', group: 'Laboratories', required: false, type: 'string', sample: 'Engineering Lab Complex', synonyms: ['building', 'building_name', 'block', 'location'] },
      { key: 'labCategory', label: 'Lab Category', group: 'Laboratories', required: false, type: 'string', sample: 'Computing', synonyms: ['lab_category', 'category', 'discipline', 'lab_type'] },
      { key: 'departmentCode', label: 'Department Code', group: 'Laboratories', required: false, type: 'fk', sample: 'CS', synonyms: ['department_code', 'dept_code', 'department', 'dept'] },
      { key: 'assignedLabEngineer', label: 'Assigned Lab Engineer Name (optional email)', group: 'Laboratories', required: false, type: 'fk', sample: 'Engr. Bilal Tariq', synonyms: ['assigned_lab_engineer', 'lab_engineer', 'lab_engineer_name', 'engineer', 'supervisor'] },
      { key: 'labEngineerEmail', label: 'Lab Engineer Email (Optional)', group: 'Laboratories', required: false, type: 'email', sample: 'bilal.tariq@university.edu', synonyms: ['lab_engineer_email', 'engineer_email'] },
      { key: 'equipment', label: 'Equipment List', group: 'Laboratories', required: false, type: 'list', sample: '45 Workstations; Projector', synonyms: ['equipment', 'resources', 'hardware', 'features'] },
      { key: 'isAvailable', label: 'Is Available (yes/no)', group: 'Laboratories', required: false, type: 'bool', sample: 'yes', synonyms: ['is_available', 'available', 'active'] }
    ],
    templateHeaders: ['code', 'name', 'building', 'capacity', 'lab_category', 'department_code', 'assigned_lab_engineer', 'equipment', 'is_available'],
    templateRows: [
      ['LAB-201', 'Systems & Computing Lab', 'Engineering Lab Complex', '45', 'Computing', 'CS', 'Engr. Bilal Tariq', '45 Workstations; Linux Cluster; Projector', 'yes'],
      ['LAB-202', 'Digital Circuits Lab', 'Engineering Lab Complex', '35', 'Electronics', 'EE', '', 'Oscilloscopes; Function Generators', 'yes']
    ]
  },
  instructors: {
    id: 'instructors',
    title: 'Instructors & Lab Engineers',
    shortLabel: 'Instructors',
    description: 'Faculty members and lab engineers identified by name, with optional email, departments, workload caps, and qualified courses.',
    stableKeyLabel: 'Full Name (Email Optional)',
    fields: [
      { key: 'name', label: 'Full Name', group: 'Instructors', required: true, type: 'string', sample: 'Dr. Sarah Chen', synonyms: ['instructor_name', 'name', 'faculty_name', 'teacher_name', 'teacher', 'professor', 'lecturer', 'faculty'] },
      { key: 'email', label: 'Institutional Email (Optional)', group: 'Instructors', required: false, type: 'email', sample: 'sarah.chen@university.edu', synonyms: ['email', 'instructor_email', 'faculty_email', 'teacher_email', 'mail', 'email_address'] },
      { key: 'departmentCode', label: 'Department Code', group: 'Instructors', required: false, type: 'fk', sample: 'CS', synonyms: ['department_code', 'dept_code', 'department', 'dept'] },
      { key: 'title', label: 'Academic Designation / Title', group: 'Instructors', required: false, type: 'string', sample: 'Associate Professor', synonyms: ['title', 'designation', 'rank', 'position', 'academic_rank'] },
      { key: 'staffRole', label: 'Staff Role (faculty/lab_engineer)', group: 'Instructors', required: false, type: 'enum', sample: 'faculty', synonyms: ['staff_role', 'role_type', 'role', 'instructor_role'] },
      { key: 'subDepartment', label: 'Sub-Department / Wing', group: 'Instructors', required: false, type: 'string', sample: 'Artificial Intelligence', synonyms: ['sub_department', 'subdepartment', 'track', 'wing', 'specialization'] },
      { key: 'maxWeeklyHours', label: 'Max Weekly Hours', group: 'Instructors', required: false, type: 'int', sample: '30', synonyms: ['max_weekly_hours', 'weekly_hours', 'max_hours', 'workload_cap', 'weekly_cap'] },
      { key: 'maxDailyClasses', label: 'Max Daily Classes', group: 'Instructors', required: false, type: 'int', sample: '3', synonyms: ['max_daily_classes', 'max_lectures_per_day', 'daily_cap', 'max_daily'] },
      { key: 'qualifiedCourses', label: 'Qualified Course Codes', group: 'Instructors', required: false, type: 'list', sample: 'CS-101; CS-201', synonyms: ['qualified_courses', 'eligible_courses', 'subjects', 'can_teach', 'specializations'] }
    ],
    templateHeaders: ['name', 'email', 'department_code', 'title', 'staff_role', 'sub_department', 'max_weekly_hours', 'max_daily_classes', 'qualified_courses'],
    templateRows: [
      ['Dr. Sarah Chen', '', 'CS', 'Associate Professor', 'faculty', 'Artificial Intelligence', '30', '3', ''],
      ['Engr. Bilal Tariq', 'bilal.tariq@university.edu', 'CS', 'Senior Lab Engineer', 'lab_engineer', 'Systems', '30', '4', '']
    ]
  },
  courses: {
    id: 'courses',
    title: 'Courses & Offerings',
    shortLabel: 'Courses',
    description: 'Reusable academic catalog courses plus optional term, program, batch, section, and independent faculty/lab engineer assignments (auto-creates missing staff).',
    stableKeyLabel: 'Course Code',
    fields: [
      { key: 'code', label: 'Course Code', group: 'Courses', required: true, type: 'string', sample: 'CS-101', synonyms: ['course_code', 'code', 'subject_code', 'course_id', 'course_no', 'subject_id'] },
      { key: 'title', label: 'Course Title', group: 'Courses', required: true, type: 'string', sample: 'Programming Fundamentals', synonyms: ['title', 'course_title', 'course_name', 'subject', 'subject_name', 'name'] },
      { key: 'departmentCode', label: 'Department Code', group: 'Courses', required: false, type: 'fk', sample: 'CS', synonyms: ['department_code', 'dept_code', 'department', 'dept'] },
      { key: 'programCode', label: 'Program / Field', group: 'Offerings', required: false, type: 'string', sample: 'BSCS', synonyms: ['program_code', 'prog_code', 'degree_code', 'program', 'program_field', 'field', 'degree_program', 'program_name'] },
      { key: 'academicTerm', label: 'Academic Term', group: 'Offerings', required: false, type: 'string', sample: 'Fall 2026', synonyms: ['academic_term', 'term', 'term_code', 'term_name', 'session_term'] },
      { key: 'semester', label: 'Semester (1-16)', group: 'Offerings', required: false, type: 'int', sample: '1', synonyms: ['semester', 'course_semester', 'semester_number', 'sem', 'term_number'] },
      { key: 'batchCode', label: 'Batch (e.g. 2K25)', group: 'Offerings', required: false, type: 'string', sample: '2K25', synonyms: ['batch_code', 'batch', 'intake', 'batch_year', 'cohort_year'] },
      { key: 'section', label: 'Section (e.g. A)', group: 'Offerings', required: false, type: 'string', sample: 'A', synonyms: ['section', 'section_code', 'section_letter', 'sec'] },
      { key: 'studentCount', label: 'Expected Students', group: 'Offerings', required: false, type: 'int', sample: '48', synonyms: ['student_count', 'expected_students', 'cohort_size', 'size', 'enrollment'] },
      { key: 'courseType', label: 'Course Type (lecture/lab/lecture_lab/extended_lecture)', group: 'Courses', required: false, type: 'enum', sample: 'lecture_lab', synonyms: ['course_type', 'type', 'category', 'mode'] },
      { key: 'creditHours', label: 'Total Credit Hours', group: 'Courses', required: false, type: 'int', sample: '4', synonyms: ['credit_hours', 'credits', 'credit', 'cr_hrs', 'units'] },
      { key: 'lectureCredits', label: 'Lecture Credits', group: 'Courses', required: false, type: 'int', sample: '3', synonyms: ['lecture_credits', 'theory_credits', 'lec_credits', 'lec_cr', 'lecture_credit_hours'] },
      { key: 'labCredits', label: 'Lab Credits', group: 'Courses', required: false, type: 'int', sample: '1', synonyms: ['lab_credits', 'practical_credits', 'lab_cr', 'lab_credit_hours'] },
      { key: 'labSessionMode', label: 'Lab Session Mode (continuous/split_allowed)', group: 'Courses', required: false, type: 'enum', sample: 'continuous', synonyms: ['lab_session_mode', 'lab_mode'] },
      { key: 'isCompulsory', label: 'Is Compulsory (yes/no)', group: 'Courses', required: false, type: 'bool', sample: 'yes', synonyms: ['is_compulsory', 'compulsory', 'mandatory', 'core'] },
      { key: 'isElective', label: 'Is Elective (yes/no)', group: 'Courses', required: false, type: 'bool', sample: 'no', synonyms: ['is_elective', 'elective', 'optional'] },
      { key: 'electivePoolName', label: 'Elective Pool Name', group: 'Courses', required: false, type: 'string', sample: 'AI Track', synonyms: ['elective_pool', 'elective_pool_name', 'pool_name'] },
      { key: 'instructorName', label: 'Instructor Name', group: 'Staff Assignments', required: false, type: 'string', sample: 'Dr. Sarah Chen', synonyms: ['instructor_name', 'teacher_name', 'faculty_name'] },
      { key: 'instructorEmail', label: 'Instructor Email (Optional)', group: 'Staff Assignments', required: false, type: 'email', sample: 'sarah.chen@university.edu', synonyms: ['instructor_email', 'teacher_email', 'faculty_email'] },
      { key: 'labEngineerName', label: 'Lab Engineer Name', group: 'Staff Assignments', required: false, type: 'string', sample: 'Engr. Bilal Tariq', synonyms: ['lab_engineer_name', 'engineer_name'] },
      { key: 'labEngineerEmail', label: 'Lab Engineer Email (Optional)', group: 'Staff Assignments', required: false, type: 'email', sample: 'bilal.tariq@university.edu', synonyms: ['lab_engineer_email', 'engineer_email'] },
      { key: 'assignedInstructor', label: 'Assigned Instructor (name or optional email)', group: 'Staff Assignments', required: false, type: 'fk', sample: 'Dr. Sarah Chen', synonyms: ['assigned_instructor', 'instructor', 'teacher', 'faculty'] },
      { key: 'assignedLabEngineer', label: 'Assigned Lab Engineer (name or optional email)', group: 'Staff Assignments', required: false, type: 'fk', sample: 'Engr. Bilal Tariq', synonyms: ['assigned_lab_engineer', 'lab_engineer', 'engineer'] },
      { key: 'requiredEquipment', label: 'Required Equipment', group: 'Courses', required: false, type: 'list', sample: 'Projector; Workstations', synonyms: ['required_equipment', 'equipment', 'lab_equipment'] },
      { key: 'subDepartment', label: 'Sub-Department / Wing', group: 'Courses', required: false, type: 'string', sample: 'Systems', synonyms: ['sub_department', 'subdepartment', 'track'] }
    ],
    templateHeaders: [
      'course_code', 'course_name', 'credit_hours', 'course_type', 'lecture_credits', 'lab_credits',
      'department', 'program_field', 'academic_term', 'semester', 'batch', 'section', 'expected_students',
      'instructor_name', 'lab_engineer_name', 'is_elective', 'required_equipment'
    ],
    templateRows: [
      ['CS-101', 'Programming Fundamentals', '4', 'lecture_lab', '3', '1', 'CS', 'BSCS', 'Fall 2026', '1', '2K26', 'A', '50', 'Dr. Sarah Chen', 'Engr. Bilal Tariq', 'no', 'Projector; Workstations'],
      ['CS-101', 'Programming Fundamentals', '4', 'lecture_lab', '3', '1', 'CS', 'BSCS', 'Fall 2026', '1', '2K26', 'B', '48', 'Dr. Omar Farooq', 'Engr. Hina Raza', 'no', 'Projector; Workstations']
    ]
  },
  cohorts: {
    id: 'cohorts',
    title: 'Batches & Sections',
    shortLabel: 'Batches & Sections',
    description: 'Student batches, degree programs, sections (e.g., 2K24-CS-A), semesters, and class sizes.',
    stableKeyLabel: 'Batch / Section Code',
    fields: [
      { key: 'code', label: 'Cohort / Batch Code', group: 'Batches & Sections', required: true, type: 'string', sample: '2K24-CS-A', synonyms: ['cohort_code', 'batch_code', 'code', 'class_code', 'section_code', 'group_code'] },
      { key: 'name', label: 'Batch / Section Name', group: 'Batches & Sections', required: false, type: 'string', sample: '2K24 CS Section A', synonyms: ['cohort_name', 'batch_name', 'name', 'section_name', 'class_name', 'class', 'student_group'] },
      { key: 'departmentCode', label: 'Department Code', group: 'Batches & Sections', required: true, type: 'fk', sample: 'CS', synonyms: ['department_code', 'dept_code', 'department', 'dept'] },
      { key: 'programCode', label: 'Program Code', group: 'Batches & Sections', required: false, type: 'string', sample: 'BSCS', synonyms: ['program_code', 'prog_code', 'degree_code', 'program', 'program_field', 'field'] },
      { key: 'batchCode', label: 'Intake / Batch Year Code', group: 'Batches & Sections', required: false, type: 'string', sample: '2K24', synonyms: ['intake', 'batch', 'batch_year', 'cohort_year'] },
      { key: 'section', label: 'Section Letter', group: 'Batches & Sections', required: false, type: 'string', sample: 'A', synonyms: ['section', 'section_letter', 'sections', 'sections_list', 'sec'] },
      { key: 'year', label: 'Academic Year (1-8)', group: 'Batches & Sections', required: false, type: 'int', sample: '2', synonyms: ['year', 'study_year', 'academic_year', 'level'] },
      { key: 'semester', label: 'Semester (1-16)', group: 'Batches & Sections', required: false, type: 'int', sample: '3', synonyms: ['semester', 'sem', 'term_number'] },
      { key: 'size', label: 'Student Count', group: 'Batches & Sections', required: true, type: 'int', sample: '45', synonyms: ['student_count', 'size', 'cohort_size', 'students', 'enrollment', 'headcount'] },
      { key: 'homeRoom', label: 'Home Room Code', group: 'Batches & Sections', required: false, type: 'fk', sample: 'HALL-101', synonyms: ['home_room', 'default_room', 'assigned_room'] }
    ],
    templateHeaders: ['code', 'name', 'department_code', 'batch_code', 'section', 'year', 'semester', 'size', 'home_room'],
    templateRows: [
      ['2K24-CS-A', '2K24 CS Section A', 'CS', '2K24', 'A', '2', '3', '45', ''],
      ['2K24-CS-B', '2K24 CS Section B', 'CS', '2K24', 'B', '2', '3', '42', '']
    ]
  },
  enrollments: {
    id: 'enrollments',
    title: 'Student Enrollments',
    shortLabel: 'Enrollments',
    description: 'Course enrollments linking academic batches/sections and optional student registration numbers to courses.',
    stableKeyLabel: 'Course + Batch + Section',
    fields: [
      { key: 'courseCode', label: 'Course Code', group: 'Enrollments', required: true, type: 'fk', sample: 'CS-101', synonyms: ['course_code', 'course', 'subject_code', 'course_id'] },
      { key: 'batchCode', label: 'Batch / Cohort Code', group: 'Enrollments', required: true, type: 'fk', sample: '2K24-CS-A', synonyms: ['batch_code', 'cohort_code', 'batch', 'cohort', 'class_code'] },
      { key: 'section', label: 'Section', group: 'Enrollments', required: false, type: 'string', sample: 'A', synonyms: ['section', 'section_code', 'sec'] },
      { key: 'studentRegistrationNumber', label: 'Student Registration No (optional)', group: 'Enrollments', required: false, type: 'fk', sample: '24-CS-001', synonyms: ['registration_number', 'student_registration_number', 'roll_no', 'roll_number', 'student_id', 'reg_no'] }
    ],
    templateHeaders: ['course_code', 'batch_code', 'section', 'registration_number'],
    templateRows: [
      ['CS-101', '2K24-CS-A', 'A', ''],
      ['CS-401', '2K24-CS-B', 'B', '']
    ]
  },
  course_assignments: {
    id: 'course_assignments',
    title: 'Course Assignments',
    shortLabel: 'Assignments',
    description: 'Per-offering teaching assignments linking courses, terms, batches/sections, and independent instructors & lab engineers (auto-creates missing staff).',
    stableKeyLabel: 'Course + Term + Batch + Section + Type',
    fields: [
      { key: 'courseCode', label: 'Course Code', group: 'Course Assignments', required: true, type: 'fk', sample: 'CS-101', synonyms: ['course_code', 'course', 'subject_code'] },
      { key: 'batchCode', label: 'Batch / Cohort Code', group: 'Course Assignments', required: true, type: 'fk', sample: '2K24-CS-A', synonyms: ['batch_code', 'cohort_code', 'batch', 'cohort', 'class_code'] },
      { key: 'sectionCode', label: 'Section Code', group: 'Course Assignments', required: false, type: 'string', sample: 'A', synonyms: ['section_code', 'section', 'sec'] },
      { key: 'academicTerm', label: 'Academic Term', group: 'Course Assignments', required: false, type: 'string', sample: 'Fall 2026', synonyms: ['academic_term', 'term', 'term_code', 'term_name', 'session_term'] },
      { key: 'programCode', label: 'Program / Field', group: 'Course Assignments', required: false, type: 'string', sample: 'BSCS', synonyms: ['program_code', 'prog_code', 'program', 'program_field', 'field'] },
      { key: 'instructorName', label: 'Instructor Name', group: 'Course Assignments', required: false, type: 'string', sample: 'Dr. Sarah Chen', synonyms: ['instructor_name', 'teacher_name', 'faculty_name'] },
      { key: 'instructorEmail', label: 'Instructor Email (Optional)', group: 'Course Assignments', required: false, type: 'email', sample: 'sarah.chen@university.edu', synonyms: ['instructor_email', 'teacher_email', 'faculty_email'] },
      { key: 'labEngineerName', label: 'Lab Engineer Name', group: 'Course Assignments', required: false, type: 'string', sample: 'Engr. Bilal Tariq', synonyms: ['lab_engineer_name', 'engineer_name'] },
      { key: 'labEngineerEmail', label: 'Lab Engineer Email (Optional)', group: 'Course Assignments', required: false, type: 'email', sample: 'bilal.tariq@university.edu', synonyms: ['lab_engineer_email', 'engineer_email'] },
      { key: 'instructor', label: 'Instructor (name or optional email)', group: 'Course Assignments', required: false, type: 'fk', sample: 'Dr. Sarah Chen', synonyms: ['instructor', 'teacher', 'faculty'] },
      { key: 'labEngineer', label: 'Lab Engineer (name or optional email)', group: 'Course Assignments', required: false, type: 'fk', sample: 'Engr. Bilal Tariq', synonyms: ['lab_engineer', 'assigned_lab_engineer', 'engineer'] },
      { key: 'sessionType', label: 'Session Type (Theory/Lab/Extended Lecture/Tutorial)', group: 'Course Assignments', required: false, type: 'enum', sample: 'Theory', synonyms: ['session_type', 'type', 'component_type'] },
      { key: 'sessionsPerWeek', label: 'Sessions Per Week (1-6)', group: 'Course Assignments', required: false, type: 'int', sample: '3', synonyms: ['sessions_per_week', 'weekly_sessions', 'frequency'] },
      { key: 'durationMinutes', label: 'Duration Minutes (30-300)', group: 'Course Assignments', required: false, type: 'int', sample: '50', synonyms: ['duration_minutes', 'duration', 'minutes'] },
      { key: 'expectedStudents', label: 'Expected Students', group: 'Course Assignments', required: false, type: 'int', sample: '45', synonyms: ['expected_students', 'enrollment', 'student_count', 'size'] },
      { key: 'requiredRoomType', label: 'Required Room Type (lecture/lab/seminar)', group: 'Course Assignments', required: false, type: 'enum', sample: 'lecture', synonyms: ['required_room_type', 'room_type'] }
    ],
    templateHeaders: ['course_code', 'batch_code', 'section_code', 'academic_term', 'instructor_name', 'lab_engineer_name', 'session_type', 'sessions_per_week', 'duration_minutes', 'expected_students', 'required_room_type'],
    templateRows: [
      ['CS-101', '2K24-CS-A', 'A', 'Fall 2026', 'Dr. Sarah Chen', '', 'Theory', '3', '50', '45', 'lecture'],
      ['CS-101', '2K24-CS-A', 'A', 'Fall 2026', '', 'Engr. Bilal Tariq', 'Lab', '1', '180', '45', 'lab']
    ]
  },
  all: {
    id: 'all',
    title: 'All-in-One Master CSV',
    shortLabel: 'All-in-One',
    description: 'Combined master CSV creating departments, programs, terms, classrooms, labs, instructors, courses, batches & sections, enrollments, and teaching assignments together.',
    stableKeyLabel: 'Entity Identifiers',
    fields: [
      // Departments
      { key: 'deptCode', label: 'Department Code', group: 'Departments', required: false, type: 'string', sample: 'CS', synonyms: ['dept_code', 'department_code', 'dept', 'department'] },
      { key: 'deptName', label: 'Department Name', group: 'Departments', required: false, type: 'string', sample: 'Computer Science', synonyms: ['dept_name', 'department_name'] },
      { key: 'school', label: 'School / Faculty', group: 'Departments', required: false, type: 'string', sample: 'School of Computing', synonyms: ['school', 'faculty', 'faculty_name', 'faculty_group', 'division', 'college'] },
      { key: 'headOfDepartment', label: 'Head of Department', group: 'Departments', required: false, type: 'string', sample: 'Dr. Alan Turing', synonyms: ['head_of_department', 'hod', 'chair', 'chairperson', 'head'] },
      { key: 'subDepartments', label: 'Sub-Departments / Tracks', group: 'Departments', required: false, type: 'list', sample: 'Artificial Intelligence; Systems', synonyms: ['sub_departments', 'subdepartments', 'tracks', 'wings'] },

      // Rooms & Labs
      { key: 'roomCode', label: 'Room / Lab Code', group: 'Rooms & Labs', required: false, type: 'string', sample: 'HALL-101', synonyms: ['room_code', 'room', 'classroom', 'classroom_code', 'hall', 'room_no', 'room_number', 'lab_code', 'laboratory_code', 'facility_code'] },
      { key: 'roomName', label: 'Room / Lab Name', group: 'Rooms & Labs', required: false, type: 'string', sample: 'Alan Turing Hall', synonyms: ['room_name', 'lab_name', 'hall_name', 'classroom_name', 'laboratory_name', 'facility_name'] },
      { key: 'roomCapacity', label: 'Room / Lab Capacity', group: 'Rooms & Labs', required: false, type: 'int', sample: '70', synonyms: ['room_capacity', 'capacity', 'seats', 'workstations', 'lab_capacity', 'max_students'] },
      { key: 'roomType', label: 'Room Type (lecture/seminar/auditorium/lab)', group: 'Rooms & Labs', required: false, type: 'string', sample: 'lecture', synonyms: ['room_type', 'classroom_type', 'facility_type', 'lab_type'] },
      { key: 'building', label: 'Building Name', group: 'Rooms & Labs', required: false, type: 'string', sample: 'Block A', synonyms: ['building', 'building_name', 'block', 'location'] },
      { key: 'floor', label: 'Floor Number', group: 'Rooms & Labs', required: false, type: 'int', sample: '1', synonyms: ['floor', 'floor_no', 'level'] },
      { key: 'labCategory', label: 'Lab Category', group: 'Rooms & Labs', required: false, type: 'string', sample: 'Computing', synonyms: ['lab_category', 'discipline'] },
      { key: 'roomLabEngineer', label: 'Room / Lab Engineer (name or optional email)', group: 'Rooms & Labs', required: false, type: 'fk', sample: 'Engr. Bilal Tariq', synonyms: ['room_lab_engineer', 'lab_supervisor', 'supervisor'] },
      { key: 'equipment', label: 'Room / Lab Equipment', group: 'Rooms & Labs', required: false, type: 'list', sample: 'Projector; Whiteboard', synonyms: ['equipment', 'features', 'amenities', 'facilities', 'resources', 'hardware'] },
      { key: 'roomIsAvailable', label: 'Room Is Available (yes/no)', group: 'Rooms & Labs', required: false, type: 'bool', sample: 'yes', synonyms: ['is_available', 'room_is_available', 'available', 'active'] },

      // Instructors & Lab Engineers
      { key: 'instructorName', label: 'Instructor Full Name', group: 'Instructors', required: false, type: 'string', sample: 'Dr. Sarah Chen', synonyms: ['instructor_name', 'instructor', 'faculty_name', 'teacher_name', 'teacher', 'professor', 'lecturer', 'faculty'] },
      { key: 'instructorEmail', label: 'Instructor Email (Optional)', group: 'Instructors', required: false, type: 'email', sample: 'sarah.chen@university.edu', synonyms: ['instructor_email', 'email', 'faculty_email', 'teacher_email', 'email_address', 'mail'] },
      { key: 'instructorTitle', label: 'Instructor Designation / Title', group: 'Instructors', required: false, type: 'string', sample: 'Associate Professor', synonyms: ['instructor_title', 'designation', 'rank', 'position', 'academic_rank'] },
      { key: 'staffRole', label: 'Staff Role (faculty/lab_engineer)', group: 'Instructors', required: false, type: 'enum', sample: 'faculty', synonyms: ['staff_role', 'role_type', 'instructor_role'] },
      { key: 'instructorSubDepartment', label: 'Instructor Sub-Department / Wing', group: 'Instructors', required: false, type: 'string', sample: 'Artificial Intelligence', synonyms: ['instructor_sub_department', 'instructor_subdepartment', 'wing'] },
      { key: 'maxWeeklyHours', label: 'Max Weekly Hours', group: 'Instructors', required: false, type: 'int', sample: '30', synonyms: ['max_weekly_hours', 'weekly_hours', 'max_hours', 'workload_cap', 'weekly_cap'] },
      { key: 'maxDailyClasses', label: 'Max Daily Classes', group: 'Instructors', required: false, type: 'int', sample: '3', synonyms: ['max_daily_classes', 'max_lectures_per_day', 'daily_cap', 'max_daily'] },
      { key: 'qualifiedCourses', label: 'Qualified Course Codes', group: 'Instructors', required: false, type: 'list', sample: 'CS-101; CS-201', synonyms: ['qualified_courses', 'eligible_courses', 'subjects', 'can_teach', 'specializations'] },

      // Courses & Offerings
      { key: 'courseCode', label: 'Course Code', group: 'Courses', required: false, type: 'string', sample: 'CS-101', synonyms: ['course_code', 'course', 'subject_code', 'course_id', 'course_no', 'subject_id'] },
      { key: 'courseTitle', label: 'Course Title', group: 'Courses', required: false, type: 'string', sample: 'Programming Fundamentals', synonyms: ['course_title', 'course_name', 'subject', 'subject_name'] },
      { key: 'programCode', label: 'Program / Field', group: 'Courses', required: false, type: 'string', sample: 'BSCS', synonyms: ['program_code', 'prog_code', 'degree_code', 'program', 'program_field', 'field', 'degree_program', 'program_name'] },
      { key: 'academicTerm', label: 'Academic Term', group: 'Courses', required: false, type: 'string', sample: 'Fall 2026', synonyms: ['academic_term', 'term', 'term_code', 'term_name', 'session_term'] },
      { key: 'courseType', label: 'Course Type (lecture/lab/lecture_lab/extended_lecture)', group: 'Courses', required: false, type: 'enum', sample: 'lecture_lab', synonyms: ['course_type', 'course_mode'] },
      { key: 'creditHours', label: 'Total Credit Hours', group: 'Courses', required: false, type: 'int', sample: '4', synonyms: ['credit_hours', 'credits', 'credit', 'cr_hrs', 'units'] },
      { key: 'lectureCredits', label: 'Lecture Credits', group: 'Courses', required: false, type: 'int', sample: '3', synonyms: ['lecture_credits', 'theory_credits', 'lec_credits', 'lec_cr', 'lecture_credit_hours'] },
      { key: 'labCredits', label: 'Lab Credits', group: 'Courses', required: false, type: 'int', sample: '1', synonyms: ['lab_credits', 'practical_credits', 'lab_cr', 'lab_credit_hours'] },
      { key: 'labSessionMode', label: 'Lab Session Mode (continuous/split_allowed)', group: 'Courses', required: false, type: 'enum', sample: 'continuous', synonyms: ['lab_session_mode', 'lab_mode'] },
      { key: 'isCompulsory', label: 'Is Compulsory (yes/no)', group: 'Courses', required: false, type: 'bool', sample: 'yes', synonyms: ['is_compulsory', 'compulsory', 'mandatory', 'core'] },
      { key: 'isElective', label: 'Is Elective (yes/no)', group: 'Courses', required: false, type: 'bool', sample: 'no', synonyms: ['is_elective', 'elective', 'optional'] },
      { key: 'electivePoolName', label: 'Elective Pool Name', group: 'Courses', required: false, type: 'string', sample: 'AI Track', synonyms: ['elective_pool', 'elective_pool_name', 'pool_name'] },
      { key: 'assignedInstructor', label: 'Assigned Course Instructor (name or optional email)', group: 'Courses', required: false, type: 'fk', sample: 'Dr. Sarah Chen', synonyms: ['assigned_instructor', 'course_instructor'] },
      { key: 'labEngineerName', label: 'Lab Engineer Name', group: 'Courses', required: false, type: 'string', sample: 'Engr. Bilal Tariq', synonyms: ['lab_engineer_name', 'engineer_name'] },
      { key: 'labEngineerEmail', label: 'Lab Engineer Email (Optional)', group: 'Courses', required: false, type: 'email', sample: 'bilal.tariq@university.edu', synonyms: ['lab_engineer_email', 'engineer_email'] },
      { key: 'assignedLabEngineer', label: 'Assigned Lab Engineer (name or optional email)', group: 'Courses', required: false, type: 'fk', sample: 'Engr. Bilal Tariq', synonyms: ['assigned_lab_engineer', 'lab_engineer', 'engineer'] },
      { key: 'requiredEquipment', label: 'Course Required Equipment', group: 'Courses', required: false, type: 'list', sample: 'Projector; Workstations', synonyms: ['required_equipment', 'lab_equipment'] },
      { key: 'courseSubDepartment', label: 'Course Sub-Department / Track', group: 'Courses', required: false, type: 'string', sample: 'Systems', synonyms: ['course_sub_department', 'sub_department', 'subdepartment', 'track'] },

      // Batches & Sections
      { key: 'cohortCode', label: 'Cohort / Section Full Code (e.g. 2K24-CS-A)', group: 'Batches & Sections', required: false, type: 'string', sample: '2K25-CS-A', synonyms: ['cohort_code', 'class_code', 'group_code', 'cohort', 'student_group'] },
      { key: 'batchCode', label: 'Intake / Batch Code (e.g. 2K24)', group: 'Batches & Sections', required: false, type: 'string', sample: '2K25', synonyms: ['batch_code', 'intake', 'batch', 'batch_year', 'cohort_year'] },
      { key: 'section', label: 'Section of Batch (e.g. A)', group: 'Batches & Sections', required: false, type: 'string', sample: 'A', synonyms: ['section', 'section_letter', 'section_code', 'sections', 'sections_list', 'sec'] },
      { key: 'cohortName', label: 'Batch / Section Name', group: 'Batches & Sections', required: false, type: 'string', sample: '2K25 CS Section A', synonyms: ['cohort_name', 'batch_name', 'section_name', 'class_name'] },
      { key: 'cohortSize', label: 'Batch / Section Student Count', group: 'Batches & Sections', required: false, type: 'int', sample: '45', synonyms: ['cohort_size', 'student_count', 'size', 'students', 'headcount'] },
      { key: 'year', label: 'Academic Year (1-8)', group: 'Batches & Sections', required: false, type: 'int', sample: '1', synonyms: ['year', 'study_year', 'academic_year'] },
      { key: 'semester', label: 'Semester (1-16)', group: 'Batches & Sections', required: false, type: 'int', sample: '1', synonyms: ['semester', 'sem', 'term_number'] },
      { key: 'homeRoom', label: 'Home Room Code', group: 'Batches & Sections', required: false, type: 'fk', sample: 'HALL-101', synonyms: ['home_room', 'default_room', 'assigned_room'] },

      // Course Assignments & Enrollments
      { key: 'sessionType', label: 'Session Type (Theory/Lab/Extended Lecture/Tutorial)', group: 'Assignments & Enrollments', required: false, type: 'enum', sample: 'Theory', synonyms: ['session_type', 'component_type'] },
      { key: 'sessionsPerWeek', label: 'Sessions Per Week (1-6)', group: 'Assignments & Enrollments', required: false, type: 'int', sample: '3', synonyms: ['sessions_per_week', 'weekly_sessions', 'frequency'] },
      { key: 'durationMinutes', label: 'Session Duration Minutes (30-300)', group: 'Assignments & Enrollments', required: false, type: 'int', sample: '50', synonyms: ['duration_minutes', 'duration', 'minutes'] },
      { key: 'expectedStudents', label: 'Expected Students', group: 'Assignments & Enrollments', required: false, type: 'int', sample: '45', synonyms: ['expected_students', 'enrollment'] },
      { key: 'requiredRoomType', label: 'Required Room Type (lecture/lab/seminar)', group: 'Assignments & Enrollments', required: false, type: 'enum', sample: 'lecture', synonyms: ['required_room_type'] },
      { key: 'studentRegistrationNumber', label: 'Student Registration No (optional)', group: 'Assignments & Enrollments', required: false, type: 'fk', sample: '24-CS-001', synonyms: ['registration_number', 'student_registration_number', 'roll_no', 'roll_number', 'student_id', 'reg_no'] }
    ],
    templateHeaders: [
      'dept_code', 'dept_name', 'school', 'head_of_department', 'sub_departments',
      'room_code', 'room_name', 'room_capacity', 'room_type', 'building', 'floor', 'lab_category', 'room_lab_engineer', 'equipment', 'is_available',
      'instructor_name', 'instructor_email', 'instructor_title', 'staff_role', 'instructor_sub_department', 'max_weekly_hours', 'max_daily_classes', 'qualified_courses',
      'course_code', 'course_title', 'course_type', 'credit_hours', 'lecture_credits', 'lab_credits', 'lab_session_mode', 'is_compulsory', 'is_elective', 'elective_pool_name', 'assigned_instructor', 'assigned_lab_engineer', 'required_equipment', 'course_sub_department',
      'cohort_code', 'batch_code', 'section', 'cohort_name', 'cohort_size', 'year', 'semester', 'home_room',
      'session_type', 'sessions_per_week', 'duration_minutes', 'expected_students', 'required_room_type', 'registration_number'
    ],
    templateRows: [
      [
        'CS', 'Computer Science', 'School of Computing', 'Dr. Alan Turing', 'Artificial Intelligence; Systems',
        'HALL-101', 'Alan Turing Hall', '70', 'lecture', 'Block A', '1', '', '', 'Projector; Whiteboard', 'yes',
        'Dr. Sarah Chen', '', 'Associate Professor', 'faculty', 'Artificial Intelligence', '14', '3', 'CS-101; CS-201',
        'CS-101', 'Programming Fundamentals', 'lecture_lab', '4', '3', '1', 'continuous', 'yes', 'no', '', 'Dr. Sarah Chen', '', 'Projector; Workstations', 'Systems',
        '2K25-CS-A', '2K25', 'A', '2K25 CS Section A', '45', '1', '1', 'HALL-101',
        'Theory', '3', '50', '45', 'lecture', ''
      ],
      [
        'CS', 'Computer Science', 'School of Computing', 'Dr. Alan Turing', 'Artificial Intelligence; Systems',
        'LAB-201', 'Computing Lab 1', '45', 'lab', 'Lab Complex', '2', 'Computing', 'Engr. Bilal Tariq', '45 Workstations; Projector', 'yes',
        'Engr. Bilal Tariq', 'bilal.tariq@university.edu', 'Senior Lab Engineer', 'lab_engineer', 'Systems', '18', '4', 'CS-101; CS-201',
        'CS-201', 'Data Structures', 'lecture_lab', '4', '3', '1', 'continuous', 'yes', 'no', '', 'Dr. Sarah Chen', 'Engr. Bilal Tariq', 'Workstations', 'Systems',
        '2K24-CS-B', '2K24', 'B', '2K24 CS Section B', '42', '2', '3', '',
        'Lab', '1', '180', '42', 'lab', ''
      ]
    ]
  }
};

export function generateTemplateCsv(category: ImportCategory): string {
  const schema = CATEGORY_SCHEMAS[category];
  const escape = (val: string) => {
    if (/[",\n\r]/.test(val)) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };
  const lines = [
    schema.templateHeaders.map(escape).join(','),
    ...schema.templateRows.map(r => r.map(escape).join(','))
  ];
  return lines.join('\n') + '\n';
}

export class CsvFormatError extends Error {
  line?: number;
  constructor(message: string, line?: number) {
    super(message);
    this.name = 'CsvFormatError';
    this.line = line;
  }
}

export function detectDelimiterChar(sampleLine: string): ',' | ';' | '\t' {
  const candidates: Array<',' | ';' | '\t'> = [',', '\t', ';'];
  let best: ',' | ';' | '\t' = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < sampleLine.length; i++) {
      const ch = sampleLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delim && !inQuotes) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

export function parseCsvTextStrict(rawInput: string): {
  headers: string[];
  rows: string[][];
} {
  if (!rawInput || !rawInput.trim()) {
    throw new CsvFormatError('The uploaded file is empty.');
  }
  const byteSize = new TextEncoder().encode(rawInput).length;
  if (byteSize > MAX_CSV_FILE_BYTES) {
    throw new CsvFormatError(`File size exceeds maximum limit of ${MAX_CSV_FILE_BYTES / (1024 * 1024)} MB.`);
  }
  if (rawInput.includes('\u0000')) {
    throw new CsvFormatError('Binary or corrupted file content detected. Please upload a valid UTF-8 CSV or .xlsx file.');
  }

  const text = rawInput.charCodeAt(0) === 0xfeff ? rawInput.slice(1) : rawInput;
  const firstNl = text.indexOf('\n');
  const firstLine = firstNl === -1 ? text : text.slice(0, firstNl);
  const delimiter = detectDelimiterChar(firstLine);

  const matrix: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;
  let quoteStartLine = 1;
  let lineNum = 1;
  let atFieldStart = true;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
          // Check next non-space char is delimiter, newline, or EOF
          let j = i + 1;
          while (j < text.length && text[j] === ' ') j++;
          if (j < text.length && text[j] !== delimiter && text[j] !== '\r' && text[j] !== '\n') {
            throw new CsvFormatError(
              `Malformed CSV on line ${lineNum}: unexpected character "${text[j]}" after closing quote.`,
              lineNum
            );
          }
        }
      } else {
        if (ch === '\n') lineNum++;
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (!atFieldStart && currentCell.trim().length > 0) {
        throw new CsvFormatError(
          `Malformed CSV on line ${lineNum}: unescaped quotation mark inside an unquoted field.`,
          lineNum
        );
      }
      inQuotes = true;
      quoteStartLine = lineNum;
      atFieldStart = false;
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = '';
      atFieldStart = true;
    } else if (ch === '\r') {
      if (next === '\n') i++;
      currentRow.push(currentCell.trim());
      if (currentRow.some(c => c !== '')) matrix.push(currentRow);
      currentRow = [];
      currentCell = '';
      lineNum++;
      atFieldStart = true;
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some(c => c !== '')) matrix.push(currentRow);
      currentRow = [];
      currentCell = '';
      lineNum++;
      atFieldStart = true;
    } else {
      currentCell += ch;
      if (ch !== ' ') atFieldStart = false;
    }
  }

  if (inQuotes) {
    throw new CsvFormatError(
      `Malformed CSV: unclosed quoted field starting on line ${quoteStartLine}.`,
      quoteStartLine
    );
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some(c => c !== '')) matrix.push(currentRow);
  }

  if (matrix.length === 0) {
    throw new CsvFormatError('No header or data rows were found.');
  }

  const rawHeaders = matrix[0].map((h, idx) => h.trim() || `Column_${idx + 1}`);
  const hdrCounts = new Map<string, number>();
  const uniqueHeaders = rawHeaders.map(h => {
    const cnt = (hdrCounts.get(h) || 0) + 1;
    hdrCounts.set(h, cnt);
    return cnt === 1 ? h : `${h} (${cnt})`;
  });

  const dataRows = matrix.slice(1).filter(r => r.some(cell => cell !== ''));
  if (dataRows.length === 0) {
    throw new CsvFormatError('Header row detected, but there are 0 data rows to import.');
  }
  if (dataRows.length > MAX_IMPORT_ROW_COUNT) {
    throw new CsvFormatError(
      `File contains ${dataRows.length} rows, exceeding the maximum supported batch size of ${MAX_IMPORT_ROW_COUNT} rows.`
    );
  }

  const normalizedRows = dataRows.map(r => {
    const out = r.slice(0, uniqueHeaders.length);
    while (out.length < uniqueHeaders.length) out.push('');
    return out;
  });

  return { headers: uniqueHeaders, rows: normalizedRows };
}

export function detectImportColumnMappings(
  headers: string[],
  category: ImportCategory,
  manualOverrides?: Record<string, string>
): ColumnMappingResult {
  const fields = CATEGORY_SCHEMAS[category].fields;
  const fieldByKey = new Map(fields.map(f => [f.key, f]));
  const mapping: Record<string, string> = {};
  const details: ColumnMappingDetail[] = [];
  const usedTargets = new Set<string>();

  if (manualOverrides) {
    headers.forEach(hdr => {
      if (hdr in manualOverrides) {
        const chosen = (manualOverrides[hdr] || '').trim();
        if (chosen === '') {
          mapping[hdr] = '';
        } else if (fieldByKey.has(chosen)) {
          mapping[hdr] = chosen;
          usedTargets.add(chosen);
        }
      }
    });
  }

  headers.forEach(hdr => {
    if (hdr in mapping) {
      const target = mapping[hdr];
      details.push({
        header: hdr,
        targetField: target,
        confidence: target ? 'manual' : 'unmapped',
        reason: target ? 'Manually assigned' : 'Skipped / ignored column'
      });
      return;
    }

    const normH = normalizeHeaderName(hdr);
    let matchedTarget = '';
    let confidence: MappingConfidence = 'unmapped';
    let reason = 'No matching schema field detected';

    for (const f of fields) {
      if (usedTargets.has(f.key)) continue;
      if (normH === normalizeHeaderName(f.key) || normH === normalizeHeaderName(f.label)) {
        matchedTarget = f.key;
        confidence = 'exact';
        reason = `Exact match to ${f.label}`;
        break;
      }
    }

    if (!matchedTarget) {
      for (const f of fields) {
        if (usedTargets.has(f.key)) continue;
        if (f.synonyms.some(syn => normalizeHeaderName(syn) === normH)) {
          matchedTarget = f.key;
          confidence = 'synonym';
          reason = `Synonym match for ${f.label}`;
          break;
        }
      }
    }

    if (!matchedTarget && normH.length >= 3) {
      const hTokens = new Set(normH.split('_').filter(Boolean));
      let bestScore = 0;
      let bestField: ImportFieldDef | null = null;
      for (const f of fields) {
        if (usedTargets.has(f.key)) continue;
        const candidates = [f.key, f.label, ...f.synonyms];
        for (const cand of candidates) {
          const nc = normalizeHeaderName(cand);
          if (!nc) continue;
          const cTokens = new Set(nc.split('_').filter(Boolean));
          let overlap = 0;
          hTokens.forEach(t => {
            if (cTokens.has(t)) overlap++;
          });
          if (overlap > 0) {
            const score = overlap / Math.max(hTokens.size, cTokens.size);
            if (score > bestScore) {
              bestScore = score;
              bestField = f;
            }
          }
        }
      }
      if (bestField && bestScore >= 0.5) {
        matchedTarget = bestField.key;
        confidence = 'uncertain';
        reason = `Uncertain partial match to ${bestField.label} — verify before continuing`;
      }
    }

    mapping[hdr] = matchedTarget;
    if (matchedTarget) usedTargets.add(matchedTarget);
    details.push({ header: hdr, targetField: matchedTarget, confidence, reason });
  });

  const mappedSet = new Set(Object.values(mapping).filter(Boolean));
  const missingRequiredFields = fields
    .filter(f => f.required && !mappedSet.has(f.key))
    .map(f => ({ key: f.key, label: f.label }));

  const targetToHeaders = new Map<string, string[]>();
  Object.entries(mapping).forEach(([hdr, tgt]) => {
    if (!tgt) return;
    const list = targetToHeaders.get(tgt) || [];
    list.push(hdr);
    targetToHeaders.set(tgt, list);
  });
  const conflictingMappings: Array<{ targetField: string; headers: string[] }> = [];
  targetToHeaders.forEach((hdrs, targetField) => {
    if (hdrs.length > 1) conflictingMappings.push({ targetField, headers: hdrs });
  });

  return {
    mapping,
    details,
    missingRequiredFields,
    conflictingMappings
  };
}

function parseStrictBool(raw: string, fallback: boolean): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return fallback;
  if (['true', 'yes', '1', 'y', 't'].includes(s)) return true;
  if (['false', 'no', '0', 'n', 'f'].includes(s)) return false;
  throw new Error(`Invalid boolean "${raw}". Expected yes/no or true/false.`);
}

function parseStrictInt(raw: string, label: string, min: number, max: number): number {
  const s = raw.trim();
  if (!/^[+-]?\d+$/.test(s)) {
    throw new Error(`${label} must be an integer (received "${raw}").`);
  }
  const val = Number(s);
  if (val < min || val > max) {
    throw new Error(`${label} must be between ${min} and ${max} (received ${val}).`);
  }
  return val;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[;|,]/)
    .map(s => s.trim())
    .filter(Boolean);
}

export function validateImportPreviewLocal(params: {
  category: ImportCategory;
  duplicateMode: DuplicateHandlingMode;
  headers: string[];
  rows: string[][];
  columnMappings: Record<string, string>;
  storeSnapshot: ExistingStoreSnapshot;
}): ValidationReport {
  const { category, duplicateMode, headers, rows, columnMappings, storeSnapshot } = params;
  const mappingInfo = detectImportColumnMappings(headers, category, columnMappings);
  const activeMap = mappingInfo.mapping;

  if (mappingInfo.conflictingMappings.length > 0) {
    const conflicts = mappingInfo.conflictingMappings
      .map(c => `${c.targetField} (${c.headers.join(', ')})`)
      .join('; ');
    return {
      category,
      duplicateMode,
      headers,
      mappingInfo,
      canProceed: false,
      blockingReason: `Conflicting mappings: ${conflicts}. Map each column to a distinct target field.`,
      summary: {
        totalRows: rows.length,
        validRows: 0,
        warningRows: 0,
        errorRows: rows.length,
        duplicateRows: 0,
        createCount: 0,
        updateCount: 0,
        skipCount: 0,
        matchedCount: 0,
        missingRequiredCount: mappingInfo.missingRequiredFields.length,
        invalidTypeCount: 0,
        invalidFkCount: 0
      },
      rows: [],
      fieldDiffs: []
    };
  }

  if (mappingInfo.missingRequiredFields.length > 0) {
    return {
      category,
      duplicateMode,
      headers,
      mappingInfo,
      canProceed: false,
      blockingReason: `Missing required column mappings: ${mappingInfo.missingRequiredFields.map(f => f.label).join(', ')}.`,
      summary: {
        totalRows: rows.length,
        validRows: 0,
        warningRows: 0,
        errorRows: rows.length,
        duplicateRows: 0,
        createCount: 0,
        updateCount: 0,
        skipCount: 0,
        matchedCount: 0,
        missingRequiredCount: mappingInfo.missingRequiredFields.length,
        invalidTypeCount: 0,
        invalidFkCount: 0
      },
      rows: [],
      fieldDiffs: []
    };
  }

  const headerIndex = new Map(headers.map((h, i) => [h, i]));
  const targetToHeader = new Map<string, string>();
  Object.entries(activeMap).forEach(([h, t]) => {
    if (t) targetToHeader.set(t, h);
  });
  const srcCol = (k: string) => targetToHeader.get(k) || k;

  const existingDeptsByCode = new Map(storeSnapshot.departments.map(d => [d.code.trim().toUpperCase(), d]));
  const existingDeptsByName = new Map(storeSnapshot.departments.map(d => [d.name.trim().toLowerCase(), d]));
  const existingRoomsByCode = new Map(storeSnapshot.rooms.filter(r => r.type !== 'lab').map(r => [r.code.trim().toUpperCase(), r]));
  const existingLabsByCode = new Map(storeSnapshot.rooms.filter(r => r.type === 'lab').map(r => [r.code.trim().toUpperCase(), r]));
  const existingAllRoomsByCode = new Map(storeSnapshot.rooms.map(r => [r.code.trim().toUpperCase(), r]));
  const existingInstByEmail = new Map(storeSnapshot.instructors.map(i => [i.email.trim().toLowerCase(), i]));
  const existingCoursesByCode = new Map(storeSnapshot.courses.map(c => [c.code.trim().toUpperCase(), c]));
  const existingGroupsByCode = new Map(storeSnapshot.studentGroups.map(g => [g.code.trim().toUpperCase(), g]));
  const existingSectionsByKey = new Map(
    storeSnapshot.sections.map(s => {
      const cCode = storeSnapshot.courses.find(c => c.id === s.courseId)?.code.toUpperCase() || s.courseId;
      const gCode = storeSnapshot.studentGroups.find(g => g.id === s.studentGroupId)?.code.toUpperCase() || s.studentGroupId;
      return [`${cCode}::${gCode}::${s.sectionNumber.toUpperCase()}::${(s.sessionType || 'Lecture').toLowerCase()}`, s];
    })
  );

  // Staged within-file lookups so multi-row imports resolve intra-file keys accurately
  const stagedDeptCodes = new Set(existingDeptsByCode.keys());
  const stagedDeptNames = new Set(existingDeptsByName.keys());
  const stagedCourseCodes = new Set(existingCoursesByCode.keys());
  const stagedGroupCodes = new Set(existingGroupsByCode.keys());
  const inFileKeys = new Map<string, number>();

  const hasDept = (k: string) => stagedDeptCodes.has(k.trim().toUpperCase()) || stagedDeptNames.has(k.trim().toLowerCase());

  const validatedRows: ValidatedRow[] = [];
  const fieldDiffs: FieldDiffEntry[] = [];

  let missingRequiredCount = 0;
  let invalidTypeCount = 0;
  let invalidFkCount = 0;
  let duplicateRows = 0;
  let warningRows = 0;
  let errorRows = 0;
  let createCount = 0;
  let updateCount = 0;
  let skipCount = 0;

  rows.forEach((rawCells, idx) => {
    const rowNumber = idx + 2;
    const originalData: Record<string, string> = {};
    headers.forEach((h, i) => {
      originalData[h] = rawCells[i] ?? '';
    });
    const mappedData: Record<string, string> = {};
    Object.entries(activeMap).forEach(([h, tgt]) => {
      if (tgt) {
        const cIdx = headerIndex.get(h) ?? -1;
        mappedData[tgt] = cIdx >= 0 ? (rawCells[cIdx] ?? '').trim() : '';
      }
    });

    const errors: ValidationIssue[] = [];
    const warnings: Array<{ column: string; targetField: string; message: string }> = [];

    const addErr = (
      targetField: string,
      kind: ValidationIssue['kind'],
      message: string,
      suggestion: string
    ) => {
      if (kind === 'missing_required') missingRequiredCount++;
      else if (kind === 'invalid_type') invalidTypeCount++;
      else if (kind === 'invalid_fk') invalidFkCount++;
      errors.push({ column: srcCol(targetField), targetField, kind, message, suggestion });
    };

    const addWarn = (targetField: string, message: string) => {
      warnings.push({ column: srcCol(targetField), targetField, message });
    };

    let action: ValidatedRow['action'] = 'create';
    let identifier = `Row ${rowNumber}`;

    if (category === 'departments') {
      const code = (mappedData.code || '').toUpperCase();
      const name = mappedData.name || '';
      const school = mappedData.school || 'Engineering & Computing';
      identifier = code || name || identifier;

      if (!code) addErr('code', 'missing_required', 'Department code is required.', 'Enter a short department code (e.g., CS).');
      if (!name) addErr('name', 'missing_required', 'Department name is required.', 'Enter the full department title.');

      if (code) {
        const dupKey = `dept:${code}`;
        if (inFileKeys.has(dupKey)) {
          duplicateRows++;
          if (duplicateMode === 'stop') {
            addErr('code', 'duplicate', `Duplicate department "${code}" already appears on row ${inFileKeys.get(dupKey)}.`, 'Remove duplicate row or choose Skip/Update mode.');
          } else if (duplicateMode === 'skip') {
            action = 'skip';
            addWarn('code', `Duplicate in CSV (first seen at line ${inFileKeys.get(dupKey)}); row will be skipped.`);
          }
        } else {
          inFileKeys.set(dupKey, rowNumber);
        }

        const ex = existingDeptsByCode.get(code);
        if (errors.length === 0 && ex && action !== 'skip') {
          duplicateRows++;
          if (duplicateMode === 'stop') {
            addErr('code', 'duplicate', `Department "${code}" already exists in catalog.`, 'Switch duplicate handling to Skip or Update.');
          } else if (duplicateMode === 'skip') {
            action = 'skip';
            addWarn('code', `Department "${code}" already exists; row skipped.`);
          } else {
            action = 'update';
            const diffs = [
              ...(ex.name !== name ? [{ field: 'name', label: 'Department Name', before: ex.name, after: name }] : []),
              ...(ex.school !== school ? [{ field: 'school', label: 'School / Faculty', before: ex.school, after: school }] : [])
            ];
            fieldDiffs.push({ row: rowNumber, identifier: code, entity: 'Department', diffs });
          }
        } else if (errors.length === 0 && action === 'create') {
          stagedDeptCodes.add(code);
          stagedDeptNames.add(name.toLowerCase());
        }
      }
    } else if (category === 'rooms') {
      const code = (mappedData.code || '').toUpperCase();
      const name = mappedData.name || code;
      const capRaw = mappedData.capacity || '';
      const typeRaw = (mappedData.type || 'lecture').toLowerCase();
      const availRaw = mappedData.isAvailable || '';
      identifier = code || identifier;

      if (!code) addErr('code', 'missing_required', 'Room code is required.', 'Provide a room code (e.g., HALL-101).');
      let cap = 60;
      if (!capRaw) {
        addErr('capacity', 'missing_required', 'Seating capacity is required.', 'Enter a positive integer capacity.');
      } else {
        try {
          cap = parseStrictInt(capRaw, 'Seating capacity', 1, 2000);
          if (cap > 500) addWarn('capacity', `Unusually large room capacity (${cap} seats).`);
        } catch (e) {
          addErr('capacity', 'invalid_type', (e as Error).message, 'Use an integer between 1 and 2000.');
        }
      }
      if (mappedData.floor) {
        try {
          parseStrictInt(mappedData.floor, 'Floor', -5, 100);
        } catch (e) {
          addErr('floor', 'invalid_type', (e as Error).message, 'Enter a valid floor integer.');
        }
      }
      if (typeRaw && !['lecture', 'classroom', 'hall', 'theory', 'seminar', 'tutorial', 'auditorium', 'amphitheater'].includes(typeRaw)) {
        if (typeRaw.includes('lab')) {
          addErr('type', 'invalid_type', `"${typeRaw}" should be imported under the Laboratories category.`, 'Use lecture/seminar/auditorium or switch category to Laboratories.');
        } else {
          addErr('type', 'invalid_type', `Unsupported room type "${typeRaw}".`, 'Allowed: lecture, seminar, auditorium.');
        }
      }
      if (availRaw) {
        try {
          parseStrictBool(availRaw, true);
        } catch (e) {
          addErr('isAvailable', 'invalid_type', (e as Error).message, 'Use yes/no or true/false.');
        }
      }

      if (code) {
        const dupKey = `room:${code}`;
        if (inFileKeys.has(dupKey)) {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('code', 'duplicate', `Duplicate room "${code}" on row ${inFileKeys.get(dupKey)}.`, 'Remove duplicate or choose Skip/Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('code', `Duplicate in CSV (line ${inFileKeys.get(dupKey)}); skipped.`); }
        } else inFileKeys.set(dupKey, rowNumber);

        const ex = existingRoomsByCode.get(code);
        if (errors.length === 0 && ex && action !== 'skip') {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('code', 'duplicate', `Room "${code}" already exists.`, 'Switch duplicate handling to Skip or Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('code', `Room "${code}" already exists; skipped.`); }
          else {
            action = 'update';
            const diffs = [
              ...(ex.name !== name ? [{ field: 'name', label: 'Room Name', before: ex.name, after: name }] : []),
              ...(ex.capacity !== cap ? [{ field: 'capacity', label: 'Capacity', before: ex.capacity, after: cap }] : [])
            ];
            fieldDiffs.push({ row: rowNumber, identifier: code, entity: 'Classroom', diffs });
          }
        }
      }
    } else if (category === 'laboratories') {
      const code = (mappedData.code || '').toUpperCase();
      const name = mappedData.name || '';
      const capRaw = mappedData.capacity || '';
      const deptRaw = mappedData.departmentCode || '';
      const engRaw = mappedData.assignedLabEngineer || '';
      const availRaw = mappedData.isAvailable || '';
      identifier = code || identifier;

      if (!code) addErr('code', 'missing_required', 'Lab code is required.', 'Provide a unique laboratory code (e.g., LAB-201).');
      if (!name) addErr('name', 'missing_required', 'Laboratory name is required.', 'Provide a descriptive lab name.');
      let cap = 40;
      if (!capRaw) {
        addErr('capacity', 'missing_required', 'Lab capacity is required.', 'Enter workstation/seating count.');
      } else {
        try {
          cap = parseStrictInt(capRaw, 'Lab capacity', 1, 500);
        } catch (e) {
          addErr('capacity', 'invalid_type', (e as Error).message, 'Use an integer between 1 and 500.');
        }
      }
      if (availRaw) {
        try {
          parseStrictBool(availRaw, true);
        } catch (e) {
          addErr('isAvailable', 'invalid_type', (e as Error).message, 'Use yes/no or true/false.');
        }
      }
      if (deptRaw && !hasDept(deptRaw)) {
        addErr('departmentCode', 'invalid_fk', `Department "${deptRaw}" does not exist.`, 'Create or import departments first.');
      }
      if (engRaw && engRaw.includes('@') && !EMAIL_REGEX.test(engRaw)) {
        addErr('assignedLabEngineer', 'invalid_type', `Invalid lab engineer email "${engRaw}".`, 'Provide a valid email address.');
      }

      if (code) {
        const dupKey = `lab:${code}`;
        if (inFileKeys.has(dupKey)) {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('code', 'duplicate', `Duplicate lab "${code}" on row ${inFileKeys.get(dupKey)}.`, 'Remove duplicate row or select Skip/Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('code', `Duplicate in CSV (line ${inFileKeys.get(dupKey)}); skipped.`); }
        } else inFileKeys.set(dupKey, rowNumber);

        const ex = existingLabsByCode.get(code);
        if (errors.length === 0 && ex && action !== 'skip') {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('code', 'duplicate', `Laboratory "${code}" already exists.`, 'Switch duplicate handling to Skip or Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('code', `Laboratory "${code}" already exists; skipped.`); }
          else {
            action = 'update';
            const diffs = [
              ...(ex.name !== name ? [{ field: 'name', label: 'Lab Name', before: ex.name, after: name }] : []),
              ...(ex.capacity !== cap ? [{ field: 'capacity', label: 'Capacity', before: ex.capacity, after: cap }] : [])
            ];
            fieldDiffs.push({ row: rowNumber, identifier: code, entity: 'Laboratory', diffs });
          }
        }
      }
    } else if (category === 'instructors') {
      const name = (mappedData.name || '').trim();
      const email = (mappedData.email || '').trim().toLowerCase();
      const deptRaw = (mappedData.departmentCode || '').trim();
      const title = mappedData.title || 'Assistant Professor';
      const roleRaw = (mappedData.staffRole || 'faculty').toLowerCase();
      const staffRole: 'faculty' | 'lab_engineer' = ['lab_engineer', 'lab engineer', 'engineer', 'demonstrator', 'ta'].includes(roleRaw)
        ? 'lab_engineer'
        : 'faculty';
      const wkRaw = mappedData.maxWeeklyHours || '';
      const dayRaw = mappedData.maxDailyClasses || '';
      const qualRaw = splitList(mappedData.qualifiedCourses || '');
      identifier = name || email || identifier;

      if (!name) addErr('name', 'missing_required', 'Instructor name is required.', 'Provide full name.');
      if (email && !EMAIL_REGEX.test(email)) addErr('email', 'invalid_type', `"${email}" is not a valid email address.`, 'Provide valid optional email or leave blank.');

      if (roleRaw && !['faculty', 'professor', 'lecturer', 'instructor', 'teacher', 'lab_engineer', 'lab engineer', 'engineer', 'demonstrator', 'ta'].includes(roleRaw)) {
        addErr('staffRole', 'invalid_type', `Unsupported staff role "${roleRaw}".`, 'Use faculty or lab_engineer.');
      }
      let maxWk = staffRole === 'lab_engineer' ? 18 : 15;
      if (wkRaw) {
        try {
          maxWk = parseStrictInt(wkRaw, 'Max weekly hours', 1, 50);
        } catch (e) {
          addErr('maxWeeklyHours', 'invalid_type', (e as Error).message, 'Enter integer 1–50.');
        }
      }
      if (dayRaw) {
        try {
          parseStrictInt(dayRaw, 'Max daily classes', 1, 10);
        } catch (e) {
          addErr('maxDailyClasses', 'invalid_type', (e as Error).message, 'Enter integer 1–10.');
        }
      }
      if (deptRaw && !hasDept(deptRaw)) {
        addErr('departmentCode', 'invalid_fk', `Department "${deptRaw}" does not exist.`, 'Import departments first.');
      }
      for (const cc of qualRaw) {
        if (!stagedCourseCodes.has(cc.toUpperCase())) {
          addErr('qualifiedCourses', 'invalid_fk', `Qualified course "${cc}" was not found in catalog.`, 'Import courses first or verify course code.');
        }
      }

      if (name) {
        const cleanNm = name.replace(/\s+/g, ' ').toLowerCase();
        const deptObj = deptRaw
          ? storeSnapshot.departments.find(d => d.code.toUpperCase() === deptRaw.toUpperCase() || d.name.toLowerCase() === deptRaw.toLowerCase())
          : undefined;
        const dupKey = email ? `inst:email:${email}` : `inst:name:${cleanNm}:${staffRole}:${deptObj?.id || deptRaw.toUpperCase()}`;
        const dupLabel = email || name;
        const dupField = email ? 'email' : 'name';
        if (inFileKeys.has(dupKey)) {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr(dupField, 'duplicate', `Duplicate staff entry "${dupLabel}" on row ${inFileKeys.get(dupKey)}.`, 'Remove duplicate row or choose Skip/Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn(dupField, `Duplicate staff entry in CSV (line ${inFileKeys.get(dupKey)}); skipped.`); }
        } else inFileKeys.set(dupKey, rowNumber);

        let ex = email ? existingInstByEmail.get(email) : undefined;
        if (!ex) {
          let nameCands = storeSnapshot.instructors.filter(
            i => i.name.trim().replace(/\s+/g, ' ').toLowerCase() === cleanNm && (i.staffRole || 'faculty') === staffRole
          );
          if (deptObj && nameCands.length > 1) {
            const deptCands = nameCands.filter(i => i.departmentId === deptObj.id);
            if (deptCands.length > 0) nameCands = deptCands;
          }
          if (email) {
            nameCands = nameCands.filter(i => !(i.email || '').trim());
          }
          if (nameCands.length > 1) {
            addErr('name', 'duplicate', `Multiple existing staff match "${name}".`, 'Specify department context or optional email to distinguish.');
          } else if (nameCands.length === 1) {
            ex = nameCands[0];
          }
        }
        if (errors.length === 0 && ex && action !== 'skip') {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr(dupField, 'duplicate', `Staff member "${dupLabel}" already exists.`, 'Switch duplicate handling to Skip or Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn(dupField, `Staff member "${dupLabel}" already exists; skipped.`); }
          else {
            action = 'update';
            const diffs = [
              ...(ex.name !== name ? [{ field: 'name', label: 'Full Name', before: ex.name, after: name }] : []),
              ...(ex.title !== title ? [{ field: 'title', label: 'Designation', before: ex.title, after: title }] : []),
              ...(wkRaw && ex.maxWeeklyHours !== maxWk ? [{ field: 'maxWeeklyHours', label: 'Max Weekly Hours', before: ex.maxWeeklyHours, after: maxWk }] : [])
            ];
            fieldDiffs.push({ row: rowNumber, identifier: dupLabel, entity: 'Instructor', diffs });
          }
        }
      }
    } else if (category === 'courses') {
      const code = (mappedData.code || '').toUpperCase();
      const title = mappedData.title || '';
      const deptRaw = mappedData.departmentCode || '';
      const ctypeRaw = (mappedData.courseType || '').toLowerCase();
      const crRaw = mappedData.creditHours || '';
      const lecRaw = mappedData.lectureCredits || '';
      const labRaw = mappedData.labCredits || '';
      identifier = code || identifier;

      if (!code) addErr('code', 'missing_required', 'Course code is required.', 'Enter a unique course code (e.g., CS-101).');
      if (!title) addErr('title', 'missing_required', 'Course title is required.', 'Enter the full course title.');
      if (deptRaw && !hasDept(deptRaw)) addErr('departmentCode', 'invalid_fk', `Department "${deptRaw}" does not exist.`, 'Create or import the department first.');

      const parsedCourseType = ctypeRaw ? normalizeCsvCourseType(ctypeRaw) : undefined;
      if (ctypeRaw && !parsedCourseType) {
        addErr('courseType', 'invalid_type', `Invalid course type "${ctypeRaw}".`, 'Use lecture, lab, lecture_lab, or extended_lecture.');
      }
      if (parsedCourseType === 'extended_lecture' && (mappedData.labEngineerName || mappedData.labEngineerEmail || mappedData.assignedLabEngineer)) {
        addWarn('labEngineerName', 'Extended Lecture courses use Faculty Instructors in classrooms; Lab Engineer is not required and will be ignored.');
      }
      if (mappedData.labSessionMode && !['continuous', 'split_allowed'].includes(mappedData.labSessionMode.toLowerCase())) {
        addErr('labSessionMode', 'invalid_type', `Invalid lab session mode "${mappedData.labSessionMode}".`, 'Use continuous or split_allowed.');
      }
      if (crRaw) {
        try {
          parseStrictInt(crRaw, 'Credit hours', 1, 6);
        } catch (e) {
          addErr('creditHours', 'invalid_type', (e as Error).message, 'Enter integer 1–6.');
        }
      }
      if (lecRaw) {
        try {
          parseStrictInt(lecRaw, 'Lecture credits', 0, 6);
        } catch (e) {
          addErr('lectureCredits', 'invalid_type', (e as Error).message, 'Enter integer 0–6.');
        }
      }
      if (labRaw) {
        try {
          parseStrictInt(labRaw, 'Lab credits', 0, 4);
        } catch (e) {
          addErr('labCredits', 'invalid_type', (e as Error).message, 'Enter integer 0–4.');
        }
      }
      if (mappedData.isCompulsory) {
        try {
          parseStrictBool(mappedData.isCompulsory, true);
        } catch (e) {
          addErr('isCompulsory', 'invalid_type', (e as Error).message, 'Use yes/no or true/false.');
        }
      }
      if (mappedData.isElective) {
        try {
          parseStrictBool(mappedData.isElective, false);
        } catch (e) {
          addErr('isElective', 'invalid_type', (e as Error).message, 'Use yes/no or true/false.');
        }
      }
      if (mappedData.semester) {
        try {
          parseStrictInt(mappedData.semester, 'Semester', 1, 16);
        } catch (e) {
          addErr('semester', 'invalid_type', (e as Error).message, 'Enter integer 1–16.');
        }
      }
      if (mappedData.instructorEmail && !EMAIL_REGEX.test(mappedData.instructorEmail)) {
        addErr('instructorEmail', 'invalid_type', `Invalid instructor email "${mappedData.instructorEmail}".`, 'Use format name@university.edu.');
      }
      if (mappedData.labEngineerEmail && !EMAIL_REGEX.test(mappedData.labEngineerEmail)) {
        addErr('labEngineerEmail', 'invalid_type', `Invalid lab engineer email "${mappedData.labEngineerEmail}".`, 'Use format name@university.edu.');
      }

      if (code) {
        const dupKey = `course:${code}`;
        if (inFileKeys.has(dupKey)) {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('code', 'duplicate', `Duplicate course "${code}" on row ${inFileKeys.get(dupKey)}.`, 'Remove duplicate row or select Skip/Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('code', `Duplicate in CSV (line ${inFileKeys.get(dupKey)}); skipped.`); }
        } else inFileKeys.set(dupKey, rowNumber);

        const ex = existingCoursesByCode.get(code);
        if (errors.length === 0 && ex && action !== 'skip') {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('code', 'duplicate', `Course "${code}" already exists.`, 'Switch duplicate handling to Skip or Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('code', `Course "${code}" already exists; skipped.`); }
          else {
            action = 'update';
            const nextCr = crRaw ? Number(crRaw) : ex.creditHours;
            const diffs = [
              ...(ex.title !== title ? [{ field: 'title', label: 'Course Title', before: ex.title, after: title }] : []),
              ...(ex.creditHours !== nextCr ? [{ field: 'creditHours', label: 'Credit Hours', before: ex.creditHours, after: nextCr }] : [])
            ];
            fieldDiffs.push({ row: rowNumber, identifier: code, entity: 'Course', diffs });
          }
        } else if (errors.length === 0 && action === 'create') {
          stagedCourseCodes.add(code);
        }
      }
    } else if (category === 'cohorts') {
      const code = (mappedData.code || '').toUpperCase();
      const name = mappedData.name || `Cohort ${code}`;
      const deptRaw = (mappedData.departmentCode || '').toUpperCase();
      const sizeRaw = mappedData.size || '';
      const homeRoom = (mappedData.homeRoom || '').toUpperCase();
      identifier = code || identifier;

      if (!code) addErr('code', 'missing_required', 'Batch/section code is required.', 'Enter code (e.g., 2K24-CS-A).');
      if (!deptRaw) addErr('departmentCode', 'missing_required', 'Department code is required.', 'Enter an existing department code.');
      else if (!hasDept(deptRaw)) addErr('departmentCode', 'invalid_fk', `Department "${deptRaw}" does not exist.`, 'Import departments first.');

      let size = 45;
      if (!sizeRaw) addErr('size', 'missing_required', 'Student count is required.', 'Enter integer >= 1.');
      else {
        try {
          size = parseStrictInt(sizeRaw, 'Student count', 1, 1000);
        } catch (e) {
          addErr('size', 'invalid_type', (e as Error).message, 'Enter integer 1–1000.');
        }
      }
      if (mappedData.year) {
        try {
          parseStrictInt(mappedData.year, 'Academic year', 1, 8);
        } catch (e) {
          addErr('year', 'invalid_type', (e as Error).message, 'Enter integer 1–8.');
        }
      }
      if (mappedData.semester) {
        try {
          parseStrictInt(mappedData.semester, 'Semester', 1, 16);
        } catch (e) {
          addErr('semester', 'invalid_type', (e as Error).message, 'Enter integer 1–16.');
        }
      }
      if (homeRoom && !existingAllRoomsByCode.has(homeRoom)) {
        addErr('homeRoom', 'invalid_fk', `Home room "${homeRoom}" does not exist.`, 'Import rooms/labs first or clear home_room.');
      }

      if (code) {
        const dupKey = `batch:${code}`;
        if (inFileKeys.has(dupKey)) {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('code', 'duplicate', `Duplicate batch "${code}" on row ${inFileKeys.get(dupKey)}.`, 'Remove duplicate row or choose Skip/Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('code', `Duplicate in CSV (line ${inFileKeys.get(dupKey)}); skipped.`); }
        } else inFileKeys.set(dupKey, rowNumber);

        const ex = existingGroupsByCode.get(code);
        if (errors.length === 0 && ex && action !== 'skip') {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('code', 'duplicate', `Batch "${code}" already exists.`, 'Switch duplicate handling to Skip or Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('code', `Batch "${code}" already exists; skipped.`); }
          else {
            action = 'update';
            const diffs = [
              ...(ex.name !== name ? [{ field: 'name', label: 'Batch Name', before: ex.name, after: name }] : []),
              ...(ex.size !== size ? [{ field: 'size', label: 'Student Count', before: ex.size, after: size }] : [])
            ];
            fieldDiffs.push({ row: rowNumber, identifier: code, entity: 'Batch & Section', diffs });
          }
        } else if (errors.length === 0 && action === 'create') {
          stagedGroupCodes.add(code);
        }
      }
    } else if (category === 'enrollments') {
      const courseCode = (mappedData.courseCode || '').toUpperCase();
      const batchCode = (mappedData.batchCode || '').toUpperCase();
      const section = (mappedData.section || 'A').toUpperCase();
      const regNo = (mappedData.studentRegistrationNumber || '').toUpperCase();
      identifier = `${courseCode || '?'} -> ${batchCode || '?'}-${section}`;

      if (!courseCode) addErr('courseCode', 'missing_required', 'Course code is required.', 'Enter existing course code.');
      else if (!stagedCourseCodes.has(courseCode)) addErr('courseCode', 'invalid_fk', `Course "${courseCode}" does not exist.`, 'Import courses first.');

      if (!batchCode) addErr('batchCode', 'missing_required', 'Batch code is required.', 'Enter existing batch code.');
      else if (!stagedGroupCodes.has(batchCode)) addErr('batchCode', 'invalid_fk', `Batch "${batchCode}" does not exist.`, 'Import batches/sections first.');

      if (courseCode && batchCode) {
        const dupKey = `enr:${courseCode}:${batchCode}:${section}:${regNo}`;
        if (inFileKeys.has(dupKey)) {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('courseCode', 'duplicate', `Duplicate enrollment (${identifier}) on row ${inFileKeys.get(dupKey)}.`, 'Remove duplicate row.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('courseCode', `Duplicate enrollment in CSV; skipped.`); }
        } else inFileKeys.set(dupKey, rowNumber);
      }
    } else if (category === 'course_assignments') {
      const courseCode = (mappedData.courseCode || '').toUpperCase();
      const batchCode = (mappedData.batchCode || '').toUpperCase();
      const sectionCode = (mappedData.sectionCode || 'A').toUpperCase();
      const instEmail = (mappedData.instructorEmail || '').toLowerCase();
      const engEmail = (mappedData.labEngineerEmail || '').toLowerCase();
      const instRaw = instEmail || mappedData.instructorName || mappedData.instructor || '';
      const engRaw = engEmail || mappedData.labEngineerName || mappedData.labEngineer || '';
      const sessType = mappedData.sessionType || 'Theory';
      identifier = `${courseCode || '?'}/${batchCode || '?'}-${sectionCode}`;

      if (!courseCode) addErr('courseCode', 'missing_required', 'Course code is required.', 'Enter existing course code.');
      else if (!stagedCourseCodes.has(courseCode)) addErr('courseCode', 'invalid_fk', `Course "${courseCode}" does not exist.`, 'Import courses first.');

      if (!batchCode) addErr('batchCode', 'missing_required', 'Batch code is required.', 'Enter existing batch code.');
      else if (!stagedGroupCodes.has(batchCode)) addErr('batchCode', 'invalid_fk', `Batch "${batchCode}" does not exist.`, 'Import batches first.');

      if (instEmail && !EMAIL_REGEX.test(instEmail)) {
        addErr('instructorEmail', 'invalid_type', `Invalid instructor email "${instEmail}".`, 'Provide a valid institutional email.');
      }
      if (engEmail && !EMAIL_REGEX.test(engEmail)) {
        addErr('labEngineerEmail', 'invalid_type', `Invalid lab engineer email "${engEmail}".`, 'Provide a valid institutional email.');
      }
      if (!instRaw && !engRaw) {
        addWarn('instructor', 'No instructor or lab engineer specified; offering will remain unassigned until staff is assigned.');
      }

      const sessNorm = sessType.trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (sessType && !['theory', 'lecture', 'lab', 'laboratory', 'tutorial', 'extended_lecture', 'extendedlecture', 'extended'].includes(sessNorm)) {
        addErr('sessionType', 'invalid_type', `Invalid session type "${sessType}".`, 'Use Theory, Lab, Extended Lecture, or Tutorial.');
      }
      if (mappedData.sessionsPerWeek) {
        try {
          parseStrictInt(mappedData.sessionsPerWeek, 'Sessions per week', 1, 6);
        } catch (e) {
          addErr('sessionsPerWeek', 'invalid_type', (e as Error).message, 'Enter integer 1–6.');
        }
      }
      if (mappedData.durationMinutes) {
        try {
          parseStrictInt(mappedData.durationMinutes, 'Duration minutes', 30, 300);
        } catch (e) {
          addErr('durationMinutes', 'invalid_type', (e as Error).message, 'Enter integer 30–300.');
        }
      }
      if (mappedData.expectedStudents) {
        try {
          parseStrictInt(mappedData.expectedStudents, 'Expected students', 1, 1000);
        } catch (e) {
          addErr('expectedStudents', 'invalid_type', (e as Error).message, 'Enter integer 1–1000.');
        }
      }

      if (courseCode && batchCode) {
        const normType = normalizeCsvSessionKind(sessType).toLowerCase();
        const secKey = `${courseCode}::${batchCode}::${sectionCode}::${normType}`;
        const dupKey = `assign:${secKey}`;
        if (inFileKeys.has(dupKey)) {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('courseCode', 'duplicate', `Duplicate assignment (${identifier}) on row ${inFileKeys.get(dupKey)}.`, 'Remove duplicate row.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('courseCode', `Duplicate assignment in CSV; skipped.`); }
        } else inFileKeys.set(dupKey, rowNumber);

        const ex = existingSectionsByKey.get(secKey);
        if (errors.length === 0 && ex && action !== 'skip') {
          duplicateRows++;
          if (duplicateMode === 'stop') addErr('courseCode', 'duplicate', `Assignment ${identifier} already exists.`, 'Select Skip or Update.');
          else if (duplicateMode === 'skip') { action = 'skip'; addWarn('courseCode', `Assignment already exists; skipped.`); }
          else {
            action = 'update';
            const oldInstName = storeSnapshot.instructors.find(i => i.id === ex.instructorId)?.name || ex.instructorId;
            fieldDiffs.push({
              row: rowNumber,
              identifier,
              entity: 'Course Assignment',
              diffs: oldInstName !== instRaw ? [{ field: 'instructor', label: 'Instructor', before: oldInstName, after: instRaw }] : []
            });
          }
        }
      }
    } else if (category === 'all') {
      const hasAnyId = Boolean(
        mappedData.deptCode ||
          mappedData.roomCode ||
          mappedData.courseCode ||
          mappedData.instructorName ||
          mappedData.instructorEmail ||
          mappedData.cohortCode ||
          mappedData.batchCode
      );
      identifier = mappedData.courseCode || mappedData.roomCode || mappedData.cohortCode || mappedData.batchCode || mappedData.instructorEmail || mappedData.deptCode || identifier;
      if (!hasAnyId) {
        addErr('courseCode', 'missing_required', 'Row has no department, room, course, instructor, or batch/cohort value.', 'Populate at least one entity.');
      }
      if (mappedData.roomCapacity) {
        try {
          parseStrictInt(mappedData.roomCapacity, 'Room capacity', 1, 2000);
        } catch (e) {
          addErr('roomCapacity', 'invalid_type', (e as Error).message, 'Enter integer 1–2000.');
        }
      }
      if (mappedData.floor) {
        try {
          parseStrictInt(mappedData.floor, 'Floor', -5, 100);
        } catch (e) {
          addErr('floor', 'invalid_type', (e as Error).message, 'Enter integer -5–100.');
        }
      }
      if (mappedData.cohortSize) {
        try {
          parseStrictInt(mappedData.cohortSize, 'Cohort size', 1, 1000);
        } catch (e) {
          addErr('cohortSize', 'invalid_type', (e as Error).message, 'Enter integer 1–1000.');
        }
      }
      if (mappedData.year) {
        try {
          parseStrictInt(mappedData.year, 'Academic year', 1, 8);
        } catch (e) {
          addErr('year', 'invalid_type', (e as Error).message, 'Enter integer 1–8.');
        }
      }
      if (mappedData.semester) {
        try {
          parseStrictInt(mappedData.semester, 'Semester', 1, 16);
        } catch (e) {
          addErr('semester', 'invalid_type', (e as Error).message, 'Enter integer 1–16.');
        }
      }
      if (mappedData.instructorEmail && !EMAIL_REGEX.test(mappedData.instructorEmail)) {
        addErr('instructorEmail', 'invalid_type', `Invalid email "${mappedData.instructorEmail}".`, 'Provide valid email.');
      }
      if (mappedData.labEngineerEmail && !EMAIL_REGEX.test(mappedData.labEngineerEmail)) {
        addErr('labEngineerEmail', 'invalid_type', `Invalid lab engineer email "${mappedData.labEngineerEmail}".`, 'Provide valid email.');
      }
      if (mappedData.maxWeeklyHours) {
        try {
          parseStrictInt(mappedData.maxWeeklyHours, 'Max weekly hours', 1, 50);
        } catch (e) {
          addErr('maxWeeklyHours', 'invalid_type', (e as Error).message, 'Enter integer 1–50.');
        }
      }
      if (mappedData.maxDailyClasses) {
        try {
          parseStrictInt(mappedData.maxDailyClasses, 'Max daily classes', 1, 10);
        } catch (e) {
          addErr('maxDailyClasses', 'invalid_type', (e as Error).message, 'Enter integer 1–10.');
        }
      }
      if (mappedData.isElective) {
        try {
          parseStrictBool(mappedData.isElective, false);
        } catch (e) {
          addErr('isElective', 'invalid_type', (e as Error).message, 'Use yes/no or true/false.');
        }
      }
      if (mappedData.isCompulsory) {
        try {
          parseStrictBool(mappedData.isCompulsory, true);
        } catch (e) {
          addErr('isCompulsory', 'invalid_type', (e as Error).message, 'Use yes/no or true/false.');
        }
      }
      if (mappedData.roomIsAvailable) {
        try {
          parseStrictBool(mappedData.roomIsAvailable, true);
        } catch (e) {
          addErr('roomIsAvailable', 'invalid_type', (e as Error).message, 'Use yes/no or true/false.');
        }
      }
      if (mappedData.sessionsPerWeek) {
        try {
          parseStrictInt(mappedData.sessionsPerWeek, 'Sessions per week', 1, 6);
        } catch (e) {
          addErr('sessionsPerWeek', 'invalid_type', (e as Error).message, 'Enter integer 1–6.');
        }
      }
      if (mappedData.durationMinutes) {
        try {
          parseStrictInt(mappedData.durationMinutes, 'Duration minutes', 30, 300);
        } catch (e) {
          addErr('durationMinutes', 'invalid_type', (e as Error).message, 'Enter integer 30–300.');
        }
      }
      if (mappedData.expectedStudents) {
        try {
          parseStrictInt(mappedData.expectedStudents, 'Expected students', 1, 1000);
        } catch (e) {
          addErr('expectedStudents', 'invalid_type', (e as Error).message, 'Enter integer 1–1000.');
        }
      }
      if (mappedData.courseType && !normalizeCsvCourseType(mappedData.courseType)) {
        addErr('courseType', 'invalid_type', `Invalid course type "${mappedData.courseType}".`, 'Use lecture, lab, lecture_lab, or extended_lecture.');
      }
      if (mappedData.sessionType) {
        const sNorm = mappedData.sessionType.trim().toLowerCase().replace(/[\s-]+/g, '_');
        if (!['theory', 'lecture', 'lab', 'laboratory', 'tutorial', 'extended_lecture', 'extendedlecture', 'extended'].includes(sNorm)) {
          addErr('sessionType', 'invalid_type', `Invalid session type "${mappedData.sessionType}".`, 'Use Theory, Lab, Extended Lecture, or Tutorial.');
        }
      }
    }

    let status: ValidatedRowStatus = 'ready';
    if (errors.length > 0) {
      status = 'error';
      action = 'failed';
      errorRows++;
    } else if (action === 'skip') {
      status = 'duplicate_skip';
      skipCount++;
      if (warnings.length > 0) warningRows++;
    } else if (action === 'update') {
      status = 'duplicate_update';
      updateCount++;
      if (warnings.length > 0) warningRows++;
    } else {
      status = warnings.length > 0 ? 'warning' : 'ready';
      createCount++;
      if (warnings.length > 0) warningRows++;
    }

    validatedRows.push({
      rowNumber,
      identifier,
      status,
      action,
      originalData,
      mappedData,
      errors,
      warnings
    });
  });

  const canProceed =
    duplicateMode === 'stop'
      ? errorRows === 0
      : createCount + updateCount > 0 || errorRows === 0;

  let blockingReason: string | null = null;
  if (duplicateMode === 'stop' && errorRows > 0) {
    blockingReason = `${errorRows} row(s) have blocking errors or duplicate conflicts under Stop & Resolve mode.`;
  } else if (createCount + updateCount === 0 && errorRows > 0) {
    blockingReason = 'All rows failed validation; fix the highlighted errors or download the Error CSV.';
  }

  return {
    category,
    duplicateMode,
    headers,
    mappingInfo,
    canProceed,
    blockingReason,
    summary: {
      totalRows: rows.length,
      validRows: createCount + updateCount,
      warningRows,
      errorRows,
      duplicateRows,
      createCount,
      updateCount,
      skipCount,
      matchedCount: 0,
      missingRequiredCount,
      invalidTypeCount,
      invalidFkCount
    },
    rows: validatedRows,
    fieldDiffs
  };
}

export function buildErrorReportCsv(headers: string[], rows: ValidatedRow[]): string {
  const escape = (v: unknown) => {
    const str = String(v ?? '');
    if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const headerLine = ['row_number', 'status', 'error_columns', 'problem', 'suggested_correction', ...headers]
    .map(escape)
    .join(',');
  const errorLines = rows
    .filter(r => r.status === 'error' || r.errors.length > 0)
    .map(r => {
      const cols = Array.from(new Set(r.errors.map(e => e.column).filter(Boolean))).join('; ');
      const problems = r.errors.map(e => e.message).join(' | ');
      const fixes = Array.from(new Set(r.errors.map(e => e.suggestion).filter(Boolean))).join(' | ');
      return [
        r.rowNumber,
        r.status,
        cols,
        problems,
        fixes,
        ...headers.map(h => r.originalData[h] ?? '')
      ]
        .map(escape)
        .join(',');
    });
  return [headerLine, ...errorLines].join('\n') + '\n';
}

export function buildStorePayloadFromValidatedRows(report: ValidationReport): {
  duplicateMode: DuplicateHandlingMode;
  departments: Array<{ code: string; name: string; school?: string; subDepartments?: string[] }>;
  rooms: Array<{ code: string; name?: string; capacity: number; type: RoomType; buildingName?: string; equipment?: string[]; isAvailable?: boolean; assignedLabEngineerKey?: string }>;
  laboratories: Array<{ code: string; name: string; capacity: number; buildingName?: string; labCategory?: string; departmentKey?: string; assignedLabEngineerKey?: string; equipment?: string[]; isAvailable?: boolean }>;
  courses: Array<{ code: string; title: string; courseType?: CourseType; creditHours?: number; lectureCredits?: number; labCredits?: number; isElective?: boolean; electivePoolName?: string; departmentKey?: string; subDepartment?: string; assignedInstructorKey?: string; assignedLabEngineerKey?: string; requiredRoomType?: RoomType; labSessionMode?: 'continuous' | 'split_allowed' }>;
  instructors: Array<{ name: string; email: string; title?: string; staffRole?: StaffRole; subDepartment?: string; qualifiedCourseCodes?: string[]; maxWeeklyHours?: number; departmentKey?: string }>;
  cohorts: Array<{ code: string; name?: string; batchCode?: string; section?: string; size?: number; year?: number; semester?: number; homeRoom?: string; departmentKey?: string }>;
  enrollments: Array<{ courseCode: string; batchCode: string; section?: string }>;
  courseAssignments: Array<{ courseCode: string; batchCode: string; sectionCode?: string; instructorKey: string; labEngineerKey?: string; sessionType?: SessionKind; sessionsPerWeek?: number; expectedStudents?: number }>;
} {
  const departments: Array<{ code: string; name: string; school?: string; subDepartments?: string[] }> = [];
  const rooms: Array<{ code: string; name?: string; capacity: number; type: RoomType; buildingName?: string; equipment?: string[]; isAvailable?: boolean; assignedLabEngineerKey?: string }> = [];
  const laboratories: Array<{ code: string; name: string; capacity: number; buildingName?: string; labCategory?: string; departmentKey?: string; assignedLabEngineerKey?: string; equipment?: string[]; isAvailable?: boolean }> = [];
  const courses: Array<{ code: string; title: string; courseType?: CourseType; creditHours?: number; lectureCredits?: number; labCredits?: number; isElective?: boolean; electivePoolName?: string; departmentKey?: string; subDepartment?: string; assignedInstructorKey?: string; assignedLabEngineerKey?: string; requiredRoomType?: RoomType; labSessionMode?: 'continuous' | 'split_allowed' }> = [];
  const instructors: Array<{ name: string; email: string; title?: string; staffRole?: StaffRole; subDepartment?: string; qualifiedCourseCodes?: string[]; maxWeeklyHours?: number; departmentKey?: string }> = [];
  const cohorts: Array<{ code: string; name?: string; batchCode?: string; section?: string; size?: number; year?: number; semester?: number; homeRoom?: string; departmentKey?: string }> = [];
  const enrollments: Array<{ courseCode: string; batchCode: string; section?: string }> = [];
  const courseAssignments: Array<{ courseCode: string; batchCode: string; sectionCode?: string; instructorKey: string; labEngineerKey?: string; sessionType?: SessionKind; sessionsPerWeek?: number; expectedStudents?: number }> = [];

  report.rows
    .filter(r => r.action === 'create' || r.action === 'update')
    .forEach(r => {
      const m = r.mappedData;
      if (report.category === 'departments') {
        departments.push({
          code: (m.code || '').toUpperCase(),
          name: m.name || '',
          school: m.school || undefined,
          subDepartments: m.subDepartments ? splitList(m.subDepartments) : undefined
        });
      } else if (report.category === 'rooms') {
        const rawT = (m.type || 'lecture').toLowerCase();
        const type: RoomType = rawT === 'seminar' ? 'seminar' : 'lecture';
        rooms.push({
          code: (m.code || '').toUpperCase(),
          name: m.name || undefined,
          capacity: Number(m.capacity) || 60,
          type,
          buildingName: m.building || undefined,
          equipment: m.equipment ? splitList(m.equipment) : undefined,
          isAvailable: m.isAvailable ? ['true', 'yes', '1', 'y'].includes(m.isAvailable.toLowerCase()) : true
        });
      } else if (report.category === 'laboratories') {
        laboratories.push({
          code: (m.code || '').toUpperCase(),
          name: m.name || m.code || '',
          capacity: Number(m.capacity) || 40,
          buildingName: m.building || undefined,
          labCategory: m.labCategory || 'Computing',
          departmentKey: m.departmentCode || undefined,
          assignedLabEngineerKey: m.assignedLabEngineer || m.labEngineerEmail || undefined,
          equipment: m.equipment ? splitList(m.equipment) : undefined,
          isAvailable: m.isAvailable ? ['true', 'yes', '1', 'y'].includes(m.isAvailable.toLowerCase()) : true
        });
      } else if (report.category === 'instructors') {
        const roleRaw = (m.staffRole || 'faculty').toLowerCase();
        const staffRole: StaffRole = roleRaw.includes('lab') || roleRaw.includes('eng') ? 'lab_engineer' : 'faculty';
        instructors.push({
          name: m.name || '',
          email: (m.email || '').toLowerCase(),
          title: m.title || undefined,
          staffRole,
          subDepartment: m.subDepartment || undefined,
          qualifiedCourseCodes: m.qualifiedCourses ? splitList(m.qualifiedCourses) : undefined,
          maxWeeklyHours: m.maxWeeklyHours ? Number(m.maxWeeklyHours) : undefined,
          departmentKey: m.departmentCode || undefined
        });
      } else if (report.category === 'courses') {
        const parsedCourseType = normalizeCsvCourseType(m.courseType);
        const lecCr = m.lectureCredits ? Number(m.lectureCredits) : undefined;
        const labCr = m.labCredits ? Number(m.labCredits) : undefined;
        const isElec = m.isElective
          ? ['true', 'yes', '1', 'y'].includes(m.isElective.toLowerCase())
          : m.isCompulsory
          ? !['true', 'yes', '1', 'y'].includes(m.isCompulsory.toLowerCase())
          : false;
        courses.push({
          code: (m.code || '').toUpperCase(),
          title: m.title || '',
          courseType: parsedCourseType,
          creditHours: m.creditHours ? Number(m.creditHours) : undefined,
          lectureCredits: lecCr,
          labCredits: labCr,
          isElective: isElec,
          electivePoolName: m.electivePoolName || undefined,
          departmentKey: m.departmentCode || undefined,
          subDepartment: m.subDepartment || undefined,
          assignedInstructorKey: m.assignedInstructor || m.instructorName || m.instructorEmail || undefined,
          assignedLabEngineerKey:
            parsedCourseType === 'extended_lecture'
              ? undefined
              : m.assignedLabEngineer || m.labEngineerName || m.labEngineerEmail || undefined,
          requiredRoomType: parsedCourseType === 'lab' ? 'lab' : 'lecture',
          labSessionMode: m.labSessionMode?.toLowerCase() === 'split_allowed' ? 'split_allowed' : 'continuous'
        });
      } else if (report.category === 'cohorts') {
        cohorts.push({
          code: (m.code || '').toUpperCase(),
          name: m.name || undefined,
          batchCode: m.batchCode ? m.batchCode.toUpperCase() : undefined,
          section: m.section ? m.section.toUpperCase() : undefined,
          size: Number(m.size) || 45,
          year: m.year ? Number(m.year) : undefined,
          semester: m.semester ? Number(m.semester) : undefined,
          homeRoom: m.homeRoom || undefined,
          departmentKey: m.departmentCode || undefined
        });
      } else if (report.category === 'enrollments') {
        enrollments.push({
          courseCode: (m.courseCode || '').toUpperCase(),
          batchCode: (m.batchCode || '').toUpperCase(),
          section: (m.section || 'A').toUpperCase()
        });
      } else if (report.category === 'course_assignments') {
        const resolvedSession = normalizeCsvSessionKind(m.sessionType);
        courseAssignments.push({
          courseCode: (m.courseCode || '').toUpperCase(),
          batchCode: (m.batchCode || '').toUpperCase(),
          sectionCode: (m.sectionCode || 'A').toUpperCase(),
          instructorKey: m.instructorName || m.instructor || m.instructorEmail || '',
          labEngineerKey:
            resolvedSession === 'Extended Lecture'
              ? undefined
              : m.labEngineerName || m.labEngineer || m.labEngineerEmail || undefined,
          sessionType: resolvedSession,
          sessionsPerWeek: m.sessionsPerWeek ? Number(m.sessionsPerWeek) : undefined,
          expectedStudents: m.expectedStudents ? Number(m.expectedStudents) : undefined
        });
      } else if (report.category === 'all') {
        if (m.deptCode) {
          departments.push({
            code: m.deptCode.toUpperCase(),
            name: m.deptName || m.deptCode,
            school: m.school || undefined,
            subDepartments: m.subDepartments ? splitList(m.subDepartments) : undefined
          });
        }
        if (m.roomCode) {
          const isLab = (m.roomType || '').toLowerCase().includes('lab') || m.roomCode.toLowerCase().includes('lab') || Boolean(m.labCategory && !m.roomType);
          rooms.push({
            code: m.roomCode.toUpperCase(),
            name: m.roomName || m.roomCode,
            capacity: Number(m.roomCapacity) || 50,
            type: isLab ? 'lab' : (m.roomType?.toLowerCase() === 'seminar' ? 'seminar' : 'lecture'),
            buildingName: m.building || undefined,
            equipment: m.equipment ? splitList(m.equipment) : undefined,
            isAvailable: m.roomIsAvailable ? ['true', 'yes', '1', 'y'].includes(m.roomIsAvailable.toLowerCase()) : true,
            assignedLabEngineerKey: m.roomLabEngineer || undefined
          });
        }
        if (m.instructorName) {
          const name = m.instructorName.trim();
          const email = (m.instructorEmail || '').trim().toLowerCase();
          instructors.push({
            name,
            email,
            title: m.instructorTitle || undefined,
            staffRole: (m.staffRole || '').toLowerCase().includes('lab') ? 'lab_engineer' : 'faculty',
            subDepartment: m.instructorSubDepartment || undefined,
            qualifiedCourseCodes: m.qualifiedCourses ? splitList(m.qualifiedCourses) : undefined,
            maxWeeklyHours: m.maxWeeklyHours ? Number(m.maxWeeklyHours) : undefined,
            departmentKey: m.deptCode || undefined
          });
        }
        if (m.courseCode) {
          const parsedCourseType = normalizeCsvCourseType(m.courseType);
          const isElec = m.isElective
            ? ['true', 'yes', '1', 'y'].includes(m.isElective.toLowerCase())
            : m.isCompulsory
            ? !['true', 'yes', '1', 'y'].includes(m.isCompulsory.toLowerCase())
            : false;
          courses.push({
            code: m.courseCode.toUpperCase(),
            title: m.courseTitle || m.courseCode,
            courseType: parsedCourseType,
            creditHours: m.creditHours ? Number(m.creditHours) : undefined,
            lectureCredits: m.lectureCredits ? Number(m.lectureCredits) : undefined,
            labCredits: m.labCredits ? Number(m.labCredits) : undefined,
            isElective: isElec,
            electivePoolName: m.electivePoolName || undefined,
            departmentKey: m.deptCode || undefined,
            subDepartment: m.courseSubDepartment || undefined,
            assignedInstructorKey: m.assignedInstructor || m.instructorName || m.instructorEmail || undefined,
            assignedLabEngineerKey:
              parsedCourseType === 'extended_lecture'
                ? undefined
                : m.assignedLabEngineer || m.labEngineerName || m.labEngineerEmail || undefined,
            requiredRoomType: parsedCourseType === 'lab' ? 'lab' : 'lecture',
            labSessionMode: m.labSessionMode?.toLowerCase() === 'split_allowed' ? 'split_allowed' : 'continuous'
          });
        }
        const cohortRaw = (m.cohortCode || '').toUpperCase();
        const batchRaw = (m.batchCode || '').toUpperCase();
        const secRaw = (m.section || '').toUpperCase();
        const resolvedCohort =
          cohortRaw ||
          (batchRaw
            ? batchRaw.includes('-') && batchRaw.split('-').length >= 3
              ? batchRaw
              : `${batchRaw}${m.deptCode && !batchRaw.includes('-') ? `-${m.deptCode.toUpperCase()}` : ''}-${secRaw || 'A'}`
            : '');
        if (resolvedCohort) {
          cohorts.push({
            code: resolvedCohort,
            name: m.cohortName || undefined,
            batchCode: batchRaw || (resolvedCohort.includes('-') ? resolvedCohort.split('-')[0] : resolvedCohort),
            section: secRaw || (resolvedCohort.includes('-') ? resolvedCohort.split('-').slice(-1)[0] : 'A'),
            size: m.cohortSize ? Number(m.cohortSize) : 45,
            year: m.year ? Number(m.year) : undefined,
            semester: m.semester ? Number(m.semester) : undefined,
            homeRoom: m.homeRoom || undefined,
            departmentKey: m.deptCode || undefined
          });
        }
        if (m.courseCode && resolvedCohort) {
          enrollments.push({
            courseCode: m.courseCode.toUpperCase(),
            batchCode: resolvedCohort,
            section: secRaw || 'A'
          });
          const assignInst = m.assignedInstructor || m.instructorName || m.instructorEmail;
          const assignEng = m.assignedLabEngineer || m.labEngineerName || m.labEngineerEmail;
          const parsedCourseType = normalizeCsvCourseType(m.courseType);
          const resolvedSession: SessionKind = m.sessionType
            ? normalizeCsvSessionKind(m.sessionType)
            : parsedCourseType === 'extended_lecture'
            ? 'Extended Lecture'
            : parsedCourseType === 'lab'
            ? 'Lab'
            : 'Lecture';
          if (assignInst || assignEng || m.sessionType || m.sessionsPerWeek || parsedCourseType === 'extended_lecture') {
            courseAssignments.push({
              courseCode: m.courseCode.toUpperCase(),
              batchCode: resolvedCohort,
              sectionCode: secRaw || 'A',
              instructorKey: assignInst || '',
              labEngineerKey: resolvedSession === 'Extended Lecture' ? undefined : assignEng || undefined,
              sessionType: resolvedSession,
              sessionsPerWeek: m.sessionsPerWeek ? Number(m.sessionsPerWeek) : undefined,
              expectedStudents: m.expectedStudents ? Number(m.expectedStudents) : undefined
            });
          }
        }
      }
    });

  return {
    duplicateMode: report.duplicateMode,
    departments,
    rooms,
    laboratories,
    courses,
    instructors,
    cohorts,
    enrollments,
    courseAssignments
  };
}
