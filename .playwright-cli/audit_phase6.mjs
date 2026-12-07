import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');

const OUT_DIR = path.resolve('.playwright-cli');
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE_URL = 'http://localhost:3000';
const INST_ID = 'inst-northbridge';

function createFixture() {
  const institution = {
    id: INST_ID,
    universityId: INST_ID,
    name: 'Northbridge University of Engineering',
    universityName: 'Northbridge University of Engineering',
    code: 'NBUE',
    universityCode: 'NBUE',
    campusName: 'Main Campus',
    campusCode: 'MAIN',
    accreditation: 'HEC & PEC Accredited',
    academicYear: '2026–2027',
    currentTerm: 'Fall 2026',
    activeTermIds: ['term-fall-2026'],
    timetableManagementPolicy: 'whole_university',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    dayStartTime: '08:30',
    dayEndTime: '17:00',
    periodLengthMinutes: 50,
    shortBreakMinutes: 10,
    middayBreakEnabled: true,
    middayBreakStart: '13:00',
    middayBreakDuration: 60,
    labDurationMinutes: 180,
    isActive: true,
    onboardingCompleted: true
  };

  const terms = [
    {
      id: 'term-fall-2026',
      name: 'Fall 2026',
      code: 'FA26',
      startDate: '2026-09-01',
      endDate: '2027-01-15',
      status: 'active',
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      dayStartTime: '08:30',
      dayEndTime: '17:00',
      periodLengthMinutes: 50
    }
  ];

  const departments = [
    { id: 'dept-cs', code: 'CS', name: 'Computer Science', chairName: 'Dr. Kamran Malik' },
    { id: 'dept-ee', code: 'EE', name: 'Electrical Engineering', chairName: 'Dr. Nadia Qureshi' }
  ];

  const programs = [
    { id: 'prog-bscs', code: 'BSCS', name: 'BS Computer Science', departmentId: 'dept-cs', durationYears: 4 },
    { id: 'prog-bsee', code: 'BSEE', name: 'BS Electrical Engineering', departmentId: 'dept-ee', durationYears: 4 }
  ];

  const buildings = [{ id: 'bldg-academic', code: 'AB-1', name: 'Academic Block I', campusId: 'campus-main', floors: 4 }];
  const rooms = [
    { id: 'room-lh-101', code: 'AB1-101', name: 'Lecture Hall 101', buildingId: 'bldg-academic', type: 'classroom', capacity: 70, floor: 1 },
    { id: 'room-lh-204', code: 'AB1-204', name: 'Seminar Room 204', buildingId: 'bldg-academic', type: 'classroom', capacity: 60, floor: 2 },
    { id: 'room-lab-301', code: 'CS-LAB-1', name: 'Systems & Computing Lab 1', buildingId: 'bldg-academic', type: 'laboratory', capacity: 50, floor: 3 }
  ];

  const instructors = [
    {
      id: 'inst-ayesha',
      name: 'Dr. Ayesha Khan',
      email: 'ayesha.khan@northbridge.edu',
      departmentId: 'dept-cs',
      staffRole: 'faculty',
      designation: 'Associate Professor',
      maxWeeklyHours: 16,
      preferredDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      preferredStartTime: '08:30',
      preferredEndTime: '16:30',
      unavailableSlots: ['Thu 14:30'],
      maxConsecutiveHours: 3,
      maxDailyClasses: 4,
      preferCompactSchedule: true
    },
    {
      id: 'inst-bilal',
      name: 'Engr. Bilal Ahmed',
      email: 'bilal.ahmed@northbridge.edu',
      departmentId: 'dept-cs',
      staffRole: 'lab_engineer',
      designation: 'Senior Lab Engineer',
      maxWeeklyHours: 18,
      preferredDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
    }
  ];

  const studentGroups = [
    { id: 'batch-2k24-cs-a', code: '2K24-CS-A', name: 'BSCS 2K24 Section A', programId: 'prog-bscs', departmentId: 'dept-cs', departmentCode: 'CS', year: 2, semester: 4, section: 'A', size: 48, homeRoomId: 'room-lh-101' },
    { id: 'batch-2k24-cs-b', code: '2K24-CS-B', name: 'BSCS 2K24 Section B', programId: 'prog-bscs', departmentId: 'dept-cs', departmentCode: 'CS', year: 2, semester: 4, section: 'B', size: 46, homeRoomId: 'room-lh-204' },
    { id: 'batch-2k23-ee-a', code: '2K23-EE-A', name: 'BSEE 2K23 Section A', programId: 'prog-bsee', departmentId: 'dept-ee', departmentCode: 'EE', year: 3, semester: 6, section: 'A', size: 44, homeRoomId: 'room-lh-204' }
  ];

  const courses = [
    { id: 'course-cs201', code: 'CS-201', title: 'Data Structures & Algorithms', departmentId: 'dept-cs', programId: 'prog-bscs', lectureCredits: 3, labCredits: 1, credits: 4, assignedInstructorId: 'inst-ayesha', assignedLabEngineerId: 'inst-bilal' },
    { id: 'course-cs301', code: 'CS-301', title: 'Operating Systems', departmentId: 'dept-cs', programId: 'prog-bscs', lectureCredits: 3, labCredits: 0, credits: 3, assignedInstructorId: 'inst-ayesha' },
    { id: 'course-ee302', code: 'EE-302', title: 'Signals & Systems', departmentId: 'dept-ee', programId: 'prog-bsee', lectureCredits: 3, labCredits: 0, credits: 3, assignedInstructorId: 'inst-ayesha' }
  ];

  const timetableEntries = [
    { id: 'entry-1', course_session_id: 'sec-cs201-a-1', course_code: 'CS-201', batch_id: 'batch-2k24-cs-a', section_code: 'A', instructor_id: 'inst-ayesha', classroom_id: 'room-lh-101', day_of_week: 'Mon', start_time: '08:30', end_time: '09:20', duration_minutes: 50, session_type: 'Lecture', component_type: 'lecture', meeting_index: 0, slot_source: 'regular' },
    { id: 'entry-2', course_session_id: 'sec-cs201-a-2', course_code: 'CS-201', batch_id: 'batch-2k24-cs-a', section_code: 'A', instructor_id: 'inst-ayesha', classroom_id: 'room-lh-101', day_of_week: 'Wed', start_time: '10:30', end_time: '11:20', duration_minutes: 50, session_type: 'Lecture', component_type: 'lecture', meeting_index: 1, slot_source: 'regular' },
    { id: 'entry-3', course_session_id: 'sec-cs301-a-1', course_code: 'CS-301', batch_id: 'batch-2k24-cs-a', section_code: 'A', instructor_id: 'inst-ayesha', classroom_id: 'room-lh-204', day_of_week: 'Tue', start_time: '09:30', end_time: '10:20', duration_minutes: 50, session_type: 'Lecture', component_type: 'lecture', meeting_index: 0, slot_source: 'regular' },
    { id: 'entry-4', course_session_id: 'sec-cs201-lab-a', course_code: 'CS-201', batch_id: 'batch-2k24-cs-a', section_code: 'A', instructor_id: 'inst-ayesha', lab_engineer_id: 'inst-bilal', laboratory_id: 'room-lab-301', day_of_week: 'Thu', start_time: '08:30', end_time: '11:20', duration_minutes: 170, session_type: 'Lab', component_type: 'lab', meeting_index: 0, slot_source: 'regular' }
  ];

  const sections = [
    { id: 'sec-cs201-a-1', courseId: 'course-cs201', termId: 'term-fall-2026', sectionNumber: 'A', expectedEnrollment: 48, instructorId: 'inst-ayesha', programId: 'prog-bscs', studentGroupId: 'batch-2k24-cs-a', sessionType: 'Lecture', componentType: 'lecture', sessionsPerWeek: 1 },
    { id: 'sec-cs201-a-2', courseId: 'course-cs201', termId: 'term-fall-2026', sectionNumber: 'A', expectedEnrollment: 48, instructorId: 'inst-ayesha', programId: 'prog-bscs', studentGroupId: 'batch-2k24-cs-a', sessionType: 'Lecture', componentType: 'lecture', sessionsPerWeek: 1 },
    { id: 'sec-cs301-a-1', courseId: 'course-cs301', termId: 'term-fall-2026', sectionNumber: 'A', expectedEnrollment: 48, instructorId: 'inst-ayesha', programId: 'prog-bscs', studentGroupId: 'batch-2k24-cs-a', sessionType: 'Lecture', componentType: 'lecture', sessionsPerWeek: 1 },
    { id: 'sec-cs201-lab-a', courseId: 'course-cs201', termId: 'term-fall-2026', sectionNumber: 'A', expectedEnrollment: 48, instructorId: 'inst-ayesha', labEngineerId: 'inst-bilal', assignedLabId: 'room-lab-301', programId: 'prog-bscs', studentGroupId: 'batch-2k24-cs-a', sessionType: 'Lab', componentType: 'lab', spanSlots: 3, sessionsPerWeek: 1 }
  ];

  const scenarios = [
    { id: 'scen-fall-2026-pub', name: 'Fall 2026 Official Schedule', termId: 'term-fall-2026', status: 'published', createdAt: '2026-08-25T10:00:00Z', fitnessScore: 93.4, conflictsCount: 0, timetableEntries, assignments: {} },
    { id: 'scen-fall-2026-draft', name: 'Fall 2026 Draft Rev 2', termId: 'term-fall-2026', status: 'draft', createdAt: '2026-08-26T10:00:00Z', fitnessScore: 94.8, conflictsCount: 0, timetableEntries, assignments: {} }
  ];

  const workspace = {
    institution,
    timeStructure: { workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], dayStartTime: '08:30', dayEndTime: '17:00', periodLengthMinutes: 50, shortBreakMinutes: 10, middayBreakEnabled: true, middayBreakStart: '13:00', middayBreakDuration: 60, labDurationMinutes: 180 },
    campuses: [{ id: 'campus-main', name: 'Main Campus', code: 'MAIN' }],
    buildings,
    terms,
    departments,
    programs,
    rooms,
    courses,
    instructors,
    studentGroups,
    sections,
    scenarios,
    feedbackPolls: [],
    importHistory: []
  };

  const superAdminOverview = {
    stats: {
      totalUniversities: 2,
      activeUniversities: 2,
      inactiveUniversities: 0,
      onboardedUniversities: 1,
      pendingOnboardingUniversities: 1,
      totalUsers: 184,
      totalDepartments: 6,
      totalCourses: 42,
      totalPublishedTimetables: 2
    },
    universities: [
      {
        id: INST_ID,
        name: 'Northbridge University of Engineering',
        code: 'NBUE',
        campusCode: 'MAIN',
        campusName: 'Main Campus',
        accreditation: 'HEC & PEC Accredited',
        academicYear: '2026–2027',
        currentTerm: 'Fall 2026',
        registrarName: 'Dr.Tariq Mahmood',
        registrarEmail: 'registrar@northbridge.edu',
        isActive: true,
        isSample: false,
        createdAt: '2026-08-01T10:00:00Z',
        onboardingCompleted: true,
        onboardingProgress: { completed: true, readyToComplete: true, currentStep: 10, completedStepsCount: 10, totalSteps: 10, missingRequirements: [] },
        counts: { admins: 2, departments: 2, programs: 2, batches: 3, rooms: 2, labs: 1, terms: 1, instructors: 2, courses: 3, totalUsers: 142, activeUsers: 138, students: 120, brs: 4, departmentAdmins: 2, timetableVersions: 2, publishedTimetables: 1 },
        administrators: [{ id: 'u-admin-1', name: 'Dr. Tariq Mahmood', email: 'registrar@northbridge.edu', systemRole: 'university_admin', isActive: true }]
      },
      {
        id: 'inst-beacon',
        name: 'Beacon Institute of Technology',
        code: 'BIT',
        campusCode: 'NORTH',
        campusName: 'North Campus',
        accreditation: 'National Engineering Board',
        academicYear: '2026–2027',
        currentTerm: 'Fall 2026',
        registrarName: 'Sarah Iqbal',
        registrarEmail: 'admin@beacon.edu',
        isActive: true,
        isSample: false,
        createdAt: '2026-08-15T10:00:00Z',
        onboardingCompleted: false,
        onboardingProgress: { completed: false, readyToComplete: false, currentStep: 4, completedStepsCount: 3, totalSteps: 10, missingRequirements: ['Configure Rooms & Laboratories'] },
        counts: { admins: 1, departments: 4, programs: 3, batches: 4, rooms: 5, labs: 2, terms: 1, instructors: 8, courses: 12, totalUsers: 42, activeUsers: 40, students: 30, brs: 2, departmentAdmins: 1, timetableVersions: 0, publishedTimetables: 0 },
        administrators: [{ id: 'u-admin-2', name: 'Sarah Iqbal', email: 'admin@beacon.edu', systemRole: 'university_admin', isActive: true }]
      }
    ]
  };

  const validationReportsPayload = {
    reports: [
      {
        id: 'val-1',
        institution_id: INST_ID,
        timetable_version_id: 'scen-fall-2026-pub',
        validation_status: 'VALID',
        total_required_sessions: 4,
        total_scheduled_sessions: 4,
        total_unscheduled_sessions: 0,
        section_conflict_count: 0,
        instructor_conflict_count: 0,
        lab_engineer_conflict_count: 0,
        room_conflict_count: 0,
        invalid_duration_count: 0,
        credit_hour_fulfillment: {},
        staff_assignment_integrity: {},
        total_hard_violations: 0,
        total_warnings: 0,
        validation_timestamp: '2026-12-06T08:00:00Z',
        report_data: { isValid: true, hardViolationCount: 0, violations: [], creditSummary: {} },
        versionName: 'Fall 2026 Official Schedule',
        versionStatus: 'published',
        fitnessScore: 93.4
      }
    ],
    summary: { totalGenerated: 2, fullyValid: 2, withIssues: 0, incomplete: 0, latestTimestamp: '2026-12-06T08:00:00Z' }
  };

  const assignmentWorkspacePayload = {
    universityId: INST_ID,
    offerings: [
      {
        id: 'off-1',
        primarySessionId: 'sec-cs201-a-1',
        lectureSessionId: 'sec-cs201-a-1',
        labSessionId: 'sec-cs201-lab-a',
        termId: 'term-fall-2026',
        termName: 'Fall 2026',
        departmentId: 'dept-cs',
        departmentCode: 'CS',
        departmentName: 'Computer Science',
        cohortCode: '2K24-CS-A',
        programId: 'prog-bscs',
        programCode: 'BSCS',
        programName: 'BS Computer Science',
        batchId: 'batch-2k24-cs-a',
        batchCode: '2K24-CS-A',
        sectionCode: 'A',
        sectionLabel: '2K24-CS-A (Sec A)',
        courseId: 'course-cs201',
        courseCode: 'CS-201',
        courseTitle: 'Data Structures & Algorithms',
        courseType: 'core',
        creditHours: 4,
        lectureCredits: 3,
        labCredits: 1,
        lectureHours: 3,
        labHours: 3,
        totalWeeklyHours: 6,
        expectedStudents: 48,
        requiredEquipment: [],
        requiresLecture: true,
        requiresLab: true,
        instructorId: 'inst-ayesha',
        instructorName: 'Dr. Ayesha Khan',
        instructorCode: 'AK',
        labEngineerId: 'inst-bilal',
        labEngineerName: 'Engr. Bilal Ahmed',
        labEngineerCode: 'BA',
        assignedLabId: 'room-lab-301',
        assignedLabCode: 'CS-LAB-1',
        assignedLabName: 'Systems & Computing Lab 1',
        assignmentStatus: 'assigned',
        staffReady: true,
        valid: true,
        validationErrors: [],
        validationWarnings: [],
        missingFields: [],
        timetableImpact: { affectsDraft: false, affectsPublished: false, draftEntriesCount: 1, publishedEntriesCount: 1 },
        isLocked: false
      }
    ],
    summary: { totalOfferings: 1, completeCount: 1, generationReadyCount: 1, missingInstructorCount: 0, missingLabEngineerCount: 0, missingLaboratoryCount: 0, invalidCount: 0, partialCount: 0, unassignedCount: 0, labOfferingsCount: 1, unsyncedOfferingsCount: 0 },
    staffDirectory: [
      { id: 'inst-ayesha', name: 'Dr. Ayesha Khan', email: 'ayesha.khan@northbridge.edu', staffCode: 'AK', departmentId: 'dept-cs', departmentCode: 'CS', departmentName: 'Computer Science', designation: 'Associate Professor', staffRole: 'faculty', isActive: true, qualifiedCourseIds: ['course-cs201', 'course-cs301'], specializations: ['Algorithms'], maxWeeklyHours: 16, maxDailyClasses: 4, currentLectureHours: 6, currentLabHours: 0, currentWeeklyHours: 6, remainingCapacityHours: 10, utilizationPct: 38, assignedCoursesCount: 2, assignedSections: ['2K24-CS-A'], assignedCourses: ['CS-201', 'CS-301'], assignedOfferings: [], unavailableSlots: [], committedPublishedSlots: [] },
      { id: 'inst-bilal', name: 'Engr. Bilal Ahmed', email: 'bilal.ahmed@northbridge.edu', staffCode: 'BA', departmentId: 'dept-cs', departmentCode: 'CS', departmentName: 'Computer Science', designation: 'Senior Lab Engineer', staffRole: 'lab_engineer', isActive: true, qualifiedCourseIds: ['course-cs201'], specializations: ['Systems Lab'], maxWeeklyHours: 18, maxDailyClasses: 4, currentLectureHours: 0, currentLabHours: 3, currentWeeklyHours: 3, remainingCapacityHours: 15, utilizationPct: 17, assignedCoursesCount: 1, assignedSections: ['2K24-CS-A'], assignedCourses: ['CS-201'], assignedOfferings: [], unavailableSlots: [], committedPublishedSlots: [] }
    ],
    laboratories: [
      { id: 'room-lab-301', code: 'CS-LAB-1', name: 'Systems & Computing Lab 1', building: 'AB-1', departmentId: 'dept-cs', departmentCode: 'CS', capacity: 50, labCategory: 'Computing', equipment: ['Workstations'], isAvailable: true, isAccessible: true, assignedLabEngineerId: 'inst-bilal', assignedCoursesCount: 1 }
    ],
    hierarchy: {
      terms: [{ id: 'term-fall-2026', code: 'FA26', name: 'Fall 2026' }],
      departments: [{ id: 'dept-cs', code: 'CS', name: 'Computer Science' }],
      cohorts: ['2K24-CS-A'],
      programs: [{ id: 'prog-bscs', code: 'BSCS', name: 'BS Computer Science', departmentId: 'dept-cs' }],
      sections: [{ id: 'batch-2k24-cs-a', code: '2K24-CS-A', name: 'BSCS 2K24 Section A', sectionCode: 'A', departmentId: 'dept-cs', cohortCode: '2K24-CS-A', programId: 'prog-bscs', studentCount: 48 }]
    }
  };

  let notifications = [
    { id: 'notif-1', institution_id: INST_ID, recipient_user_id: null, recipient_role: 'all', title: 'Fall 2026 Schedule Verified', message: 'Automated validation confirmed zero hard conflicts across active batches.', notification_type: 'validation', is_read: false, created_at: '2026-12-06T09:15:00Z' }
  ];

  let polls = [
    {
      id: 'poll-1',
      title: 'Preferred Continuous Lab Window for CS-201L',
      description: 'Choose the 3-hour continuous block for Section A & B.',
      batchId: 'batch-2k24-cs-a',
      batchCode: '2K24-CS',
      batchName: 'BSCS 2K24',
      departmentCode: 'CS',
      targetScope: 'all_batches',
      termId: 'term-fall-2026',
      pollCategory: 'lab_timing_preferences',
      optimizerApprovalStatus: 'approved_for_optimizer',
      submittedByUserId: 'br-1',
      submittedByName: 'Hamza Raza',
      brGenderRole: 'male',
      status: 'Published',
      rejectionReason: null,
      resultVisibility: 'after_vote',
      startAt: '2026-12-01T08:00:00Z',
      endAt: '2026-12-20T17:00:00Z',
      publishedAt: '2026-12-01T08:30:00Z',
      closedAt: null,
      createdAt: '2026-12-01T07:45:00Z',
      updatedAt: '2026-12-05T10:00:00Z',
      isUpcoming: false,
      isExpired: false,
      isActiveVotingWindow: true,
      hasVoted: false,
      myVotedOptionId: null,
      myVotedAt: null,
      canViewResults: false,
      totalVotes: 64,
      options: [
        { id: 'opt-1', label: 'Morning Block (08:30 – 11:30)', sortOrder: 0, votes: null, percentage: null },
        { id: 'opt-2', label: 'Afternoon Block (14:00 – 17:00)', sortOrder: 1, votes: null, percentage: null }
      ],
      batchBreakdown: [
        { batchId: 'batch-2k24-cs-a', batchCode: '2K24-CS-A', batchName: 'Section A', studentCount: 48, votesCast: 34, participationRate: 71 }
      ]
    }
  ];

  const batches = [
    {
      id: 'batch-2k24-cs-a',
      code: '2K24-CS-A',
      name: 'BSCS 2K24 Section A',
      departmentCode: 'CS',
      year: 2,
      semester: 4,
      studentCount: 48,
      maleRepresentative: { assignmentId: 'am1', userId: 'br-1', name: 'Hamza Raza', email: 'hamza.raza@northbridge.edu', isActive: true, assignedAt: '2026-09-01T00:00:00Z' },
      femaleRepresentative: { assignmentId: 'af1', userId: 'br-2', name: 'Zainab Tariq', email: 'zainab.tariq@northbridge.edu', isActive: true, assignedAt: '2026-09-01T00:00:00Z' }
    }
  ];

  return {
    institution,
    workspace,
    superAdminOverview,
    validationReportsPayload,
    assignmentWorkspacePayload,
    get notifications() { return notifications; },
    setNotifications(n) { notifications = n; },
    get polls() { return polls; },
    setPolls(p) { polls = p; },
    batches
  };
}

const ROLE_USERS = {
  super_admin: { id: 'sa-1', name: 'Platform Director', email: 'superadmin@smartgrid.ai', role: 'Super Admin', systemRole: 'super_admin', institution: 'Northbridge University of Engineering', institutionId: INST_ID, isActive: true, onboardingCompleted: true, institutionActive: true, token: 'tok-sa' },
  university_admin: { id: 'ua-1', name: 'Dr. Tariq Mahmood', email: 'registrar@northbridge.edu', role: 'Registrar', systemRole: 'university_admin', institution: 'Northbridge University of Engineering', institutionId: INST_ID, isActive: true, onboardingCompleted: true, institutionActive: true, token: 'tok-ua' },
  timetable_manager: { id: 'tm-1', name: 'Imran Siddiqui', email: 'scheduler@northbridge.edu', role: 'Timetable Manager', systemRole: 'timetable_manager', institution: 'Northbridge University of Engineering', institutionId: INST_ID, isActive: true, onboardingCompleted: true, institutionActive: true, token: 'tok-tm' },
  department_admin: { id: 'da-1', name: 'Dr. Kamran Malik', email: 'cs.hod@northbridge.edu', role: 'Department Admin', systemRole: 'department_admin', departmentId: 'dept-cs', departmentName: 'Computer Science', institution: 'Northbridge University of Engineering', institutionId: INST_ID, isActive: true, onboardingCompleted: true, institutionActive: true, token: 'tok-da' },
  faculty: { id: 'fac-1', name: 'Dr. Ayesha Khan', email: 'ayesha.khan@northbridge.edu', role: 'Faculty', systemRole: 'faculty', departmentId: 'dept-cs', institution: 'Northbridge University of Engineering', institutionId: INST_ID, isActive: true, onboardingCompleted: true, institutionActive: true, token: 'tok-fac' },
  br: { id: 'br-1', name: 'Hamza Raza', email: 'hamza.raza@northbridge.edu', role: 'BR', systemRole: 'br', batchId: 'batch-2k24-cs-a', batchCode: '2K24-CS', brGenderRole: 'male', section: 'A', institution: 'Northbridge University of Engineering', institutionId: INST_ID, isActive: true, onboardingCompleted: true, institutionActive: true, token: 'tok-br' },
  student: { id: 'stu-1', name: 'Sara Tariq', email: 'sara.tariq@northbridge.edu', role: 'Student', systemRole: 'student', batchId: 'batch-2k24-cs-a', batchCode: '2K24-CS', section: 'A', registrationNumber: '2K24-CS-014', institution: 'Northbridge University of Engineering', institutionId: INST_ID, isActive: true, onboardingCompleted: true, institutionActive: true, token: 'tok-stu' }
};

async function attachApiMock(page, user, fixture) {
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    const method = req.method();
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

    if (pathname === '/api/auth/me') return json({ user });
    if (pathname === '/api/institutions') return json({ institutions: [fixture.institution] });
    if (pathname === `/api/institutions/${INST_ID}/workspace`) return json({ workspace: fixture.workspace });
    if (pathname === '/api/notifications' && method === 'GET') return json({ notifications: fixture.notifications });
    if (/^\/api\/notifications\/[^/]+\/read$/.test(pathname)) return json({ message: 'Read' });
    if (pathname === '/api/super-admin/overview') return json(fixture.superAdminOverview);
    if (/^\/api\/institutions\/[^/]+\/onboarding$/.test(pathname)) {
      return json({
        onboarding: { institutionId: INST_ID, completed: true, readyToComplete: true, currentStep: 10, completedStepsCount: 10, totalSteps: 10, steps: [], missingRequirements: [], counts: { admins: 1, departments: 2, programs: 2, batches: 3, rooms: 2, labs: 1, terms: 1, instructors: 2, courses: 3 } },
        institution: { id: INST_ID, name: 'Northbridge University of Engineering', code: 'NBUE', campusName: 'Main Campus', accreditation: 'HEC & PEC Accredited', academicYear: '2026–2027', registrarName: 'Dr. Tariq Mahmood', registrarEmail: 'registrar@northbridge.edu', timetableManagementPolicy: 'whole_university' },
        timeStructure: fixture.workspace.timeStructure,
        administrators: fixture.superAdminOverview.universities[0].administrators
      });
    }
    if (pathname === '/api/users') {
      return json({
        institutionId: INST_ID,
        users: [
          { id: 'ua-1', name: 'Dr. Tariq Mahmood', email: 'registrar@northbridge.edu', role: 'Registrar', systemRole: 'university_admin', institutionId: INST_ID, institution: 'Northbridge University', isActive: true },
          { id: 'da-1', name: 'Dr. Kamran Malik', email: 'cs.hod@northbridge.edu', role: 'Department Admin', systemRole: 'department_admin', departmentId: 'dept-cs', departmentName: 'Computer Science', institutionId: INST_ID, institution: 'Northbridge University', isActive: true },
          { id: 'fac-1', name: 'Dr. Ayesha Khan', email: 'ayesha.khan@northbridge.edu', role: 'Faculty', systemRole: 'faculty', departmentId: 'dept-cs', institutionId: INST_ID, institution: 'Northbridge University', isActive: true }
        ]
      });
    }
    if (pathname === '/api/audit-logs') {
      return json({
        auditLogs: [
          { id: 'log-1', institution_id: INST_ID, actor_name: 'Dr. Tariq Mahmood', actor_role: 'university_admin', action: 'PUBLISH_TIMETABLE', entity_type: 'timetable_version', summary: 'Published Fall 2026 Official Schedule', created_at: '2026-12-06T08:30:00Z' }
        ]
      });
    }
    if (pathname === '/api/timetables/validation-reports') return json(fixture.validationReportsPayload);
    if (pathname === '/api/timetables') {
      return json({
        timetables: fixture.workspace.scenarios.map(s => ({
          id: s.id, institution_id: INST_ID, name: s.name, version_name: s.name, version_number: 'v1', status: s.status, algorithm_used: 'Hybrid DSATUR + GA + SA', hard_violations_count: 0, hard_conflicts_count: 0, overall_fitness_score: s.fitnessScore, fitness_score: s.fitnessScore, student_satisfaction_score: 91, instructor_satisfaction_score: 94, room_utilization_score: 86, fairness_score: 92, published_at: s.status === 'published' ? s.createdAt : null, created_at: s.createdAt, entries: [], metrics: { totalScore: s.fitnessScore, studentSatisfaction: 91, instructorSatisfaction: 94, roomUtilization: 86, fairnessScore: 92 }
        }))
      });
    }
    if (pathname === '/api/optimization/runs') return json({ runs: [], scores: [] });
    if (pathname === '/api/analytics/overview') {
      return json({
        universityId: INST_ID,
        catalogSummary: { batches: 3, courses: 3, classrooms: 3, instructors: 2, studentVotesCast: 64 },
        latestOptimizationRun: { id: 'run-1', algorithmPipeline: 'Hybrid DSATUR + GA + SA', dsaturInitialFitness: 84, gaBestFitness: 92, saFinalFitness: 93.4, hardConstraintViolations: 0, executionTimeMs: 420, metrics: { totalScore: 93.4 } }
      });
    }
    if (pathname === '/api/assignments/workspace') return json(fixture.assignmentWorkspacePayload);
    if (pathname === '/api/assignments/history') return json({ history: [] });
    if (pathname === '/api/assignments/my-load') {
      return json({
        universityId: INST_ID,
        instructor: fixture.assignmentWorkspacePayload.staffDirectory[0],
        offerings: fixture.assignmentWorkspacePayload.offerings
      });
    }
    if (pathname === '/api/preferences/instructor') return json({ preferences: [] });
    if (pathname === '/api/preferences/student') return json({ preferences: [] });
    if (pathname === '/api/rescheduling/disruptions') return json({ disruptions: [] });
    if (pathname === '/api/rescheduling/proposals') return json({ proposals: [] });
    if (pathname === '/api/voting/overview') return json({ user, polls: fixture.polls, batches: fixture.batches, brAccounts: [] });
    if (pathname === '/api/voting/admin/optimizer-config') return json({ useVotingPreferences: true, votingPreferenceInfluence: 0.35, lowParticipationThreshold: 30 });
    if (pathname === '/api/voting/admin/active-preferences') return json({ useVotingPreferences: true, votingPreferenceInfluence: 0.35, lowParticipationThreshold: 30, batchPreferences: {}, traceability: [] });
    if (pathname === '/api/voting/admin/br-accounts') return json({ brAccounts: [] });
    if (pathname === '/api/voting/admin/batches') return json({ batches: fixture.batches });
    return json({ message: 'OK' });
  });
}

async function checkOverflow(page, label, failures) {
  const res = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));
  if (res.scrollWidth > res.innerWidth + 1) {
    failures.push(`Overflow @ ${label}: scrollWidth=${res.scrollWidth} > innerWidth=${res.innerWidth}`);
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const failures = [];

  try {
    // ---------------------------------------------------------
    // PART A: Real Server Landing Page + Auth + Recovery (NO API MOCKS)
    // ---------------------------------------------------------
    {
      for (const vp of [{ w: 1440, h: 900, name: 'desktop' }, { w: 1024, h: 768, name: 'tablet' }, { w: 390, h: 844, name: 'mobile' }]) {
        const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
        const page = await ctx.newPage();
        const errs = [];
        page.on('pageerror', e => errs.push(String(e)));

        await page.goto(BASE_URL, { waitUntil: 'networkidle' });
        await page.waitForTimeout(350);
        await checkOverflow(page, `Landing-${vp.name}`, failures);
        if (vp.name === 'desktop' || vp.name === 'mobile') {
          await page.screenshot({ path: path.join(OUT_DIR, `p6-landing-${vp.name}.png`), animations: 'disabled' });
        }

        if (vp.name === 'desktop') {
          // Click Login button on top bar -> AuthPage
          await page.getByRole('button', { name: /^Log ?in$|^Sign ?In$/i }).first().click();
          await page.waitForTimeout(350);
          await checkOverflow(page, `Auth-${vp.name}`, failures);
          await page.screenshot({ path: path.join(OUT_DIR, 'p6-auth-signin.png'), animations: 'disabled' });

          // Switch to Sign Up tab
          await page.getByRole('button', { name: /Sign Up|Create Account/i }).first().click();
          await page.waitForTimeout(250);
          await checkOverflow(page, `Auth-Signup-${vp.name}`, failures);

          // Switch back to Sign In and test Forgot Password panel
          await page.getByRole('button', { name: /Sign In/i }).first().click();
          await page.waitForTimeout(200);
          const forgotBtn = page.getByRole('button', { name: /Forgot password/i }).first();
          if (await forgotBtn.isVisible()) {
            await forgotBtn.click();
            await page.waitForTimeout(250);
            await page.screenshot({ path: path.join(OUT_DIR, 'p6-auth-recovery.png'), animations: 'disabled' });
          }

          // Check password reset token landing flow (#reset-token=demo-phase6)
          await page.goto(`${BASE_URL}/#reset-token=demo-phase6`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(300);
          await checkOverflow(page, `Auth-ResetToken-${vp.name}`, failures);
        }

        if (errs.length) failures.push(`Landing/Auth-${vp.name} pageErrors: ${errs.join(' | ')}`);
        await ctx.close();
      }
    }

    // ---------------------------------------------------------
    // PART B: ALL 7 ROLES ACROSS VIEWPORTS (1440x900, 1024x768, 390x844)
    // ---------------------------------------------------------
    const roleSuites = [
      {
        key: 'super_admin',
        routes: ['super-admin'],
        extraSteps: async (page) => {
          // Open Universities tab -> click Inspect -> inspect Audit Logs & Validation tab
          await page.getByRole('tab', { name: /^Universities/i }).click();
          await page.waitForTimeout(300);
          await page.getByRole('button', { name: /^Inspect$/i }).first().click();
          await page.waitForTimeout(350);
          await page.getByRole('tab', { name: /Audit Logs & Validation/i }).click();
          await page.waitForTimeout(350);
          await page.screenshot({ path: path.join(OUT_DIR, 'p6-superadmin-detail-audit.png'), animations: 'disabled' });
          await page.getByRole('button', { name: /Back/i }).first().click();
          await page.waitForTimeout(250);

          // Open Platform Administration tab & check overflow
          await page.getByRole('tab', { name: /Platform Administration/i }).click();
          await page.waitForTimeout(300);
          await checkOverflow(page, 'super_admin-1440-governance', failures);

          // Open Onboard New University modal & verify clean render + Escape dismissal
          await page.getByRole('button', { name: /Onboard New University/i }).first().click();
          await page.waitForTimeout(250);
          await checkOverflow(page, 'super_admin-1440-onboard-modal', failures);
          await page.keyboard.press('Escape');
          await page.waitForTimeout(200);
        }
      },
      {
        key: 'university_admin',
        routes: ['home', 'setup', 'assignments', 'generate', 'validation-reports', 'rescheduling', 'admin-users', 'admin-voting', 'academic-config', 'settings'],
        captureDesktopRoutes: {
          setup: 'p6-uniadmin-setup.png',
          assignments: 'p6-uniadmin-assignments.png',
          generate: 'p6-uniadmin-generate.png',
          'validation-reports': 'p6-uniadmin-validation.png'
        },
        extraSteps: async (page) => {
          // Verify Course Assignments drawer opens & closes via Escape
          await page.goto(`${BASE_URL}/#assignments`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(350);
          const editBtn = page.getByRole('button', { name: /^Assign$/i }).first();
          if (await editBtn.isVisible()) {
            await editBtn.click();
            await page.waitForTimeout(250);
            await checkOverflow(page, 'university_admin-1440-assignment-drawer', failures);
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
          }

          // Verify Admin Voting tabs + mobile viewport overflow on #admin-voting
          await page.goto(`${BASE_URL}/#admin-voting`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(300);
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(200);
          await checkOverflow(page, 'university_admin-390-voting', failures);
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.waitForTimeout(200);
          await page.getByRole('tab', { name: /Analytics/i }).click();
          await page.waitForTimeout(300);
          await checkOverflow(page, 'university_admin-1440-voting-analytics', failures);
        }
      },
      {
        key: 'timetable_manager',
        routes: ['home', 'generate', 'validation-reports', 'rescheduling', 'timetables']
      },
      {
        key: 'department_admin',
        routes: ['home', 'setup', 'assignments', 'generate', 'timetables', 'admin-voting'],
        extraSteps: async (page) => {
          // Verify restricted route (#settings) safely redirects back to #home
          await page.goto(`${BASE_URL}/#settings`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(300);
          const hashAfter = new URL(page.url()).hash;
          if (hashAfter === '#settings') {
            failures.push('Department Admin accessed restricted #settings route instead of redirecting!');
          }
        }
      },
      {
        key: 'faculty',
        routes: ['faculty-dashboard', 'faculty-preferences', 'timetables']
      },
      {
        key: 'br',
        routes: ['br-dashboard', 'br-submit', 'br-submissions', 'br-results', 'timetables']
      },
      {
        key: 'student',
        routes: ['student-dashboard', 'student-voting', 'student-preferences', 'timetables']
      }
    ];

    for (const suite of roleSuites) {
      const fixture = createFixture();
      const user = ROLE_USERS[suite.key];

      // Desktop 1440x900 + Laptop/Tablet 1024x768 + Mobile 390x844
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const consoleErrs = [];
      const pageErrs = [];
      page.on('console', m => { if (m.type() === 'error') consoleErrs.push(m.text()); });
      page.on('pageerror', e => pageErrs.push(String(e)));

      await attachApiMock(page, user, fixture);
      await page.addInitScript((u) => {
        if (!sessionStorage.getItem('smartgrid_test_signed_out')) {
          sessionStorage.setItem('smartgrid_user', JSON.stringify(u));
        }
      }, user);

      for (const r of suite.routes) {
        await page.goto(`${BASE_URL}/#${r}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(350);
        await checkOverflow(page, `${suite.key}-1440-${r}`, failures);
        if (suite.captureDesktopRoutes && suite.captureDesktopRoutes[r]) {
          await page.screenshot({ path: path.join(OUT_DIR, suite.captureDesktopRoutes[r]), animations: 'disabled' });
        }
      }

      if (suite.extraSteps) {
        await suite.extraSteps(page);
      }

      // Check notifications popover + Escape close
      await page.getByRole('button', { name: 'Notifications' }).click();
      await page.waitForTimeout(200);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);

      // Laptop / Tablet 1024x768 on primary route
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto(`${BASE_URL}/#${suite.routes[0]}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      await checkOverflow(page, `${suite.key}-1024-${suite.routes[0]}`, failures);

      // Mobile 390x844 on primary route + mobile drawer open & Escape close
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      await checkOverflow(page, `${suite.key}-390-${suite.routes[0]}`, failures);
      await page.screenshot({ path: path.join(OUT_DIR, `p6-${suite.key}-mobile.png`), animations: 'disabled' });

      const menuBtn = page.getByRole('button', { name: 'Open navigation menu' });
      if (await menuBtn.isVisible()) {
        await menuBtn.click();
        await page.waitForTimeout(250);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(250);
      }

      // Verify clean Sign Out on student role (final suite check)
      if (suite.key === 'student') {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.waitForTimeout(200);
        await page.evaluate(() => sessionStorage.setItem('smartgrid_test_signed_out', '1'));
        await page.getByRole('button', { name: 'Account profile menu' }).click();
        await page.waitForTimeout(200);
        await page.getByRole('button', { name: /Sign Out/i }).click();
        await page.waitForTimeout(350);
        const storedAfterSignOut = await page.evaluate(() => sessionStorage.getItem('smartgrid_user'));
        if (storedAfterSignOut !== null) {
          failures.push('Sign Out did not clear smartgrid_user from sessionStorage!');
        }
      }

      if (consoleErrs.length) failures.push(`${suite.key} consoleErrors: ${consoleErrs.join(' | ')}`);
      if (pageErrs.length) failures.push(`${suite.key} pageErrors: ${pageErrs.join(' | ')}`);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    console.error('PHASE 6 AUDIT FAILURES:\n' + failures.map(f => ` - ${f}`).join('\n'));
    process.exit(1);
  } else {
    console.log('PHASE 6 ALL-7-ROLES + LANDING + AUTH PLAYWRIGHT AUDIT PASSED CLEANLY.');
  }
})();
