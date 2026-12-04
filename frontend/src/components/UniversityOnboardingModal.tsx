import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import {
  Building2,
  UserCheck,
  Clock,
  Layers,
  GraduationCap,
  DoorOpen,
  Calendar,
  Users,
  BookOpen,
  ShieldCheck,
  ArrowRight,
  ArrowLeft,
  X,
  Upload,
  Check,
  Plus,
  Trash2,
  AlertCircle,
  Sparkles
} from 'lucide-react';
import { institutionalStore } from '../data/store';
import {
  AcademicTerm,
  DayOfWeek,
  FridayMode,
  TimeStructure,
  TermStatus,
  TimetableManagementPolicy,
  computeAcademicScheduleConfig,
  validateAcademicTimingConfig
} from '../types/institutional';
import {
  AssignmentApiError,
  InstitutionOnboardingStatusDTO,
  getStoredUser,
  markSessionActive,
  fetchInstitutionOnboardingApi,
  saveOnboardingStepApi,
  completeInstitutionOnboardingApi,
  fetchInstitutionWorkspace
} from '../services/votingApi';
import { DataImportWizard } from './DataImportWizard';
import { InlineButtonLoader } from './loading';

interface UniversityOnboardingModalProps {
  onClose: () => void;
  onCompleted?: (newInstitutionId: string) => void;
  existingInstitutionId?: string;
  initialName?: string;
  initialCode?: string;
  initialCampusName?: string;
  initialRegistrarName?: string;
  initialRegistrarEmail?: string;
}

const CALM_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface StageMetaItem {
  id: number;
  key: string;
  title: string;
  eyebrow: string;
  heading: string;
  icon: typeof Building2;
}

const STEP_META: StageMetaItem[] = [
  {
    id: 0,
    key: 'institutional_info',
    title: 'Institutional Info',
    eyebrow: 'Stage 1 · Institution Identity',
    heading: 'University identity & campus details',
    icon: Building2
  },
  {
    id: 1,
    key: 'university_admin',
    title: 'University Admin',
    eyebrow: 'Stage 2 · Administration',
    heading: 'University administrator assignment',
    icon: UserCheck
  },
  {
    id: 2,
    key: 'academic_structure',
    title: 'Academic Structure',
    eyebrow: 'Stage 3 · Operating Schedule',
    heading: 'Working hours, Friday mode & timings',
    icon: Clock
  },
  {
    id: 3,
    key: 'departments',
    title: 'Departments',
    eyebrow: 'Stage 4 · Academic Units',
    heading: 'Configure academic departments',
    icon: Layers
  },
  {
    id: 4,
    key: 'programs_cohorts',
    title: 'Programs & Cohorts',
    eyebrow: 'Stage 5 · Cohorts & Batches',
    heading: 'Set up degree programs & student cohorts',
    icon: GraduationCap
  },
  {
    id: 5,
    key: 'rooms_labs',
    title: 'Rooms & Labs',
    eyebrow: 'Stage 6 · Campus Facilities',
    heading: 'Add lecture rooms & laboratories',
    icon: DoorOpen
  },
  {
    id: 6,
    key: 'academic_terms',
    title: 'Academic Terms',
    eyebrow: 'Stage 7 · Academic Calendar',
    heading: 'Configure semesters & active terms',
    icon: Calendar
  },
  {
    id: 7,
    key: 'staff_faculty',
    title: 'Staff & Faculty',
    eyebrow: 'Stage 8 · Teaching Staff',
    heading: 'Add faculty & lab engineers',
    icon: Users
  },
  {
    id: 8,
    key: 'course_catalog',
    title: 'Course Catalog',
    eyebrow: 'Stage 9 · Curriculum',
    heading: 'Build your course catalog',
    icon: BookOpen
  },
  {
    id: 9,
    key: 'readiness_review',
    title: 'Readiness Review',
    eyebrow: 'Stage 10 · Launch Check',
    heading: 'Initial operational readiness review',
    icon: ShieldCheck
  }
];

const ALL_DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface DeptItem {
  code: string;
  name: string;
  headName?: string;
}

interface ProgramItem {
  code: string;
  name: string;
  departmentCode: string;
  degreeLevel: string;
  durationSemesters: number;
}

interface BatchItem {
  code: string;
  name: string;
  departmentCode: string;
  programCode?: string;
  year: number;
  semester: number;
  section: string;
  studentCount: number;
}

interface RoomItem {
  code: string;
  name: string;
  capacity: number;
  type: 'lecture' | 'lab';
}

interface StaffItem {
  name: string;
  email: string;
  departmentCode: string;
  staffRole: 'faculty' | 'lab_engineer';
  designation: string;
  maxWeeklyHours: number;
}

interface CourseItem {
  code: string;
  title: string;
  departmentCode: string;
  lectureCredits: number;
  labCredits: number;
  semesterNumber: number;
}

export const UniversityOnboardingModal: React.FC<UniversityOnboardingModalProps> = ({
  onClose,
  onCompleted,
  existingInstitutionId,
  initialName = '',
  initialCode = '',
  initialCampusName = 'Main Campus',
  initialRegistrarName = '',
  initialRegistrarEmail = ''
}) => {
  const storedUser = getStoredUser();
  const targetInstitutionId =
    existingInstitutionId ||
    storedUser?.institutionId ||
    institutionalStore.getCurrentInstitutionId() ||
    '';

  const existingSnapshot = institutionalStore.get();

  const [activeStep, setActiveStep] = useState<number>(0);
  const [direction, setDirection] = useState<number>(1);
  const [loadingRemote, setLoadingRemote] = useState<boolean>(Boolean(targetInstitutionId && storedUser?.token));
  const [isSavingStep, setIsSavingStep] = useState<boolean>(false);
  const [isCompleted, setIsCompleted] = useState<boolean>(false);
  const [completedInstId, setCompletedInstId] = useState<string>(targetInstitutionId);
  const [showImportWizard, setShowImportWizard] = useState<boolean>(false);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [stepSavedToast, setStepSavedToast] = useState<string | null>(null);

  const [onboardingStatus, setOnboardingStatus] = useState<InstitutionOnboardingStatusDTO | null>(null);
  const [administrators, setAdministrators] = useState<
    Array<{ id: string; name: string; email: string; systemRole: string; isActive: boolean }>
  >([]);

  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const completionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (completionTimerRef.current) {
        window.clearTimeout(completionTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeStep]);

  // Stage 1: Institutional Information
  const [universityName, setUniversityName] = useState(
    initialName || existingSnapshot.institutionProfile?.name || ''
  );
  const [universityCode, setUniversityCode] = useState(
    initialCode || existingSnapshot.institutionProfile?.code || ''
  );
  const [campusName, setCampusName] = useState(
    initialCampusName || existingSnapshot.institutionProfile?.campusName || 'Main Campus'
  );
  const [accreditation, setAccreditation] = useState(
    existingSnapshot.institutionProfile?.accreditation || 'Accredited Higher Education Institution'
  );
  const [academicYear, setAcademicYear] = useState(
    existingSnapshot.institutionProfile?.academicYear || '2026–2027'
  );

  // Stage 2: University Admin Assignment
  const [adminName, setAdminName] = useState(
    initialRegistrarName || existingSnapshot.institutionProfile?.registrarName || ''
  );
  const [adminEmail, setAdminEmail] = useState(
    initialRegistrarEmail || existingSnapshot.institutionProfile?.registrarEmail || ''
  );
  const [adminPassword, setAdminPassword] = useState('');

  // Stage 3: Academic Structure & Timings
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(
    existingSnapshot.timeStructure.workingDays?.length
      ? [...existingSnapshot.timeStructure.workingDays]
      : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
  );
  const [dayStartTime, setDayStartTime] = useState(
    existingSnapshot.timeStructure.dayStartTime || '09:00'
  );
  const [dayEndTime, setDayEndTime] = useState(
    existingSnapshot.timeStructure.dayEndTime || '17:00'
  );
  const [periodLengthMinutes, setPeriodLengthMinutes] = useState<number>(
    existingSnapshot.timeStructure.periodLengthMinutes || 50
  );
  const [shortBreakMinutes, setShortBreakMinutes] = useState<number>(
    existingSnapshot.timeStructure.shortBreakMinutes ?? 10
  );
  const [middayBreakEnabled, setMiddayBreakEnabled] = useState<boolean>(
    existingSnapshot.timeStructure.middayBreakEnabled !== false
  );
  const [middayBreakStartTime, setMiddayBreakStartTime] = useState(
    existingSnapshot.timeStructure.middayBreakStartTime || '13:00'
  );
  const [middayBreakDurationMinutes, setMiddayBreakDurationMinutes] = useState<number>(
    existingSnapshot.timeStructure.middayBreakDurationMinutes || 60
  );
  const [labDurationMinutes, setLabDurationMinutes] = useState<number>(
    existingSnapshot.timeStructure.labDurationMinutes || 180
  );
  const [fridayMode, setFridayMode] = useState<FridayMode>(
    existingSnapshot.timeStructure.fridayMode || 'jummah_break'
  );
  const [timetableManagementPolicy, setTimetableManagementPolicy] =
    useState<TimetableManagementPolicy>(
      existingSnapshot.institutionProfile?.timetableManagementPolicy || 'whole_university'
    );

  // Stage 4: Departments
  const [departments, setDepartments] = useState<DeptItem[]>([]);
  const [newDeptCode, setNewDeptCode] = useState('');
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptHead, setNewDeptHead] = useState('');

  // Stage 5: Programs & Cohorts
  const [programs, setPrograms] = useState<ProgramItem[]>([]);
  const [newProgCode, setNewProgCode] = useState('');
  const [newProgName, setNewProgName] = useState('');
  const [newProgDeptCode, setNewProgDeptCode] = useState('');
  const [newProgDegree, setNewProgDegree] = useState('BS');

  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [newBatchCode, setNewBatchCode] = useState('');
  const [newBatchName, setNewBatchName] = useState('');
  const [newBatchDeptCode, setNewBatchDeptCode] = useState('');
  const [newBatchProgramCode, setNewBatchProgramCode] = useState('');
  const [newBatchSemester, setNewBatchSemester] = useState(1);
  const [newBatchSection, setNewBatchSection] = useState('A');
  const [newBatchSize, setNewBatchSize] = useState(60);

  // Stage 6: Rooms & Laboratories
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [newRoomCode, setNewRoomCode] = useState('');
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomCapacity, setNewRoomCapacity] = useState(60);
  const [newRoomType, setNewRoomType] = useState<'lecture' | 'lab'>('lecture');

  // Stage 7: Academic Terms
  const [terms, setTerms] = useState<AcademicTerm[]>([]);
  const [newTermCode, setNewTermCode] = useState('');
  const [newTermName, setNewTermName] = useState('');
  const [newTermStart, setNewTermStart] = useState('2026-09-01');
  const [newTermEnd, setNewTermEnd] = useState('2026-12-20');

  // Stage 8: Staff & Faculty
  const [staff, setStaff] = useState<StaffItem[]>([]);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffDeptCode, setNewStaffDeptCode] = useState('');
  const [newStaffRole, setNewStaffRole] = useState<'faculty' | 'lab_engineer'>('faculty');

  // Stage 9: Course Catalog
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [newCourseCode, setNewCourseCode] = useState('');
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseDeptCode, setNewCourseDeptCode] = useState('');
  const [newCourseLecCr, setNewCourseLecCr] = useState(3);
  const [newCourseLabCr, setNewCourseLabCr] = useState(0);
  const [newCourseSem, setNewCourseSem] = useState(1);

  const hydrateFromBackend = useCallback(async (resumeStep = true) => {
    const user = getStoredUser();
    if (!targetInstitutionId || !user?.token) {
      setLoadingRemote(false);
      return;
    }
    setLoadingRemote(true);
    try {
      const [obRes, wsRes] = await Promise.all([
        fetchInstitutionOnboardingApi(user, targetInstitutionId),
        fetchInstitutionWorkspace(user, targetInstitutionId).catch(() => null)
      ]);
      setOnboardingStatus(obRes.onboarding);
      setAdministrators(obRes.administrators || []);

      if (obRes.institution) {
        setUniversityName(prev => obRes.institution.name || prev);
        setUniversityCode(prev => obRes.institution.code || prev);
        setCampusName(prev => obRes.institution.campusName || prev);
        setAccreditation(prev => obRes.institution.accreditation || prev);
        setAcademicYear(prev => obRes.institution.academicYear || prev);
        setAdminName(prev => obRes.institution.registrarName || prev);
        setAdminEmail(prev => obRes.institution.registrarEmail || prev);
        setTimetableManagementPolicy(
          obRes.institution.timetableManagementPolicy || 'whole_university'
        );
      }

      if (obRes.timeStructure) {
        const ts = obRes.timeStructure;
        if (Array.isArray(ts.workingDays) && ts.workingDays.length > 0) {
          setWorkingDays(ts.workingDays as DayOfWeek[]);
        }
        if (typeof ts.dayStartTime === 'string') setDayStartTime(ts.dayStartTime);
        if (typeof ts.dayEndTime === 'string') setDayEndTime(ts.dayEndTime);
        if (typeof ts.periodLengthMinutes === 'number') setPeriodLengthMinutes(ts.periodLengthMinutes);
        if (typeof ts.shortBreakMinutes === 'number') setShortBreakMinutes(ts.shortBreakMinutes);
        if (typeof ts.middayBreakEnabled === 'boolean') setMiddayBreakEnabled(ts.middayBreakEnabled);
        if (typeof ts.middayBreakStartTime === 'string') setMiddayBreakStartTime(ts.middayBreakStartTime);
        if (typeof ts.middayBreakDurationMinutes === 'number') {
          setMiddayBreakDurationMinutes(ts.middayBreakDurationMinutes);
        }
        if (typeof ts.labDurationMinutes === 'number') setLabDurationMinutes(ts.labDurationMinutes);
        if (typeof ts.fridayMode === 'string') setFridayMode(ts.fridayMode as FridayMode);
      }

      if (wsRes) {
        institutionalStore.hydrateFromWorkspacePayload(targetInstitutionId, wsRes, user.id);
        const wsDepts = Array.isArray(wsRes.departments) ? (wsRes.departments as Array<Record<string, unknown>>) : [];
        const deptCodeById = new Map<string, string>();
        const mappedDepts: DeptItem[] = wsDepts.map(d => {
          const code = String(d.code || '').toUpperCase();
          if (d.id) deptCodeById.set(String(d.id), code);
          return {
            code,
            name: String(d.name || ''),
            headName: d.headName ? String(d.headName) : undefined
          };
        });
        setDepartments(mappedDepts);
        const fallbackDeptCode = mappedDepts[0]?.code || '';
        setNewProgDeptCode(prev => prev || fallbackDeptCode);
        setNewBatchDeptCode(prev => prev || fallbackDeptCode);
        setNewStaffDeptCode(prev => prev || fallbackDeptCode);
        setNewCourseDeptCode(prev => prev || fallbackDeptCode);

        const wsProgs = Array.isArray(wsRes.programs) ? (wsRes.programs as Array<Record<string, unknown>>) : [];
        setPrograms(
          wsProgs.map(p => ({
            code: String(p.code || '').toUpperCase(),
            name: String(p.name || ''),
            departmentCode: deptCodeById.get(String(p.departmentId || '')) || fallbackDeptCode,
            degreeLevel: String(p.degreeLevel || 'BS'),
            durationSemesters: Number(p.totalSemesters || 8)
          }))
        );

        const wsGroups = Array.isArray(wsRes.studentGroups)
          ? (wsRes.studentGroups as Array<Record<string, unknown>>)
          : [];
        setBatches(
          wsGroups.map(b => ({
            code: String(b.code || '').toUpperCase(),
            name: String(b.name || b.code || ''),
            departmentCode:
              String(b.departmentCode || '').toUpperCase() ||
              deptCodeById.get(String(b.departmentId || '')) ||
              fallbackDeptCode,
            year: Number(b.year || 1),
            semester: Number(b.semester || 1),
            section: String(b.section || 'A'),
            studentCount: Number(b.size || 60)
          }))
        );

        const wsRooms = Array.isArray(wsRes.rooms) ? (wsRes.rooms as Array<Record<string, unknown>>) : [];
        setRooms(
          wsRooms.map(r => ({
            code: String(r.code || '').toUpperCase(),
            name: String(r.name || r.code || ''),
            capacity: Number(r.capacity || 50),
            type: r.type === 'lab' ? 'lab' : 'lecture'
          }))
        );

        const wsTerms = Array.isArray(wsRes.terms) ? (wsRes.terms as AcademicTerm[]) : [];
        setTerms(wsTerms);

        const wsInst = Array.isArray(wsRes.instructors)
          ? (wsRes.instructors as Array<Record<string, unknown>>)
          : [];
        setStaff(
          wsInst.map(i => ({
            name: String(i.name || ''),
            email: String(i.email || ''),
            departmentCode: deptCodeById.get(String(i.departmentId || '')) || fallbackDeptCode,
            staffRole: i.staffRole === 'lab_engineer' ? 'lab_engineer' : 'faculty',
            designation: String(i.title || 'Faculty Member'),
            maxWeeklyHours: Number(i.maxWeeklyHours || 16)
          }))
        );

        const wsCourses = Array.isArray(wsRes.courses)
          ? (wsRes.courses as Array<Record<string, unknown>>)
          : [];
        setCourses(
          wsCourses.map(c => ({
            code: String(c.code || '').toUpperCase(),
            title: String(c.title || ''),
            departmentCode: deptCodeById.get(String(c.departmentId || '')) || fallbackDeptCode,
            lectureCredits: Number(c.lectureCredits ?? 3),
            labCredits: Number(c.labCredits ?? 0),
            semesterNumber: Number(c.semester ?? 1)
          }))
        );
      }

      if (resumeStep && obRes.onboarding) {
        if (!obRes.onboarding.completed) {
          const firstIncomplete = obRes.onboarding.steps.findIndex(s => !s.complete);
          const resumed =
            obRes.onboarding.currentStep && obRes.onboarding.currentStep >= 1
              ? Math.min(STEP_META.length - 1, obRes.onboarding.currentStep - 1)
              : firstIncomplete >= 0
              ? firstIncomplete
              : 0;
          setActiveStep(resumed);
        } else {
          setActiveStep(STEP_META.length - 1);
        }
      }
    } catch (err) {
      setOnboardingError(
        err instanceof Error ? err.message : 'Unable to load saved onboarding state.'
      );
    } finally {
      setLoadingRemote(false);
    }
  }, [targetInstitutionId]);

  useEffect(() => {
    void hydrateFromBackend(true);
  }, [hydrateFromBackend]);

  const timingCandidate: Partial<TimeStructure> = useMemo(
    () => ({
      workingDays,
      dayStartTime,
      dayEndTime,
      periodLengthMinutes,
      shortBreakEnabled: shortBreakMinutes > 0,
      shortBreakMinutes,
      middayBreakEnabled,
      middayBreakMode: 'fixed',
      middayBreakStartTime,
      middayBreakDurationMinutes,
      labDurationMinutes,
      fridayMode,
      fridayAfternoonShiftEnabled: fridayMode !== 'standard'
    }),
    [
      workingDays,
      dayStartTime,
      dayEndTime,
      periodLengthMinutes,
      shortBreakMinutes,
      middayBreakEnabled,
      middayBreakStartTime,
      middayBreakDurationMinutes,
      labDurationMinutes,
      fridayMode
    ]
  );

  const computedPreview = useMemo(
    () => computeAcademicScheduleConfig(timingCandidate),
    [timingCandidate]
  );
  const timingValidation = useMemo(
    () => validateAcademicTimingConfig(timingCandidate),
    [timingCandidate]
  );

  const buildStagePayload = (stepIdx: number): { ok: boolean; error?: string; data: Record<string, unknown> } => {
    if (stepIdx === 0) {
      if (universityName.trim().length < 3 || universityCode.trim().length < 2) {
        return {
          ok: false,
          error: 'Enter both a valid University Name (min 3 characters) and Short Code.',
          data: {}
        };
      }
      return {
        ok: true,
        data: {
          universityName: universityName.trim(),
          universityCode: universityCode.trim().toUpperCase(),
          campusName: campusName.trim() || 'Main Campus',
          accreditation: accreditation.trim(),
          academicYear: academicYear.trim()
        }
      };
    }

    if (stepIdx === 1) {
      const hasExistingAdmin = administrators.length >= 1;
      const enteringNewAdmin = Boolean(adminEmail.trim() || adminName.trim());
      if (!hasExistingAdmin && (!adminName.trim() || !adminEmail.trim())) {
        return {
          ok: false,
          error: 'Assign at least one active University Administrator (name and official email).',
          data: {}
        };
      }
      if (enteringNewAdmin && (!adminName.trim() || !adminEmail.trim())) {
        return {
          ok: false,
          error: 'Enter both administrator full name and institutional email.',
          data: {}
        };
      }
      return {
        ok: true,
        data: enteringNewAdmin
          ? {
              adminName: adminName.trim(),
              adminEmail: adminEmail.trim().toLowerCase(),
              ...(adminPassword.trim() ? { adminPassword: adminPassword.trim() } : {})
            }
          : {}
      };
    }

    if (stepIdx === 2) {
      if (workingDays.length === 0) {
        return { ok: false, error: 'Select at least one working day.', data: {} };
      }
      if (dayEndTime <= dayStartTime) {
        return { ok: false, error: 'Closing time must be later than opening time.', data: {} };
      }
      if (!timingValidation.valid) {
        return {
          ok: false,
          error: timingValidation.errors[0] || 'Adjust class durations or break intervals.',
          data: {}
        };
      }
      return {
        ok: true,
        data: {
          workingDays,
          fridayEnabled: workingDays.includes('Fri'),
          dayStartTime,
          dayEndTime,
          periodLengthMinutes,
          shortBreakMinutes,
          middayBreakEnabled,
          middayBreakStartTime,
          middayBreakDurationMinutes,
          labDurationMinutes,
          fridayMode,
          timetableManagementPolicy
        }
      };
    }

    if (stepIdx === 3) {
      if (departments.length === 0) {
        return { ok: false, error: 'Add at least one academic department before continuing.', data: {} };
      }
      return { ok: true, data: { departments } };
    }

    if (stepIdx === 4) {
      if (batches.length === 0) {
        return { ok: false, error: 'Add at least one student cohort / batch before continuing.', data: {} };
      }
      return { ok: true, data: { programs, batches } };
    }

    if (stepIdx === 5) {
      if (rooms.length === 0) {
        return { ok: false, error: 'Add at least one lecture room or laboratory.', data: {} };
      }
      return { ok: true, data: { rooms } };
    }

    if (stepIdx === 6) {
      if (terms.length === 0) {
        return { ok: false, error: 'Keep or add at least one academic term/semester.', data: {} };
      }
      return { ok: true, data: { terms } };
    }

    if (stepIdx === 7) {
      if (staff.length === 0) {
        return { ok: false, error: 'Add at least one faculty member or lab engineer.', data: {} };
      }
      return {
        ok: true,
        data: {
          instructors: staff.map(s => ({
            name: s.name,
            email: s.email,
            departmentCode: s.departmentCode,
            staffRole: s.staffRole,
            designation: s.designation,
            maxWeeklyHours: s.maxWeeklyHours
          }))
        }
      };
    }

    if (stepIdx === 8) {
      if (courses.length === 0) {
        return { ok: false, error: 'Add at least one course to the catalog.', data: {} };
      }
      return { ok: true, data: { courses } };
    }

    return { ok: true, data: {} };
  };

  const handleSaveAndAdvance = async () => {
    if (isSavingStep) return;
    setOnboardingError(null);
    setStepSavedToast(null);

    const user = getStoredUser();
    if (!user?.token || !targetInstitutionId) {
      setOnboardingError('Active institutional session is required to persist onboarding steps.');
      return;
    }

    const built = buildStagePayload(activeStep);
    if (!built.ok) {
      setOnboardingError(built.error || 'Please complete the required fields for this stage.');
      return;
    }

    const stageMeta = STEP_META[activeStep];
    setIsSavingStep(true);
    try {
      const res = await saveOnboardingStepApi(user, targetInstitutionId, {
        stepKey: stageMeta.key,
        stepIndex: activeStep + 1,
        nextStep: Math.min(STEP_META.length, activeStep + 2),
        data: built.data
      });
      setOnboardingStatus(res.onboarding);
      setStepSavedToast(res.message);

      if (activeStep === 1) {
        setAdminPassword('');
        const refreshedOb = await fetchInstitutionOnboardingApi(user, targetInstitutionId);
        setAdministrators(refreshedOb.administrators || []);
      }

      if (activeStep === 3 && departments.length > 0) {
        const firstCode = departments[0].code;
        setNewProgDeptCode(prev => prev || firstCode);
        setNewBatchDeptCode(prev => prev || firstCode);
        setNewStaffDeptCode(prev => prev || firstCode);
        setNewCourseDeptCode(prev => prev || firstCode);
      }

      const nextStep = Math.min(STEP_META.length - 1, activeStep + 1);
      setDirection(1);
      setActiveStep(nextStep);
    } catch (err) {
      setOnboardingError(
        err instanceof Error ? err.message : 'Could not save onboarding stage.'
      );
    } finally {
      setIsSavingStep(false);
    }
  };

  const handleCompleteOnboarding = async () => {
    if (isSavingStep) return;
    setOnboardingError(null);
    setStepSavedToast(null);

    const user = getStoredUser();
    if (!user?.token || !targetInstitutionId) {
      setOnboardingError('Active administrator session required to finalize onboarding.');
      return;
    }

    setIsSavingStep(true);
    try {
      const res = await completeInstitutionOnboardingApi(user, targetInstitutionId);
      setOnboardingStatus(res.onboarding);
      if (res.user) {
        markSessionActive({ ...user, ...res.user, token: res.user.token || user.token });
      } else {
        markSessionActive({ ...user, onboardingCompleted: true });
      }

      const freshWorkspace = await fetchInstitutionWorkspace(user, targetInstitutionId);
      institutionalStore.hydrateFromWorkspacePayload(targetInstitutionId, freshWorkspace, user.id);

      setCompletedInstId(targetInstitutionId);
      setIsCompleted(true);
      completionTimerRef.current = window.setTimeout(() => {
        onCompleted?.(targetInstitutionId);
        onClose();
      }, 1300);
    } catch (err) {
      if (err instanceof AssignmentApiError && err.data?.onboarding) {
        setOnboardingStatus(err.data.onboarding as InstitutionOnboardingStatusDTO);
      }
      setOnboardingError(
        err instanceof Error
          ? err.message
          : 'Complete all prerequisite configuration stages before launching.'
      );
    } finally {
      setIsSavingStep(false);
    }
  };

  const goToStep = (targetStep: number) => {
    if (targetStep === activeStep || isCompleted) return;
    setOnboardingError(null);
    setStepSavedToast(null);
    setDirection(targetStep > activeStep ? 1 : -1);
    setActiveStep(targetStep);
  };

  const finishImmediately = () => {
    if (completionTimerRef.current) {
      window.clearTimeout(completionTimerRef.current);
      completionTimerRef.current = null;
    }
    onCompleted?.(completedInstId || targetInstitutionId);
    onClose();
  };

  const toggleDay = (day: DayOfWeek) => {
    setWorkingDays(prev => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter(d => d !== day) : prev;
      }
      return ALL_DAYS.filter(d => prev.includes(d) || d === day);
    });
  };

  const currentMeta = STEP_META[activeStep];
  const completedStagesCount = onboardingStatus
    ? onboardingStatus.steps.filter(s => s.complete).length
    : 0;
  const progressFraction = (completedStagesCount || activeStep + 1) / STEP_META.length;

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.22, ease: CALM_EASE }}
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#171717]/45 backdrop-blur-xs"
      >
        {showImportWizard && (
          <DataImportWizard
            onClose={() => setShowImportWizard(false)}
            onSuccess={() => {
              setShowImportWizard(false);
              void hydrateFromBackend(false);
            }}
          />
        )}

        <motion.div
          initial={{ opacity: 0, scale: 0.97, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.3, ease: CALM_EASE }}
          role="dialog"
          aria-modal="true"
          aria-label="University Onboarding Wizard"
          className="w-full max-w-5xl h-[min(90vh,760px)] flex flex-col lg:flex-row bg-white border border-[#E4E2DA] rounded-2xl shadow-2xl overflow-hidden"
        >
          {/* Left 10-Stage Guided Rail */}
          <aside className="hidden lg:flex lg:w-[272px] shrink-0 flex-col justify-between bg-[#F7F6EF] border-r border-[#E4E2DA] p-5 overflow-y-auto">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 pb-4 border-b border-[#E4E2DA]">
                <div className="w-8 h-8 rounded-lg bg-[#171717] text-white flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-[#77766F]">
                    10-Stage Setup
                  </div>
                  <div className="text-sm font-semibold text-[#171717] truncate">
                    {universityCode
                      ? `${universityCode} · ${universityName || 'University'}`
                      : universityName || 'University Setup'}
                  </div>
                </div>
              </div>

              <nav aria-label="Onboarding stages" className="space-y-1">
                {STEP_META.map((st, idx) => {
                  const Icon = st.icon;
                  const stageState = onboardingStatus?.steps.find(s => s.key === st.key);
                  const isActive = activeStep === idx && !isCompleted;
                  const isDone = isCompleted || Boolean(stageState?.complete);

                  return (
                    <button
                      key={st.key}
                      type="button"
                      onClick={() => goToStep(idx)}
                      disabled={isCompleted}
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center gap-2.5 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-white border border-[#E4E2DA] shadow-2xs'
                          : 'hover:bg-white/60'
                      }`}
                    >
                      <div
                        className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-mono-tabular shrink-0 ${
                          isActive
                            ? 'bg-[#171717] text-white'
                            : isDone
                            ? 'bg-[#B8F2E6] text-[#171717]'
                            : 'bg-[#EDEAE0] text-[#77766F]'
                        }`}
                      >
                        {isDone ? <Check className="w-3.5 h-3.5 stroke-[2.5]" /> : <Icon className="w-3.5 h-3.5" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#171717] truncate">
                          {idx + 1}. {st.title}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="pt-4 border-t border-[#E4E2DA] space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#57564F]">
                <span>{isCompleted ? 'Completed' : `${completedStagesCount} of ${STEP_META.length} Ready`}</span>
                <span>{Math.round(progressFraction * 100)}%</span>
              </div>
              <div className="h-1.5 w-full bg-[#E4E2DA] rounded-sm overflow-hidden">
                <div
                  className="h-full bg-[#171717] transition-all duration-300"
                  style={{ width: `${Math.round((isCompleted ? 1 : progressFraction) * 100)}%` }}
                />
              </div>
            </div>
          </aside>

          {/* Mobile Top Strip */}
          <div className="lg:hidden bg-[#F7F6EF] border-b border-[#E4E2DA] px-4 py-3 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#171717] truncate">
                  {universityCode ? `${universityCode} · ${universityName}` : universityName || 'University Setup'}
                </div>
                <div className="text-[11px] font-mono-tabular text-[#77766F]">
                  Stage {activeStep + 1} of {STEP_META.length} · {currentMeta.title}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close setup wizard"
                className="p-1.5 rounded-lg text-[#77766F] hover:text-[#171717] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-10 gap-1">
              {STEP_META.map((st, idx) => {
                const stageState = onboardingStatus?.steps.find(s => s.key === st.key);
                const isActive = activeStep === idx && !isCompleted;
                const isDone = isCompleted || Boolean(stageState?.complete);
                return (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => goToStep(idx)}
                    className={`h-6 rounded text-[10px] font-mono-tabular font-semibold cursor-pointer ${
                      isActive
                        ? 'bg-[#171717] text-white'
                        : isDone
                        ? 'bg-[#B8F2E6] text-[#171717]'
                        : 'bg-white border border-[#E4E2DA] text-[#77766F]'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Pane */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
            {isCompleted ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8 sm:p-12 space-y-5">
                <div className="w-16 h-16 rounded-2xl bg-[#B8F2E6] border border-[#8FDCC9] flex items-center justify-center">
                  <Check className="w-8 h-8 text-[#171717] stroke-[2.5]" />
                </div>
                <div className="space-y-2 max-w-md">
                  <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-[#77766F]">
                    Onboarding Complete
                  </div>
                  <h2 className="font-serif-editorial text-2xl sm:text-3xl text-[#171717] font-semibold">
                    {universityName || 'University'} is operational
                  </h2>
                  <p className="text-xs sm:text-sm text-[#57564F] leading-relaxed">
                    All 10 setup stages verified. Scheduling, optimization, voting, and timetable publishing are now unlocked.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={finishImmediately}
                  className="btn-primary h-10 px-6 text-xs font-semibold"
                >
                  <span>Enter Workspace</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <>
                <header className="hidden lg:flex items-start justify-between gap-4 px-8 pt-6 pb-4 border-b border-[#E4E2DA] shrink-0">
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-[#77766F]">
                      {currentMeta.eyebrow}
                    </div>
                    <h2 className="font-serif-editorial text-2xl text-[#171717] font-semibold mt-0.5">
                      {currentMeta.heading}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close setup wizard"
                    className="p-2 rounded-xl text-[#77766F] hover:text-[#171717] hover:bg-[#F7F6EF] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </header>

                <div ref={bodyScrollRef} className="flex-1 overflow-y-auto px-5 sm:px-8 py-6 space-y-5">
                  {onboardingError && (
                    <div className="p-3.5 rounded-xl bg-[#FDE8E8] border border-[#F5B5B5] text-[#8B1E1E] text-xs flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{onboardingError}</span>
                    </div>
                  )}

                  {stepSavedToast && (
                    <div className="p-3 rounded-xl bg-[#E8F8E0] border border-[#B7F77C] text-[#1B5E20] text-xs font-medium">
                      {stepSavedToast}
                    </div>
                  )}

                  {loadingRemote ? (
                    <div className="py-12 text-center text-xs text-[#77766F]">
                      Loading saved institutional onboarding progress...
                    </div>
                  ) : (
                    <AnimatePresence mode="wait" custom={direction}>
                      <motion.div
                        key={currentMeta.key}
                        custom={direction}
                        initial={{ opacity: 0, x: direction >= 0 ? 24 : -24 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: direction >= 0 ? -20 : 20 }}
                        transition={{ duration: 0.24, ease: CALM_EASE }}
                        className="space-y-5"
                      >
                        {/* STAGE 1: INSTITUTIONAL INFORMATION */}
                        {activeStep === 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="sm:col-span-2">
                              <label className="block text-xs font-semibold text-[#171717] mb-1">
                                Official University Name *
                              </label>
                              <input
                                type="text"
                                value={universityName}
                                onChange={e => setUniversityName(e.target.value)}
                                placeholder="e.g., Horizon Institute of Technology"
                                className="input-field h-10 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#171717] mb-1">
                                University Short Code *
                              </label>
                              <input
                                type="text"
                                value={universityCode}
                                onChange={e => setUniversityCode(e.target.value.toUpperCase())}
                                placeholder="e.g., HIT"
                                className="input-field h-10 text-xs font-mono-tabular uppercase"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#171717] mb-1">
                                Primary Campus Name
                              </label>
                              <input
                                type="text"
                                value={campusName}
                                onChange={e => setCampusName(e.target.value)}
                                placeholder="Main Campus"
                                className="input-field h-10 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#171717] mb-1">
                                Academic Year
                              </label>
                              <input
                                type="text"
                                value={academicYear}
                                onChange={e => setAcademicYear(e.target.value)}
                                placeholder="2026–2027"
                                className="input-field h-10 text-xs font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#171717] mb-1">
                                Accreditation Body
                              </label>
                              <input
                                type="text"
                                value={accreditation}
                                onChange={e => setAccreditation(e.target.value)}
                                className="input-field h-10 text-xs"
                              />
                            </div>
                          </div>
                        )}

                        {/* STAGE 2: UNIVERSITY ADMINISTRATOR ASSIGNMENT */}
                        {activeStep === 1 && (
                          <div className="space-y-5">
                            <div className="rounded-xl border border-[#E4E2DA] bg-[#F7F6EF]/60 p-4 space-y-2.5">
                              <div className="text-xs font-semibold text-[#171717]">
                                Active Institutional Administrators ({administrators.length})
                              </div>
                              {administrators.length === 0 ? (
                                <p className="text-xs text-[#77766F]">
                                  No active administrator assigned yet. Add one below.
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {administrators.map(adm => (
                                    <div
                                      key={adm.id}
                                      className="flex items-center justify-between gap-3 bg-white border border-[#E4E2DA] rounded-xl px-3.5 py-2.5 text-xs"
                                    >
                                      <div>
                                        <div className="font-semibold text-[#171717]">{adm.name}</div>
                                        <div className="text-[11px] font-mono-tabular text-[#57564F]">
                                          {adm.email}
                                        </div>
                                      </div>
                                      <span className="px-2.5 py-0.5 rounded-full bg-[#E8F8E0] text-[#1B5E20] text-[10.5px] font-semibold">
                                        {adm.systemRole}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="border border-[#E4E2DA] rounded-xl p-4 space-y-4">
                              <div className="text-xs font-semibold text-[#171717]">
                                Assign or Update Primary University Administrator
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <div>
                                  <label className="block text-xs font-semibold text-[#171717] mb-1">
                                    Administrator Name
                                  </label>
                                  <input
                                    type="text"
                                    value={adminName}
                                    onChange={e => setAdminName(e.target.value)}
                                    placeholder="e.g., Dr. Nadia Qureshi"
                                    className="input-field h-10 text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs font-semibold text-[#171717] mb-1">
                                    Official Email
                                  </label>
                                  <input
                                    type="email"
                                    value={adminEmail}
                                    onChange={e => setAdminEmail(e.target.value)}
                                    placeholder="registrar@university.edu"
                                    className="input-field h-10 text-xs font-mono-tabular"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-xs font-semibold text-[#171717] mb-1">
                                    Initial Password (Optional — leave blank if already active)
                                  </label>
                                  <input
                                    type="password"
                                    value={adminPassword}
                                    onChange={e => setAdminPassword(e.target.value)}
                                    placeholder="Min. 6 characters for new administrator accounts"
                                    className="input-field h-10 text-xs font-mono-tabular"
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* STAGE 3: ACADEMIC STRUCTURE & TIMINGS */}
                        {activeStep === 2 && (
                          <div className="space-y-5">
                            <div>
                              <label className="block text-xs font-semibold text-[#171717] mb-2">
                                Working Days *
                              </label>
                              <div className="flex flex-wrap gap-2">
                                {ALL_DAYS.map(day => {
                                  const selected = workingDays.includes(day);
                                  return (
                                    <button
                                      key={day}
                                      type="button"
                                      onClick={() => toggleDay(day)}
                                      className={`px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                                        selected
                                          ? 'bg-[#171717] text-white border-[#171717]'
                                          : 'bg-white text-[#57564F] border-[#E4E2DA]'
                                      }`}
                                    >
                                      {day}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                              <div>
                                <label className="block text-xs font-semibold text-[#171717] mb-1">
                                  Day Start Time
                                </label>
                                <input
                                  type="time"
                                  value={dayStartTime}
                                  onChange={e => setDayStartTime(e.target.value)}
                                  className="input-field h-10 text-xs font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-[#171717] mb-1">
                                  Day End Time
                                </label>
                                <input
                                  type="time"
                                  value={dayEndTime}
                                  onChange={e => setDayEndTime(e.target.value)}
                                  className="input-field h-10 text-xs font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-[#171717] mb-1">
                                  Management Policy
                                </label>
                                <select
                                  value={timetableManagementPolicy}
                                  onChange={e =>
                                    setTimetableManagementPolicy(e.target.value as TimetableManagementPolicy)
                                  }
                                  className="input-field h-10 text-xs"
                                >
                                  <option value="whole_university">Whole University</option>
                                  <option value="department_wise">Department-Wise</option>
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                              <div>
                                <label className="block text-xs font-semibold text-[#171717] mb-1">
                                  Lecture Duration (min)
                                </label>
                                <input
                                  type="number"
                                  min={20}
                                  max={180}
                                  value={periodLengthMinutes}
                                  onChange={e => setPeriodLengthMinutes(Number(e.target.value))}
                                  className="input-field h-10 text-xs font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-[#171717] mb-1">
                                  Short Break (min)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={30}
                                  value={shortBreakMinutes}
                                  onChange={e => setShortBreakMinutes(Number(e.target.value))}
                                  className="input-field h-10 text-xs font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-[#171717] mb-1">
                                  Lab Block Duration (min)
                                </label>
                                <input
                                  type="number"
                                  min={60}
                                  max={240}
                                  step={10}
                                  value={labDurationMinutes}
                                  onChange={e => setLabDurationMinutes(Number(e.target.value))}
                                  className="input-field h-10 text-xs font-mono-tabular"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-end">
                              <div>
                                <label className="block text-xs font-semibold text-[#171717] mb-1">
                                  Friday Scheduling Mode
                                </label>
                                <select
                                  value={fridayMode}
                                  onChange={e => setFridayMode(e.target.value as FridayMode)}
                                  className="input-field h-10 text-xs"
                                >
                                  <option value="jummah_break">Jummah Break Interval</option>
                                  <option value="half_day">Friday Half-Day</option>
                                  <option value="compressed_slots">Compressed Friday Slots</option>
                                  <option value="standard">Standard Working Day</option>
                                </select>
                              </div>
                              <div>
                                <label className="flex items-center gap-2 text-xs font-semibold text-[#171717] pb-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={middayBreakEnabled}
                                    onChange={e => setMiddayBreakEnabled(e.target.checked)}
                                  />
                                  <span>Midday / Lunch Break</span>
                                </label>
                              </div>
                              {middayBreakEnabled && (
                                <div className="grid grid-cols-2 gap-2">
                                  <input
                                    type="time"
                                    value={middayBreakStartTime}
                                    onChange={e => setMiddayBreakStartTime(e.target.value)}
                                    className="input-field h-10 text-xs font-mono-tabular"
                                  />
                                  <input
                                    type="number"
                                    min={15}
                                    max={120}
                                    value={middayBreakDurationMinutes}
                                    onChange={e => setMiddayBreakDurationMinutes(Number(e.target.value))}
                                    className="input-field h-10 text-xs font-mono-tabular"
                                  />
                                </div>
                              )}
                            </div>

                            <div className="p-4 rounded-xl bg-[#F7F6EF] border border-[#E4E2DA] space-y-2">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-[#171717]">Computed Daily Slots</span>
                                <span className="font-mono-tabular text-[#57564F]">
                                  {computedPreview.slots.length} lecture slots ·{' '}
                                  {computedPreview.continuousLabBlocks.length} lab blocks
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {computedPreview.slots.map(slot => (
                                  <span
                                    key={slot.slotNumber}
                                    className="px-2.5 py-1 rounded-lg bg-white border border-[#E4E2DA] text-[11px] font-mono-tabular"
                                  >
                                    P{slot.slotNumber} · {slot.period}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* STAGE 4: DEPARTMENTS */}
                        {activeStep === 3 && (
                          <div className="space-y-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                placeholder="Code (CS)"
                                value={newDeptCode}
                                onChange={e => setNewDeptCode(e.target.value.toUpperCase())}
                                className="input-field h-9 text-xs w-28 font-mono-tabular uppercase"
                              />
                              <input
                                type="text"
                                placeholder="Department Name (e.g., Computer Science)"
                                value={newDeptName}
                                onChange={e => setNewDeptName(e.target.value)}
                                className="input-field h-9 text-xs flex-1 min-w-[180px]"
                              />
                              <input
                                type="text"
                                placeholder="Chair / HOD (Optional)"
                                value={newDeptHead}
                                onChange={e => setNewDeptHead(e.target.value)}
                                className="input-field h-9 text-xs w-44"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const code = newDeptCode.trim().toUpperCase();
                                  const name = newDeptName.trim();
                                  if (!code || !name) return;
                                  setDepartments(prev => {
                                    const filtered = prev.filter(d => d.code !== code);
                                    return [...filtered, { code, name, headName: newDeptHead.trim() || undefined }];
                                  });
                                  setNewDeptCode('');
                                  setNewDeptName('');
                                  setNewDeptHead('');
                                }}
                                disabled={!newDeptCode.trim() || !newDeptName.trim()}
                                className="btn-primary h-9 px-3.5 text-xs"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add Department</span>
                              </button>
                            </div>

                            {departments.length === 0 ? (
                              <div className="p-6 text-center rounded-xl border border-dashed border-[#D6D3C9] text-xs text-[#77766F]">
                                No departments added yet. Add at least one department to organize programs and courses.
                              </div>
                            ) : (
                              <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
                                {departments.map(d => (
                                  <div
                                    key={d.code}
                                    className="px-4 py-2.5 flex items-center justify-between text-xs"
                                  >
                                    <div>
                                      <span className="font-mono-tabular font-bold mr-2">{d.code}</span>
                                      <span className="font-medium text-[#171717]">{d.name}</span>
                                      {d.headName && (
                                        <span className="text-[#77766F] ml-2">· Chair: {d.headName}</span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDepartments(prev => prev.filter(item => item.code !== d.code))
                                      }
                                      className="text-[#77766F] hover:text-red-600 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* STAGE 5: PROGRAMS & COHORTS */}
                        {activeStep === 4 && (
                          <div className="space-y-6">
                            <div className="space-y-3">
                              <div className="text-xs font-semibold text-[#171717]">
                                Academic Programs (Optional)
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  placeholder="Code (BSCS)"
                                  value={newProgCode}
                                  onChange={e => setNewProgCode(e.target.value.toUpperCase())}
                                  className="input-field h-9 text-xs w-28 font-mono-tabular uppercase"
                                />
                                <input
                                  type="text"
                                  placeholder="Program Name (BS Computer Science)"
                                  value={newProgName}
                                  onChange={e => setNewProgName(e.target.value)}
                                  className="input-field h-9 text-xs flex-1 min-w-[180px]"
                                />
                                <select
                                  value={newProgDeptCode || departments[0]?.code || ''}
                                  onChange={e => setNewProgDeptCode(e.target.value)}
                                  className="input-field h-9 text-xs w-28"
                                >
                                  {departments.map(d => (
                                    <option key={d.code} value={d.code}>
                                      {d.code}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  value={newProgDegree}
                                  onChange={e => setNewProgDegree(e.target.value)}
                                  className="input-field h-9 text-xs w-24"
                                >
                                  <option value="BS">BS</option>
                                  <option value="MS">MS</option>
                                  <option value="PhD">PhD</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const code = newProgCode.trim().toUpperCase();
                                    const name = newProgName.trim();
                                    if (!code || !name) return;
                                    const dCode = newProgDeptCode || departments[0]?.code || '';
                                    setPrograms(prev => [
                                      ...prev.filter(p => p.code !== code),
                                      { code, name, departmentCode: dCode, degreeLevel: newProgDegree, durationSemesters: 8 }
                                    ]);
                                    setNewBatchProgramCode(code);
                                    setNewProgCode('');
                                    setNewProgName('');
                                  }}
                                  className="btn-secondary h-9 px-3 text-xs"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Add Program</span>
                                </button>
                              </div>
                              {programs.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {programs.map(p => (
                                    <span
                                      key={p.code}
                                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-xs"
                                    >
                                      <strong className="font-mono-tabular">{p.code}</strong>
                                      <span>{p.name}</span>
                                      <button
                                        type="button"
                                        onClick={() => setPrograms(prev => prev.filter(x => x.code !== p.code))}
                                        className="text-[#77766F] hover:text-red-600 cursor-pointer"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="space-y-3 pt-4 border-t border-[#E4E2DA]">
                              <div className="text-xs font-semibold text-[#171717]">
                                Student Cohorts / Batches *
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                                <input
                                  type="text"
                                  placeholder="Batch Code (2K25-CS-A)"
                                  value={newBatchCode}
                                  onChange={e => setNewBatchCode(e.target.value.toUpperCase())}
                                  className="input-field h-9 text-xs font-mono-tabular uppercase col-span-2"
                                />
                                <input
                                  type="text"
                                  placeholder="Cohort Title"
                                  value={newBatchName}
                                  onChange={e => setNewBatchName(e.target.value)}
                                  className="input-field h-9 text-xs col-span-2"
                                />
                                <select
                                  value={newBatchDeptCode || departments[0]?.code || ''}
                                  onChange={e => setNewBatchDeptCode(e.target.value)}
                                  className="input-field h-9 text-xs"
                                >
                                  {departments.map(d => (
                                    <option key={d.code} value={d.code}>
                                      {d.code}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="number"
                                  min={5}
                                  max={500}
                                  value={newBatchSize}
                                  onChange={e => setNewBatchSize(Number(e.target.value))}
                                  title="Student count"
                                  className="input-field h-9 text-xs font-mono-tabular"
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="text-[11px] text-[#57564F]">Semester:</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={10}
                                  value={newBatchSemester}
                                  onChange={e => setNewBatchSemester(Number(e.target.value))}
                                  className="input-field h-9 text-xs w-20 font-mono-tabular"
                                />
                                <label className="text-[11px] text-[#57564F]">Section:</label>
                                <input
                                  type="text"
                                  value={newBatchSection}
                                  onChange={e => setNewBatchSection(e.target.value.toUpperCase())}
                                  className="input-field h-9 text-xs w-20 font-mono-tabular uppercase"
                                />
                                {programs.length > 0 && (
                                  <select
                                    value={newBatchProgramCode}
                                    onChange={e => setNewBatchProgramCode(e.target.value)}
                                    className="input-field h-9 text-xs w-36"
                                  >
                                    <option value="">Any Program</option>
                                    {programs.map(p => (
                                      <option key={p.code} value={p.code}>
                                        {p.code}
                                      </option>
                                    ))}
                                  </select>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    const code = newBatchCode.trim().toUpperCase();
                                    if (!code) return;
                                    const dCode = newBatchDeptCode || departments[0]?.code || 'GEN';
                                    const sem = Math.max(1, newBatchSemester);
                                    setBatches(prev => [
                                      ...prev.filter(b => b.code !== code),
                                      {
                                        code,
                                        name: newBatchName.trim() || `${code} Cohort`,
                                        departmentCode: dCode,
                                        programCode: newBatchProgramCode || undefined,
                                        year: Math.ceil(sem / 2),
                                        semester: sem,
                                        section: newBatchSection.trim() || 'A',
                                        studentCount: Math.max(5, newBatchSize)
                                      }
                                    ]);
                                    setNewBatchCode('');
                                    setNewBatchName('');
                                  }}
                                  disabled={!newBatchCode.trim()}
                                  className="btn-primary h-9 px-3.5 text-xs ml-auto"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Add Cohort</span>
                                </button>
                              </div>

                              {batches.length === 0 ? (
                                <div className="p-5 text-center rounded-xl border border-dashed border-[#D6D3C9] text-xs text-[#77766F]">
                                  No student cohorts added yet.
                                </div>
                              ) : (
                                <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
                                  {batches.map(b => (
                                    <div
                                      key={b.code}
                                      className="px-4 py-2.5 flex items-center justify-between text-xs"
                                    >
                                      <div>
                                        <span className="font-mono-tabular font-bold mr-2">{b.code}</span>
                                        <span>{b.name}</span>
                                        <span className="text-[#77766F] ml-2">
                                          · {b.departmentCode} · Sem {b.semester} · Sec {b.section} ·{' '}
                                          {b.studentCount} students
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setBatches(prev => prev.filter(item => item.code !== b.code))
                                        }
                                        className="text-[#77766F] hover:text-red-600 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* STAGE 6: ROOMS & LABORATORIES */}
                        {activeStep === 5 && (
                          <div className="space-y-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                placeholder="Code (HALL-101)"
                                value={newRoomCode}
                                onChange={e => setNewRoomCode(e.target.value.toUpperCase())}
                                className="input-field h-9 text-xs w-32 font-mono-tabular uppercase"
                              />
                              <input
                                type="text"
                                placeholder="Room / Lab Name (Optional)"
                                value={newRoomName}
                                onChange={e => setNewRoomName(e.target.value)}
                                className="input-field h-9 text-xs flex-1 min-w-[160px]"
                              />
                              <input
                                type="number"
                                min={5}
                                max={500}
                                value={newRoomCapacity}
                                onChange={e => setNewRoomCapacity(Number(e.target.value))}
                                className="input-field h-9 text-xs w-20 font-mono-tabular"
                              />
                              <select
                                value={newRoomType}
                                onChange={e => setNewRoomType(e.target.value as 'lecture' | 'lab')}
                                className="input-field h-9 text-xs w-32"
                              >
                                <option value="lecture">Lecture Room</option>
                                <option value="lab">Laboratory</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => {
                                  const code = newRoomCode.trim().toUpperCase();
                                  if (!code) return;
                                  setRooms(prev => [
                                    ...prev.filter(r => r.code !== code),
                                    {
                                      code,
                                      name: newRoomName.trim() || code,
                                      capacity: Math.max(5, newRoomCapacity),
                                      type: newRoomType
                                    }
                                  ]);
                                  setNewRoomCode('');
                                  setNewRoomName('');
                                }}
                                disabled={!newRoomCode.trim()}
                                className="btn-primary h-9 px-3.5 text-xs"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add Room / Lab</span>
                              </button>
                            </div>

                            {rooms.length === 0 ? (
                              <div className="p-6 text-center rounded-xl border border-dashed border-[#D6D3C9] text-xs text-[#77766F]">
                                Add at least one classroom or laboratory.
                              </div>
                            ) : (
                              <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
                                {rooms.map(r => (
                                  <div
                                    key={r.code}
                                    className="px-4 py-2.5 flex items-center justify-between text-xs"
                                  >
                                    <div>
                                      <span className="font-mono-tabular font-bold mr-2">{r.code}</span>
                                      <span>{r.name}</span>
                                      <span className="text-[#77766F] ml-2">
                                        · {r.type === 'lab' ? 'Laboratory' : 'Lecture'} · {r.capacity} seats
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRooms(prev => prev.filter(item => item.code !== r.code))
                                      }
                                      className="text-[#77766F] hover:text-red-600 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* STAGE 7: ACADEMIC TERMS */}
                        {activeStep === 6 && (
                          <div className="space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                              <input
                                type="text"
                                placeholder="Term Code (FALL-2026)"
                                value={newTermCode}
                                onChange={e => setNewTermCode(e.target.value.toUpperCase())}
                                className="input-field h-9 text-xs font-mono-tabular uppercase"
                              />
                              <input
                                type="text"
                                placeholder="Term Name (Fall Semester 2026)"
                                value={newTermName}
                                onChange={e => setNewTermName(e.target.value)}
                                className="input-field h-9 text-xs sm:col-span-2"
                              />
                              <input
                                type="date"
                                value={newTermStart}
                                onChange={e => setNewTermStart(e.target.value)}
                                className="input-field h-9 text-xs font-mono-tabular"
                              />
                              <input
                                type="date"
                                value={newTermEnd}
                                onChange={e => setNewTermEnd(e.target.value)}
                                className="input-field h-9 text-xs font-mono-tabular"
                              />
                            </div>
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => {
                                  const code = newTermCode.trim().toUpperCase();
                                  const name = newTermName.trim();
                                  if (!code || !name) return;
                                  setTerms(prev => [
                                    ...prev.filter(t => t.code.toUpperCase() !== code),
                                    {
                                      id: `term-${code.toLowerCase()}`,
                                      code,
                                      name,
                                      academicYear,
                                      startDate: newTermStart,
                                      endDate: newTermEnd,
                                      status: 'active' as TermStatus,
                                      weeksCount: 16
                                    }
                                  ]);
                                  setNewTermCode('');
                                  setNewTermName('');
                                }}
                                disabled={!newTermCode.trim() || !newTermName.trim()}
                                className="btn-primary h-9 px-3.5 text-xs"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add Term</span>
                              </button>
                            </div>

                            <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
                              {terms.map(t => (
                                <div
                                  key={t.code}
                                  className="px-4 py-2.5 flex items-center justify-between text-xs"
                                >
                                  <div>
                                    <span className="font-mono-tabular font-bold mr-2">{t.code}</span>
                                    <span className="font-medium">{t.name}</span>
                                    <span className="text-[#77766F] ml-2 font-mono-tabular">
                                      ({t.startDate} → {t.endDate})
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setTerms(prev =>
                                        prev.map(item =>
                                          item.code === t.code
                                            ? {
                                                ...item,
                                                status: item.status === 'active' ? 'draft' : 'active'
                                              }
                                            : item
                                        )
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold cursor-pointer ${
                                      t.status === 'active'
                                        ? 'bg-[#E8F8E0] text-[#1B5E20]'
                                        : 'bg-[#EDEAE0] text-[#57564F]'
                                    }`}
                                  >
                                    {t.status === 'active' ? 'Active' : 'Draft'}
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* STAGE 8: STAFF & FACULTY */}
                        {activeStep === 7 && (
                          <div className="space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                              <input
                                type="text"
                                placeholder="Full Name (Dr. Ayesha Khan)"
                                value={newStaffName}
                                onChange={e => setNewStaffName(e.target.value)}
                                className="input-field h-9 text-xs sm:col-span-2"
                              />
                              <input
                                type="email"
                                placeholder="faculty@university.edu"
                                value={newStaffEmail}
                                onChange={e => setNewStaffEmail(e.target.value)}
                                className="input-field h-9 text-xs font-mono-tabular"
                              />
                              <select
                                value={newStaffDeptCode || departments[0]?.code || ''}
                                onChange={e => setNewStaffDeptCode(e.target.value)}
                                className="input-field h-9 text-xs"
                              >
                                {departments.map(d => (
                                  <option key={d.code} value={d.code}>
                                    {d.code}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={newStaffRole}
                                onChange={e => setNewStaffRole(e.target.value as 'faculty' | 'lab_engineer')}
                                className="input-field h-9 text-xs"
                              >
                                <option value="faculty">Faculty</option>
                                <option value="lab_engineer">Lab Engineer</option>
                              </select>
                            </div>
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => {
                                  const name = newStaffName.trim();
                                  const email = newStaffEmail.trim().toLowerCase();
                                  if (!name) return;
                                  setStaff(prev => [
                                    ...prev.filter(
                                      s => (email ? s.email !== email : s.name.toLowerCase() !== name.toLowerCase())
                                    ),
                                    {
                                      name,
                                      email,
                                      departmentCode: newStaffDeptCode || departments[0]?.code || '',
                                      staffRole: newStaffRole,
                                      designation:
                                        newStaffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty Member',
                                      maxWeeklyHours: 16
                                    }
                                  ]);
                                  setNewStaffName('');
                                  setNewStaffEmail('');
                                }}
                                disabled={!newStaffName.trim()}
                                className="btn-primary h-9 px-3.5 text-xs"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add Staff Member</span>
                              </button>
                            </div>

                            {staff.length === 0 ? (
                              <div className="p-6 text-center rounded-xl border border-dashed border-[#D6D3C9] text-xs text-[#77766F]">
                                Add at least one instructor or lab engineer.
                              </div>
                            ) : (
                              <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
                                {staff.map((s, idx) => (
                                  <div
                                    key={`${s.email || s.name}-${idx}`}
                                    className="px-4 py-2.5 flex items-center justify-between text-xs"
                                  >
                                    <div>
                                      <span className="font-semibold text-[#171717]">{s.name}</span>
                                      <span className="text-[#77766F] ml-2">
                                        {s.email || 'No email'} · {s.departmentCode || 'General'} ·{' '}
                                        {s.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty'}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setStaff(prev => prev.filter((_, i) => i !== idx))}
                                      className="text-[#77766F] hover:text-red-600 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* STAGE 9: COURSE CATALOG */}
                        {activeStep === 8 && (
                          <div className="space-y-4">
                            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                              <input
                                type="text"
                                placeholder="Code (CS-101)"
                                value={newCourseCode}
                                onChange={e => setNewCourseCode(e.target.value.toUpperCase())}
                                className="input-field h-9 text-xs font-mono-tabular uppercase"
                              />
                              <input
                                type="text"
                                placeholder="Course Title"
                                value={newCourseTitle}
                                onChange={e => setNewCourseTitle(e.target.value)}
                                className="input-field h-9 text-xs sm:col-span-2"
                              />
                              <select
                                value={newCourseDeptCode || departments[0]?.code || ''}
                                onChange={e => setNewCourseDeptCode(e.target.value)}
                                className="input-field h-9 text-xs"
                              >
                                {departments.map(d => (
                                  <option key={d.code} value={d.code}>
                                    {d.code}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="number"
                                min={0}
                                max={6}
                                value={newCourseLecCr}
                                onChange={e => setNewCourseLecCr(Number(e.target.value))}
                                title="Lecture Credits"
                                className="input-field h-9 text-xs font-mono-tabular"
                              />
                              <input
                                type="number"
                                min={0}
                                max={3}
                                value={newCourseLabCr}
                                onChange={e => setNewCourseLabCr(Number(e.target.value))}
                                title="Lab Credits"
                                className="input-field h-9 text-xs font-mono-tabular"
                              />
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs text-[#57564F]">
                                <span>Semester:</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={10}
                                  value={newCourseSem}
                                  onChange={e => setNewCourseSem(Number(e.target.value))}
                                  className="input-field h-8 text-xs w-16 font-mono-tabular"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const code = newCourseCode.trim().toUpperCase();
                                  const title = newCourseTitle.trim();
                                  if (!code || !title) return;
                                  setCourses(prev => [
                                    ...prev.filter(c => c.code !== code),
                                    {
                                      code,
                                      title,
                                      departmentCode: newCourseDeptCode || departments[0]?.code || '',
                                      lectureCredits: Math.max(0, newCourseLecCr),
                                      labCredits: Math.max(0, newCourseLabCr),
                                      semesterNumber: Math.max(1, newCourseSem)
                                    }
                                  ]);
                                  setNewCourseCode('');
                                  setNewCourseTitle('');
                                }}
                                disabled={!newCourseCode.trim() || !newCourseTitle.trim()}
                                className="btn-primary h-9 px-3.5 text-xs"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add Course</span>
                              </button>
                            </div>

                            {courses.length === 0 ? (
                              <div className="p-6 text-center rounded-xl border border-dashed border-[#D6D3C9] text-xs text-[#77766F]">
                                Add at least one course to unlock scheduling readiness.
                              </div>
                            ) : (
                              <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
                                {courses.map(c => (
                                  <div
                                    key={c.code}
                                    className="px-4 py-2.5 flex items-center justify-between text-xs"
                                  >
                                    <div>
                                      <span className="font-mono-tabular font-bold mr-2">{c.code}</span>
                                      <span>{c.title}</span>
                                      <span className="text-[#77766F] ml-2">
                                        · {c.departmentCode} · {c.lectureCredits}+{c.labCredits} cr · Sem{' '}
                                        {c.semesterNumber}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCourses(prev => prev.filter(item => item.code !== c.code))
                                      }
                                      className="text-[#77766F] hover:text-red-600 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* STAGE 10: INITIAL READINESS REVIEW */}
                        {activeStep === 9 && (
                          <div className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#F7F6EF] border border-[#E4E2DA]">
                              <div>
                                <div className="text-xs font-semibold text-[#171717]">
                                  Readiness Verification ({onboardingStatus?.completedStepsCount ?? completedStagesCount}/10 Stages)
                                </div>
                                <div className="text-[11px] text-[#57564F] mt-0.5">
                                  All required stages must be satisfied before launching operational timetable scheduling.
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => setShowImportWizard(true)}
                                className="btn-secondary h-8 px-3 text-xs"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                <span>Bulk CSV Import</span>
                              </button>
                            </div>

                            {onboardingStatus?.missingRequirements &&
                              onboardingStatus.missingRequirements.length > 0 && (
                                <div className="p-4 rounded-xl bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#78350F] text-xs space-y-1.5">
                                  <div className="font-semibold">
                                    Missing Prerequisites ({onboardingStatus.missingRequirements.length})
                                  </div>
                                  <ul className="list-disc pl-4 space-y-1">
                                    {onboardingStatus.missingRequirements.map((req, idx) => (
                                      <li key={idx}>{req}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                            <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
                              {(onboardingStatus?.steps ||
                                STEP_META.map((s, idx) => ({
                                  index: idx + 1,
                                  key: s.key,
                                  label: s.title,
                                  complete: false,
                                  missing: [] as string[]
                                }))).map((st, idx) => (
                                <div
                                  key={st.key}
                                  className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span
                                      className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-mono-tabular shrink-0 ${
                                        st.complete
                                          ? 'bg-[#B8F2E6] text-[#171717]'
                                          : 'bg-[#FDE8E8] text-[#8B1E1E]'
                                      }`}
                                    >
                                      {st.complete ? <Check className="w-3.5 h-3.5" /> : st.index}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="font-semibold text-[#171717] truncate">
                                        {st.label}
                                      </div>
                                      {!st.complete && st.missing[0] && (
                                        <div className="text-[11px] text-[#8B1E1E]">{st.missing[0]}</div>
                                      )}
                                    </div>
                                  </div>
                                  {idx < STEP_META.length - 1 && (
                                    <button
                                      type="button"
                                      onClick={() => goToStep(idx)}
                                      className="text-[11px] font-semibold text-[#171717] underline shrink-0 cursor-pointer"
                                    >
                                      {st.complete ? 'Edit' : 'Complete Now'}
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </motion.div>
                    </AnimatePresence>
                  )}
                </div>

                {/* Sticky Footer */}
                <footer className="px-5 sm:px-8 py-4 bg-[#F7F6EF]/75 border-t border-[#E4E2DA] flex items-center justify-between gap-3 shrink-0">
                  <button
                    type="button"
                    disabled={activeStep === 0 || isSavingStep}
                    onClick={() => goToStep(Math.max(0, activeStep - 1))}
                    className="btn-secondary h-9 px-4 text-xs font-semibold disabled:opacity-50"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back</span>
                  </button>

                  <div className="flex items-center gap-2.5">
                    {activeStep < STEP_META.length - 1 ? (
                      <button
                        type="button"
                        disabled={isSavingStep || loadingRemote}
                        onClick={() => void handleSaveAndAdvance()}
                        className="btn-primary h-9 px-5 text-xs font-semibold disabled:opacity-60"
                      >
                        <InlineButtonLoader loading={isSavingStep} loadingText="Saving Stage...">
                          <span>Save &amp; Continue</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </InlineButtonLoader>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isSavingStep || loadingRemote}
                        onClick={() => void handleCompleteOnboarding()}
                        className="btn-primary h-10 px-6 text-xs font-semibold disabled:opacity-60"
                      >
                        <InlineButtonLoader loading={isSavingStep} loadingText="Finalizing...">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Complete University Onboarding</span>
                        </InlineButtonLoader>
                      </button>
                    )}
                  </div>
                </footer>
              </>
            )}
          </div>
        </motion.div>
      </motion.div>
    </MotionConfig>
  );
};
