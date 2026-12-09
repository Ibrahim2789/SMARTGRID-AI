import React, { useState, useEffect } from 'react';
import { RouteType } from './SmartGridNav';
import { useInstitutionalData, institutionalStore, useWorkspaceLoadState } from '../data/store';
import {
  DayOfWeek,
  FridayMode,
  FridayCompressionScope,
  TimetableManagementPolicy,
  DEFAULT_ACADEMIC_TIMING_CONFIG,
  computeAcademicScheduleConfig,
  validateAcademicTimingConfig,
  orderWorkingDaysFridayRightmost,
  normalizeExtendedLectureDurations,
  validateExtendedLectureDurations
} from '../types/institutional';
import { isUniversityAdminRole } from '../utils/userTimetableScope';
import {
  RotateCcw,
  Check,
  Clock,
  Coffee,
  FlaskConical,
  Calendar,
  BookOpen,
  Lock,
  Sparkles,
  Sliders,
  Upload,
  Plus,
  Trash2,
  Building2
} from 'lucide-react';
import { DataImportWizard } from './DataImportWizard';
import { UniversityOnboardingModal } from './UniversityOnboardingModal';
import { showAppPopup } from './ToastPopupHost';
import { PageSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  IconButton,
  PageHeader,
  SegmentedTabs,
  Switch
} from './ui';
import {
  AuthenticatedVotingUser,
  getStoredUser,
  updateUniversitySettingsBackend,
  createSemesterBackend,
  updateSemesterBackend,
  deleteSemesterBackend,
  updateConstraintBackend,
  fetchInstitutionWorkspace
} from '../services/votingApi';

interface AcademicConfigurationPageProps {
  onNavigate: (route: RouteType) => void;
  currentUser?: {
    name: string;
    role: string;
    email: string;
    institution?: string;
    token?: string;
    institutionId?: string;
    systemRole?: string;
    departmentId?: string | null;
  } | null;
  onSwitchUser?: (user: {
    name: string;
    role: string;
    email: string;
    institution?: string;
  }) => void;
}

type ConfigTab = 'timings' | 'calendar' | 'rules' | 'policy';

const ALL_WEEK_DAYS: Array<{ code: DayOfWeek; label: string }> = [
  { code: 'Mon', label: 'Mon' },
  { code: 'Tue', label: 'Tue' },
  { code: 'Wed', label: 'Wed' },
  { code: 'Thu', label: 'Thu' },
  { code: 'Fri', label: 'Fri' },
  { code: 'Sat', label: 'Sat' },
  { code: 'Sun', label: 'Sun' }
];

const TIMING_PRESETS = [
  {
    label: 'Standard 9–5 (50m + 10m)',
    dayStartTime: '09:00',
    dayEndTime: '17:00',
    periodLengthMinutes: 50,
    shortBreakEnabled: true,
    shortBreakMinutes: 10,
    middayBreakEnabled: true,
    middayBreakMode: 'fixed' as const,
    middayBreakStartTime: '13:00',
    middayBreakDurationMinutes: 60,
    labDurationMinutes: 180
  },
  {
    label: 'Extended 8:30–5 (60m)',
    dayStartTime: '08:30',
    dayEndTime: '17:00',
    periodLengthMinutes: 60,
    shortBreakEnabled: true,
    shortBreakMinutes: 15,
    middayBreakEnabled: true,
    middayBreakMode: 'fixed' as const,
    middayBreakStartTime: '12:15',
    middayBreakDurationMinutes: 45,
    labDurationMinutes: 135
  },
  {
    label: 'Back-to-Back (No Breaks)',
    dayStartTime: '09:00',
    dayEndTime: '17:00',
    periodLengthMinutes: 60,
    shortBreakEnabled: false,
    shortBreakMinutes: 0,
    middayBreakEnabled: true,
    middayBreakMode: 'fixed' as const,
    middayBreakStartTime: '13:00',
    middayBreakDurationMinutes: 60,
    labDurationMinutes: 180
  },
  {
    label: 'Compact Lab (2h Lab)',
    dayStartTime: '09:00',
    dayEndTime: '17:00',
    periodLengthMinutes: 50,
    shortBreakEnabled: true,
    shortBreakMinutes: 10,
    middayBreakEnabled: true,
    middayBreakMode: 'fixed' as const,
    middayBreakStartTime: '13:00',
    middayBreakDurationMinutes: 60,
    labDurationMinutes: 120
  }
];

export const AcademicConfigurationPage: React.FC<AcademicConfigurationPageProps> = ({
  onNavigate,
  currentUser,
  onSwitchUser
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const profile = store.institutionProfile;
  const ts = store.timeStructure;
  const institutionName =
    profile?.name || currentUser?.institution || 'University Workspace';

  const isAdmin = isUniversityAdminRole(currentUser);

  const [activeTab, setActiveTab] = useState<ConfigTab>('timings');
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isResettingConfig, setIsResettingConfig] = useState(false);
  const [isAddingSemester, setIsAddingSemester] = useState(false);
  const [busyTermAction, setBusyTermAction] = useState<{
    id: string;
    type: 'toggle' | 'delete';
  } | null>(null);
  const [updatingPolicy, setUpdatingPolicy] = useState<TimetableManagementPolicy | null>(null);
  const constraintWeightTimersRef = React.useRef<Record<string, number>>({});

  const handleRuleWeightChange = (ruleId: string, nextWeight: number) => {
    institutionalStore.updateConstraintWeight(ruleId, nextWeight);
    const authUser = currentUser?.token ? (currentUser as AuthenticatedVotingUser) : getStoredUser();
    if (!authUser?.token) return;
    if (constraintWeightTimersRef.current[ruleId]) {
      window.clearTimeout(constraintWeightTimersRef.current[ruleId]);
    }
    constraintWeightTimersRef.current[ruleId] = window.setTimeout(() => {
      void updateConstraintBackend(authUser, ruleId, { weight: nextWeight }).catch(err => {
        showAppPopup({
          title: 'Save Failed',
          message: err instanceof Error ? err.message : 'Unable to save constraint weight.',
          variant: 'error'
        });
      });
    }, 300);
  };

  const handleRuleToggle = async (ruleId: string, nextEnabled: boolean) => {
    const authUser = currentUser?.token ? (currentUser as AuthenticatedVotingUser) : getStoredUser();
    if (!authUser?.token) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to update scheduling rules in Supabase.',
        variant: 'error'
      });
      return;
    }
    institutionalStore.toggleConstraint(ruleId, nextEnabled);
    try {
      await updateConstraintBackend(authUser, ruleId, {
        enabled: nextEnabled,
        isEnabled: nextEnabled
      });
    } catch (err) {
      institutionalStore.toggleConstraint(ruleId, !nextEnabled);
      showAppPopup({
        title: 'Rule Update Failed',
        message: err instanceof Error ? err.message : 'Unable to update scheduling rule.',
        variant: 'error'
      });
    }
  };

  // --- Academic Configuration Form State ---
  const [dayStartTime, setDayStartTime] = useState<string>(
    ts.dayStartTime || DEFAULT_ACADEMIC_TIMING_CONFIG.dayStartTime
  );
  const [dayEndTime, setDayEndTime] = useState<string>(
    ts.dayEndTime || DEFAULT_ACADEMIC_TIMING_CONFIG.dayEndTime
  );
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(
    orderWorkingDaysFridayRightmost(
      ts.workingDays?.length ? ts.workingDays : DEFAULT_ACADEMIC_TIMING_CONFIG.workingDays,
      ts.fridayEnabled !== false
    )
  );
  const [fridayEnabled, setFridayEnabled] = useState<boolean>(
    ts.fridayEnabled ?? (ts.workingDays ? ts.workingDays.includes('Fri') : true)
  );
  const [fridayStartTime, setFridayStartTime] = useState<string>(
    ts.fridayStartTime || ts.dayStartTime || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayStartTime
  );
  const [fridayEndTime, setFridayEndTime] = useState<string>(
    ts.fridayEndTime || ts.dayEndTime || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayEndTime
  );
  const [fridayAllowedDepartments, setFridayAllowedDepartments] = useState<string[]>(
    ts.fridayAllowedDepartments || []
  );
  const [fridayAllowedBatches, setFridayAllowedBatches] = useState<string[]>(
    ts.fridayAllowedBatches || []
  );
  const [fridayMode, setFridayMode] = useState<FridayMode>(
    ts.fridayMode ||
      (ts.fridayAfternoonShiftEnabled === false ? 'standard' : 'jummah_break')
  );
  const [fridayBreakStartTime, setFridayBreakStartTime] = useState<string>(
    ts.fridayBreakStartTime || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayBreakStartTime
  );
  const [fridayBreakEndTime, setFridayBreakEndTime] = useState<string>(
    ts.fridayBreakEndTime ||
      ts.fridayAfternoonStartTime ||
      DEFAULT_ACADEMIC_TIMING_CONFIG.fridayBreakEndTime
  );
  const [fridayClosingTime, setFridayClosingTime] = useState<string>(
    ts.fridayClosingTime || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayClosingTime
  );
  const [fridayCompressionScope, setFridayCompressionScope] = useState<FridayCompressionScope>(
    ts.fridayCompressionScope || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayCompressionScope
  );
  const [fridayPeriodLengthMinutes, setFridayPeriodLengthMinutes] = useState<number>(
    ts.fridayPeriodLengthMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.fridayPeriodLengthMinutes
  );
  const [fridayShortBreakMinutes, setFridayShortBreakMinutes] = useState<number>(
    ts.fridayShortBreakMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.fridayShortBreakMinutes
  );
  const [previewDayTab, setPreviewDayTab] = useState<'mon_thu' | 'friday'>('mon_thu');

  const [periodLengthMinutes, setPeriodLengthMinutes] = useState<number>(
    ts.periodLengthMinutes || DEFAULT_ACADEMIC_TIMING_CONFIG.periodLengthMinutes
  );

  const [shortBreakEnabled, setShortBreakEnabled] = useState<boolean>(
    ts.shortBreakEnabled ?? DEFAULT_ACADEMIC_TIMING_CONFIG.shortBreakEnabled
  );
  const [shortBreakMinutes, setShortBreakMinutes] = useState<number>(
    ts.shortBreakMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.shortBreakMinutes
  );
  const [includeBreakAfterLastSlot, setIncludeBreakAfterLastSlot] = useState<boolean>(
    ts.includeBreakAfterLastSlot ?? DEFAULT_ACADEMIC_TIMING_CONFIG.includeBreakAfterLastSlot
  );

  const [middayBreakEnabled, setMiddayBreakEnabled] = useState<boolean>(
    ts.middayBreakEnabled ?? DEFAULT_ACADEMIC_TIMING_CONFIG.middayBreakEnabled
  );
  const [middayBreakMode, setMiddayBreakMode] = useState<'fixed' | 'auto'>(
    ts.middayBreakMode || DEFAULT_ACADEMIC_TIMING_CONFIG.middayBreakMode
  );
  const [middayBreakStartTime, setMiddayBreakStartTime] = useState<string>(
    ts.middayBreakStartTime || DEFAULT_ACADEMIC_TIMING_CONFIG.middayBreakStartTime
  );
  const [middayBreakDurationMinutes, setMiddayBreakDurationMinutes] = useState<number>(
    ts.middayBreakDurationMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.middayBreakDurationMinutes
  );

  const [labDurationMinutes, setLabDurationMinutes] = useState<number>(
    ts.labDurationMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.labDurationMinutes
  );
  const [labSplitAllowed, setLabSplitAllowed] = useState<boolean>(
    ts.labSplitAllowed ?? DEFAULT_ACADEMIC_TIMING_CONFIG.labSplitAllowed
  );
  const [extendedLectureSplitAllowed, setExtendedLectureSplitAllowed] = useState<boolean>(
    ts.extendedLectureSplitAllowed ?? DEFAULT_ACADEMIC_TIMING_CONFIG.extendedLectureSplitAllowed
  );
  const [extendedLectureSessionDurations, setExtendedLectureSessionDurations] = useState<number[]>(
    normalizeExtendedLectureDurations(
      ts.extendedLectureSessionDurations,
      ts.extendedLectureSplitAllowed ?? DEFAULT_ACADEMIC_TIMING_CONFIG.extendedLectureSplitAllowed
    )
  );
  const [extendedLectureCustomInput, setExtendedLectureCustomInput] = useState<string>(() =>
    normalizeExtendedLectureDurations(
      ts.extendedLectureSessionDurations,
      ts.extendedLectureSplitAllowed ?? DEFAULT_ACADEMIC_TIMING_CONFIG.extendedLectureSplitAllowed
    ).join(', ')
  );

  const [timingValidationErrors, setTimingValidationErrors] = useState<string[]>([]);
  const [showImportWizard, setShowImportWizard] = useState<boolean>(false);
  const [showOnboardingModal, setShowOnboardingModal] = useState<boolean>(false);

  // Academic Calendar Add Semester State
  const [newSemName, setNewSemName] = useState('');
  const [newSemCode, setNewSemCode] = useState('');
  const [newSemYear, setNewSemYear] = useState(profile?.academicYear || '2026–2027');
  const [newSemStart, setNewSemStart] = useState('2026-09-01');
  const [newSemEnd, setNewSemEnd] = useState('2026-12-20');
  const [newSemWeeks, setNewSemWeeks] = useState<number>(16);
  const [newSemActive, setNewSemActive] = useState<boolean>(true);

  const currentPolicy: TimetableManagementPolicy =
    profile?.timetableManagementPolicy || 'whole_university';
  const activeTermsList = store.terms.filter(t => t.status === 'active');

  const showToast = (msg: string, withScheduleActions = false) => {
    showAppPopup({
      title: withScheduleActions ? 'Academic Configuration Saved' : 'Configuration Updated',
      message: msg,
      variant: 'success',
      actions: withScheduleActions
        ? [
            {
              label: 'Generate Schedule',
              onClick: () => onNavigate('generate'),
              variant: 'secondary'
            },
            {
              label: 'Inspect Timetables',
              onClick: () => onNavigate('timetables'),
              variant: 'primary'
            }
          ]
        : undefined
    });
  };

  const resolveAuthUser = (): AuthenticatedVotingUser | null => {
    if (currentUser?.token) {
      return currentUser as unknown as AuthenticatedVotingUser;
    }
    return getStoredUser();
  };

  const handleAddSemester = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isAddingSemester || !newSemName.trim() || !newSemCode.trim()) return;
    const authUser = resolveAuthUser();
    const targetInstId =
      store.institutionProfile?.id || authUser?.institutionId || institutionalStore.getCurrentInstitutionId();

    if (!authUser?.token) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to create semesters in Supabase.',
        variant: 'error'
      });
      return;
    }

    setIsAddingSemester(true);
    try {
      const res = await createSemesterBackend(authUser, {
        universityId: targetInstId,
        name: newSemName.trim(),
        code: newSemCode.trim().toUpperCase(),
        academicYear: newSemYear.trim() || profile?.academicYear || '2026–2027',
        startDate: newSemStart || '2026-09-01',
        endDate: newSemEnd || '2026-12-20',
        status: newSemActive ? 'active' : 'draft',
        weeksCount: Math.max(1, Number(newSemWeeks) || 16)
      });
      const sem = (res.semester || {}) as Record<string, unknown>;
      const semName = String(sem.name || newSemName.trim());
      const semCode = String(sem.code || newSemCode.trim().toUpperCase());
      institutionalStore.addTerm({
        id: String(sem.id || `term-${Date.now()}`),
        name: semName,
        code: semCode,
        academicYear: String(sem.academicYear || newSemYear.trim() || profile?.academicYear || '2026–2027'),
        startDate: String(sem.startDate || newSemStart || '2026-09-01'),
        endDate: String(sem.endDate || newSemEnd || '2026-12-20'),
        status: (sem.status as 'draft' | 'active' | 'archived') || (newSemActive ? 'active' : 'draft'),
        weeksCount: Number(sem.weeksCount || newSemWeeks || 16)
      });
      void fetchInstitutionWorkspace(authUser, targetInstId)
        .then(workspace => {
          institutionalStore.hydrateFromWorkspacePayload(targetInstId, workspace, authUser.id);
        })
        .catch(() => {});
      showToast(`Added academic semester "${semName}" (${semCode}) to Supabase.`);
      setNewSemName('');
      setNewSemCode('');
    } catch (err: any) {
      showAppPopup({
        title: 'Failed to Add Semester',
        message: err?.message || 'Unable to save semester to Supabase.',
        variant: 'error'
      });
    } finally {
      setIsAddingSemester(false);
    }
  };

  // Sync local state when saved timeStructure updates or resets
  useEffect(() => {
    const nextFridayEnabled =
      ts.fridayEnabled ?? (ts.workingDays ? ts.workingDays.includes('Fri') : true);
    setDayStartTime(ts.dayStartTime || DEFAULT_ACADEMIC_TIMING_CONFIG.dayStartTime);
    setDayEndTime(ts.dayEndTime || DEFAULT_ACADEMIC_TIMING_CONFIG.dayEndTime);
    setFridayEnabled(nextFridayEnabled);
    setWorkingDays(
      orderWorkingDaysFridayRightmost(
        ts.workingDays?.length ? ts.workingDays : DEFAULT_ACADEMIC_TIMING_CONFIG.workingDays,
        nextFridayEnabled
      )
    );
    setFridayStartTime(
      ts.fridayStartTime || ts.dayStartTime || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayStartTime
    );
    setFridayEndTime(
      ts.fridayEndTime || ts.dayEndTime || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayEndTime
    );
    setFridayAllowedDepartments(ts.fridayAllowedDepartments || []);
    setFridayAllowedBatches(ts.fridayAllowedBatches || []);
    setFridayMode(
      ts.fridayMode ||
        (ts.fridayAfternoonShiftEnabled === false ? 'standard' : 'jummah_break')
    );
    setFridayBreakStartTime(
      ts.fridayBreakStartTime || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayBreakStartTime
    );
    setFridayBreakEndTime(
      ts.fridayBreakEndTime ||
        ts.fridayAfternoonStartTime ||
        DEFAULT_ACADEMIC_TIMING_CONFIG.fridayBreakEndTime
    );
    setFridayClosingTime(
      ts.fridayClosingTime || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayClosingTime
    );
    setFridayCompressionScope(
      ts.fridayCompressionScope || DEFAULT_ACADEMIC_TIMING_CONFIG.fridayCompressionScope
    );
    setFridayPeriodLengthMinutes(
      ts.fridayPeriodLengthMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.fridayPeriodLengthMinutes
    );
    setFridayShortBreakMinutes(
      ts.fridayShortBreakMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.fridayShortBreakMinutes
    );
    setPeriodLengthMinutes(
      ts.periodLengthMinutes || DEFAULT_ACADEMIC_TIMING_CONFIG.periodLengthMinutes
    );
    setShortBreakEnabled(
      ts.shortBreakEnabled ?? DEFAULT_ACADEMIC_TIMING_CONFIG.shortBreakEnabled
    );
    setShortBreakMinutes(
      ts.shortBreakMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.shortBreakMinutes
    );
    setIncludeBreakAfterLastSlot(
      ts.includeBreakAfterLastSlot ?? DEFAULT_ACADEMIC_TIMING_CONFIG.includeBreakAfterLastSlot
    );
    setMiddayBreakEnabled(
      ts.middayBreakEnabled ?? DEFAULT_ACADEMIC_TIMING_CONFIG.middayBreakEnabled
    );
    setMiddayBreakMode(ts.middayBreakMode || DEFAULT_ACADEMIC_TIMING_CONFIG.middayBreakMode);
    setMiddayBreakStartTime(
      ts.middayBreakStartTime || DEFAULT_ACADEMIC_TIMING_CONFIG.middayBreakStartTime
    );
    setMiddayBreakDurationMinutes(
      ts.middayBreakDurationMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.middayBreakDurationMinutes
    );
    setLabDurationMinutes(
      ts.labDurationMinutes ?? DEFAULT_ACADEMIC_TIMING_CONFIG.labDurationMinutes
    );
    setLabSplitAllowed(
      ts.labSplitAllowed ?? DEFAULT_ACADEMIC_TIMING_CONFIG.labSplitAllowed
    );
    const nextExtSplit =
      ts.extendedLectureSplitAllowed ?? DEFAULT_ACADEMIC_TIMING_CONFIG.extendedLectureSplitAllowed;
    const nextExtDurations = normalizeExtendedLectureDurations(
      ts.extendedLectureSessionDurations,
      nextExtSplit
    );
    setExtendedLectureSplitAllowed(nextExtSplit);
    setExtendedLectureSessionDurations(nextExtDurations);
    setExtendedLectureCustomInput(nextExtDurations.join(', '));
  }, [ts]);

  const effectiveWorkingDays = orderWorkingDaysFridayRightmost(workingDays, fridayEnabled);

  // Draft timing configuration for real-time slot calculation & validation
  const draftTimingConfig = {
    workingDays: effectiveWorkingDays,
    dayStartTime,
    dayEndTime,
    fridayEnabled,
    fridayStartTime,
    fridayEndTime,
    fridayAllowedDepartments,
    fridayAllowedBatches,
    fridayAfternoonShiftEnabled: fridayMode !== 'standard',
    fridayAfternoonStartTime: fridayBreakEndTime,
    fridayMode,
    fridayBreakStartTime,
    fridayBreakEndTime,
    fridayClosingTime,
    fridayCompressionScope,
    fridayPeriodLengthMinutes,
    fridayShortBreakMinutes: shortBreakEnabled ? fridayShortBreakMinutes : 0,
    periodLengthMinutes,
    shortBreakEnabled,
    shortBreakMinutes: shortBreakEnabled ? shortBreakMinutes : 0,
    includeBreakAfterLastSlot,
    middayBreakEnabled,
    middayBreakMode,
    middayBreakStartTime,
    middayBreakDurationMinutes,
    labDurationMinutes,
    labSplitAllowed,
    extendedLectureSplitAllowed,
    extendedLectureSessionDurations: extendedLectureSplitAllowed
      ? extendedLectureSessionDurations
      : [180]
  };

  const extendedLectureValidation = validateExtendedLectureDurations(
    extendedLectureSessionDurations,
    extendedLectureSplitAllowed
  );

  const liveValidation = validateAcademicTimingConfig(draftTimingConfig);
  const livePreview = computeAcademicScheduleConfig(draftTimingConfig);

  const handleToggleWorkingDay = (day: DayOfWeek) => {
    if (!isAdmin) return;
    setTimingValidationErrors([]);
    if (day === 'Fri') {
      const nextEnabled = !fridayEnabled;
      setFridayEnabled(nextEnabled);
      setWorkingDays(prev =>
        nextEnabled
          ? orderWorkingDaysFridayRightmost([...prev, 'Fri'], true)
          : orderWorkingDaysFridayRightmost(prev.filter(d => d !== 'Fri'), false)
      );
      if (!nextEnabled) setPreviewDayTab('mon_thu');
      return;
    }
    setWorkingDays(prev => {
      if (prev.includes(day)) {
        return orderWorkingDaysFridayRightmost(prev.filter(d => d !== day), fridayEnabled);
      }
      return orderWorkingDaysFridayRightmost([...prev, day], fridayEnabled);
    });
  };

  const handleSaveConfiguration = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isAdmin || isSavingConfig) return;

    const validation = validateAcademicTimingConfig(draftTimingConfig);
    if (!validation.valid) {
      setTimingValidationErrors(validation.errors);
      showAppPopup({
        title: 'Configuration Conflict',
        message: validation.errors[0] || 'Please fix the highlighted timing conflict before saving.',
        variant: 'error'
      });
      return;
    }

    const authUser = resolveAuthUser();
    const targetInstId =
      store.institutionProfile?.id || authUser?.institutionId || institutionalStore.getCurrentInstitutionId();
    if (!authUser?.token || !targetInstId) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to save academic timings to Supabase.',
        variant: 'error'
      });
      return;
    }

    setIsSavingConfig(true);
    try {
      await updateUniversitySettingsBackend(authUser, targetInstId, {
        ...draftTimingConfig,
        defaultSessionMinutes: draftTimingConfig.periodLengthMinutes
      });
      const result = institutionalStore.saveAcademicTimingConfig(draftTimingConfig);
      if (!result.success) {
        setTimingValidationErrors(result.errors);
        showAppPopup({
          title: 'Configuration Conflict',
          message: result.errors[0] || 'Please fix the highlighted timing conflict.',
          variant: 'error'
        });
        return;
      }
      setTimingValidationErrors([]);
      showToast(`Saved configuration to Supabase (${result.summaryText}).`, true);
    } catch (err: any) {
      showAppPopup({
        title: 'Save Failed',
        message: err?.message || 'Unable to save academic configuration to Supabase.',
        variant: 'error'
      });
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleResetToDefaults = async () => {
    if (!isAdmin || isResettingConfig) return;
    setTimingValidationErrors([]);
    const authUser = resolveAuthUser();
    const targetInstId =
      store.institutionProfile?.id || authUser?.institutionId || institutionalStore.getCurrentInstitutionId();
    if (!authUser?.token || !targetInstId) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to reset academic timings in Supabase.',
        variant: 'error'
      });
      return;
    }

    setIsResettingConfig(true);
    try {
      await updateUniversitySettingsBackend(authUser, targetInstId, {
        ...DEFAULT_ACADEMIC_TIMING_CONFIG,
        defaultSessionMinutes: DEFAULT_ACADEMIC_TIMING_CONFIG.periodLengthMinutes
      });
      const res = institutionalStore.resetAcademicTimingConfig();
      showToast(`Reset academic timings to defaults in Supabase (${res.summaryText}).`, true);
    } catch (err: any) {
      showAppPopup({
        title: 'Reset Failed',
        message: err?.message || 'Unable to reset academic timings in Supabase.',
        variant: 'error'
      });
    } finally {
      setIsResettingConfig(false);
    }
  };

  const applyTimingPreset = (preset: (typeof TIMING_PRESETS)[number]) => {
    if (!isAdmin) return;
    setTimingValidationErrors([]);
    setDayStartTime(preset.dayStartTime);
    setDayEndTime(preset.dayEndTime);
    setPeriodLengthMinutes(preset.periodLengthMinutes);
    setShortBreakEnabled(preset.shortBreakEnabled);
    setShortBreakMinutes(preset.shortBreakMinutes);
    setMiddayBreakEnabled(preset.middayBreakEnabled);
    setMiddayBreakMode(preset.middayBreakMode);
    setMiddayBreakStartTime(preset.middayBreakStartTime);
    setMiddayBreakDurationMinutes(preset.middayBreakDurationMinutes);
    setLabDurationMinutes(preset.labDurationMinutes);
  };

  const labHoursEquivalent = (labDurationMinutes / 60).toFixed(
    labDurationMinutes % 60 === 0 ? 0 : 1
  );

  // Administrator-Only Access Gate for Non-Admin Personas
  if (!isAdmin) {
    return (
      <div className="space-y-8">
        <PageHeader
          title="Academic Configuration"
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('timetables')}
              leftIcon={<Calendar className="w-3.5 h-3.5" />}
            >
              Back to Timetable
            </Button>
          }
        />

        <Card className="max-w-2xl" padding="lg">
          <div className="space-y-5">
            <div className="w-11 h-11 rounded-2xl bg-[#dddcff] border border-[#5300ff]/20 flex items-center justify-center text-[#062b42]">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-2">
              <h2 className="font-serif-editorial text-2xl text-[#062b42]">
                Administrator Access Required
              </h2>
              <p className="text-xs sm:text-sm text-[#062b42]/70 leading-relaxed">
                You are currently signed in as <strong className="text-[#062b42]">{currentUser?.name}</strong> ({currentUser?.role}). Only authorized university administrators (<strong className="text-[#062b42]">Registrar</strong> or <strong className="text-[#062b42]">Admin</strong>) can access and modify the university’s Academic Configuration.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 space-y-1.5 text-xs">
              <div className="font-semibold text-[#062b42]">Current Saved Academic Structure:</div>
              <div className="font-mono-tabular text-[#062b42]/68">{livePreview.summaryText}</div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button variant="secondary" size="sm" onClick={() => onNavigate('home')}>
                Return to Dashboard
              </Button>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (workspaceLoad.isLoading && store.terms.length === 0 && store.departments.length === 0) {
    return <PageSkeleton cards={4} columns={2} />;
  }

  return (
    <div className="space-y-6 pb-8">
      {/* 1. CLEAN PAGE HEADER */}
      <PageHeader
        title="Academic Configuration"
        subtitle={`${livePreview.operatingHoursLabel} · ${livePreview.slots.length} daily slots`}
        actions={
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              disabled={isResettingConfig || isSavingConfig}
              loading={isResettingConfig}
              loadingText="Resetting..."
              onClick={handleResetToDefaults}
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
            >
              Reset Defaults
            </Button>

            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              disabled={!liveValidation.valid || isSavingConfig || isResettingConfig}
              loading={isSavingConfig}
              loadingText="Saving..."
              onClick={() => handleSaveConfiguration()}
              leftIcon={<Sparkles className="w-3.5 h-3.5" />}
            >
              Save Changes
            </Button>
          </div>
        }
      />

      {/* Validation Error Banner */}
      {(timingValidationErrors.length > 0 || !liveValidation.valid) && (
        <Alert variant="error" title="Configuration Conflict">
          <ul className="list-disc list-inside space-y-0.5 mt-1">
            {(timingValidationErrors.length > 0 ? timingValidationErrors : liveValidation.errors).map(
              (err, i) => (
                <li key={i}>{err}</li>
              )
            )}
          </ul>
        </Alert>
      )}

      {/* 2. SECTION NAVIGATION TABS */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SegmentedTabs
          value={activeTab}
          onChange={id => setActiveTab(id as ConfigTab)}
          layoutId="academic-config-tabs"
          items={[
            { id: 'timings', label: 'Timings & Breaks' },
            { id: 'calendar', label: 'Academic Calendar', badge: store.terms.length },
            {
              id: 'rules',
              label: 'Scheduling Rules',
              badge: store.constraints.filter(c => c.enabled).length
            },
            { id: 'policy', label: 'Policy & Tools' }
          ]}
        />

        <div className="flex items-center gap-2 text-xs text-[#062b42]/70 font-mono-tabular">
          <Badge tone="navy">
            {currentPolicy === 'whole_university' ? 'Whole-University' : 'Department-Wise'}
          </Badge>
          <span>·</span>
          <span>
            {activeTermsList.length} active {activeTermsList.length === 1 ? 'term' : 'terms'}
          </span>
        </div>
      </div>

      {/* =========================================================
          TAB 1: TIMINGS & BREAKS (SPACIOUS 7/5 SPLIT + LIVE SLOT PREVIEW)
         ========================================================= */}
      {activeTab === 'timings' && (
        <div className="space-y-6">
          {/* Quick Presets Bar */}
          <Card padding="sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-[#062b42]">Quick Schedule Presets</span>
              <div className="flex flex-wrap items-center gap-2">
                {TIMING_PRESETS.map(preset => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyTimingPreset(preset)}
                    className="px-3 py-1.5 rounded-xl bg-[#fcf7f1] hover:bg-[#f3e6d6] border border-[#062b42]/14 text-xs font-medium text-[#062b42] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT 7 COLUMNS: UNIFIED TIMING CONTROLS (IN LOGICAL ORDER) */}
            <div className="lg:col-span-7 space-y-6">
              {/* SECTION 1: OPERATING HOURS & WORKING DAYS */}
              <Card
                title={
                  <span className="inline-flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#ff4a22]" />
                    <span>Operating Hours &amp; Days</span>
                  </span>
                }
                action={
                  <span className="font-mono-tabular text-xs font-semibold text-[#062b42]/68">
                    {livePreview.operatingHoursLabel}
                  </span>
                }
              >
                <div className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Opening Time
                      </label>
                      <input
                        type="time"
                        value={dayStartTime}
                        onChange={e => {
                          setTimingValidationErrors([]);
                          setDayStartTime(e.target.value);
                        }}
                        className="input-field h-10 text-xs font-mono-tabular"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Closing Time
                      </label>
                      <input
                        type="time"
                        value={dayEndTime}
                        onChange={e => {
                          setTimingValidationErrors([]);
                          setDayEndTime(e.target.value);
                        }}
                        className="input-field h-10 text-xs font-mono-tabular"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#062b42]">Working Days</span>
                      <span className="font-mono-tabular text-[#062b42]/65">
                        {workingDays.length} days selected
                      </span>
                    </div>
                    <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                      {ALL_WEEK_DAYS.map(day => {
                        const active = workingDays.includes(day.code);
                        return (
                          <button
                            key={day.code}
                            type="button"
                            onClick={() => handleToggleWorkingDay(day.code)}
                            className={`h-9 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                : 'bg-[#fcf7f1] text-[#062b42]/68 border-[#062b42]/14 hover:border-[#062b42]/35 hover:text-[#062b42]'
                            }`}
                          >
                            {day.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </Card>

              {/* SECTION 2: LECTURES, BREAKS & LABS IN ONE CLEAN HAIRLINE SHEET */}
              <Card padding="none">
                <div className="divide-y divide-[#062b42]/10">
                  {/* 1. Lecture Duration */}
                  <div className="p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <BookOpen className="w-4 h-4 text-[#ff4a22]" />
                        <h2 className="font-serif-editorial text-xl text-[#062b42]">
                          Lecture Duration
                        </h2>
                      </div>
                      <span className="font-mono-tabular text-xs font-semibold text-[#062b42]/70">
                        {periodLengthMinutes} min / slot
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="flex items-center h-10 px-3.5 gap-2 sm:w-44 shrink-0 rounded-2xl border border-[#062b42]/18 bg-[#fcf7f1] focus-within:bg-white focus-within:border-[#ff4a22]">
                        <input
                          type="number"
                          min={20}
                          max={240}
                          step={5}
                          value={periodLengthMinutes}
                          onChange={e => {
                            setTimingValidationErrors([]);
                            setPeriodLengthMinutes(Math.max(1, parseInt(e.target.value, 10) || 50));
                          }}
                          className="w-full bg-transparent text-xs font-mono-tabular font-semibold text-[#062b42] focus:outline-none"
                        />
                        <span className="text-[11px] font-mono-tabular text-[#062b42]/55 shrink-0">
                          min
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {[45, 50, 60, 75, 90].map(mins => (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => {
                              setTimingValidationErrors([]);
                              setPeriodLengthMinutes(mins);
                            }}
                            className={`px-3 py-1.5 rounded-xl text-xs font-mono-tabular transition-colors cursor-pointer border ${
                              periodLengthMinutes === mins
                                ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] font-semibold'
                                : 'bg-[#fcf7f1] hover:bg-[#f3e6d6] text-[#062b42] border-[#062b42]/14'
                            }`}
                          >
                            {mins}m
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* 2. Inter-Class Break */}
                  <div className="p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <h2 className="font-serif-editorial text-xl text-[#062b42]">
                        Inter-Class Break
                      </h2>
                      <Switch
                        checked={shortBreakEnabled}
                        onChange={next => {
                          setTimingValidationErrors([]);
                          setShortBreakEnabled(next);
                        }}
                      />
                    </div>

                    {shortBreakEnabled && (
                      <div className="space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                          <div className="flex items-center h-10 px-3.5 gap-2 sm:w-44 shrink-0 rounded-2xl border border-[#062b42]/18 bg-[#fcf7f1] focus-within:bg-white focus-within:border-[#ff4a22]">
                            <input
                              type="number"
                              min={0}
                              max={60}
                              step={5}
                              value={shortBreakMinutes}
                              onChange={e => {
                                setTimingValidationErrors([]);
                                setShortBreakMinutes(Math.max(0, parseInt(e.target.value, 10) || 0));
                              }}
                              className="w-full bg-transparent text-xs font-mono-tabular font-semibold text-[#062b42] focus:outline-none"
                            />
                            <span className="text-[11px] font-mono-tabular text-[#062b42]/55 shrink-0">
                              min
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {[5, 10, 15, 20].map(mins => (
                              <button
                                key={mins}
                                type="button"
                                onClick={() => {
                                  setTimingValidationErrors([]);
                                  setShortBreakMinutes(mins);
                                }}
                                className={`px-3 py-1.5 rounded-xl text-xs font-mono-tabular transition-colors cursor-pointer border ${
                                  shortBreakMinutes === mins
                                    ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] font-semibold'
                                    : 'bg-[#fcf7f1] hover:bg-[#f3e6d6] text-[#062b42] border-[#062b42]/14'
                                }`}
                              >
                                {mins}m
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3 pt-1">
                          <span className="text-xs text-[#062b42]/70">
                            Include break after final slot ({periodLengthMinutes + shortBreakMinutes}m cycle)
                          </span>
                          <Switch
                            checked={includeBreakAfterLastSlot}
                            onChange={setIncludeBreakAfterLastSlot}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 3. Midday / Lunch Break */}
                  <div className="p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Coffee className="w-4 h-4 text-[#ff4a22]" />
                        <h2 className="font-serif-editorial text-xl text-[#062b42]">
                          Midday / Lunch Break
                        </h2>
                      </div>
                      <Switch
                        checked={middayBreakEnabled}
                        onChange={next => {
                          setTimingValidationErrors([]);
                          setMiddayBreakEnabled(next);
                        }}
                      />
                    </div>

                    {middayBreakEnabled ? (
                      <div className="space-y-4">
                        <div className="inline-flex items-center p-1 rounded-2xl bg-[#f3e6d6] border border-[#062b42]/12">
                          <button
                            type="button"
                            onClick={() => setMiddayBreakMode('fixed')}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                              middayBreakMode === 'fixed'
                                ? 'bg-[#062b42] text-[#f9f0e5]'
                                : 'text-[#062b42]/70 hover:text-[#062b42]'
                            }`}
                          >
                            Fixed Start Time
                          </button>
                          <button
                            type="button"
                            onClick={() => setMiddayBreakMode('auto')}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                              middayBreakMode === 'auto'
                                ? 'bg-[#062b42] text-[#f9f0e5]'
                                : 'text-[#062b42]/70 hover:text-[#062b42]'
                            }`}
                          >
                            Auto ({livePreview.middayBreak.startTime24})
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div>
                            <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                              Start Time ({livePreview.middayBreak.timeRangeLabel})
                            </label>
                            <input
                              type="time"
                              disabled={middayBreakMode === 'auto'}
                              value={
                                middayBreakMode === 'auto'
                                  ? livePreview.middayBreak.startTime24
                                  : middayBreakStartTime
                              }
                              onChange={e => {
                                setTimingValidationErrors([]);
                                setMiddayBreakStartTime(e.target.value);
                              }}
                              className="input-field h-10 text-xs font-mono-tabular disabled:opacity-60"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                              Break Duration
                            </label>
                            <div className="flex items-center h-10 px-3.5 gap-2 rounded-2xl border border-[#062b42]/18 bg-[#fcf7f1] focus-within:bg-white focus-within:border-[#ff4a22]">
                              <input
                                type="number"
                                min={15}
                                max={180}
                                step={15}
                                value={middayBreakDurationMinutes}
                                onChange={e => {
                                  setTimingValidationErrors([]);
                                  setMiddayBreakDurationMinutes(
                                    Math.max(15, parseInt(e.target.value, 10) || 60)
                                  );
                                }}
                                className="w-full bg-transparent text-xs font-mono-tabular font-semibold text-[#062b42] focus:outline-none"
                              />
                              <span className="text-[11px] font-mono-tabular text-[#062b42]/55 shrink-0">
                                min
                              </span>
                            </div>
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {[30, 45, 60, 90].map(mins => (
                              <button
                                key={mins}
                                type="button"
                                onClick={() => {
                                  setTimingValidationErrors([]);
                                  setMiddayBreakDurationMinutes(mins);
                                }}
                                className={`px-2.5 py-1 rounded-xl text-[11px] font-mono-tabular cursor-pointer border transition-colors ${
                                  middayBreakDurationMinutes === mins
                                    ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] font-semibold'
                                    : 'bg-[#fcf7f1] text-[#062b42] border-[#062b42]/14 hover:bg-[#f3e6d6]'
                                }`}
                              >
                                {mins}m
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-[#062b42]/65">
                      Disabled — continuous slots from {dayStartTime} to {dayEndTime}.
                    </p>
                  )}
                </div>

                {/* 4. Laboratory Duration */}
                <div className="p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <FlaskConical className="w-4 h-4 text-[#ff4a22]" />
                      <h2 className="font-serif-editorial text-xl text-[#062b42]">
                        Laboratory Duration
                      </h2>
                    </div>
                    <span className="font-mono-tabular text-xs font-semibold text-[#062b42]/70">
                      {labDurationMinutes}m ({labHoursEquivalent}h · {livePreview.labSpanSlots} merged slots)
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex items-center h-10 px-3.5 gap-2 sm:w-44 shrink-0 rounded-2xl border border-[#062b42]/18 bg-[#fcf7f1] focus-within:bg-white focus-within:border-[#ff4a22]">
                      <input
                        type="number"
                        min={periodLengthMinutes}
                        max={360}
                        step={15}
                        value={labDurationMinutes}
                        onChange={e => {
                          setTimingValidationErrors([]);
                          setLabDurationMinutes(
                            Math.max(periodLengthMinutes, parseInt(e.target.value, 10) || 180)
                          );
                        }}
                        className="w-full bg-transparent text-xs font-mono-tabular font-semibold text-[#062b42] focus:outline-none"
                      />
                      <span className="text-[11px] font-mono-tabular text-[#062b42]/55 shrink-0">
                        min
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { mins: 120, label: '2h (120m)' },
                        { mins: 150, label: '2.5h (150m)' },
                        { mins: 180, label: '3h (180m)' }
                      ].map(opt => (
                        <button
                          key={opt.mins}
                          type="button"
                          onClick={() => {
                            setTimingValidationErrors([]);
                            setLabDurationMinutes(opt.mins);
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-mono-tabular transition-colors cursor-pointer border ${
                            labDurationMinutes === opt.mins
                              ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] font-semibold'
                              : 'bg-[#fcf7f1] hover:bg-[#f3e6d6] text-[#062b42] border-[#062b42]/14'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {livePreview.continuousLabBlocks.length > 0 && (
                    <div className="text-xs text-[#062b42]/70 font-mono-tabular pt-1">
                      Continuous Lab Windows:{' '}
                      {livePreview.continuousLabBlocks.map((block, idx) => (
                        <span key={block.startPeriod}>
                          <strong className="text-[#062b42]">{block.session}</strong> {block.continuousLabel}
                          {idx < livePreview.continuousLabBlocks.length - 1 ? ' · ' : ''}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="pt-3 border-t border-[#062b42]/10 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#062b42]">
                        Allow Split Laboratory Sessions (e.g. 1.5h + 1.5h)
                      </div>
                      <p className="text-[11px] text-[#062b42]/65 mt-0.5">
                        {labSplitAllowed
                          ? 'Splits labs when allowed by course'
                          : 'Single continuous lab block'}
                      </p>
                    </div>
                    <Switch
                      checked={labSplitAllowed}
                      onChange={next => {
                        setTimingValidationErrors([]);
                        setLabSplitAllowed(next);
                      }}
                    />
                  </div>
                </div>

                {/* 5. Extended Lecture Session Policy (Classroom-based 3h/CR) */}
                <div className="p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-[#062b42]" />
                      <h2 className="font-serif-editorial text-xl text-[#062b42]">
                        Extended Lecture Policy
                      </h2>
                    </div>
                    <span className="font-mono-tabular text-xs font-semibold text-[#062b42]/70">
                      1 CR = 180m/wk ({livePreview.extendedLecturePatternLabel})
                    </span>
                  </div>

                  <p className="text-xs text-[#062b42]/70 leading-relaxed">
                    Extended Lectures run in regular lecture halls with a faculty instructor (no lab engineer or laboratory room). By default, each credit schedules as one continuous 180-minute session and is never silently split.
                  </p>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div>
                      <div className="text-xs font-semibold text-[#062b42]">
                        Allow Split Extended Lecture Sessions
                      </div>
                      <p className="text-[11px] text-[#062b42]/65 mt-0.5">
                        {extendedLectureSplitAllowed
                          ? 'Split sessions enabled — durations per credit must sum to exactly 180 minutes.'
                          : 'Continuous 180-minute session per credit (Default Standard)'}
                      </p>
                    </div>
                    <Switch
                      checked={extendedLectureSplitAllowed}
                      onChange={next => {
                        setTimingValidationErrors([]);
                        setExtendedLectureSplitAllowed(next);
                        if (next && (!extendedLectureSessionDurations.length || extendedLectureSessionDurations.join(',') === '180')) {
                          setExtendedLectureSessionDurations([90, 90]);
                          setExtendedLectureCustomInput('90, 90');
                        }
                      }}
                    />
                  </div>

                  {extendedLectureSplitAllowed && (
                    <div className="space-y-3 pt-2 border-t border-[#062b42]/10">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-[#062b42]/65 mr-1">
                          Split Presets (180m total):
                        </span>
                        {[
                          { label: '90 + 90m', values: [90, 90] },
                          { label: '120 + 60m', values: [120, 60] },
                          { label: '60 + 60 + 60m', values: [60, 60, 60] }
                        ].map(preset => {
                          const isMatch =
                            extendedLectureSessionDurations.join(',') === preset.values.join(',');
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                setTimingValidationErrors([]);
                                setExtendedLectureSessionDurations(preset.values);
                                setExtendedLectureCustomInput(preset.values.join(', '));
                              }}
                              className={`px-3 py-1.5 rounded-xl text-xs font-mono-tabular transition-colors cursor-pointer border ${
                                isMatch
                                  ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] font-semibold'
                                  : 'bg-[#fcf7f1] hover:bg-[#f3e6d6] text-[#062b42] border-[#062b42]/14'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#062b42]/75 mb-1">
                            Custom Split Durations (comma-separated minutes)
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. 90, 90"
                            value={extendedLectureCustomInput}
                            onChange={e => {
                              const raw = e.target.value;
                              setTimingValidationErrors([]);
                              setExtendedLectureCustomInput(raw);
                              const parts = raw
                                .split(',')
                                .map(s => Number(s.trim()))
                                .filter(n => !Number.isNaN(n) && n > 0);
                              if (parts.length > 0) {
                                setExtendedLectureSessionDurations(parts);
                              }
                            }}
                            className="input-field h-9 text-xs font-mono-tabular"
                          />
                        </div>
                        <div className="text-[11px] font-mono-tabular pt-4">
                          {extendedLectureValidation.valid ? (
                            <span className="text-[#14532d] font-semibold">
                              Valid split: {extendedLectureValidation.normalized.map(m => `${m}m`).join(' + ')} = 180m
                            </span>
                          ) : (
                            <span className="text-[#991b1b] font-semibold">
                              {extendedLectureValidation.error}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                </div>
              </Card>

              {/* SECTION 3: FRIDAY & JUMMAH PRAYER CONFIGURATION (COMPACT & ALIGNED) */}
              <Card padding="none">
                <div className="divide-y divide-[#062b42]/10">
                  {/* Header */}
                  <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#fcf7f1]/75">
                    <h2 className="font-serif-editorial text-xl text-[#062b42]">
                      Friday &amp; Jummah Break
                    </h2>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono-tabular text-xs font-semibold text-[#062b42]/70">
                        {fridayEnabled ? livePreview.fridaySchedule.operatingHoursLabel : 'Friday Disabled'}
                      </span>
                      <Switch
                        checked={fridayEnabled}
                        onChange={next => {
                          setTimingValidationErrors([]);
                          setFridayEnabled(next);
                          setWorkingDays(prev =>
                            next
                              ? orderWorkingDaysFridayRightmost([...prev, 'Fri'], true)
                              : orderWorkingDaysFridayRightmost(prev.filter(d => d !== 'Fri'), false)
                          );
                          if (!next) setPreviewDayTab('mon_thu');
                        }}
                      />
                    </div>
                  </div>

                  {!fridayEnabled ? (
                    <div className="px-6 py-4 text-xs text-[#062b42]/65">
                      Friday classes disabled.
                    </div>
                  ) : (
                    <div className="p-6 space-y-5">
                      {/* Row 1: Policy Segmented Bar + Summary */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="inline-flex flex-wrap items-center p-1 rounded-2xl bg-[#f3e6d6] border border-[#062b42]/12 w-fit">
                          {[
                            { mode: 'jummah_break' as const, label: 'Jummah Break' },
                            { mode: 'morning_only' as const, label: 'Morning Only' },
                            { mode: 'standard' as const, label: 'Same as Mon–Thu' }
                          ].map(opt => {
                            const selected = fridayMode === opt.mode;
                            return (
                              <button
                                key={opt.mode}
                                type="button"
                                onClick={() => {
                                  setTimingValidationErrors([]);
                                  setFridayMode(opt.mode);
                                  if (
                                    opt.mode === 'morning_only' &&
                                    (fridayCompressionScope === 'after_jummah' ||
                                      fridayCompressionScope === 'all_day')
                                  ) {
                                    setFridayCompressionScope(
                                      fridayCompressionScope === 'all_day' ? 'before_jummah' : 'none'
                                    );
                                  }
                                  setPreviewDayTab('friday');
                                }}
                                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                  selected
                                    ? 'bg-[#062b42] text-[#f9f0e5]'
                                    : 'text-[#062b42]/70 hover:text-[#062b42]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        <span className="text-[11px] font-mono-tabular text-[#062b42]/70">
                          {fridayMode === 'jummah_break'
                            ? `Break ${livePreview.fridaySchedule.jummahBreak.timeRangeLabel}`
                            : fridayMode === 'morning_only'
                            ? `Closes ${livePreview.fridaySchedule.closingTime24}`
                            : 'Follows Mon–Thu timings'}
                        </span>
                      </div>

                      {/* Row 2: Aligned Time Grid */}
                      <div
                        className={`grid grid-cols-1 sm:grid-cols-2 ${
                          fridayMode === 'jummah_break'
                            ? 'lg:grid-cols-4'
                            : fridayMode === 'morning_only'
                            ? 'lg:grid-cols-3'
                            : 'lg:grid-cols-2'
                        } gap-3 items-end`}
                      >
                        <div>
                          <label className="block text-[11px] font-semibold text-[#062b42]/72 mb-1">
                            Friday Opens
                          </label>
                          <input
                            type="time"
                            value={fridayStartTime}
                            onChange={e => {
                              setTimingValidationErrors([]);
                              setFridayStartTime(e.target.value);
                              setPreviewDayTab('friday');
                            }}
                            className="input-field h-9 text-xs font-mono-tabular"
                          />
                        </div>

                        {fridayMode === 'jummah_break' && (
                          <>
                            <div>
                              <label className="block text-[11px] font-semibold text-[#062b42]/72 mb-1">
                                Jummah Starts
                              </label>
                              <input
                                type="time"
                                value={fridayBreakStartTime}
                                onChange={e => {
                                  setTimingValidationErrors([]);
                                  setFridayBreakStartTime(e.target.value);
                                  setPreviewDayTab('friday');
                                }}
                                className="input-field h-9 text-xs font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-[#062b42]/72 mb-1">
                                Afternoon Resumes
                              </label>
                              <input
                                type="time"
                                value={fridayBreakEndTime}
                                onChange={e => {
                                  setTimingValidationErrors([]);
                                  setFridayBreakEndTime(e.target.value);
                                  setPreviewDayTab('friday');
                                }}
                                className="input-field h-9 text-xs font-mono-tabular"
                              />
                            </div>
                          </>
                        )}

                        {fridayMode === 'morning_only' && (
                          <div>
                            <label className="block text-[11px] font-semibold text-[#062b42]/72 mb-1">
                              Closing Time
                            </label>
                            <input
                              type="time"
                              value={fridayClosingTime}
                              onChange={e => {
                                setTimingValidationErrors([]);
                                setFridayClosingTime(e.target.value);
                                setPreviewDayTab('friday');
                              }}
                              className="input-field h-9 text-xs font-mono-tabular"
                            />
                          </div>
                        )}

                        {fridayMode !== 'morning_only' && (
                          <div>
                            <label className="block text-[11px] font-semibold text-[#062b42]/72 mb-1">
                              Friday Closes
                            </label>
                            <input
                              type="time"
                              value={fridayEndTime}
                              onChange={e => {
                                setTimingValidationErrors([]);
                                setFridayEndTime(e.target.value);
                                setPreviewDayTab('friday');
                              }}
                              className="input-field h-9 text-xs font-mono-tabular"
                            />
                          </div>
                        )}
                      </div>

                      {/* Row 3: Quick Presets & Compression Scope */}
                      {fridayMode !== 'standard' && (
                        <div className="pt-4 border-t border-[#062b42]/10 space-y-3">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <span className="text-xs font-semibold text-[#062b42]">
                              Friday Period Duration Scope
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {[
                                { id: 'none' as const, label: 'Standard Length' },
                                { id: 'before_jummah' as const, label: 'Before Jummah' },
                                ...(fridayMode === 'jummah_break'
                                  ? [
                                      { id: 'after_jummah' as const, label: 'After Jummah' },
                                      { id: 'all_day' as const, label: 'All Friday' }
                                    ]
                                  : [])
                              ].map(scopeOpt => (
                                <button
                                  key={scopeOpt.id}
                                  type="button"
                                  onClick={() => {
                                    setTimingValidationErrors([]);
                                    setFridayCompressionScope(scopeOpt.id);
                                    setPreviewDayTab('friday');
                                  }}
                                  className={`h-8 px-2.5 rounded-xl text-[11px] font-semibold border transition-colors cursor-pointer ${
                                    fridayCompressionScope === scopeOpt.id
                                      ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                      : 'bg-[#fcf7f1] text-[#062b42]/70 border-[#062b42]/14 hover:text-[#062b42]'
                                  }`}
                                >
                                  {scopeOpt.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {fridayCompressionScope !== 'none' && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                              <div>
                                <label className="block text-[11px] font-semibold text-[#062b42]/72 mb-1">
                                  Friday Lecture Duration
                                </label>
                                <div className="flex items-center h-9 px-3 gap-2 rounded-2xl border border-[#062b42]/18 bg-[#fcf7f1] focus-within:bg-white focus-within:border-[#ff4a22]">
                                  <input
                                    type="number"
                                    min={20}
                                    max={periodLengthMinutes}
                                    step={5}
                                    value={fridayPeriodLengthMinutes}
                                    onChange={e => {
                                      setTimingValidationErrors([]);
                                      setFridayPeriodLengthMinutes(
                                        Math.max(15, parseInt(e.target.value, 10) || 40)
                                      );
                                      setPreviewDayTab('friday');
                                    }}
                                    className="w-full bg-transparent text-xs font-mono-tabular font-semibold text-[#062b42] focus:outline-none"
                                  />
                                  <span className="text-[11px] font-mono-tabular text-[#062b42]/55 shrink-0">
                                    min
                                  </span>
                                </div>
                              </div>

                              {shortBreakEnabled && (
                                <div>
                                  <label className="block text-[11px] font-semibold text-[#062b42]/72 mb-1">
                                    Friday Inter-Class Break
                                  </label>
                                  <div className="flex items-center h-9 px-3 gap-2 rounded-2xl border border-[#062b42]/18 bg-[#fcf7f1] focus-within:bg-white focus-within:border-[#ff4a22]">
                                    <input
                                      type="number"
                                      min={0}
                                      max={30}
                                      step={5}
                                      value={fridayShortBreakMinutes}
                                      onChange={e => {
                                        setTimingValidationErrors([]);
                                        setFridayShortBreakMinutes(
                                          Math.max(0, parseInt(e.target.value, 10) || 0)
                                        );
                                        setPreviewDayTab('friday');
                                      }}
                                      className="w-full bg-transparent text-xs font-mono-tabular font-semibold text-[#062b42] focus:outline-none"
                                    />
                                    <span className="text-[11px] font-mono-tabular text-[#062b42]/55 shrink-0">
                                      min
                                    </span>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {livePreview.fridaySchedule.continuousLabBlocks.length > 0 && (
                            <div className="text-[11px] text-[#062b42]/70 font-mono-tabular">
                              Friday Labs:{' '}
                              {livePreview.fridaySchedule.continuousLabBlocks.map((block, idx) => (
                                <span key={`${block.session}-${block.startPeriod}`}>
                                  <strong className="text-[#062b42]">{block.session}</strong>{' '}
                                  {block.continuousLabel}
                                  {idx < livePreview.fridaySchedule.continuousLabBlocks.length - 1
                                    ? ' · '
                                    : ''}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Row 4: Compact Department & Batch Eligibility */}
                      {(store.departments.length > 0 || store.studentGroups.length > 0) && (
                        <div className="pt-4 border-t border-[#062b42]/10 grid grid-cols-1 md:grid-cols-2 gap-4">
                          {store.departments.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-semibold text-[#062b42]/72">
                                  Friday Departments (all if empty)
                                </span>
                                {fridayAllowedDepartments.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setFridayAllowedDepartments([])}
                                    className="text-[#ff4a22] font-semibold hover:underline cursor-pointer"
                                  >
                                    Allow All
                                  </button>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {store.departments.map(dept => {
                                  const selected =
                                    fridayAllowedDepartments.includes(dept.code) ||
                                    fridayAllowedDepartments.includes(dept.id);
                                  return (
                                    <button
                                      key={dept.id}
                                      type="button"
                                      onClick={() => {
                                        setFridayAllowedDepartments(prev =>
                                          prev.includes(dept.code)
                                            ? prev.filter(x => x !== dept.code && x !== dept.id)
                                            : [...prev, dept.code]
                                        );
                                      }}
                                      className={`px-2 py-0.5 rounded-lg text-[11px] font-mono-tabular border cursor-pointer transition-colors ${
                                        selected
                                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                          : 'bg-[#fcf7f1] text-[#062b42]/70 border-[#062b42]/14 hover:text-[#062b42]'
                                      }`}
                                    >
                                      {dept.code}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {store.studentGroups.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-semibold text-[#062b42]/72">
                                  Friday Batches (all if empty)
                                </span>
                                {fridayAllowedBatches.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setFridayAllowedBatches([])}
                                    className="text-[#ff4a22] font-semibold hover:underline cursor-pointer"
                                  >
                                    Allow All
                                  </button>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                                {store.studentGroups.map(grp => {
                                  const selected =
                                    fridayAllowedBatches.includes(grp.code) ||
                                    fridayAllowedBatches.includes(grp.id);
                                  return (
                                    <button
                                      key={grp.id}
                                      type="button"
                                      onClick={() => {
                                        setFridayAllowedBatches(prev =>
                                          prev.includes(grp.code)
                                            ? prev.filter(x => x !== grp.code && x !== grp.id)
                                            : [...prev, grp.code]
                                        );
                                      }}
                                      className={`px-2 py-0.5 rounded-lg text-[11px] font-mono-tabular border cursor-pointer transition-colors ${
                                        selected
                                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                          : 'bg-[#fcf7f1] text-[#062b42]/70 border-[#062b42]/14 hover:text-[#062b42]'
                                      }`}
                                    >
                                      {grp.code}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </Card>

              {/* BOTTOM ACTION BAR AT END OF TIMINGS FLOW */}
              <Card padding="sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-[#062b42]/70">
                    <span className="font-semibold text-[#062b42]">Ready to apply?</span>{' '}
                    <span className="font-mono-tabular">
                      {livePreview.slots.length} Mon–Thu slots
                      {workingDays.includes('Fri')
                        ? ` · ${livePreview.fridaySchedule.slots.length} Friday slots`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isResettingConfig || isSavingConfig}
                      loading={isResettingConfig}
                      loadingText="Resetting..."
                      onClick={handleResetToDefaults}
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                    >
                      Reset Defaults
                    </Button>
                    <Button
                      variant="primary"
                      fillStyle="filled"
                      size="sm"
                      disabled={!liveValidation.valid || isSavingConfig || isResettingConfig}
                      loading={isSavingConfig}
                      loadingText="Saving..."
                      onClick={() => handleSaveConfiguration()}
                      leftIcon={<Sparkles className="w-3.5 h-3.5" />}
                    >
                      Save Changes
                    </Button>
                  </div>
                </div>
              </Card>
            </div>

            {/* RIGHT 5 COLUMNS: LIVE DAILY SLOT BREAKDOWN TIMELINE */}
            <aside className="lg:col-span-5 lg:sticky lg:top-6">
              <Card
                title="Daily Slot Breakdown"
                subtitle={
                  previewDayTab === 'friday'
                    ? `${livePreview.fridaySchedule.slots.length} Friday slots · ${livePreview.fridaySchedule.operatingHoursLabel}`
                    : `${livePreview.slots.length} Mon–Thu slots (${periodLengthMinutes}m lecture)`
                }
                padding="none"
                action={
                  workingDays.includes('Fri') ? (
                    <div className="inline-flex items-center p-0.5 rounded-xl bg-[#f3e6d6] border border-[#062b42]/12 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewDayTab('mon_thu')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                          previewDayTab === 'mon_thu'
                            ? 'bg-[#062b42] text-[#f9f0e5]'
                            : 'text-[#062b42]/70 hover:text-[#062b42]'
                        }`}
                      >
                        Mon–Thu
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewDayTab('friday')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                          previewDayTab === 'friday'
                            ? 'bg-[#062b42] text-[#f9f0e5]'
                            : 'text-[#062b42]/70 hover:text-[#062b42]'
                        }`}
                      >
                        Friday
                      </button>
                    </div>
                  ) : undefined
                }
              >
                {previewDayTab === 'mon_thu' ? (
                  <div className="divide-y divide-[#062b42]/10">
                    {livePreview.slots.map(slot => {
                      const showLunchBefore =
                        livePreview.middayBreak.enabled &&
                        slot.slotNumber === livePreview.firstAfternoonSlotNumber;

                      return (
                        <React.Fragment key={slot.slotNumber}>
                          {showLunchBefore && (
                            <div className="px-5 py-3 bg-[#fef3c7]/75 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2 text-xs font-semibold text-[#92400e]">
                                <Coffee className="w-3.5 h-3.5 shrink-0" />
                                <span>Midday / Lunch Break</span>
                              </div>
                              <div className="text-xs font-mono-tabular font-semibold text-[#92400e]">
                                {livePreview.middayBreak.timeRangeLabel} ({livePreview.middayBreak.durationMinutes}m)
                              </div>
                            </div>
                          )}

                          <div className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#fcf7f1] transition-colors">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="text-xs font-mono-tabular font-bold text-[#062b42] w-12 shrink-0">
                                Slot {slot.slotNumber}
                              </span>
                              <span className="text-xs font-mono-tabular font-medium text-[#062b42] truncate">
                                {slot.period}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono-tabular text-[#062b42]/65 shrink-0">
                              {slot.session}
                              {livePreview.shortBreakEnabled && livePreview.shortBreakMinutes > 0
                                ? ` · +${livePreview.shortBreakMinutes}m break`
                                : ''}
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </div>
                ) : (
                  <div className="divide-y divide-[#062b42]/10">
                    {livePreview.fridaySchedule.slots.map(slot => {
                      const fri = livePreview.fridaySchedule;
                      const showJummahBefore =
                        fri.mode !== 'morning_only' &&
                        fri.jummahBreak.enabled &&
                        slot.slotNumber === fri.firstAfternoonSlotNumber;
                      const slotLen =
                        slot.session === 'Afternoon'
                          ? fri.afternoonPeriodLengthMinutes
                          : fri.morningPeriodLengthMinutes;
                      const slotBreak =
                        slot.session === 'Afternoon'
                          ? fri.afternoonShortBreakMinutes
                          : fri.morningShortBreakMinutes;

                      return (
                        <React.Fragment key={`fri-${slot.slotNumber}`}>
                          {showJummahBefore && (
                            <div className="px-5 py-3 bg-[#fef3c7]/75 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2 text-xs font-semibold text-[#92400e]">
                                <Coffee className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {fri.mode === 'jummah_break' ? 'Jummah Prayer Break' : 'Midday Break'}
                                </span>
                              </div>
                              <div className="text-xs font-mono-tabular font-semibold text-[#92400e]">
                                {fri.jummahBreak.timeRangeLabel} ({fri.jummahBreak.durationMinutes}m)
                              </div>
                            </div>
                          )}

                          <div className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#fcf7f1] transition-colors">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="text-xs font-mono-tabular font-bold text-[#062b42] w-12 shrink-0">
                                Slot {slot.slotNumber}
                              </span>
                              <span className="text-xs font-mono-tabular font-medium text-[#062b42] truncate">
                                {slot.period}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono-tabular text-[#062b42]/65 shrink-0">
                              {slotLen}m
                              {livePreview.shortBreakEnabled && slotBreak > 0
                                ? ` · +${slotBreak}m`
                                : ''}
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })}

                    {livePreview.fridaySchedule.mode === 'morning_only' && (
                      <div className="px-5 py-3.5 bg-[#fef3c7]/75 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#92400e]">
                          <Coffee className="w-3.5 h-3.5 shrink-0" />
                          <span>Closed for Jummah Prayer</span>
                        </div>
                        <div className="text-xs font-mono-tabular font-semibold text-[#92400e]">
                          {livePreview.fridaySchedule.closingTime24} Onward
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="px-5 py-3.5 border-t border-[#062b42]/10 bg-[#fcf7f1] flex items-center justify-between text-[11px] font-mono-tabular text-[#062b42]/68">
                  <span>
                    {previewDayTab === 'friday'
                      ? `${livePreview.fridaySchedule.continuousLabBlocks.length} Friday lab windows`
                      : `Lab span: ${livePreview.labSpanSlots} slots · Ext. Lecture: ${livePreview.extendedLecturePatternLabel}`}
                  </span>
                  <span>{workingDays.join(' · ')}</span>
                </div>
              </Card>
            </aside>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 2: ACADEMIC CALENDAR (7/5 SPACIOUS SPLIT)
         ========================================================= */}
      {activeTab === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT 7 COLUMNS: REGISTERED SEMESTERS */}
          <div className="lg:col-span-7">
            <Card
              title={
                <span className="inline-flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#ff4a22]" />
                  <span>Semesters &amp; Terms</span>
                </span>
              }
              padding="none"
              action={
                <span className="text-xs font-mono-tabular font-semibold text-[#062b42]/65">
                  {activeTermsList.length} active · {store.terms.length} total
                </span>
              }
            >
              <div className="divide-y divide-[#062b42]/10">
                {store.terms.map(term => {
                  const isActive = term.status === 'active';
                  return (
                    <div
                      key={term.id}
                      className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#fcf7f1] transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-semibold text-[#062b42] flex items-center gap-2 flex-wrap">
                          <span className="font-mono-tabular font-bold">{term.code}</span>
                          <span>·</span>
                          <span>{term.name}</span>
                          {isActive ? (
                            <Badge tone="success" dot>
                              Active
                            </Badge>
                          ) : (
                            <Badge tone="neutral">Draft</Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-[#062b42]/65 font-mono-tabular">
                          {term.academicYear} · {term.startDate} to {term.endDate} · {term.weeksCount} weeks
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          variant={isActive ? 'secondary' : 'primary'}
                          fillStyle={isActive ? undefined : 'filled'}
                          size="xs"
                          disabled={busyTermAction !== null}
                          loading={busyTermAction?.id === term.id && busyTermAction.type === 'toggle'}
                          loadingText="Updating..."
                          onClick={async () => {
                            if (busyTermAction !== null) return;
                            const authUser = resolveAuthUser();
                            if (!authUser?.token) {
                              showAppPopup({
                                title: 'Authentication Required',
                                message: 'Please sign in to update semester status in Supabase.',
                                variant: 'error'
                              });
                              return;
                            }
                            const nextStatus = isActive ? 'draft' : 'active';
                            setBusyTermAction({ id: term.id, type: 'toggle' });
                            try {
                              await updateSemesterBackend(authUser, term.id, {
                                status: nextStatus,
                                isActive: nextStatus === 'active'
                              });
                              institutionalStore.toggleTermActiveStatus(term.id);
                              showToast(`Updated status for "${term.name}" in Supabase.`);
                            } catch (err: any) {
                              showAppPopup({
                                title: 'Update Failed',
                                message: err?.message || 'Unable to update semester status in Supabase.',
                                variant: 'error'
                              });
                            } finally {
                              setBusyTermAction(null);
                            }
                          }}
                        >
                          {isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                        {store.terms.length > 1 && (
                          <IconButton
                            variant="destructive"
                            size="sm"
                            aria-label="Delete semester"
                            title="Delete semester"
                            disabled={busyTermAction !== null}
                            loading={busyTermAction?.id === term.id && busyTermAction.type === 'delete'}
                            icon={<Trash2 className="w-3.5 h-3.5" />}
                            onClick={async () => {
                              if (busyTermAction !== null) return;
                              const authUser = resolveAuthUser();
                              if (!authUser?.token) {
                                showAppPopup({
                                  title: 'Authentication Required',
                                  message: 'Please sign in to delete semesters in Supabase.',
                                  variant: 'error'
                                });
                                return;
                              }
                              setBusyTermAction({ id: term.id, type: 'delete' });
                              try {
                                await deleteSemesterBackend(authUser, term.id);
                                institutionalStore.deleteTerm(term.id);
                                showToast(`Removed "${term.name}" from Supabase.`);
                              } catch (err: any) {
                                showAppPopup({
                                  title: 'Delete Failed',
                                  message: err?.message || 'Unable to delete semester from Supabase.',
                                  variant: 'error'
                                });
                              } finally {
                                setBusyTermAction(null);
                              }
                            }}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>

          {/* RIGHT 5 COLUMNS: CLEAN ADD SEMESTER FORM */}
          <div className="lg:col-span-5">
            <Card title="Add Semester">
              <form onSubmit={handleAddSemester} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                    Semester Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Spring 2027"
                    value={newSemName}
                    onChange={e => setNewSemName(e.target.value)}
                    className="input-field h-10 text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Semester Code
                    </label>
                    <input
                      type="text"
                      placeholder="SPR-27"
                      value={newSemCode}
                      onChange={e => setNewSemCode(e.target.value.toUpperCase())}
                      className="input-field h-10 text-xs font-mono-tabular uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Academic Year
                    </label>
                    <input
                      type="text"
                      placeholder="2026–2027"
                      value={newSemYear}
                      onChange={e => setNewSemYear(e.target.value)}
                      className="input-field h-10 text-xs font-mono-tabular"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={newSemStart}
                      onChange={e => setNewSemStart(e.target.value)}
                      className="input-field h-10 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      End Date
                    </label>
                    <input
                      type="date"
                      value={newSemEnd}
                      onChange={e => setNewSemEnd(e.target.value)}
                      className="input-field h-10 text-xs font-mono-tabular"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Duration (Weeks)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={52}
                      value={newSemWeeks}
                      onChange={e => setNewSemWeeks(Math.max(1, parseInt(e.target.value, 10) || 16))}
                      className="input-field h-10 text-xs font-mono-tabular"
                    />
                  </div>

                  <div className="pt-4">
                    <Checkbox
                      checked={newSemActive}
                      onChange={setNewSemActive}
                      label="Active immediately"
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  fillStyle="filled"
                  size="md"
                  fullWidth
                  disabled={isAddingSemester || !newSemName.trim() || !newSemCode.trim()}
                  loading={isAddingSemester}
                  loadingText="Adding Semester..."
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Semester
                </Button>
              </form>
            </Card>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 3: SCHEDULING POLICY & INSTITUTIONAL TOOLS
         ========================================================= */}
      {activeTab === 'policy' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT 7 COLUMNS: SCHEDULING POLICY */}
          <div className="lg:col-span-7">
            <Card
              title={
                <span className="inline-flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#ff4a22]" />
                  <span>Timetable Scheduling Policy</span>
                </span>
              }
              action={
                <Badge tone="navy">
                  {currentPolicy === 'whole_university' ? 'Whole-University' : 'Department-Wise'}
                </Badge>
              }
            >
              <div className="space-y-5">
                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={updatingPolicy !== null}
                    onClick={async () => {
                      if (updatingPolicy !== null) return;
                      const authUser = resolveAuthUser();
                      const targetInstId =
                        store.institutionProfile?.id ||
                        authUser?.institutionId ||
                        institutionalStore.getCurrentInstitutionId();
                      if (!authUser?.token) {
                        showAppPopup({
                          title: 'Authentication Required',
                          message: 'Please sign in to update scheduling policy in Supabase.',
                          variant: 'error'
                        });
                        return;
                      }
                      setUpdatingPolicy('whole_university');
                      try {
                        await updateUniversitySettingsBackend(authUser, targetInstId, {
                          timetableManagementPolicy: 'whole_university'
                        });
                        institutionalStore.setTimetableManagementPolicy('whole_university');
                        showToast('Activated Whole-University Timetable Policy in Supabase.');
                      } catch (err: any) {
                        showAppPopup({
                          title: 'Policy Update Failed',
                          message: err?.message || 'Unable to update policy in Supabase.',
                          variant: 'error'
                        });
                      } finally {
                        setUpdatingPolicy(null);
                      }
                    }}
                    className={`w-full p-4 rounded-2xl border text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                      currentPolicy === 'whole_university'
                        ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                        : 'bg-[#fcf7f1] text-[#062b42] border-[#062b42]/14 hover:bg-[#f9f0e5]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">
                        {updatingPolicy === 'whole_university'
                          ? 'Updating Policy...'
                          : 'Whole-University Integrated'}
                      </span>
                      {currentPolicy === 'whole_university' && updatingPolicy !== 'whole_university' && (
                        <Check className="w-4 h-4 text-[#c9fcff]" />
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={updatingPolicy !== null}
                    onClick={async () => {
                      if (updatingPolicy !== null) return;
                      const authUser = resolveAuthUser();
                      const targetInstId =
                        store.institutionProfile?.id ||
                        authUser?.institutionId ||
                        institutionalStore.getCurrentInstitutionId();
                      if (!authUser?.token) {
                        showAppPopup({
                          title: 'Authentication Required',
                          message: 'Please sign in to update scheduling policy in Supabase.',
                          variant: 'error'
                        });
                        return;
                      }
                      setUpdatingPolicy('department_wise');
                      try {
                        await updateUniversitySettingsBackend(authUser, targetInstId, {
                          timetableManagementPolicy: 'department_wise'
                        });
                        institutionalStore.setTimetableManagementPolicy('department_wise');
                        showToast('Activated Department-Wise Timetable Policy in Supabase.');
                      } catch (err: any) {
                        showAppPopup({
                          title: 'Policy Update Failed',
                          message: err?.message || 'Unable to update policy in Supabase.',
                          variant: 'error'
                        });
                      } finally {
                        setUpdatingPolicy(null);
                      }
                    }}
                    className={`w-full p-4 rounded-2xl border text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                      currentPolicy === 'department_wise'
                        ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                        : 'bg-[#fcf7f1] text-[#062b42] border-[#062b42]/14 hover:bg-[#f9f0e5]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">
                        {updatingPolicy === 'department_wise'
                          ? 'Updating Policy...'
                          : 'Department-Wise Isolation'}
                      </span>
                      {currentPolicy === 'department_wise' && updatingPolicy !== 'department_wise' && (
                        <Check className="w-4 h-4 text-[#c9fcff]" />
                      )}
                    </div>
                  </button>
                </div>

                <div className="pt-4 border-t border-[#062b42]/10 flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#062b42]/70 font-mono-tabular">
                    {store.departments.length} Depts · {store.programs.length} Programs · {store.studentGroups.length} Sections
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('generate')}
                    className="text-xs font-semibold text-[#ff4a22] hover:underline cursor-pointer shrink-0"
                  >
                    Open Generator →
                  </button>
                </div>
              </div>
            </Card>
          </div>

          {/* RIGHT 5 COLUMNS: SETUP WIZARD & CSV IMPORT */}
          <div className="lg:col-span-5">
            <Card title="Institutional Setup & Data" padding="none">
              <div className="divide-y divide-[#062b42]/10">
                <div className="p-6 flex items-center justify-between gap-3">
                  <div className="text-xs font-semibold text-[#062b42]">
                    University Setup Wizard
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowOnboardingModal(true)}
                    leftIcon={<Sliders className="w-3.5 h-3.5" />}
                  >
                    Configure
                  </Button>
                </div>

                <div className="p-6 flex items-center justify-between gap-3">
                  <div className="text-xs font-semibold text-[#062b42]">
                    Bulk CSV Data Import
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowImportWizard(true)}
                    leftIcon={<Upload className="w-3.5 h-3.5" />}
                  >
                    Import Data
                  </Button>
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'rules' && (
        <Card
          title="Institutional Feasibility & Optimization Rules"
          subtitle="Hard constraints act as strict invariants; soft constraints guide evolutionary optimization weights."
          footer={
            <div className="flex justify-end">
              <Button
                variant="primary"
                size="sm"
                onClick={() => onNavigate('generate')}
                leftIcon={<Sparkles className="w-3.5 h-3.5" />}
              >
                Open Generator
              </Button>
            </div>
          }
        >
          <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                    <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                      Constraint Rule &amp; Description
                    </th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] w-28">
                      Type
                    </th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] w-56">
                      Optimization Weight
                    </th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right w-24">
                      Enabled
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#062b42]/8">
                  {store.constraints.map(rule => (
                    <tr key={rule.id} className="hover:bg-[#fcf7f1] transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#062b42]">{rule.name}</div>
                        <div className="text-[11px] text-[#062b42]/60 mt-0.5">
                          {rule.description}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <Badge
                          tone={rule.kind === 'hard' ? 'navy' : 'violet'}
                          className="uppercase font-mono-tabular"
                        >
                          {rule.kind}
                        </Badge>
                      </td>
                      <td className="py-3 px-4">
                        {rule.kind === 'soft' ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="range"
                              min="0"
                              max="100"
                              disabled={!isAdmin}
                              value={rule.weight}
                              onChange={e =>
                                handleRuleWeightChange(rule.id, Number(e.target.value))
                              }
                              className="w-28 accent-[#ff4a22] disabled:opacity-50"
                            />
                            <span className="font-mono-tabular font-semibold text-[#062b42]">
                              {rule.weight}%
                            </span>
                          </div>
                        ) : (
                          <span className="text-[#062b42]/60 font-mono-tabular">
                            Strict Invariant (100%)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex justify-end">
                          <Switch
                            checked={rule.enabled}
                            disabled={!isAdmin}
                            onChange={nextChecked => void handleRuleToggle(rule.id, nextChecked)}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Card>
      )}

      {showImportWizard && (
        <DataImportWizard
          onClose={() => setShowImportWizard(false)}
          onSuccess={summary => {
            setShowImportWizard(false);
            showToast(summary);
          }}
        />
      )}

      {showOnboardingModal && (
        <UniversityOnboardingModal
          existingInstitutionId={institutionalStore.getCurrentInstitutionId()}
          onClose={() => setShowOnboardingModal(false)}
          onCompleted={() => {
            setShowOnboardingModal(false);
            showToast('Saved custom academic calendar, operating hours, course durations, and break structures.');
          }}
        />
      )}
    </div>
  );
};
