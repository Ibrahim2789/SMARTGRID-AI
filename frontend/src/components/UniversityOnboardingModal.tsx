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
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  IconButton,
  Input,
  ProgressBar,
  Select
} from './ui';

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
            maxWeeklyHours: Number(i.maxWeeklyHours || 30)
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

      void fetchInstitutionWorkspace(user, targetInstitutionId)
        .then(freshWorkspace => {
          institutionalStore.hydrateFromWorkspacePayload(targetInstitutionId, freshWorkspace, user.id);
        })
        .catch(() => {});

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
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#062b42]/45 backdrop-blur-xs"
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
          className="w-full max-w-5xl h-[min(90vh,760px)] flex flex-col lg:flex-row bg-white border border-[#062b42]/14 rounded-[26px] shadow-[0_32px_90px_-28px_rgba(6,43,66,0.45)] overflow-hidden"
        >
          {/* Left 10-Stage Guided Rail */}
          <aside className="hidden lg:flex lg:w-[276px] shrink-0 flex-col justify-between bg-[#fcf7f1] border-r border-[#062b42]/12 p-5 overflow-y-auto">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 pb-4 border-b border-[#062b42]/12">
                <div className="w-9 h-9 rounded-xl bg-[#062b42] text-[#f9f0e5] flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#ff4a22]">
                    10-Stage Setup
                  </div>
                  <div className="text-sm font-semibold text-[#062b42] truncate">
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
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center gap-2.5 cursor-pointer transition-colors border ${
                        isActive
                          ? 'bg-white border-[#062b42]/14 shadow-[0_4px_14px_-8px_rgba(6,43,66,0.22)]'
                          : 'border-transparent hover:bg-white/70'
                      }`}
                    >
                      <div
                        className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-mono-tabular shrink-0 ${
                          isActive
                            ? 'bg-[#062b42] text-[#f9f0e5]'
                            : isDone
                            ? 'bg-[#dcfce7] text-[#14532d]'
                            : 'bg-[#f3e6d6] text-[#062b42]/60'
                        }`}
                      >
                        {isDone ? <Check className="w-3.5 h-3.5 stroke-[2.5]" /> : <Icon className="w-3.5 h-3.5" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#062b42] truncate">
                          {idx + 1}. {st.title}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="pt-4 border-t border-[#062b42]/12 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#062b42]/68">
                <span>{isCompleted ? 'Completed' : `${completedStagesCount} of ${STEP_META.length} Ready`}</span>
                <span className="font-semibold text-[#062b42]">{Math.round(progressFraction * 100)}%</span>
              </div>
              <ProgressBar
                value={Math.round((isCompleted ? 1 : progressFraction) * 100)}
                tone={isCompleted ? 'success' : 'orange'}
                size="sm"
              />
            </div>
          </aside>

          {/* Mobile Top Strip */}
          <div className="lg:hidden bg-[#fcf7f1] border-b border-[#062b42]/12 px-4 py-3 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#062b42] truncate">
                  {universityCode ? `${universityCode} · ${universityName}` : universityName || 'University Setup'}
                </div>
                <div className="text-[11px] font-mono-tabular text-[#062b42]/62">
                  Stage {activeStep + 1} of {STEP_META.length} · {currentMeta.title}
                </div>
              </div>
              <IconButton
                onClick={onClose}
                aria-label="Close setup wizard"
                icon={<X className="w-4 h-4" />}
                variant="subtle"
                size="sm"
              />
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
                    className={`h-6 rounded-lg text-[10px] font-mono-tabular font-semibold cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#062b42] text-[#f9f0e5]'
                        : isDone
                        ? 'bg-[#dcfce7] text-[#14532d]'
                        : 'bg-white border border-[#062b42]/14 text-[#062b42]/60'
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
                <div className="w-16 h-16 rounded-2xl bg-[#c9fcff]/75 border border-[#062b42]/14 flex items-center justify-center">
                  <Check className="w-8 h-8 text-[#062b42] stroke-[2.5]" />
                </div>
                <div className="space-y-2 max-w-md">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#ff4a22]">
                    Onboarding Complete
                  </div>
                  <h2 className="font-serif-editorial text-2xl sm:text-3xl text-[#062b42] font-semibold">
                    {universityName || 'University'} is operational
                  </h2>
                  <p className="text-xs sm:text-sm text-[#062b42]/68 leading-relaxed">
                    All 10 setup stages verified. Scheduling, optimization, voting, and timetable publishing are now unlocked.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="primary"
                  fillStyle="filled"
                  size="md"
                  rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  onClick={finishImmediately}
                >
                  Enter Workspace
                </Button>
              </div>
            ) : (
              <>
                <header className="hidden lg:flex items-start justify-between gap-4 px-8 pt-6 pb-4 border-b border-[#062b42]/12 shrink-0">
                  <div className="min-w-0 flex-1">
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#ff4a22]">
                      {currentMeta.eyebrow}
                    </div>
                    <h2 className="font-serif-editorial text-2xl text-[#062b42] font-semibold mt-0.5">
                      {currentMeta.heading}
                    </h2>
                  </div>
                  <IconButton
                    onClick={onClose}
                    aria-label="Close setup wizard"
                    icon={<X className="w-4 h-4" />}
                    variant="subtle"
                    size="sm"
                  />
                </header>

                <div ref={bodyScrollRef} className="flex-1 overflow-y-auto px-5 sm:px-8 py-6 space-y-5">
                  {onboardingError && (
                    <Alert variant="error" title="Onboarding Step Validation">
                      {onboardingError}
                    </Alert>
                  )}

                  {stepSavedToast && (
                    <Alert variant="success">
                      {stepSavedToast}
                    </Alert>
                  )}

                  {loadingRemote ? (
                    <div className="py-12 text-center text-xs text-[#062b42]/62">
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
                              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                Official University Name *
                              </label>
                              <Input
                                type="text"
                                value={universityName}
                                onChange={e => setUniversityName(e.target.value)}
                                placeholder="e.g., Horizon Institute of Technology"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                University Short Code *
                              </label>
                              <Input
                                type="text"
                                value={universityCode}
                                onChange={e => setUniversityCode(e.target.value.toUpperCase())}
                                placeholder="e.g., HIT"
                                className="font-mono-tabular uppercase"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                Primary Campus Name
                              </label>
                              <Input
                                type="text"
                                value={campusName}
                                onChange={e => setCampusName(e.target.value)}
                                placeholder="Main Campus"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                Academic Year
                              </label>
                              <Input
                                type="text"
                                value={academicYear}
                                onChange={e => setAcademicYear(e.target.value)}
                                placeholder="2026–2027"
                                className="font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                Accreditation Body
                              </label>
                              <Input
                                type="text"
                                value={accreditation}
                                onChange={e => setAccreditation(e.target.value)}
                              />
                            </div>
                          </div>
                        )}

                        {/* STAGE 2: UNIVERSITY ADMINISTRATOR ASSIGNMENT */}
                        {activeStep === 1 && (
                          <div className="space-y-5">
                            <div className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] p-4 space-y-2.5">
                              <div className="text-xs font-semibold text-[#062b42]">
                                Active Institutional Administrators ({administrators.length})
                              </div>
                              {administrators.length === 0 ? (
                                <p className="text-xs text-[#062b42]/60">
                                  No active administrator assigned yet. Add one below.
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {administrators.map(adm => (
                                    <div
                                      key={adm.id}
                                      className="flex items-center justify-between gap-3 bg-white border border-[#062b42]/12 rounded-xl px-3.5 py-2.5 text-xs"
                                    >
                                      <div>
                                        <div className="font-semibold text-[#062b42]">{adm.name}</div>
                                        <div className="text-[11px] font-mono-tabular text-[#062b42]/62">
                                          {adm.email}
                                        </div>
                                      </div>
                                      <Badge tone="success" dot>
                                        {adm.systemRole}
                                      </Badge>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="border border-[#062b42]/12 rounded-2xl p-4 space-y-4 bg-white">
                              <div className="text-xs font-semibold text-[#062b42]">
                                Assign or Update Primary University Administrator
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <div>
                                  <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                    Administrator Name
                                  </label>
                                  <Input
                                    type="text"
                                    value={adminName}
                                    onChange={e => setAdminName(e.target.value)}
                                    placeholder="e.g., Dr. Nadia Qureshi"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                    Official Email
                                  </label>
                                  <Input
                                    type="email"
                                    value={adminEmail}
                                    onChange={e => setAdminEmail(e.target.value)}
                                    placeholder="registrar@university.edu"
                                    className="font-mono-tabular"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                    Initial Password (Optional — leave blank if already active)
                                  </label>
                                  <Input
                                    type="password"
                                    allowPasswordToggle
                                    value={adminPassword}
                                    onChange={e => setAdminPassword(e.target.value)}
                                    placeholder="Min. 6 characters for new administrator accounts"
                                    className="font-mono-tabular"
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
                              <label className="block text-xs font-semibold text-[#062b42] mb-2">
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
                                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                          : 'bg-[#fcf7f1] text-[#062b42]/72 border-[#062b42]/16 hover:border-[#062b42]/35'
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
                                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                  Day Start Time
                                </label>
                                <Input
                                  type="time"
                                  value={dayStartTime}
                                  onChange={e => setDayStartTime(e.target.value)}
                                  className="font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                  Day End Time
                                </label>
                                <Input
                                  type="time"
                                  value={dayEndTime}
                                  onChange={e => setDayEndTime(e.target.value)}
                                  className="font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                  Management Policy
                                </label>
                                <Select
                                  value={timetableManagementPolicy}
                                  onChange={e =>
                                    setTimetableManagementPolicy(e.target.value as TimetableManagementPolicy)
                                  }
                                >
                                  <option value="whole_university">Whole University</option>
                                  <option value="department_wise">Department-Wise</option>
                                </Select>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                              <div>
                                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                  Lecture Duration (min)
                                </label>
                                <Input
                                  type="number"
                                  min={20}
                                  max={180}
                                  value={periodLengthMinutes}
                                  onChange={e => setPeriodLengthMinutes(Number(e.target.value))}
                                  className="font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                  Short Break (min)
                                </label>
                                <Input
                                  type="number"
                                  min={0}
                                  max={30}
                                  value={shortBreakMinutes}
                                  onChange={e => setShortBreakMinutes(Number(e.target.value))}
                                  className="font-mono-tabular"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                  Lab Block Duration (min)
                                </label>
                                <Input
                                  type="number"
                                  min={60}
                                  max={240}
                                  step={10}
                                  value={labDurationMinutes}
                                  onChange={e => setLabDurationMinutes(Number(e.target.value))}
                                  className="font-mono-tabular"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-end">
                              <div>
                                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                                  Friday Scheduling Mode
                                </label>
                                <Select
                                  value={fridayMode}
                                  onChange={e => setFridayMode(e.target.value as FridayMode)}
                                >
                                  <option value="jummah_break">Jummah Break Interval</option>
                                  <option value="half_day">Friday Half-Day</option>
                                  <option value="compressed_slots">Compressed Friday Slots</option>
                                  <option value="standard">Standard Working Day</option>
                                </Select>
                              </div>
                              <div className="pb-2">
                                <Checkbox
                                  checked={middayBreakEnabled}
                                  onChange={setMiddayBreakEnabled}
                                  label="Midday / Lunch Break"
                                />
                              </div>
                              {middayBreakEnabled && (
                                <div className="grid grid-cols-2 gap-2">
                                  <Input
                                    type="time"
                                    value={middayBreakStartTime}
                                    onChange={e => setMiddayBreakStartTime(e.target.value)}
                                    className="font-mono-tabular"
                                  />
                                  <Input
                                    type="number"
                                    min={15}
                                    max={120}
                                    value={middayBreakDurationMinutes}
                                    onChange={e => setMiddayBreakDurationMinutes(Number(e.target.value))}
                                    className="font-mono-tabular"
                                  />
                                </div>
                              )}
                            </div>

                            <div className="p-4 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 space-y-2.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-[#062b42]">Computed Daily Slots</span>
                                <span className="font-mono-tabular text-[#062b42]/68">
                                  {computedPreview.slots.length} lecture slots ·{' '}
                                  {computedPreview.continuousLabBlocks.length} lab blocks
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {computedPreview.slots.map(slot => (
                                  <span
                                    key={slot.slotNumber}
                                    className="px-2.5 py-1 rounded-lg bg-white border border-[#062b42]/14 text-[11px] font-mono-tabular text-[#062b42]"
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
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Code (CS)"
                                value={newDeptCode}
                                onChange={e => setNewDeptCode(e.target.value.toUpperCase())}
                                className="w-28 font-mono-tabular uppercase"
                              />
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Department Name (e.g., Computer Science)"
                                value={newDeptName}
                                onChange={e => setNewDeptName(e.target.value)}
                                className="flex-1 min-w-[180px]"
                              />
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Chair / HOD (Optional)"
                                value={newDeptHead}
                                onChange={e => setNewDeptHead(e.target.value)}
                                className="w-44"
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                fillStyle="filled"
                                leftIcon={<Plus className="w-3.5 h-3.5" />}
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
                              >
                                Add Department
                              </Button>
                            </div>

                            {departments.length === 0 ? (
                              <EmptyState
                                icon={<Layers className="w-5 h-5" />}
                                title="No departments added yet"
                                description="Add at least one department to organize academic programs and courses."
                              />
                            ) : (
                              <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
                                {departments.map(d => (
                                  <div
                                    key={d.code}
                                    className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                                  >
                                    <div>
                                      <span className="font-mono-tabular font-bold text-[#062b42] mr-2">{d.code}</span>
                                      <span className="font-medium text-[#062b42]">{d.name}</span>
                                      {d.headName && (
                                        <span className="text-[#062b42]/60 ml-2">· Chair: {d.headName}</span>
                                      )}
                                    </div>
                                    <IconButton
                                      onClick={() =>
                                        setDepartments(prev => prev.filter(item => item.code !== d.code))
                                      }
                                      aria-label={`Remove department ${d.code}`}
                                      icon={<Trash2 className="w-3.5 h-3.5" />}
                                      variant="destructive"
                                      size="sm"
                                    />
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
                              <div className="text-xs font-semibold text-[#062b42]">
                                Academic Programs (Optional)
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Input
                                  size="sm"
                                  type="text"
                                  placeholder="Code (BSCS)"
                                  value={newProgCode}
                                  onChange={e => setNewProgCode(e.target.value.toUpperCase())}
                                  className="w-28 font-mono-tabular uppercase"
                                />
                                <Input
                                  size="sm"
                                  type="text"
                                  placeholder="Program Name (BS Computer Science)"
                                  value={newProgName}
                                  onChange={e => setNewProgName(e.target.value)}
                                  className="flex-1 min-w-[180px]"
                                />
                                <Select
                                  size="sm"
                                  value={newProgDeptCode || departments[0]?.code || ''}
                                  onChange={e => setNewProgDeptCode(e.target.value)}
                                  className="w-28"
                                >
                                  {departments.map(d => (
                                    <option key={d.code} value={d.code}>
                                      {d.code}
                                    </option>
                                  ))}
                                </Select>
                                <Select
                                  size="sm"
                                  value={newProgDegree}
                                  onChange={e => setNewProgDegree(e.target.value)}
                                  className="w-24"
                                >
                                  <option value="BS">BS</option>
                                  <option value="MS">MS</option>
                                  <option value="PhD">PhD</option>
                                </Select>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  leftIcon={<Plus className="w-3.5 h-3.5" />}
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
                                >
                                  Add Program
                                </Button>
                              </div>
                              {programs.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {programs.map(p => (
                                    <span
                                      key={p.code}
                                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#fcf7f1] border border-[#062b42]/14 text-xs text-[#062b42]"
                                    >
                                      <strong className="font-mono-tabular">{p.code}</strong>
                                      <span>{p.name}</span>
                                      <button
                                        type="button"
                                        onClick={() => setPrograms(prev => prev.filter(x => x.code !== p.code))}
                                        className="text-[#062b42]/55 hover:text-[#dc2626] cursor-pointer"
                                        aria-label={`Remove program ${p.code}`}
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="space-y-3 pt-4 border-t border-[#062b42]/12">
                              <div className="text-xs font-semibold text-[#062b42]">
                                Student Cohorts / Batches *
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                                <Input
                                  size="sm"
                                  type="text"
                                  placeholder="Batch Code (2K25-CS-A)"
                                  value={newBatchCode}
                                  onChange={e => setNewBatchCode(e.target.value.toUpperCase())}
                                  className="font-mono-tabular uppercase col-span-2"
                                />
                                <Input
                                  size="sm"
                                  type="text"
                                  placeholder="Cohort Title"
                                  value={newBatchName}
                                  onChange={e => setNewBatchName(e.target.value)}
                                  className="col-span-2"
                                />
                                <Select
                                  size="sm"
                                  value={newBatchDeptCode || departments[0]?.code || ''}
                                  onChange={e => setNewBatchDeptCode(e.target.value)}
                                >
                                  {departments.map(d => (
                                    <option key={d.code} value={d.code}>
                                      {d.code}
                                    </option>
                                  ))}
                                </Select>
                                <Input
                                  size="sm"
                                  type="number"
                                  min={5}
                                  max={500}
                                  value={newBatchSize}
                                  onChange={e => setNewBatchSize(Number(e.target.value))}
                                  title="Student count"
                                  className="font-mono-tabular"
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="text-[11px] font-semibold text-[#062b42]/68">Semester:</label>
                                <Input
                                  size="sm"
                                  type="number"
                                  min={1}
                                  max={10}
                                  value={newBatchSemester}
                                  onChange={e => setNewBatchSemester(Number(e.target.value))}
                                  className="w-20 font-mono-tabular"
                                />
                                <label className="text-[11px] font-semibold text-[#062b42]/68">Section:</label>
                                <Input
                                  size="sm"
                                  type="text"
                                  value={newBatchSection}
                                  onChange={e => setNewBatchSection(e.target.value.toUpperCase())}
                                  className="w-20 font-mono-tabular uppercase"
                                />
                                {programs.length > 0 && (
                                  <Select
                                    size="sm"
                                    value={newBatchProgramCode}
                                    onChange={e => setNewBatchProgramCode(e.target.value)}
                                    className="w-36"
                                  >
                                    <option value="">Any Program</option>
                                    {programs.map(p => (
                                      <option key={p.code} value={p.code}>
                                        {p.code}
                                      </option>
                                    ))}
                                  </Select>
                                )}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="primary"
                                  fillStyle="filled"
                                  leftIcon={<Plus className="w-3.5 h-3.5" />}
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
                                  className="ml-auto"
                                >
                                  Add Cohort
                                </Button>
                              </div>

                              {batches.length === 0 ? (
                                <EmptyState
                                  icon={<GraduationCap className="w-5 h-5" />}
                                  title="No student cohorts added yet"
                                  description="Define at least one batch/section cohort for timetable scheduling."
                                />
                              ) : (
                                <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
                                  {batches.map(b => (
                                    <div
                                      key={b.code}
                                      className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                                    >
                                      <div className="text-[#062b42]">
                                        <span className="font-mono-tabular font-bold mr-2">{b.code}</span>
                                        <span>{b.name}</span>
                                        <span className="text-[#062b42]/60 ml-2">
                                          · {b.departmentCode} · Sem {b.semester} · Sec {b.section} ·{' '}
                                          {b.studentCount} students
                                        </span>
                                      </div>
                                      <IconButton
                                        onClick={() =>
                                          setBatches(prev => prev.filter(item => item.code !== b.code))
                                        }
                                        aria-label={`Remove cohort ${b.code}`}
                                        icon={<Trash2 className="w-3.5 h-3.5" />}
                                        variant="destructive"
                                        size="sm"
                                      />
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
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Code (HALL-101)"
                                value={newRoomCode}
                                onChange={e => setNewRoomCode(e.target.value.toUpperCase())}
                                className="w-32 font-mono-tabular uppercase"
                              />
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Room / Lab Name (Optional)"
                                value={newRoomName}
                                onChange={e => setNewRoomName(e.target.value)}
                                className="flex-1 min-w-[160px]"
                              />
                              <Input
                                size="sm"
                                type="number"
                                min={5}
                                max={500}
                                value={newRoomCapacity}
                                onChange={e => setNewRoomCapacity(Number(e.target.value))}
                                className="w-20 font-mono-tabular"
                              />
                              <Select
                                size="sm"
                                value={newRoomType}
                                onChange={e => setNewRoomType(e.target.value as 'lecture' | 'lab')}
                                className="w-36"
                              >
                                <option value="lecture">Lecture Room</option>
                                <option value="lab">Laboratory</option>
                              </Select>
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                fillStyle="filled"
                                leftIcon={<Plus className="w-3.5 h-3.5" />}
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
                              >
                                Add Room / Lab
                              </Button>
                            </div>

                            {rooms.length === 0 ? (
                              <EmptyState
                                icon={<DoorOpen className="w-5 h-5" />}
                                title="No rooms or laboratories yet"
                                description="Add at least one classroom or laboratory."
                              />
                            ) : (
                              <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
                                {rooms.map(r => (
                                  <div
                                    key={r.code}
                                    className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                                  >
                                    <div className="text-[#062b42]">
                                      <span className="font-mono-tabular font-bold mr-2">{r.code}</span>
                                      <span>{r.name}</span>
                                      <span className="text-[#062b42]/60 ml-2">
                                        · {r.type === 'lab' ? 'Laboratory' : 'Lecture'} · {r.capacity} seats
                                      </span>
                                    </div>
                                    <IconButton
                                      onClick={() =>
                                        setRooms(prev => prev.filter(item => item.code !== r.code))
                                      }
                                      aria-label={`Remove room ${r.code}`}
                                      icon={<Trash2 className="w-3.5 h-3.5" />}
                                      variant="destructive"
                                      size="sm"
                                    />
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
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Term Code (FALL-2026)"
                                value={newTermCode}
                                onChange={e => setNewTermCode(e.target.value.toUpperCase())}
                                className="font-mono-tabular uppercase"
                              />
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Term Name (Fall Semester 2026)"
                                value={newTermName}
                                onChange={e => setNewTermName(e.target.value)}
                                className="sm:col-span-2"
                              />
                              <Input
                                size="sm"
                                type="date"
                                value={newTermStart}
                                onChange={e => setNewTermStart(e.target.value)}
                                className="font-mono-tabular"
                              />
                              <Input
                                size="sm"
                                type="date"
                                value={newTermEnd}
                                onChange={e => setNewTermEnd(e.target.value)}
                                className="font-mono-tabular"
                              />
                            </div>
                            <div className="flex justify-end">
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                fillStyle="filled"
                                leftIcon={<Plus className="w-3.5 h-3.5" />}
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
                              >
                                Add Term
                              </Button>
                            </div>

                            <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
                              {terms.map(t => (
                                <div
                                  key={t.code}
                                  className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                                >
                                  <div className="text-[#062b42]">
                                    <span className="font-mono-tabular font-bold mr-2">{t.code}</span>
                                    <span className="font-medium">{t.name}</span>
                                    <span className="text-[#062b42]/60 ml-2 font-mono-tabular">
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
                                    className="cursor-pointer"
                                  >
                                    <Badge tone={t.status === 'active' ? 'success' : 'neutral'} dot>
                                      {t.status === 'active' ? 'Active' : 'Draft'}
                                    </Badge>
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
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Full Name (Dr. Ayesha Khan)"
                                value={newStaffName}
                                onChange={e => setNewStaffName(e.target.value)}
                                className="sm:col-span-2"
                              />
                              <Input
                                size="sm"
                                type="email"
                                placeholder="faculty@university.edu"
                                value={newStaffEmail}
                                onChange={e => setNewStaffEmail(e.target.value)}
                                className="font-mono-tabular"
                              />
                              <Select
                                size="sm"
                                value={newStaffDeptCode || departments[0]?.code || ''}
                                onChange={e => setNewStaffDeptCode(e.target.value)}
                              >
                                {departments.map(d => (
                                  <option key={d.code} value={d.code}>
                                    {d.code}
                                  </option>
                                ))}
                              </Select>
                              <Select
                                size="sm"
                                value={newStaffRole}
                                onChange={e => setNewStaffRole(e.target.value as 'faculty' | 'lab_engineer')}
                              >
                                <option value="faculty">Faculty</option>
                                <option value="lab_engineer">Lab Engineer</option>
                              </Select>
                            </div>
                            <div className="flex justify-end">
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                fillStyle="filled"
                                leftIcon={<Plus className="w-3.5 h-3.5" />}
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
                                      maxWeeklyHours: 30
                                    }
                                  ]);
                                  setNewStaffName('');
                                  setNewStaffEmail('');
                                }}
                                disabled={!newStaffName.trim()}
                              >
                                Add Staff Member
                              </Button>
                            </div>

                            {staff.length === 0 ? (
                              <EmptyState
                                icon={<Users className="w-5 h-5" />}
                                title="No staff members added yet"
                                description="Add at least one instructor or lab engineer."
                              />
                            ) : (
                              <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
                                {staff.map((s, idx) => (
                                  <div
                                    key={`${s.email || s.name}-${idx}`}
                                    className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                                  >
                                    <div>
                                      <span className="font-semibold text-[#062b42]">{s.name}</span>
                                      <span className="text-[#062b42]/60 ml-2">
                                        {s.departmentCode || 'General'} ·{' '}
                                        {s.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty'}
                                        {s.email ? ` · ${s.email}` : ''}
                                      </span>
                                    </div>
                                    <IconButton
                                      onClick={() => setStaff(prev => prev.filter((_, i) => i !== idx))}
                                      aria-label={`Remove ${s.name}`}
                                      icon={<Trash2 className="w-3.5 h-3.5" />}
                                      variant="destructive"
                                      size="sm"
                                    />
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
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Code (CS-101)"
                                value={newCourseCode}
                                onChange={e => setNewCourseCode(e.target.value.toUpperCase())}
                                className="font-mono-tabular uppercase"
                              />
                              <Input
                                size="sm"
                                type="text"
                                placeholder="Course Title"
                                value={newCourseTitle}
                                onChange={e => setNewCourseTitle(e.target.value)}
                                className="sm:col-span-2"
                              />
                              <Select
                                size="sm"
                                value={newCourseDeptCode || departments[0]?.code || ''}
                                onChange={e => setNewCourseDeptCode(e.target.value)}
                              >
                                {departments.map(d => (
                                  <option key={d.code} value={d.code}>
                                    {d.code}
                                  </option>
                                ))}
                              </Select>
                              <Input
                                size="sm"
                                type="number"
                                min={0}
                                max={6}
                                value={newCourseLecCr}
                                onChange={e => setNewCourseLecCr(Number(e.target.value))}
                                title="Lecture Credits"
                                className="font-mono-tabular"
                              />
                              <Input
                                size="sm"
                                type="number"
                                min={0}
                                max={3}
                                value={newCourseLabCr}
                                onChange={e => setNewCourseLabCr(Number(e.target.value))}
                                title="Lab Credits"
                                className="font-mono-tabular"
                              />
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs font-semibold text-[#062b42]/70">
                                <span>Semester:</span>
                                <Input
                                  size="sm"
                                  type="number"
                                  min={1}
                                  max={10}
                                  value={newCourseSem}
                                  onChange={e => setNewCourseSem(Number(e.target.value))}
                                  className="w-16 font-mono-tabular"
                                />
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                fillStyle="filled"
                                leftIcon={<Plus className="w-3.5 h-3.5" />}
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
                              >
                                Add Course
                              </Button>
                            </div>

                            {courses.length === 0 ? (
                              <EmptyState
                                icon={<BookOpen className="w-5 h-5" />}
                                title="Course catalog is empty"
                                description="Add at least one course to unlock scheduling readiness."
                              />
                            ) : (
                              <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
                                {courses.map(c => (
                                  <div
                                    key={c.code}
                                    className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                                  >
                                    <div className="text-[#062b42]">
                                      <span className="font-mono-tabular font-bold mr-2">{c.code}</span>
                                      <span>{c.title}</span>
                                      <span className="text-[#062b42]/60 ml-2">
                                        · {c.departmentCode} · {c.lectureCredits}+{c.labCredits} cr · Sem{' '}
                                        {c.semesterNumber}
                                      </span>
                                    </div>
                                    <IconButton
                                      onClick={() =>
                                        setCourses(prev => prev.filter(item => item.code !== c.code))
                                      }
                                      aria-label={`Remove course ${c.code}`}
                                      icon={<Trash2 className="w-3.5 h-3.5" />}
                                      variant="destructive"
                                      size="sm"
                                    />
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* STAGE 10: INITIAL READINESS REVIEW */}
                        {activeStep === 9 && (
                          <div className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12">
                              <div>
                                <div className="text-xs font-semibold text-[#062b42]">
                                  Readiness Verification ({onboardingStatus?.completedStepsCount ?? completedStagesCount}/10 Stages)
                                </div>
                                <div className="text-[11px] text-[#062b42]/65 mt-0.5">
                                  All required stages must be satisfied before launching operational timetable scheduling.
                                </div>
                              </div>
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                leftIcon={<Upload className="w-3.5 h-3.5" />}
                                onClick={() => setShowImportWizard(true)}
                              >
                                Bulk CSV Import
                              </Button>
                            </div>

                            {onboardingStatus?.missingRequirements &&
                              onboardingStatus.missingRequirements.length > 0 && (
                                <Alert
                                  variant="warning"
                                  title={`Missing Prerequisites (${onboardingStatus.missingRequirements.length})`}
                                >
                                  <ul className="list-disc pl-4 space-y-1">
                                    {onboardingStatus.missingRequirements.map((req, idx) => (
                                      <li key={idx}>{req}</li>
                                    ))}
                                  </ul>
                                </Alert>
                              )}

                            <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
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
                                  className="px-4 py-3 flex items-center justify-between gap-3 text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span
                                      className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-mono-tabular shrink-0 ${
                                        st.complete
                                          ? 'bg-[#dcfce7] text-[#14532d]'
                                          : 'bg-[#fee2e2] text-[#991b1b]'
                                      }`}
                                    >
                                      {st.complete ? <Check className="w-3.5 h-3.5" /> : st.index}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="font-semibold text-[#062b42] truncate">
                                        {st.label}
                                      </div>
                                      {!st.complete && st.missing[0] && (
                                        <div className="text-[11px] text-[#991b1b]">{st.missing[0]}</div>
                                      )}
                                    </div>
                                  </div>
                                  {idx < STEP_META.length - 1 && (
                                    <button
                                      type="button"
                                      onClick={() => goToStep(idx)}
                                      className="text-[11px] font-semibold text-[#ff4a22] hover:text-[#062b42] underline shrink-0 cursor-pointer transition-colors"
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
                <footer className="px-5 sm:px-8 py-4 bg-[#fcf7f1]/90 border-t border-[#062b42]/12 flex items-center justify-between gap-3 shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={activeStep === 0 || isSavingStep}
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => goToStep(Math.max(0, activeStep - 1))}
                  >
                    Back
                  </Button>

                  <div className="flex items-center gap-2.5">
                    {activeStep < STEP_META.length - 1 ? (
                      <Button
                        type="button"
                        variant="primary"
                        fillStyle="filled"
                        size="sm"
                        disabled={isSavingStep || loadingRemote}
                        loading={isSavingStep}
                        loadingText="Saving Stage..."
                        rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                        onClick={() => void handleSaveAndAdvance()}
                      >
                        Save &amp; Continue
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="primary"
                        fillStyle="filled"
                        size="md"
                        disabled={isSavingStep || loadingRemote}
                        loading={isSavingStep}
                        loadingText="Finalizing..."
                        leftIcon={<Sparkles className="w-3.5 h-3.5" />}
                        onClick={() => void handleCompleteOnboarding()}
                      >
                        Complete University Onboarding
                      </Button>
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
