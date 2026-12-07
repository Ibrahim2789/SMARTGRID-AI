import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');

const OUT_DIR = path.resolve('.playwright-cli');
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE_URL = 'http://localhost:3000';
const INST_ID = 'inst-northbridge';

function createFixtureState() {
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
    },
    {
      id: 'term-spring-2027',
      name: 'Spring 2027',
      code: 'SP27',
      startDate: '2027-02-01',
      endDate: '2027-06-15',
      status: 'upcoming'
    }
  ];

  const departments = [
    { id: 'dept-cs', code: 'CS', name: 'Computer Science', chairName: 'Dr. Kamran Malik' },
    { id: 'dept-ee', code: 'EE', name: 'Electrical Engineering', chairName: 'Dr. Nadia Qureshi' }
  ];

  const programs = [
    { id: 'prog-bscs', code: 'BSCS', name: 'BS Computer Science', departmentId: 'dept-cs', durationYears: 4 }
  ];

  const buildings = [
    { id: 'bldg-academic', code: 'AB-1', name: 'Academic Block I', campusId: 'campus-main', floors: 4 }
  ];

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
    {
      id: 'batch-2k24-cs-a',
      code: '2K24-CS-A',
      name: 'BSCS 2K24 Section A',
      programId: 'prog-bscs',
      departmentId: 'dept-cs',
      departmentCode: 'CS',
      year: 2,
      semester: 4,
      section: 'A',
      size: 48,
      homeRoomId: 'room-lh-101'
    },
    {
      id: 'batch-2k24-cs-b',
      code: '2K24-CS-B',
      name: 'BSCS 2K24 Section B',
      programId: 'prog-bscs',
      departmentId: 'dept-cs',
      departmentCode: 'CS',
      year: 2,
      semester: 4,
      section: 'B',
      size: 46,
      homeRoomId: 'room-lh-204'
    },
    {
      id: 'batch-2k23-ee-a',
      code: '2K23-EE-A',
      name: 'BSEE 2K23 Section A',
      programId: 'prog-bscs',
      departmentId: 'dept-ee',
      departmentCode: 'EE',
      year: 3,
      semester: 6,
      section: 'A',
      size: 44,
      homeRoomId: 'room-lh-204'
    }
  ];

  const courses = [
    {
      id: 'course-cs201',
      code: 'CS-201',
      title: 'Data Structures & Algorithms',
      departmentId: 'dept-cs',
      programId: 'prog-bscs',
      lectureCredits: 3,
      labCredits: 1,
      credits: 4,
      assignedInstructorId: 'inst-ayesha',
      assignedLabEngineerId: 'inst-bilal'
    },
    {
      id: 'course-cs301',
      code: 'CS-301',
      title: 'Operating Systems',
      departmentId: 'dept-cs',
      programId: 'prog-bscs',
      lectureCredits: 3,
      labCredits: 0,
      credits: 3,
      assignedInstructorId: 'inst-ayesha'
    },
    {
      id: 'course-cs205',
      code: 'CS-205',
      title: 'Discrete Mathematics',
      departmentId: 'dept-cs',
      programId: 'prog-bscs',
      lectureCredits: 3,
      labCredits: 0,
      credits: 3,
      assignedInstructorId: 'inst-ayesha'
    },
    {
      id: 'course-cs209',
      code: 'CS-209',
      title: 'Software Design Workshop',
      departmentId: 'dept-cs',
      programId: 'prog-bscs',
      lectureCredits: 1,
      labCredits: 0,
      credits: 1,
      assignedInstructorId: 'inst-ayesha'
    }
  ];

  const timetableEntries = [
    {
      id: 'entry-1',
      course_session_id: 'sec-cs201-a-1',
      course_code: 'CS-201',
      batch_id: 'batch-2k24-cs-a',
      section_code: 'A',
      instructor_id: 'inst-ayesha',
      classroom_id: 'room-lh-101',
      day_of_week: 'Mon',
      start_time: '08:30',
      end_time: '09:20',
      duration_minutes: 50,
      session_type: 'Lecture',
      component_type: 'lecture',
      meeting_index: 0,
      slot_source: 'regular'
    },
    {
      id: 'entry-2',
      course_session_id: 'sec-cs201-a-2',
      course_code: 'CS-201',
      batch_id: 'batch-2k24-cs-a',
      section_code: 'A',
      instructor_id: 'inst-ayesha',
      classroom_id: 'room-lh-101',
      day_of_week: 'Wed',
      start_time: '10:30',
      end_time: '11:20',
      duration_minutes: 50,
      session_type: 'Lecture',
      component_type: 'lecture',
      meeting_index: 1,
      slot_source: 'regular'
    },
    {
      id: 'entry-3',
      course_session_id: 'sec-cs301-a-1',
      course_code: 'CS-301',
      batch_id: 'batch-2k24-cs-a',
      section_code: 'A',
      instructor_id: 'inst-ayesha',
      classroom_id: 'room-lh-204',
      day_of_week: 'Tue',
      start_time: '09:30',
      end_time: '10:20',
      duration_minutes: 50,
      session_type: 'Lecture',
      component_type: 'lecture',
      meeting_index: 0,
      slot_source: 'regular'
    },
    {
      id: 'entry-4',
      course_session_id: 'sec-cs201-lab-a',
      course_code: 'CS-201',
      batch_id: 'batch-2k24-cs-a',
      section_code: 'A',
      instructor_id: 'inst-ayesha',
      lab_engineer_id: 'inst-bilal',
      laboratory_id: 'room-lab-301',
      day_of_week: 'Thu',
      start_time: '08:30',
      end_time: '11:20',
      duration_minutes: 170,
      session_type: 'Lab',
      component_type: 'lab',
      meeting_index: 0,
      slot_source: 'regular'
    },
    {
      id: 'entry-5',
      course_session_id: 'sec-cs205-b-1',
      course_code: 'CS-205',
      batch_id: 'batch-2k24-cs-b',
      section_code: 'B',
      instructor_id: 'inst-ayesha',
      classroom_id: 'room-lh-204',
      day_of_week: 'Fri',
      start_time: '08:30',
      end_time: '09:20',
      duration_minutes: 50,
      session_type: 'Lecture',
      component_type: 'lecture',
      meeting_index: 0,
      slot_source: 'friday_compressed'
    }
  ];

  const sections = [
    {
      id: 'sec-cs201-a-1',
      courseId: 'course-cs201',
      termId: 'term-fall-2026',
      sectionNumber: 'A',
      expectedEnrollment: 48,
      instructorId: 'inst-ayesha',
      programId: 'prog-bscs',
      studentGroupId: 'batch-2k24-cs-a',
      sessionType: 'Lecture',
      componentType: 'lecture',
      sessionsPerWeek: 1
    },
    {
      id: 'sec-cs201-a-2',
      courseId: 'course-cs201',
      termId: 'term-fall-2026',
      sectionNumber: 'A',
      expectedEnrollment: 48,
      instructorId: 'inst-ayesha',
      programId: 'prog-bscs',
      studentGroupId: 'batch-2k24-cs-a',
      sessionType: 'Lecture',
      componentType: 'lecture',
      sessionsPerWeek: 1
    },
    {
      id: 'sec-cs301-a-1',
      courseId: 'course-cs301',
      termId: 'term-fall-2026',
      sectionNumber: 'A',
      expectedEnrollment: 48,
      instructorId: 'inst-ayesha',
      programId: 'prog-bscs',
      studentGroupId: 'batch-2k24-cs-a',
      sessionType: 'Lecture',
      componentType: 'lecture',
      sessionsPerWeek: 1
    },
    {
      id: 'sec-cs201-lab-a',
      courseId: 'course-cs201',
      termId: 'term-fall-2026',
      sectionNumber: 'A',
      expectedEnrollment: 48,
      instructorId: 'inst-ayesha',
      labEngineerId: 'inst-bilal',
      assignedLabId: 'room-lab-301',
      programId: 'prog-bscs',
      studentGroupId: 'batch-2k24-cs-a',
      sessionType: 'Lab',
      componentType: 'lab',
      spanSlots: 3,
      sessionsPerWeek: 1
    },
    {
      id: 'sec-cs205-b-1',
      courseId: 'course-cs205',
      termId: 'term-fall-2026',
      sectionNumber: 'B',
      expectedEnrollment: 46,
      instructorId: 'inst-ayesha',
      programId: 'prog-bscs',
      studentGroupId: 'batch-2k24-cs-b',
      sessionType: 'Lecture',
      componentType: 'lecture',
      sessionsPerWeek: 1
    },
    {
      // Intentionally unscheduled section to verify unscheduled/cancelled alerts & panel
      id: 'sec-cs209-a-unplaced',
      courseId: 'course-cs209',
      termId: 'term-fall-2026',
      sectionNumber: 'A',
      expectedEnrollment: 48,
      instructorId: 'inst-ayesha',
      programId: 'prog-bscs',
      studentGroupId: 'batch-2k24-cs-a',
      sessionType: 'Lecture',
      componentType: 'lecture',
      sessionsPerWeek: 1
    }
  ];

  const scenarios = [
    {
      id: 'scen-fall-2026-pub',
      name: 'Fall 2026 Official Schedule',
      termId: 'term-fall-2026',
      status: 'published',
      createdAt: '2026-08-25T10:00:00Z',
      fitnessScore: 93.4,
      conflictsCount: 0,
      timetableEntries,
      assignments: {}
    }
  ];

  const workspace = {
    institution,
    timeStructure: {
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      dayStartTime: '08:30',
      dayEndTime: '17:00',
      periodLengthMinutes: 50,
      shortBreakMinutes: 10,
      middayBreakEnabled: true,
      middayBreakStart: '13:00',
      middayBreakDuration: 60,
      labDurationMinutes: 180
    },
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

  let notifications = [
    {
      id: 'notif-1',
      institution_id: INST_ID,
      recipient_user_id: null,
      recipient_role: 'all',
      title: 'CS-201 Wednesday Lecture Moved to 10:30 AM',
      message: 'Registrar approved timetable adjustment to prevent back-to-back lab crowding in AB1-101.',
      notification_type: 'reschedule_approved',
      is_read: false,
      created_at: '2026-12-06T09:15:00Z'
    },
    {
      id: 'notif-2',
      institution_id: INST_ID,
      recipient_user_id: null,
      recipient_role: 'student',
      title: 'Batch 2K24-CS Preferences Poll Open',
      message: 'Cast your vote on morning vs afternoon Data Structures lab block before Friday 5:00 PM.',
      notification_type: 'voting_opened',
      is_read: true,
      created_at: '2026-12-05T14:20:00Z'
    }
  ];

  let disruptions = [
    {
      id: 'disr-1',
      institution_id: INST_ID,
      disruption_type: 'room_maintenance',
      affected_resource_id: 'room-lh-101',
      affected_days: ['Wed'],
      affected_start_times: ['08:30'],
      description: 'Projector & AV maintenance in Lecture Hall 101 early Wednesday morning.',
      status: 'resolved',
      created_at: '2026-12-05T11:00:00Z',
      resourceLabel: 'AB1-101 (Lecture Hall 101)',
      title: 'AB1-101 AV Maintenance'
    }
  ];

  const proposals = [
    {
      id: 'prop-1',
      institution_id: INST_ID,
      disruption_id: 'disr-1',
      base_timetable_version_id: 'scen-fall-2026-pub',
      base_version_name: 'Fall 2026 Official Schedule',
      status: 'approved',
      algorithm_used: 'Local Repair',
      disruption_type: 'room_maintenance',
      disruption_title: 'AB1-101 AV Maintenance',
      affected_sessions_count: 1,
      changed_sessions_count: 1,
      unchanged_sessions_count: 4,
      stability_percentage: 95,
      stability_score: 0.95,
      remaining_hard_violations: 0,
      original_quality_score: 91.2,
      proposed_quality_score: 93.4,
      new_fitness_score: 93.4,
      repair_execution_time_ms: 140,
      feasible: true,
      changes: [
        {
          sectionId: 'sec-cs201-a-2',
          courseCode: 'CS-201',
          courseTitle: 'Data Structures & Algorithms',
          oldDay: 'Wed',
          oldStartTime: '08:30',
          oldRoomId: 'room-lh-101',
          newDay: 'Wed',
          newStartTime: '10:30',
          newRoomId: 'room-lh-101',
          reason: 'Avoided AB1-101 early maintenance window'
        }
      ],
      created_at: '2026-12-05T12:00:00Z',
      updated_at: '2026-12-06T09:10:00Z'
    }
  ];

  const proposalDetail = {
    id: 'prop-1',
    institution_id: INST_ID,
    status: 'approved',
    remaining_hard_violations: 0,
    stability_percentage: 95,
    changed_sessions_count: 1,
    feasible: true,
    comparisonRows: [
      {
        sectionId: 'sec-cs201-a-2',
        courseCode: 'CS-201',
        courseTitle: 'Data Structures & Algorithms',
        batchCode: '2K24-CS-A',
        sectionCode: 'A',
        sessionType: 'Lecture',
        instructorName: 'Dr. Ayesha Khan',
        changeType: 'moved',
        isAffected: true,
        before: { day: 'Wed', startTime: '08:30', endTime: '09:20', roomId: 'room-lh-101', roomCode: 'AB1-101' },
        after: { day: 'Wed', startTime: '10:30', endTime: '11:20', roomId: 'room-lh-101', roomCode: 'AB1-101' },
        reason: 'Shifted cleanly after AB1-101 AV check.'
      }
    ]
  };

  let polls = [
    {
      id: 'poll-active-after-vote',
      title: 'Preferred Continuous Lab Window for CS-201L',
      description: 'Select which 3-hour continuous block best fits Batch 2K24-CS coursework load without midday fatigue.',
      batchId: 'batch-2k24-cs-a',
      batchCode: '2K24-CS',
      batchName: 'BSCS 2K24',
      departmentCode: 'CS',
      targetScope: 'all_batches',
      targetBatchIds: ['batch-2k24-cs-a', 'batch-2k24-cs-b'],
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
        { id: 'opt-lab-morn', label: 'Morning Block (08:30 – 11:30)', sortOrder: 0, votes: null, percentage: null },
        { id: 'opt-lab-aft', label: 'Afternoon Block (14:00 – 17:00)', sortOrder: 1, votes: null, percentage: null },
        { id: 'opt-lab-thu', label: 'Thursday Split Avoidance', sortOrder: 2, votes: null, percentage: null }
      ],
      batchBreakdown: [
        { batchId: 'batch-2k24-cs-a', batchCode: '2K24-CS-A', batchName: 'Section A', studentCount: 48, votesCast: 34, participationRate: 71 },
        { batchId: 'batch-2k24-cs-b', batchCode: '2K24-CS-B', batchName: 'Section B', studentCount: 46, votesCast: 30, participationRate: 65 }
      ]
    },
    {
      id: 'poll-closed-results',
      title: 'Preferred Lecture Window for Core CS Theory',
      description: 'Closed consensus poll approved for the Fall 2026 optimizer run.',
      batchId: 'batch-2k24-cs-a',
      batchCode: '2K24-CS',
      batchName: 'BSCS 2K24',
      departmentCode: 'CS',
      targetScope: 'all_batches',
      targetBatchIds: ['batch-2k24-cs-a', 'batch-2k24-cs-b'],
      termId: 'term-fall-2026',
      pollCategory: 'preferred_lecture_timing',
      optimizerApprovalStatus: 'approved_for_optimizer',
      submittedByUserId: 'br-1',
      submittedByName: 'Hamza Raza',
      brGenderRole: 'male',
      status: 'Closed',
      rejectionReason: null,
      resultVisibility: 'always',
      startAt: '2026-11-15T08:00:00Z',
      endAt: '2026-11-28T17:00:00Z',
      publishedAt: '2026-11-15T08:30:00Z',
      closedAt: '2026-11-28T17:00:00Z',
      createdAt: '2026-11-14T15:00:00Z',
      updatedAt: '2026-11-28T17:00:00Z',
      isUpcoming: false,
      isExpired: true,
      isActiveVotingWindow: false,
      hasVoted: true,
      myVotedOptionId: 'opt-lec-morn',
      myVotedAt: '2026-11-18T09:10:00Z',
      canViewResults: true,
      totalVotes: 82,
      options: [
        { id: 'opt-lec-morn', label: 'Morning Priority (08:30 – 12:30)', sortOrder: 0, votes: 54, percentage: 66 },
        { id: 'opt-lec-mid', label: 'Midday Balanced (10:30 – 14:30)', sortOrder: 1, votes: 28, percentage: 34 }
      ],
      batchBreakdown: [
        { batchId: 'batch-2k24-cs-a', batchCode: '2K24-CS-A', batchName: 'Section A', studentCount: 48, votesCast: 43, participationRate: 90 },
        { batchId: 'batch-2k24-cs-b', batchCode: '2K24-CS-B', batchName: 'Section B', studentCount: 46, votesCast: 39, participationRate: 85 }
      ]
    },
    {
      id: 'poll-upcoming',
      title: 'Friday Prayer & Lunch Extended Break Window',
      description: 'Upcoming consultation scheduled for next week regarding Friday compressed slots.',
      batchId: 'batch-2k24-cs-a',
      batchCode: '2K24-CS',
      batchName: 'BSCS 2K24',
      departmentCode: 'CS',
      targetScope: 'all_batches',
      termId: 'term-fall-2026',
      pollCategory: 'break_schedule_preference',
      optimizerApprovalStatus: 'pending_review',
      submittedByUserId: 'br-2',
      submittedByName: 'Zainab Tariq',
      brGenderRole: 'female',
      status: 'Approved',
      rejectionReason: null,
      resultVisibility: 'after_close',
      startAt: '2027-01-10T08:00:00Z',
      endAt: '2027-01-20T17:00:00Z',
      publishedAt: null,
      closedAt: null,
      createdAt: '2026-12-04T11:00:00Z',
      updatedAt: '2026-12-04T11:00:00Z',
      isUpcoming: true,
      isExpired: false,
      isActiveVotingWindow: false,
      hasVoted: false,
      myVotedOptionId: null,
      myVotedAt: null,
      canViewResults: false,
      totalVotes: 0,
      options: [
        { id: 'opt-fri-1', label: '90-min Friday Break (12:30 – 14:00)', sortOrder: 0, votes: null, percentage: null },
        { id: 'opt-fri-2', label: '60-min Friday Break (13:00 – 14:00)', sortOrder: 1, votes: null, percentage: null }
      ],
      batchBreakdown: []
    },
    {
      id: 'poll-rejected',
      title: 'Cancel All Early 8:30 AM Classes Permanently',
      description: 'Proposal to shift every batch lecture after 10:30 AM.',
      batchId: 'batch-2k24-cs-a',
      batchCode: '2K24-CS',
      batchName: 'BSCS 2K24',
      departmentCode: 'CS',
      targetScope: 'submitting_batch',
      termId: 'term-fall-2026',
      pollCategory: 'preferred_lecture_timing',
      optimizerApprovalStatus: 'rejected_from_optimizer',
      submittedByUserId: 'br-1',
      submittedByName: 'Hamza Raza',
      brGenderRole: 'male',
      status: 'Rejected',
      rejectionReason: 'Classroom capacity across AB1 requires utilizing the 08:30 morning period.',
      resultVisibility: 'after_vote',
      startAt: null,
      endAt: null,
      publishedAt: null,
      closedAt: null,
      createdAt: '2026-11-29T10:00:00Z',
      updatedAt: '2026-11-30T09:00:00Z',
      isUpcoming: false,
      isExpired: false,
      isActiveVotingWindow: false,
      hasVoted: false,
      myVotedOptionId: null,
      myVotedAt: null,
      canViewResults: false,
      totalVotes: 0,
      options: [
        { id: 'opt-rej-1', label: 'Start at 10:30 AM', sortOrder: 0, votes: null, percentage: null },
        { id: 'opt-rej-2', label: 'Keep 08:30 AM Option', sortOrder: 1, votes: null, percentage: null }
      ],
      batchBreakdown: []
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
      maleRepresentative: {
        assignmentId: 'assign-m-1',
        userId: 'br-1',
        name: 'Hamza Raza',
        email: 'hamza.raza@northbridge.edu',
        isActive: true,
        assignedAt: '2026-09-01T00:00:00Z'
      },
      femaleRepresentative: {
        assignmentId: 'assign-f-1',
        userId: 'br-2',
        name: 'Zainab Tariq',
        email: 'zainab.tariq@northbridge.edu',
        isActive: true,
        assignedAt: '2026-09-01T00:00:00Z'
      }
    },
    {
      id: 'batch-2k24-cs-b',
      code: '2K24-CS-B',
      name: 'BSCS 2K24 Section B',
      departmentCode: 'CS',
      year: 2,
      semester: 4,
      studentCount: 46,
      maleRepresentative: {
        assignmentId: 'assign-m-1',
        userId: 'br-1',
        name: 'Hamza Raza',
        email: 'hamza.raza@northbridge.edu',
        isActive: true,
        assignedAt: '2026-09-01T00:00:00Z'
      },
      femaleRepresentative: {
        assignmentId: 'assign-f-1',
        userId: 'br-2',
        name: 'Zainab Tariq',
        email: 'zainab.tariq@northbridge.edu',
        isActive: true,
        assignedAt: '2026-09-01T00:00:00Z'
      }
    }
  ];

  let studentPrefs = [
    {
      id: 'spref-1',
      institution_id: INST_ID,
      user_id: 'student-1',
      batch_id: 'batch-2k24-cs-a',
      termId: 'term-fall-2026',
      sectionCode: 'A',
      hasPreferences: true,
      preferred_time_window: 'morning',
      avoid_early_8am: false,
      avoid_late_after_4pm: true,
      prefer_compact_schedule: true,
      max_acceptable_gap_minutes: 60,
      max_daily_lectures: 4,
      preferred_lab_window: 'morning',
      preferred_days: ['Mon', 'Tue', 'Wed', 'Thu'],
      preferred_free_day: 'Fri',
      break_schedule_preference: 'compact',
      generalSuggestion: 'Prefer grouping Data Structures lecture and lab away from Thursday late afternoon.',
      uiPreferences: {
        showInstructorNames: true,
        showRoomCodes: true,
        highlightLabSessions: true,
        votingDeadlineAlerts: true
      },
      preferenceHistory: [
        {
          termId: 'term-fall-2026',
          savedAt: '2026-12-03T10:15:00Z',
          cleared: false,
          summary: 'Morning window · Max gap 60m · Preferred free day: Fri'
        }
      ],
      updated_at: '2026-12-03T10:15:00Z'
    }
  ];

  let instructorPrefs = [
    {
      id: 'ipref-1',
      institution_id: INST_ID,
      instructor_id: 'inst-ayesha',
      hasSavedPreferences: true,
      preferred_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      preferred_start_time: '08:30',
      preferred_end_time: '16:30',
      avoid_back_to_back_more_than: 2,
      max_consecutive_hours: 3,
      max_weekly_hours: 16,
      max_daily_classes: 4,
      prefer_compact_schedule: true,
      notes: 'Reserve Thursday 14:30 onward for undergraduate FYP advising.',
      unavailable_slots: ['Thu 14:30'],
      unavailableSlotItems: [
        { day: 'Thu', startTime: '14:30', endTime: '15:20', timeSlot: 'Thu 14:30', reason: 'FYP Advising' }
      ],
      updated_at: '2026-12-02T11:00:00Z'
    }
  ];

  const myStaffLoad = {
    universityId: INST_ID,
    instructor: {
      id: 'inst-ayesha',
      name: 'Dr. Ayesha Khan',
      email: 'ayesha.khan@northbridge.edu',
      staffRole: 'faculty',
      departmentId: 'dept-cs',
      departmentCode: 'CS',
      currentWeeklyHours: 8,
      maxWeeklyHours: 16,
      utilizationPct: 50,
      assignedCoursesCount: 3
    },
    offerings: [
      {
        id: 'off-1',
        courseId: 'course-cs201',
        courseCode: 'CS-201',
        courseTitle: 'Data Structures & Algorithms',
        batchId: 'batch-2k24-cs-a',
        batchCode: '2K24-CS-A',
        sectionCode: 'A',
        componentType: 'lecture',
        requiresLecture: true,
        requiresLab: true,
        lectureHours: 3,
        labHours: 3,
        totalWeeklyHours: 6,
        credits: 4,
        weeklyHours: 6,
        instructorId: 'inst-ayesha',
        labEngineerId: 'inst-bilal'
      },
      {
        id: 'off-2',
        courseId: 'course-cs301',
        courseCode: 'CS-301',
        courseTitle: 'Operating Systems',
        batchId: 'batch-2k24-cs-a',
        batchCode: '2K24-CS-A',
        sectionCode: 'A',
        componentType: 'lecture',
        requiresLecture: true,
        requiresLab: false,
        lectureHours: 3,
        labHours: 0,
        totalWeeklyHours: 3,
        credits: 3,
        weeklyHours: 3,
        instructorId: 'inst-ayesha'
      },
      {
        id: 'off-3',
        courseId: 'course-cs205',
        courseCode: 'CS-205',
        courseTitle: 'Discrete Mathematics',
        batchId: 'batch-2k24-cs-b',
        batchCode: '2K24-CS-B',
        sectionCode: 'B',
        componentType: 'lecture',
        requiresLecture: true,
        requiresLab: false,
        lectureHours: 2,
        labHours: 0,
        totalWeeklyHours: 2,
        credits: 3,
        weeklyHours: 2,
        instructorId: 'inst-ayesha'
      }
    ]
  };

  return {
    institution,
    workspace,
    get notifications() { return notifications; },
    setNotifications(n) { notifications = n; },
    get disruptions() { return disruptions; },
    setDisruptions(d) { disruptions = d; },
    proposals,
    proposalDetail,
    get polls() { return polls; },
    setPolls(p) { polls = p; },
    batches,
    get studentPrefs() { return studentPrefs; },
    setStudentPrefs(p) { studentPrefs = p; },
    get instructorPrefs() { return instructorPrefs; },
    setInstructorPrefs(p) { instructorPrefs = p; },
    myStaffLoad
  };
}

const USERS = {
  faculty: {
    id: 'faculty-user-1',
    name: 'Dr. Ayesha Khan',
    email: 'ayesha.khan@northbridge.edu',
    role: 'Faculty',
    systemRole: 'faculty',
    institution: 'Northbridge University of Engineering',
    institutionId: INST_ID,
    departmentId: 'dept-cs',
    departmentName: 'Computer Science',
    institutionActive: true,
    onboardingCompleted: true,
    mustResetPassword: false,
    isActive: true,
    token: 'mock-faculty-token'
  },
  student: {
    id: 'student-1',
    name: 'Sara Tariq',
    email: 'sara.tariq@northbridge.edu',
    role: 'Student',
    systemRole: 'student',
    institution: 'Northbridge University of Engineering',
    institutionId: INST_ID,
    departmentId: 'dept-cs',
    departmentName: 'Computer Science',
    institutionActive: true,
    onboardingCompleted: true,
    mustResetPassword: false,
    batchId: 'batch-2k24-cs-a',
    batchCode: '2K24-CS',
    batchName: 'BSCS 2K24',
    registrationNumber: '2K24-CS-014',
    section: 'A',
    isActive: true,
    token: 'mock-student-token'
  },
  br: {
    id: 'br-1',
    name: 'Hamza Raza',
    email: 'hamza.raza@northbridge.edu',
    role: 'BR',
    systemRole: 'br',
    institution: 'Northbridge University of Engineering',
    institutionId: INST_ID,
    departmentId: 'dept-cs',
    departmentName: 'Computer Science',
    institutionActive: true,
    onboardingCompleted: true,
    mustResetPassword: false,
    batchId: 'batch-2k24-cs-a',
    batchCode: '2K24-CS',
    batchName: 'BSCS 2K24',
    brGenderRole: 'male',
    section: 'A',
    isActive: true,
    token: 'mock-br-token'
  }
};

async function attachApiMock(page, user, fixture, forbiddenHits) {
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();

    // Enforce strict role isolation check — none of these roles may call admin endpoints
    if (
      pathname.startsWith('/api/students') ||
      pathname.includes('/api/voting/admin/') ||
      pathname.startsWith('/api/super-admin')
    ) {
      forbiddenHits.push(`${method} ${pathname}`);
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Forbidden' }) });
    }

    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

    if (pathname === '/api/auth/me') {
      return json({ user });
    }
    if (pathname === '/api/institutions') {
      return json({ institutions: [fixture.institution] });
    }
    if (pathname === `/api/institutions/${INST_ID}/workspace`) {
      return json({ workspace: fixture.workspace });
    }
    if (pathname === '/api/notifications' && method === 'GET') {
      return json({ notifications: fixture.notifications });
    }
    if (/^\/api\/notifications\/[^/]+\/read$/.test(pathname) && method === 'PATCH') {
      const nid = pathname.split('/')[3];
      fixture.setNotifications(fixture.notifications.map(n => n.id === nid ? { ...n, is_read: true } : n));
      return json({ message: 'Marked as read' });
    }
    if (pathname === '/api/rescheduling/disruptions' && method === 'GET') {
      return json({ disruptions: fixture.disruptions });
    }
    if (pathname === '/api/rescheduling/disruptions' && method === 'POST') {
      const body = req.postDataJSON() || {};
      const created = {
        id: `disr-${Date.now()}`,
        institution_id: INST_ID,
        disruption_type: body.disruptionType || 'cohort_adjustment',
        affected_resource_id: body.affectedResourceId || '',
        affected_days: body.affectedDays || ['Wed'],
        affected_start_times: body.affectedStartTimes || ['08:30'],
        description: body.description || 'Submitted disruption',
        status: 'reported',
        created_at: new Date().toISOString(),
        title: body.title || 'Reported Schedule Adjustment'
      };
      fixture.setDisruptions([created, ...fixture.disruptions]);
      return json({ message: 'Reported cleanly to Registrar.', disruption: created });
    }
    if (pathname === '/api/rescheduling/proposals' && method === 'GET') {
      return json({ proposals: fixture.proposals });
    }
    if (/^\/api\/rescheduling\/proposals\/[^/]+$/.test(pathname) && method === 'GET') {
      return json(fixture.proposalDetail);
    }
    if (pathname === '/api/assignments/my-load') {
      return json(fixture.myStaffLoad);
    }
    if (pathname === '/api/preferences/instructor' && method === 'GET') {
      return json({ preferences: fixture.instructorPrefs });
    }
    if (pathname === '/api/preferences/instructor' && method === 'POST') {
      const body = req.postDataJSON() || {};
      fixture.setInstructorPrefs([{
        ...fixture.instructorPrefs[0],
        ...body,
        hasSavedPreferences: true,
        updated_at: new Date().toISOString()
      }]);
      return json({ message: 'Instructor preferences saved.', preferences: fixture.instructorPrefs[0] });
    }
    if (/^\/api\/instructors\/[^/]+\/availability$/.test(pathname) && method === 'PATCH') {
      return json({ message: 'Availability updated.' });
    }
    if (pathname === '/api/preferences/student' && method === 'GET') {
      return json({ preferences: fixture.studentPrefs });
    }
    if (pathname === '/api/preferences/student' && method === 'POST') {
      const body = req.postDataJSON() || {};
      const next = {
        ...fixture.studentPrefs[0],
        ...body,
        hasPreferences: !body.clearPreferences,
        updated_at: new Date().toISOString(),
        preferenceHistory: [
          {
            termId: body.termId || 'term-fall-2026',
            savedAt: new Date().toISOString(),
            cleared: Boolean(body.clearPreferences),
            summary: body.clearPreferences
              ? 'Reset to neutral'
              : `${body.preferredTimeWindow || 'morning'} window · Max ${body.maxDailyLectures || 4} classes/day`
          },
          ...(fixture.studentPrefs[0]?.preferenceHistory || [])
        ]
      };
      fixture.setStudentPrefs([next]);
      return json({ message: 'Saved', preference: next });
    }
    if (pathname === '/api/voting/overview' && method === 'GET') {
      return json({
        user,
        polls: fixture.polls,
        batches: fixture.batches,
        brAccounts: []
      });
    }
    if (/^\/api\/voting\/polls\/[^/]+\/vote$/.test(pathname) && method === 'POST') {
      const pollId = pathname.split('/')[4];
      const body = req.postDataJSON() || {};
      let updatedPoll = null;
      fixture.setPolls(fixture.polls.map(p => {
        if (p.id !== pollId) return p;
        const newTotal = p.totalVotes + 1;
        const nextOptions = p.options.map((o, idx) => {
          const votes = o.id === body.optionId ? 40 : idx === 1 ? 18 : 7;
          const pct = Math.round((votes / newTotal) * 100);
          return { ...o, votes, percentage: pct };
        });
        updatedPoll = {
          ...p,
          hasVoted: true,
          myVotedOptionId: body.optionId,
          myVotedAt: new Date().toISOString(),
          canViewResults: p.resultVisibility === 'always' || p.resultVisibility === 'after_vote',
          totalVotes: newTotal,
          options: nextOptions
        };
        return updatedPoll;
      }));
      return json({ message: 'Vote recorded.', poll: updatedPoll });
    }
    if (pathname === '/api/voting/br/polls' && method === 'POST') {
      const body = req.postDataJSON() || {};
      const newPoll = {
        id: `poll-br-${Date.now()}`,
        title: body.title || 'New Batch Poll',
        description: body.description || '',
        batchId: 'batch-2k24-cs-a',
        batchCode: '2K24-CS',
        batchName: 'BSCS 2K24',
        departmentCode: 'CS',
        targetScope: body.targetScope || 'all_batches',
        termId: body.termId || 'term-fall-2026',
        pollCategory: body.pollCategory || 'preferred_lecture_timing',
        optimizerApprovalStatus: 'pending_review',
        submittedByUserId: user.id,
        submittedByName: user.name,
        brGenderRole: 'male',
        status: 'Pending',
        rejectionReason: null,
        resultVisibility: body.resultVisibility || 'after_vote',
        startAt: null,
        endAt: null,
        publishedAt: null,
        closedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isUpcoming: false,
        isExpired: false,
        isActiveVotingWindow: false,
        hasVoted: false,
        myVotedOptionId: null,
        myVotedAt: null,
        canViewResults: false,
        totalVotes: 0,
        options: (body.options || ['Option A', 'Option B']).map((lbl, i) => ({
          id: `opt-new-${i}`,
          label: lbl,
          sortOrder: i,
          votes: null,
          percentage: null
        })),
        batchBreakdown: []
      };
      fixture.setPolls([newPoll, ...fixture.polls]);
      return json({ message: 'Poll submitted for Registrar approval.', poll: newPoll });
    }
    if (/^\/api\/voting\/br\/polls\/[^/]+\/close$/.test(pathname) && method === 'POST') {
      const pollId = pathname.split('/')[5];
      let closedPoll = null;
      fixture.setPolls(fixture.polls.map(p => {
        if (p.id !== pollId) return p;
        closedPoll = {
          ...p,
          status: 'Closed',
          isActiveVotingWindow: false,
          isExpired: true,
          closedAt: new Date().toISOString(),
          canViewResults: true,
          options: p.options.map((o, idx) => ({
            ...o,
            votes: o.votes ?? (idx === 0 ? 41 : idx === 1 ? 16 : 7),
            percentage: o.percentage ?? (idx === 0 ? 64 : idx === 1 ? 25 : 11)
          }))
        };
        return closedPoll;
      }));
      return json({ message: 'Poll closed.', poll: closedPoll });
    }

    return json({ message: 'Mock OK' });
  });
}

async function checkNoHorizontalOverflow(page, label, failures) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));
  if (dims.scrollWidth > dims.innerWidth + 1) {
    failures.push(`Horizontal overflow at ${label}: scrollWidth=${dims.scrollWidth} > innerWidth=${dims.innerWidth}`);
  }
}

async function snap(page, filename) {
  await page.screenshot({
    path: path.join(OUT_DIR, filename),
    animations: 'disabled',
    fullPage: false
  });
}

async function openAuthenticatedRole(browser, user, fixture, viewport, hash = '') {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const forbiddenHits = [];

  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', err => {
    pageErrors.push(String(err));
  });

  await attachApiMock(page, user, fixture, forbiddenHits);
  await page.addInitScript((u) => {
    sessionStorage.setItem('smartgrid_user', JSON.stringify(u));
  }, user);

  await page.goto(`${BASE_URL}/${hash ? '#' + hash : ''}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  return { context, page, consoleErrors, pageErrors, forbiddenHits };
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const failures = [];

  try {
    // =========================================================
    // 1. FACULTY WORKSPACE (Desktop 1440 + Mobile 375)
    // =========================================================
    {
      const fixture = createFixtureState();
      const { context, page, consoleErrors, pageErrors, forbiddenHits } = await openAuthenticatedRole(
        browser,
        USERS.faculty,
        fixture,
        { width: 1440, height: 900 },
        'faculty-dashboard'
      );

      await page.getByText('Dr. Ayesha Khan').first().waitFor({ timeout: 10000 });
      await checkNoHorizontalOverflow(page, 'Faculty Desktop Overview', failures);
      await snap(page, 'faculty-desktop-overview.png');

      // Switch to Teaching Timetable tab
      await page.getByRole('tab', { name: /Teaching Timetable/i }).click();
      await page.waitForTimeout(300);
      await checkNoHorizontalOverflow(page, 'Faculty Desktop Schedule', failures);
      await snap(page, 'faculty-desktop-schedule.png');

      // Switch to Availability & Preferences tab, add a blocked slot & save availability
      await page.getByRole('tab', { name: /Availability & Preferences/i }).click();
      await page.waitForTimeout(300);
      await page.getByRole('button', { name: /Add Blocked Window/i }).click();
      await page.getByRole('button', { name: /Save Availability/i }).click();
      await page.waitForTimeout(250);
      await checkNoHorizontalOverflow(page, 'Faculty Desktop Preferences', failures);
      await snap(page, 'faculty-desktop-preferences.png');

      // Switch to Academic Updates tab, mark notification read, open Report Absence modal
      await page.getByRole('tab', { name: /Academic Updates/i }).click();
      await page.waitForTimeout(300);
      const markReadBtn = page.getByRole('button', { name: /Mark read/i }).first();
      if (await markReadBtn.isVisible()) {
        await markReadBtn.click();
        await page.waitForTimeout(200);
      }
      await page.getByRole('button', { name: /Report Absence/i }).first().click();
      await page.waitForTimeout(250);
      await snap(page, 'faculty-desktop-absence-modal.png');
      await page.getByRole('button', { name: /Cancel/i }).click();
      await page.waitForTimeout(200);

      // Navigate to Full Timetable Matrix
      await page.goto(`${BASE_URL}/#timetables`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await checkNoHorizontalOverflow(page, 'Faculty Desktop Matrix', failures);
      await snap(page, 'faculty-desktop-matrix.png');

      // Mobile viewport check
      await page.setViewportSize({ width: 375, height: 812 });
      await page.waitForTimeout(300);
      await checkNoHorizontalOverflow(page, 'Faculty Mobile Matrix', failures);
      await snap(page, 'faculty-mobile-matrix.png');

      await page.goto(`${BASE_URL}/#faculty-dashboard`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await checkNoHorizontalOverflow(page, 'Faculty Mobile Overview', failures);
      await snap(page, 'faculty-mobile-overview.png');

      if (consoleErrors.length) failures.push(`Faculty consoleErrors: ${consoleErrors.join(' | ')}`);
      if (pageErrors.length) failures.push(`Faculty pageErrors: ${pageErrors.join(' | ')}`);
      if (forbiddenHits.length) failures.push(`Faculty forbiddenHits: ${forbiddenHits.join(' | ')}`);
      await context.close();
    }

    // =========================================================
    // 2. STUDENT WORKSPACE (Desktop 1440 + Tablet 768 + Mobile 375)
    // =========================================================
    {
      const fixture = createFixtureState();
      const { context, page, consoleErrors, pageErrors, forbiddenHits } = await openAuthenticatedRole(
        browser,
        USERS.student,
        fixture,
        { width: 1440, height: 900 },
        'student-dashboard'
      );

      await page.getByText('Sara Tariq').first().waitFor({ timeout: 10000 });
      await checkNoHorizontalOverflow(page, 'Student Desktop Overview', failures);
      await snap(page, 'student-desktop-overview.png');

      // Switch Student tabs (Enrolled Courses, Announcements & Updates)
      await page.getByRole('tab', { name: /Enrolled Courses/i }).click();
      await page.waitForTimeout(250);
      await snap(page, 'student-desktop-courses.png');

      // Navigate to Student Voting Portal and cast a vote
      await page.goto(`${BASE_URL}/#student-voting`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await checkNoHorizontalOverflow(page, 'Student Desktop Voting', failures);
      await snap(page, 'student-desktop-voting-before.png');

      await page.getByText('Morning Block (08:30 – 11:30)').click();
      await page.getByRole('button', { name: /Submit Vote/i }).click();
      await page.waitForTimeout(350);
      await snap(page, 'student-desktop-voting-after.png');

      // Navigate to Student Preferences and save
      await page.goto(`${BASE_URL}/#student-preferences`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await checkNoHorizontalOverflow(page, 'Student Desktop Preferences', failures);
      await page.getByRole('button', { name: /Save Preferences/i }).click();
      await page.waitForTimeout(300);
      await snap(page, 'student-desktop-preferences.png');

      // Tablet 768x1024 Student Overview + Matrix
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.goto(`${BASE_URL}/#student-dashboard`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await checkNoHorizontalOverflow(page, 'Student Tablet Overview', failures);
      await snap(page, 'student-tablet-overview.png');

      // Mobile 375x812 Student Overview, Voting & My Timetable Mobile Daily Cards
      await page.setViewportSize({ width: 375, height: 812 });
      await page.waitForTimeout(300);
      await checkNoHorizontalOverflow(page, 'Student Mobile Overview', failures);
      await snap(page, 'student-mobile-overview.png');

      await page.goto(`${BASE_URL}/#timetables`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      await checkNoHorizontalOverflow(page, 'Student Mobile Matrix', failures);
      await snap(page, 'student-mobile-matrix.png');

      if (consoleErrors.length) failures.push(`Student consoleErrors: ${consoleErrors.join(' | ')}`);
      if (pageErrors.length) failures.push(`Student pageErrors: ${pageErrors.join(' | ')}`);
      if (forbiddenHits.length) failures.push(`Student forbiddenHits: ${forbiddenHits.join(' | ')}`);
      await context.close();
    }

    // =========================================================
    // 3. BATCH REPRESENTATIVE WORKSPACE (Desktop 1440 + Mobile 375)
    // =========================================================
    {
      const fixture = createFixtureState();
      const { context, page, consoleErrors, pageErrors, forbiddenHits } = await openAuthenticatedRole(
        browser,
        USERS.br,
        fixture,
        { width: 1440, height: 900 },
        'br-dashboard'
      );

      await page.getByText('Hamza Raza').first().waitFor({ timeout: 10000 });
      await checkNoHorizontalOverflow(page, 'BR Desktop Overview', failures);
      await snap(page, 'br-desktop-overview.png');

      // Create Poll tab -> submit new poll
      await page.getByRole('tab', { name: /Create Poll/i }).click();
      await page.waitForTimeout(300);
      await page.getByPlaceholder(/Preferred Continuous 3-Hour Lab Slot/i).fill('Preferred Midterm Review Timing for CS-201');
      await page.getByPlaceholder(/Explain why this question is raised/i).fill('Gathering student preference before exam week review scheduling.');
      const optInputs = page.getByPlaceholder(/Answer option \d/i);
      await optInputs.nth(0).fill('Wednesday 11:30 AM');
      await optInputs.nth(1).fill('Thursday 14:30 PM');
      await page.getByRole('button', { name: /Submit Poll Question/i }).click();
      await page.waitForTimeout(450);
      await checkNoHorizontalOverflow(page, 'BR Desktop Submissions After Submit', failures);
      await snap(page, 'br-desktop-submissions.png');

      // Voting Results tab
      await page.getByRole('tab', { name: /Voting Results/i }).click();
      await page.waitForTimeout(300);
      await checkNoHorizontalOverflow(page, 'BR Desktop Results', failures);
      await snap(page, 'br-desktop-results.png');

      // Timetable Coordination tab + modal
      await page.getByRole('tab', { name: /Timetable Coordination/i }).click();
      await page.waitForTimeout(300);
      await checkNoHorizontalOverflow(page, 'BR Desktop Coordination', failures);
      await snap(page, 'br-desktop-coordination.png');
      await page.getByRole('button', { name: /Report Batch Issue/i }).first().click();
      await page.waitForTimeout(250);
      await snap(page, 'br-desktop-issue-modal.png');
      await page.getByRole('button', { name: /Cancel/i }).click();
      await page.waitForTimeout(200);

      // Mobile 375x812 check
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`${BASE_URL}/#br-dashboard`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await checkNoHorizontalOverflow(page, 'BR Mobile Overview', failures);
      await snap(page, 'br-mobile-overview.png');

      if (consoleErrors.length) failures.push(`BR consoleErrors: ${consoleErrors.join(' | ')}`);
      if (pageErrors.length) failures.push(`BR pageErrors: ${pageErrors.join(' | ')}`);
      if (forbiddenHits.length) failures.push(`BR forbiddenHits: ${forbiddenHits.join(' | ')}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    console.error('VERIFICATION FAILURES:\n' + failures.map(f => ` - ${f}`).join('\n'));
    process.exit(1);
  } else {
    console.log('ALL PHASE 5 PLAYWRIGHT CHECKS PASSED (zero console/page errors, zero forbidden admin calls, zero horizontal overflow).');
  }
})();
