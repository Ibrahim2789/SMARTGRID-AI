import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FlaskConical,
  GraduationCap,
  History,
  RotateCcw,
  Sliders,
  Users,
  Vote,
  MoreHorizontal
} from 'lucide-react';
import { RouteType } from './SmartGridNav';
import { useInstitutionalData, useWorkspaceLoadState } from '../data/store';
import { DayOfWeek, computeAcademicScheduleConfig } from '../types/institutional';
import { buildMatrixSchedule } from '../data/solverAdapter';
import { exportTimetableToGoogleSheetsWorkbook } from '../utils/googleSheetsExport';
import {
  AuthenticatedVotingUser,
  BackendNotificationDTO,
  BackendReschedulingProposalDTO,
  BatchDTO,
  DisruptionRecordDTO,
  PollDTO,
  ReschedulingProposalDetailDTO,
  StudentPreferenceHistoryItemDTO,
  fetchNotificationsBackend,
  fetchReschedulingDisruptionsBackend,
  fetchReschedulingProposalDetailBackend,
  fetchReschedulingProposalsBackend,
  fetchStudentPreferencesBackend,
  fetchVotingOverview,
  markNotificationReadBackend,
  saveStudentPreferenceBackend
} from '../services/votingApi';
import {
  isElectiveSection,
  isElectiveSectionEnrolledForUser,
  resolveUserCohort
} from '../utils/userTimetableScope';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton, SkeletonBlock } from './loading';
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  EmptyState,
  FormField,
  IconButton,
  InfoPanel,
  Input,
  MetricCard,
  PageHeader,
  SegmentedTabs,
  Select,
  StatusCard,
  SummaryCard,
  Switch,
  Textarea
} from './ui';
import { PersonalSchedulePanel } from './role-workspaces/PersonalSchedulePanel';
import { RoleNotificationsCard } from './role-workspaces/RoleNotificationsCard';
import {
  extractScopedScheduleUpdates,
  findNextUpcomingSession,
  formatChangeTypeBadge,
  getTodayDayOfWeek,
  normalizeRoleSections
} from './role-workspaces/roleScheduleHelpers';

interface StudentDashboardPageProps {
  currentUser: AuthenticatedVotingUser;
  subView?: 'dashboard' | 'preferences';
  onNavigate: (route: RouteType) => void;
  onUserSynced?: (user: AuthenticatedVotingUser) => void;
}

type TriStateBool = '' | 'true' | 'false';
type StudentOverviewTab = 'schedule' | 'courses' | 'notifications';

interface StudentPersonalPreferences {
  defaultTimetableView: 'cohort' | 'compact';
  showInstructorNames: boolean;
  showRoomCodes: boolean;
  highlightLabSessions: boolean;
  votingDeadlineAlerts: boolean;
  preferredTimeWindow: '' | 'morning' | 'midday' | 'afternoon' | 'balanced';
  avoidEarly8am: TriStateBool;
  avoidLateAfter4pm: TriStateBool;
  preferCompactSchedule: TriStateBool;
  breakSchedulePreference: '' | 'compact' | 'balanced';
  maxAcceptableGapMinutes: string;
  maxDailyLectures: string;
  preferredLabWindow: '' | 'morning' | 'afternoon' | 'continuous_block';
  preferredDays: DayOfWeek[];
  preferredFreeDay: '' | DayOfWeek;
  generalSuggestion: string;
}

const DEFAULT_STUDENT_PREFS: StudentPersonalPreferences = {
  defaultTimetableView: 'cohort',
  showInstructorNames: true,
  showRoomCodes: true,
  highlightLabSessions: true,
  votingDeadlineAlerts: true,
  preferredTimeWindow: '',
  avoidEarly8am: '',
  avoidLateAfter4pm: '',
  preferCompactSchedule: '',
  breakSchedulePreference: '',
  maxAcceptableGapMinutes: '',
  maxDailyLectures: '',
  preferredLabWindow: '',
  preferredDays: [],
  preferredFreeDay: '',
  generalSuggestion: ''
};

function boolToTriState(val: boolean | null | undefined): TriStateBool {
  if (val === true) return 'true';
  if (val === false) return 'false';
  return '';
}

function triStateToBoolOrNull(val: TriStateBool): boolean | null {
  if (val === 'true') return true;
  if (val === 'false') return false;
  return null;
}

export const StudentDashboardPage: React.FC<StudentDashboardPageProps> = ({
  currentUser,
  subView = 'dashboard',
  onNavigate,
  onUserSynced
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const activeTiming = useMemo(() => computeAcademicScheduleConfig(store.timeStructure), [store.timeStructure]);
  const workingDays = useMemo<DayOfWeek[]>(
    () => (activeTiming.workingDays.length > 0 ? activeTiming.workingDays : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
    [activeTiming.workingDays]
  );
  const activeTerm = store.terms.find(t => t.status === 'active') || store.terms[0];
  const latestScenario = store.scenarios[0];

  const [selectedTermId, setSelectedTermId] = useState<string>(activeTerm?.id || '');
  const [polls, setPolls] = useState<PollDTO[]>([]);
  const [batches, setBatches] = useState<BatchDTO[]>([]);
  const [syncedUser, setSyncedUser] = useState<AuthenticatedVotingUser>(currentUser);
  const [loadingPolls, setLoadingPolls] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [isSavingPrefs, setIsSavingPrefs] = useState(false);
  const [hasSavedTermPrefs, setHasSavedTermPrefs] = useState(false);
  const [prefHistory, setPrefHistory] = useState<StudentPreferenceHistoryItemDTO[]>([]);
  const [prefs, setPrefs] = useState<StudentPersonalPreferences>(DEFAULT_STUDENT_PREFS);

  // Dashboard interactive view & notifications
  const [activeOverviewTab, setActiveOverviewTab] = useState<StudentOverviewTab>('schedule');
  const [notifications, setNotifications] = useState<BackendNotificationDTO[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [markingNotifId, setMarkingNotifId] = useState<string | null>(null);
  const [disruptions, setDisruptions] = useState<DisruptionRecordDTO[]>([]);
  const [proposals, setProposals] = useState<BackendReschedulingProposalDTO[]>([]);
  const [proposalDetails, setProposalDetails] = useState<Record<string, ReschedulingProposalDetailDTO>>({});

  useEffect(() => {
    if (!selectedTermId && activeTerm?.id) {
      setSelectedTermId(activeTerm.id);
    }
  }, [activeTerm?.id, selectedTermId]);

  const hasLoadedOnceRef = React.useRef(false);
  const currentUserRef = React.useRef(currentUser);
  currentUserRef.current = currentUser;
  const onUserSyncedRef = React.useRef(onUserSynced);
  onUserSyncedRef.current = onUserSynced;

  const hydratePrefsFromBackend = useCallback(
    (prefRows: Awaited<ReturnType<typeof fetchStudentPreferencesBackend>>) => {
      const myPref = prefRows.find(p => p.user_id === currentUserRef.current.id) || prefRows[0];
      if (!myPref) {
        setHasSavedTermPrefs(false);
        setPrefHistory([]);
        setPrefs(DEFAULT_STUDENT_PREFS);
        return;
      }
      const ui = (myPref.uiPreferences || {}) as Record<string, unknown>;
      const hasPrefs = Boolean(myPref.hasPreferences);
      setHasSavedTermPrefs(hasPrefs);
      setPrefHistory(Array.isArray(myPref.preferenceHistory) ? myPref.preferenceHistory : []);
      setPrefs({
        defaultTimetableView: ui.defaultTimetableView === 'compact' ? 'compact' : 'cohort',
        showInstructorNames: ui.showInstructorNames !== false,
        showRoomCodes: ui.showRoomCodes !== false,
        highlightLabSessions: ui.highlightLabSessions !== false,
        votingDeadlineAlerts: ui.votingDeadlineAlerts !== false,
        preferredTimeWindow: hasPrefs && myPref.preferred_time_window ? myPref.preferred_time_window : '',
        avoidEarly8am: hasPrefs ? boolToTriState(myPref.avoid_early_8am) : '',
        avoidLateAfter4pm: hasPrefs ? boolToTriState(myPref.avoid_late_after_4pm) : '',
        preferCompactSchedule: hasPrefs ? boolToTriState(myPref.prefer_compact_schedule) : '',
        breakSchedulePreference:
          hasPrefs && (myPref.break_schedule_preference === 'compact' || myPref.break_schedule_preference === 'balanced')
            ? myPref.break_schedule_preference
            : '',
        maxAcceptableGapMinutes:
          hasPrefs && myPref.max_acceptable_gap_minutes !== null && myPref.max_acceptable_gap_minutes !== undefined
            ? String(myPref.max_acceptable_gap_minutes)
            : '',
        maxDailyLectures:
          hasPrefs && myPref.max_daily_lectures !== null && myPref.max_daily_lectures !== undefined
            ? String(myPref.max_daily_lectures)
            : '',
        preferredLabWindow:
          hasPrefs && myPref.preferred_lab_window ? myPref.preferred_lab_window : '',
        preferredDays:
          hasPrefs && Array.isArray(myPref.preferred_days)
            ? (myPref.preferred_days as DayOfWeek[])
            : [],
        preferredFreeDay:
          hasPrefs && myPref.preferred_free_day ? (myPref.preferred_free_day as DayOfWeek) : '',
        generalSuggestion: hasPrefs ? String(myPref.generalSuggestion || '') : ''
      });
    },
    []
  );

  const loadUpdates = useCallback(async () => {
    const u = currentUserRef.current;
    if (!u?.token) return;
    setLoadingUpdates(true);
    try {
      const [notifRes, disRes, propRes] = await Promise.all([
        fetchNotificationsBackend(u).catch(() => []),
        fetchReschedulingDisruptionsBackend(u, { universityId: u.institutionId }).catch(() => []),
        fetchReschedulingProposalsBackend(u, u.institutionId).catch(() => [])
      ]);
      setNotifications(notifRes);
      setDisruptions(disRes);
      setProposals(propRes);

      const approved = propRes
        .filter(p => p.status === 'approved' || p.status === 'published')
        .slice(0, 4);
      if (approved.length > 0) {
        const details = await Promise.all(
          approved.map(p => fetchReschedulingProposalDetailBackend(u, p.id).catch(() => null))
        );
        const map: Record<string, ReschedulingProposalDetailDTO> = {};
        details.forEach(d => {
          if (d?.id) map[d.id] = d;
        });
        setProposalDetails(map);
      }
    } finally {
      setLoadingUpdates(false);
    }
  }, []);

  const loadStudentOverview = useCallback(async (showSkeleton = false) => {
    if (showSkeleton || !hasLoadedOnceRef.current) {
      setLoadingPolls(true);
    }
    try {
      const [data, prefRows] = await Promise.all([
        fetchVotingOverview(currentUserRef.current),
        fetchStudentPreferencesBackend(currentUserRef.current, selectedTermId || undefined).catch(() => [])
      ]);
      hasLoadedOnceRef.current = true;
      setPolls(data.polls);
      setBatches(data.batches);
      if (data.user) {
        setSyncedUser(data.user);
        onUserSyncedRef.current?.(data.user);
      }
      hydratePrefsFromBackend(prefRows);
    } catch {
      // Keep existing state
    } finally {
      setLoadingPolls(false);
    }
    void loadUpdates();
  }, [currentUser.id, currentUser.email, selectedTermId, hydratePrefsFromBackend, loadUpdates]);

  useEffect(() => {
    loadStudentOverview(!hasLoadedOnceRef.current);
  }, [loadStudentOverview]);

  const studentBatch =
    batches.find(
      b =>
        (syncedUser.academicBatchId &&
          (b.id === syncedUser.academicBatchId ||
            b.academicBatchId === syncedUser.academicBatchId)) ||
        (syncedUser.batchId &&
          (b.id === syncedUser.batchId || b.sectionIds?.includes(syncedUser.batchId)))
    ) || null;
  const matchedCohort = resolveUserCohort(syncedUser, store.studentGroups);

  const myEnrolledElectiveGroups = useMemo(
    () =>
      (store.electiveGroups || []).filter(
        eg =>
          eg.isActive !== false &&
          isElectiveSectionEnrolledForUser(
            { electiveGroupId: eg.id, enrolledStudentIds: eg.enrolledStudentIds },
            syncedUser.id,
            store.electiveGroups
          )
      ),
    [store.electiveGroups, syncedUser.id]
  );

  const cohortAllSections = useMemo(
    () =>
      store.sections.filter(s => {
        if (
          matchedCohort &&
          (s.studentGroupId === matchedCohort.id || Boolean(s.sharedGroupIds?.includes(matchedCohort.id)))
        ) {
          return true;
        }
        return (
          isElectiveSection(s) &&
          isElectiveSectionEnrolledForUser(s, syncedUser.id, store.electiveGroups)
        );
      }),
    [matchedCohort, store.sections, store.electiveGroups, syncedUser.id]
  );

  const scopedCourseCodes = useMemo(() => {
    const codes = new Set<string>();
    cohortAllSections.forEach(s => {
      const c = store.courses.find(course => course.id === s.courseId);
      if (c?.code) codes.add(c.code.toUpperCase());
    });
    return codes;
  }, [cohortAllSections, store.courses]);

  const scopedBatchCodes = useMemo(() => {
    const codes = new Set<string>();
    if (syncedUser.batchCode) codes.add(syncedUser.batchCode.toUpperCase());
    if (matchedCohort?.code) codes.add(matchedCohort.code.toUpperCase());
    return codes;
  }, [syncedUser.batchCode, matchedCohort?.code]);

  const { changeBySectionId, updates: scheduleUpdates } = useMemo(
    () =>
      extractScopedScheduleUpdates({
        proposals,
        proposalDetails,
        disruptions,
        scopedSections: cohortAllSections,
        scopedCourseCodes,
        scopedBatchCodes
      }),
    [proposals, proposalDetails, disruptions, cohortAllSections, scopedCourseCodes, scopedBatchCodes]
  );

  const normalizedSessions = useMemo(
    () =>
      normalizeRoleSections({
        sections: cohortAllSections,
        store,
        computedTiming: activeTiming,
        changeBySectionId
      }),
    [cohortAllSections, store, activeTiming, changeBySectionId]
  );

  const scheduledSessions = useMemo(
    () => normalizedSessions.filter(s => !s.isUnscheduled),
    [normalizedSessions]
  );

  const cohortLecturesCount = scheduledSessions.filter(s => !s.isLab && !s.isExtendedLecture).length;
  const cohortExtLecturesCount = scheduledSessions.filter(s => s.isExtendedLecture).length;
  const cohortLabsCount = scheduledSessions.filter(s => s.isLab).length;
  const todayDay = getTodayDayOfWeek();
  const focusDay = workingDays.includes(todayDay) ? todayDay : workingDays[0];
  const todaySessions = scheduledSessions.filter(s => s.day === focusDay);
  const nextUpcoming = useMemo(() => findNextUpcomingSession(normalizedSessions), [normalizedSessions]);

  const enrolledCourseSummaries = useMemo(() => {
    const byCourse = new Map<
      string,
      {
        courseId: string;
        code: string;
        title: string;
        instructorName: string;
        labEngineerName?: string;
        isElectiveGroup?: boolean;
        electiveGroupName?: string;
        lectureCount: number;
        extLectureCount: number;
        labCount: number;
        rooms: string[];
      }
    >();
    normalizedSessions.forEach(item => {
      const id = item.isElectiveGroup && item.electiveGroupId
        ? `${item.section.courseId}::eg::${item.electiveGroupId}`
        : item.section.courseId;
      const existing = byCourse.get(id) || {
        courseId: id,
        code: item.course?.code || item.section.courseId,
        title: item.course?.title || 'Academic Course',
        instructorName: item.instructor?.name || 'Instructor TBA',
        labEngineerName: item.labEngineer?.name,
        isElectiveGroup: item.isElectiveGroup,
        electiveGroupName: item.electiveGroupName,
        lectureCount: 0,
        extLectureCount: 0,
        labCount: 0,
        rooms: []
      };
      if (item.isExtendedLecture) existing.extLectureCount += 1;
      else if (item.isLab) existing.labCount += 1;
      else existing.lectureCount += 1;
      if (item.isLab && item.labEngineer?.name && !existing.labEngineerName) {
        existing.labEngineerName = item.labEngineer.name;
      }
      if (item.room?.code && !existing.rooms.includes(item.room.code)) {
        existing.rooms.push(item.room.code);
      }
      byCourse.set(id, existing);
    });
    return Array.from(byCourse.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [normalizedSessions]);

  const activePolls = polls.filter(p => p.isActiveVotingWindow);
  const pendingMyVotePolls = activePolls.filter(p => !p.hasVoted);
  const unreadNotifsCount = notifications.filter(n => !n.is_read).length;

  const labHoursLabel = (activeTiming.labDurationMinutes / 60).toFixed(
    activeTiming.labDurationMinutes % 60 === 0 ? 0 : 1
  );

  const handleExportMyTimetable = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const { scheduleData } = buildMatrixSchedule(store);
      await exportTimetableToGoogleSheetsWorkbook({
        store,
        scheduleData,
        filterClass: c => {
          if (
            matchedCohort &&
            (c.studentGroupId === matchedCohort.id || Boolean(c.sharedGroupIds?.includes(matchedCohort.id)))
          ) {
            return true;
          }
          return (
            isElectiveSection(c) &&
            isElectiveSectionEnrolledForUser(c, syncedUser.id, store.electiveGroups)
          );
        },
        scope: 'filtered',
        scopeLabel: matchedCohort?.name || syncedUser.batchCode || 'Student_Schedule',
        studentOrUserName: syncedUser.name
      });
    } finally {
      setIsExporting(false);
    }
  };

  const togglePreferredDay = (day: DayOfWeek) => {
    setPrefs(prev => {
      const exists = prev.preferredDays.includes(day);
      return {
        ...prev,
        preferredDays: exists
          ? prev.preferredDays.filter(d => d !== day)
          : [...prev.preferredDays, day]
      };
    });
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingPrefs) return;
    if (!syncedUser?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in to persist your preferences.',
        variant: 'error'
      });
      return;
    }

    const parsedGap = prefs.maxAcceptableGapMinutes.trim() === '' ? null : Number(prefs.maxAcceptableGapMinutes);
    if (parsedGap !== null && (!Number.isFinite(parsedGap) || parsedGap < 0 || parsedGap > 300)) {
      showAppPopup({
        title: 'Invalid Gap Limit',
        message: 'Max acceptable gap minutes must be between 0 and 300.',
        variant: 'error'
      });
      return;
    }

    const parsedDaily = prefs.maxDailyLectures.trim() === '' ? null : Number(prefs.maxDailyLectures);
    if (parsedDaily !== null && (!Number.isFinite(parsedDaily) || parsedDaily < 1 || parsedDaily > 12)) {
      showAppPopup({
        title: 'Invalid Daily Lecture Limit',
        message: 'Max daily lectures must be between 1 and 12.',
        variant: 'error'
      });
      return;
    }

    setIsSavingPrefs(true);
    try {
      const res = await saveStudentPreferenceBackend(syncedUser, {
        termId: selectedTermId || undefined,
        sectionCode: syncedUser.section || undefined,
        preferredTimeWindow: prefs.preferredTimeWindow || null,
        avoidEarly8am: triStateToBoolOrNull(prefs.avoidEarly8am),
        avoidLateAfter4pm: triStateToBoolOrNull(prefs.avoidLateAfter4pm),
        preferCompactSchedule: triStateToBoolOrNull(prefs.preferCompactSchedule),
        breakSchedulePreference: prefs.breakSchedulePreference || null,
        maxAcceptableGapMinutes: parsedGap,
        maxDailyLectures: parsedDaily,
        preferredLabWindow: prefs.preferredLabWindow || null,
        preferredDays: prefs.preferredDays.length > 0 ? prefs.preferredDays : null,
        preferredFreeDay: prefs.preferredFreeDay || null,
        generalSuggestion: prefs.generalSuggestion.trim(),
        uiPreferences: {
          defaultTimetableView: prefs.defaultTimetableView,
          showInstructorNames: prefs.showInstructorNames,
          showRoomCodes: prefs.showRoomCodes,
          highlightLabSessions: prefs.highlightLabSessions,
          votingDeadlineAlerts: prefs.votingDeadlineAlerts
        }
      });
      const savedPref = res.preference as Awaited<ReturnType<typeof fetchStudentPreferencesBackend>>[0] | undefined;
      if (savedPref) {
        hydratePrefsFromBackend([savedPref]);
      }
      showAppPopup({
        title: 'Preferences Saved',
        message: 'Your term-scoped schedule preferences have been saved.',
        variant: 'success'
      });
    } catch (err) {
      showAppPopup({
        title: 'Save Failed',
        message: err instanceof Error ? err.message : 'Unable to save student preferences.',
        variant: 'error'
      });
    } finally {
      setIsSavingPrefs(false);
    }
  };

  const handleResetPreferences = async () => {
    if (isSavingPrefs || !syncedUser?.token) return;
    setIsSavingPrefs(true);
    try {
      const res = await saveStudentPreferenceBackend(syncedUser, {
        termId: selectedTermId || undefined,
        clearPreferences: true,
        uiPreferences: {
          defaultTimetableView: prefs.defaultTimetableView,
          showInstructorNames: prefs.showInstructorNames,
          showRoomCodes: prefs.showRoomCodes,
          highlightLabSessions: prefs.highlightLabSessions,
          votingDeadlineAlerts: prefs.votingDeadlineAlerts
        }
      });
      const savedPref = res.preference as Awaited<ReturnType<typeof fetchStudentPreferencesBackend>>[0] | undefined;
      if (savedPref) {
        hydratePrefsFromBackend([savedPref]);
      } else {
        setHasSavedTermPrefs(false);
        setPrefs(prev => ({
          ...DEFAULT_STUDENT_PREFS,
          defaultTimetableView: prev.defaultTimetableView,
          showInstructorNames: prev.showInstructorNames,
          showRoomCodes: prev.showRoomCodes,
          highlightLabSessions: prev.highlightLabSessions,
          votingDeadlineAlerts: prev.votingDeadlineAlerts
        }));
      }
      showAppPopup({
        title: 'Preferences Cleared',
        message: 'Scheduling preferences reset to neutral for this term.',
        variant: 'success'
      });
    } catch (err) {
      showAppPopup({
        title: 'Reset Failed',
        message: err instanceof Error ? err.message : 'Unable to clear preferences.',
        variant: 'error'
      });
    } finally {
      setIsSavingPrefs(false);
    }
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    if (!syncedUser?.token || markingNotifId) return;
    setMarkingNotifId(notificationId);
    try {
      await markNotificationReadBackend(syncedUser, notificationId);
      setNotifications(prev =>
        prev.map(n => (n.id === notificationId ? { ...n, is_read: true } : n))
      );
    } catch {
      // ignore transient error
    } finally {
      setMarkingNotifId(null);
    }
  };

  // =========================================================
  // SUB-VIEW: STUDENT PREFERENCES & FEEDBACK
  // =========================================================
  if (subView === 'preferences') {
    return (
      <div className="space-y-6 pb-12">
        <PageHeader
          title="Schedule & Feedback Preferences"
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('student-dashboard')}
            >
              Back to Dashboard
            </Button>
          }
        />

        <div className="max-w-4xl space-y-6">
          <StatusCard
            status={hasSavedTermPrefs ? 'success' : 'neutral'}
            title={
              hasSavedTermPrefs
                ? 'Active Term Preferences Saved'
                : 'Neutral (No Optimizer Bias Active)'
            }
            description={
              hasSavedTermPrefs
                ? 'Your scheduling preferences for this term are stored safely. You can update or reset them to neutral at any time.'
                : 'All scheduling preferences default to neutral until you customize your window or submit feedback below.'
            }
          />

          <form onSubmit={handleSavePreferences} className="space-y-6">
            <Card
              title="Academic Term & Scheduling Preferences"
              subtitle="Advisory and soft-constraint inputs scoped to the selected academic term."
              action={
                store.terms.length > 0 && (
                  <div className="w-full sm:w-64 min-w-0 sm:shrink-0">
                    <Select
                      size="sm"
                      aria-label="Academic term scope"
                      value={selectedTermId}
                      onChange={e => setSelectedTermId(e.target.value)}
                    >
                      {store.terms.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.code}){t.status === 'active' ? ' · Active' : ''}
                        </option>
                      ))}
                    </Select>
                  </div>
                )
              }
            >
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <FormField label="Preferred Lecture Window" htmlFor="stu-pref-window">
                    <div className="w-full min-w-0">
                      <Select
                        id="stu-pref-window"
                        value={prefs.preferredTimeWindow}
                        onChange={e =>
                          setPrefs(prev => ({
                            ...prev,
                            preferredTimeWindow: e.target.value as StudentPersonalPreferences['preferredTimeWindow']
                          }))
                        }
                      >
                        <option value="">No Preference (Neutral)</option>
                        <option value="morning">Morning (09:00 AM – 12:00 PM)</option>
                        <option value="midday">Midday (11:00 AM – 02:00 PM)</option>
                        <option value="afternoon">Afternoon (02:00 PM – 05:00 PM)</option>
                        <option value="balanced">Balanced Across Day</option>
                      </Select>
                    </div>
                  </FormField>

                  <FormField label="Early 8:00 AM Classes" htmlFor="stu-early-8">
                    <div className="w-full min-w-0">
                      <Select
                        id="stu-early-8"
                        value={prefs.avoidEarly8am}
                        onChange={e =>
                          setPrefs(prev => ({ ...prev, avoidEarly8am: e.target.value as TriStateBool }))
                        }
                      >
                        <option value="">Neutral (No Preference)</option>
                        <option value="true">Avoid Early 8:00 AM Starts</option>
                        <option value="false">Okay with 8:00 AM Starts</option>
                      </Select>
                    </div>
                  </FormField>

                  <FormField label="Late After 4:00 PM Classes" htmlFor="stu-late-4">
                    <div className="w-full min-w-0">
                      <Select
                        id="stu-late-4"
                        value={prefs.avoidLateAfter4pm}
                        onChange={e =>
                          setPrefs(prev => ({ ...prev, avoidLateAfter4pm: e.target.value as TriStateBool }))
                        }
                      >
                        <option value="">Neutral (No Preference)</option>
                        <option value="true">Avoid Late Classes After 4:00 PM</option>
                        <option value="false">Okay with Late Classes</option>
                      </Select>
                    </div>
                  </FormField>

                  <FormField label="Daily Density & Breaks" htmlFor="stu-breaks">
                    <div className="w-full min-w-0">
                      <Select
                        id="stu-breaks"
                        value={prefs.breakSchedulePreference}
                        onChange={e =>
                          setPrefs(prev => ({
                            ...prev,
                            breakSchedulePreference: e.target.value as StudentPersonalPreferences['breakSchedulePreference'],
                            preferCompactSchedule:
                              e.target.value === 'compact'
                                ? 'true'
                                : e.target.value === 'balanced'
                                ? 'false'
                                : ''
                          }))
                        }
                      >
                        <option value="">Neutral (No Preference)</option>
                        <option value="compact">Compact Blocks (Minimal Gaps)</option>
                        <option value="balanced">Balanced (Recovery Breaks)</option>
                      </Select>
                    </div>
                  </FormField>

                  <FormField label="Preferred Lab Window" htmlFor="stu-lab-win">
                    <div className="w-full min-w-0">
                      <Select
                        id="stu-lab-win"
                        value={prefs.preferredLabWindow}
                        onChange={e =>
                          setPrefs(prev => ({
                            ...prev,
                            preferredLabWindow: e.target.value as StudentPersonalPreferences['preferredLabWindow']
                          }))
                        }
                      >
                        <option value="">Neutral (No Preference)</option>
                        <option value="morning">Morning Lab Window</option>
                        <option value="afternoon">Afternoon Lab Window</option>
                        <option value="continuous_block">Continuous {labHoursLabel}-Hour Lab Block</option>
                      </Select>
                    </div>
                  </FormField>

                  <FormField label="Preferred Free / Light Day" htmlFor="stu-free-day">
                    <div className="w-full min-w-0">
                      <Select
                        id="stu-free-day"
                        value={prefs.preferredFreeDay}
                        onChange={e =>
                          setPrefs(prev => ({
                            ...prev,
                            preferredFreeDay: e.target.value as '' | DayOfWeek
                          }))
                        }
                      >
                        <option value="">None (Neutral)</option>
                        {workingDays.map(d => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </FormField>

                  <FormField label="Max Acceptable Gap (Minutes)" htmlFor="stu-max-gap">
                    <Input
                      id="stu-max-gap"
                      type="number"
                      min={0}
                      max={300}
                      step={15}
                      placeholder="Neutral (e.g. 60)"
                      value={prefs.maxAcceptableGapMinutes}
                      onChange={e =>
                        setPrefs(prev => ({ ...prev, maxAcceptableGapMinutes: e.target.value }))
                      }
                      className="font-mono-tabular"
                    />
                  </FormField>

                  <FormField label="Max Daily Lectures" htmlFor="stu-max-daily">
                    <Input
                      id="stu-max-daily"
                      type="number"
                      min={1}
                      max={12}
                      step={1}
                      placeholder="Neutral (e.g. 4)"
                      value={prefs.maxDailyLectures}
                      onChange={e =>
                        setPrefs(prev => ({ ...prev, maxDailyLectures: e.target.value }))
                      }
                      className="font-mono-tabular"
                    />
                  </FormField>
                </div>

                {/* Preferred Attending Days */}
                <div className="space-y-2 pt-2 border-t border-[#062b42]/10">
                  <label className="block text-[12px] font-semibold text-[#062b42]">
                    Preferred Attending Days (Optional)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {workingDays.map(day => {
                      const selected = prefs.preferredDays.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => togglePreferredDay(day)}
                          className={`px-3.5 py-1.5 rounded-xl text-[12.5px] font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                            selected
                              ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                              : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/16 hover:border-[#062b42]/38'
                          }`}
                        >
                          {selected && <CheckCircle2 className="w-3.5 h-3.5 text-[#c9fcff]" />}
                          <span>{day}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <FormField
                  label="General Academic Suggestion & Timetable Feedback"
                  htmlFor="stu-suggestion"
                  hint="Advisory only — does not override institutional room or faculty constraints."
                >
                  <Textarea
                    id="stu-suggestion"
                    rows={3}
                    maxLength={500}
                    placeholder="Share optional timetable notes or requests for Registrar & BR review..."
                    value={prefs.generalSuggestion}
                    onChange={e => setPrefs(prev => ({ ...prev, generalSuggestion: e.target.value }))}
                  />
                </FormField>
              </div>
            </Card>

            <Card
              title="Personal Timetable Display Settings"
              subtitle="Control visibility of instructors, room numbers, lab highlights, and ballot reminders."
              footer={
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isSavingPrefs}
                    onClick={handleResetPreferences}
                    leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                  >
                    Reset to Neutral
                  </Button>

                  <Button
                    type="submit"
                    variant="primary"
                    fillStyle="filled"
                    size="sm"
                    loading={isSavingPrefs}
                    loadingText="Saving..."
                    leftIcon={<Sliders className="w-4 h-4" />}
                  >
                    Save Preferences
                  </Button>
                </div>
              }
            >
              <div className="space-y-4">
                <FormField label="Default Timetable Layout" htmlFor="stu-layout-mode">
                  <div className="w-full sm:w-80 min-w-0">
                    <Select
                      id="stu-layout-mode"
                      value={prefs.defaultTimetableView}
                      onChange={e =>
                        setPrefs(prev => ({
                          ...prev,
                          defaultTimetableView: e.target.value as 'cohort' | 'compact'
                        }))
                      }
                    >
                      <option value="cohort">Landscape Weekly Cohort Grid</option>
                      <option value="compact">Compact Printable View</option>
                    </Select>
                  </div>
                </FormField>

                <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 bg-[#fcf7f1]">
                  {[
                    {
                      key: 'showInstructorNames' as const,
                      title: 'Display Course Instructor Names',
                      desc: 'Show assigned professor or lab engineer names inside schedule cards.'
                    },
                    {
                      key: 'showRoomCodes' as const,
                      title: 'Display Classroom & Lab Room Codes',
                      desc: 'Show hall and laboratory room assignments beside session windows.'
                    },
                    {
                      key: 'highlightLabSessions' as const,
                      title: `Highlight Continuous ${labHoursLabel}-Hour Labs`,
                      desc: 'Apply distinct violet lab accent cards for multi-hour laboratory sessions.'
                    },
                    {
                      key: 'votingDeadlineAlerts' as const,
                      title: 'Batch Poll & Deadline Reminders',
                      desc: 'Show active Batch Representative polls requiring your vote on the student hub.'
                    }
                  ].map(item => (
                    <div
                      key={item.key}
                      className="px-4 py-3.5 flex items-center justify-between gap-4"
                    >
                      <Switch
                        checked={prefs[item.key]}
                        onChange={val => setPrefs(prev => ({ ...prev, [item.key]: val }))}
                        label={item.title}
                        description={item.desc}
                        className="w-full"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          </form>

          {prefHistory.length > 0 && (
            <Card
              title="Preference Change History"
              subtitle="Recent saved snapshots for this academic term."
              action={<History className="w-4 h-4 text-[#062b42]/55" />}
            >
              <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl overflow-hidden bg-[#fcf7f1]">
                {prefHistory.slice(0, 6).map((h, i) => (
                  <div
                    key={`${h.savedAt}-${i}`}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                  >
                    <span className="font-medium text-[#062b42]">{h.summary}</span>
                    <span className="font-mono-tabular text-[11px] text-[#062b42]/60">
                      {new Date(h.savedAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    );
  }

  // =========================================================
  // MAIN STUDENT HUB DASHBOARD
  // =========================================================
  if (workspaceLoad.isLoading && loadingPolls && polls.length === 0 && store.sections.length === 0) {
    return (
      <div className="space-y-6 pb-12">
        <DashboardSkeleton showHero={true} metricCount={4} cardCount={2} />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title={`Welcome, ${syncedUser.name}`}
        subtitle={`${syncedUser.batchCode || 'Cohort'} · ${syncedUser.section || 'Section A'}`}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('student-voting')}
              leftIcon={<Vote className="w-3.5 h-3.5" />}
            >
              Polls ({activePolls.length})
            </Button>
            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={() => onNavigate('timetables')}
              leftIcon={<Calendar className="w-3.5 h-3.5" />}
            >
              My Timetable
            </Button>
            <DropdownMenu
              align="right"
              trigger={
                <IconButton
                  variant="outline"
                  size="sm"
                  aria-label="More student actions"
                  icon={<MoreHorizontal className="w-4 h-4" />}
                />
              }
              items={[
                {
                  id: 'export-xlsx',
                  label: isExporting ? 'Exporting...' : 'Export Timetable (.xlsx)',
                  icon: <Download className="w-3.5 h-3.5" />,
                  disabled: isExporting,
                  onSelect: handleExportMyTimetable
                }
              ]}
            />
          </>
        }
      />

      {/* Approachable Student Spotlight Hero */}
      <SummaryCard
        tone="navy"
        kicker={
          nextUpcoming
            ? nextUpcoming.statusText
            : `${matchedCohort?.code || syncedUser.batchCode || 'Student Schedule'} · ${
                activeTerm?.name || 'Academic Term'
              }`
        }
        title={
          nextUpcoming
            ? `Next Class: ${nextUpcoming.item.course?.code} — ${nextUpcoming.item.course?.title}`
            : `Your ${syncedUser.batchCode || 'Batch'} Learning Week`
        }
        description={
          nextUpcoming
            ? `${nextUpcoming.item.day} · ${nextUpcoming.item.startTime24}–${nextUpcoming.item.endTime24} · ${
                nextUpcoming.item.room
                  ? `${nextUpcoming.item.room.code} (${nextUpcoming.item.room.name})`
                  : 'Room TBA'
              } · ${
                nextUpcoming.item.isLab && nextUpcoming.item.labEngineer
                  ? `Lab Eng: ${nextUpcoming.item.labEngineer.name}`
                  : nextUpcoming.item.instructor?.name || 'Instructor TBA'
              }`
            : `Assigned cohort ${matchedCohort?.code || syncedUser.batchCode || ''} (${cohortLecturesCount} lectures${cohortExtLecturesCount > 0 ? `, ${cohortExtLecturesCount} extended lectures` : ''} and ${cohortLabsCount} lab blocks scheduled weekly).`
        }
        action={
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('student-preferences')}
              leftIcon={<Sliders className="w-4 h-4" />}
            >
              My Preferences
            </Button>
          </div>
        }
      >
        <div className="pt-4 border-t border-white/12 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#f9f0e5]/82">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Home Room:{' '}
              <strong className="font-mono-tabular text-[#c9fcff]">
                {matchedCohort?.homeRoom ||
                  store.rooms.find(r => r.id === (matchedCohort as { homeRoomId?: string } | undefined)?.homeRoomId)?.code ||
                  'Assigned per Session'}
              </strong>
            </span>
            {studentBatch && (
              <>
                <span className="text-white/30">·</span>
                <span>
                  Regular BR:{' '}
                  <strong className="text-[#f9f0e5]">
                    {studentBatch.maleRepresentative?.name.replace(/\s*\(.*\)$/, '') || 'Unassigned'}
                  </strong>
                </span>
                <span className="text-white/30">·</span>
                <span>
                  Female BR:{' '}
                  <strong className="text-[#f9f0e5]">
                    {studentBatch.femaleRepresentative?.name.replace(/\s*\(.*\)$/, '') || 'Unassigned'}
                  </strong>
                </span>
              </>
            )}
          </div>
          <Badge tone={latestScenario?.status === 'published' ? 'success' : 'warning'} dot>
            {latestScenario?.status === 'published' ? 'Published Timetable' : 'Draft Timetable'}
          </Badge>
        </div>
      </SummaryCard>

      {/* 4 Student-Focused Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label={`Today's Classes (${focusDay})`}
          value={todaySessions.length}
          sublabel={
            todaySessions.length > 0
              ? `First session at ${todaySessions[0].startTime24}`
              : 'Clear schedule today'
          }
          accentTone="orange"
          icon={<Clock className="w-5 h-5" />}
        />
        <MetricCard
          label="Weekly Sessions"
          value={cohortLecturesCount + cohortExtLecturesCount + cohortLabsCount}
          sublabel={`${cohortLecturesCount}L${cohortExtLecturesCount > 0 ? ` · ${cohortExtLecturesCount}Ext` : ''} · ${cohortLabsCount}Lab · ${enrolledCourseSummaries.length} course${enrolledCourseSummaries.length === 1 ? '' : 's'}`}
          accentTone="navy"
          icon={<GraduationCap className="w-5 h-5" />}
        />
        <MetricCard
          label="Pending Votes"
          value={pendingMyVotePolls.length}
          sublabel={`${activePolls.length} active batch poll${activePolls.length === 1 ? '' : 's'}`}
          accentTone="violet"
          icon={<Vote className="w-5 h-5" />}
        />
        <MetricCard
          label="Updates & Changes"
          value={unreadNotifsCount + scheduleUpdates.length}
          sublabel={`${unreadNotifsCount} unread notification${unreadNotifsCount === 1 ? '' : 's'}`}
          accentTone="cyan"
          icon={<Bell className="w-5 h-5" />}
        />
      </div>

      {/* Student Hub Section Tabs */}
      <SegmentedTabs<StudentOverviewTab>
        value={activeOverviewTab}
        onChange={setActiveOverviewTab}
        layoutId="student-hub-tabs"
        items={[
          { id: 'schedule', label: 'Today & My Schedule' },
          { id: 'courses', label: 'Enrolled Courses', badge: enrolledCourseSummaries.length },
          {
            id: 'notifications',
            label: 'Announcements & Updates',
            badge: unreadNotifsCount + scheduleUpdates.length || undefined
          }
        ]}
      />

      {/* TAB 1: TODAY & MY SCHEDULE */}
      {activeOverviewTab === 'schedule' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7">
            <PersonalSchedulePanel
              title="Personal Class Timetable"
              subtitle={`${matchedCohort?.code || syncedUser.batchCode || 'Student Cohort'} · ${
                syncedUser.section || 'Section A'
              }`}
              items={normalizedSessions}
              workingDays={workingDays}
              roleKind="student"
              isDraftTimetable={latestScenario?.status === 'draft'}
              onOpenFullMatrix={() => onNavigate('timetables')}
              fullMatrixLabel="Full Timetable Grid"
              showInstructorNames={prefs.showInstructorNames}
              showRoomCodes={prefs.showRoomCodes}
              highlightLabSessions={prefs.highlightLabSessions}
            />
          </div>

          <div className="lg:col-span-5 space-y-6">
            {/* Active Batch Polls Card */}
            <Card
              title="Active Batch Polls"
              subtitle={
                pendingMyVotePolls.length > 0
                  ? `${pendingMyVotePolls.length} poll${pendingMyVotePolls.length === 1 ? '' : 's'} waiting for your vote`
                  : 'All open questions from your Batch Representatives.'
              }
              action={
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => onNavigate('student-voting')}
                  rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                >
                  Voting Portal
                </Button>
              }
            >
              {loadingPolls ? (
                <div className="space-y-3">
                  {[1, 2].map(n => (
                    <div key={n} className="rounded-2xl border border-[#062b42]/10 p-3.5 space-y-2">
                      <SkeletonBlock className="h-3 w-28 rounded-md" />
                      <SkeletonBlock className="h-4 w-3/4 rounded-md" />
                    </div>
                  ))}
                </div>
              ) : activePolls.length === 0 ? (
                <EmptyState
                  icon={<Vote className="w-5 h-5" />}
                  title="No Open Polls Right Now"
                  description="When your Batch Representatives publish a question approved by the Registrar, it will appear here."
                />
              ) : (
                <div className="space-y-2.5">
                  {activePolls.slice(0, 3).map(poll => (
                    <div
                      key={poll.id}
                      className="rounded-[18px] border border-[#062b42]/12 bg-[#fcf7f1] p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#062b42]/65">
                          <span className="font-mono-tabular font-bold text-[#062b42]">
                            {poll.batchCode}
                          </span>
                          <span>·</span>
                          <span className="truncate">{poll.submittedByName}</span>
                        </div>
                        <div className="text-[13.5px] font-semibold text-[#062b42] line-clamp-2">
                          {poll.title}
                        </div>
                        {poll.endAt && (
                          <div className="text-[11px] font-mono-tabular text-[#062b42]/60">
                            Closes {new Date(poll.endAt).toLocaleDateString()}
                          </div>
                        )}
                      </div>

                      <div className="shrink-0">
                        {poll.hasVoted ? (
                          <Badge tone="success" dot>
                            Voted
                          </Badge>
                        ) : (
                          <Button
                            variant="primary"
                            size="xs"
                            onClick={() => onNavigate('student-voting')}
                          >
                            Cast Vote
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Recent Notifications Preview */}
            <RoleNotificationsCard
              title="Notifications & Schedule Alerts"
              subtitle="Class moves, cancellations, and batch reminders."
              notifications={notifications.slice(0, 3)}
              loading={loadingUpdates}
              markingId={markingNotifId}
              onMarkRead={handleMarkNotificationRead}
              onRefresh={loadUpdates}
            />

            {/* University Schedule Timings Reference */}
            <Card
              title="Term Timings & Policy"
              subtitle={`${activeTerm?.name || 'Current Term'} · ${activeTiming.workingDays.join('–')}`}
            >
              <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 bg-[#fcf7f1] text-[12px]">
                <div className="flex items-center justify-between px-3.5 py-2.5 gap-2">
                  <span className="text-[#062b42]/70">Operating Hours</span>
                  <span className="font-mono-tabular font-semibold text-[#062b42]">
                    {activeTiming.operatingHoursLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5 gap-2">
                  <span className="text-[#062b42]/70">Lecture Slot</span>
                  <span className="font-mono-tabular font-semibold text-[#062b42]">
                    {activeTiming.periodLengthMinutes}m
                    {activeTiming.shortBreakEnabled && activeTiming.shortBreakMinutes > 0
                      ? ` + ${activeTiming.shortBreakMinutes}m break`
                      : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5 gap-2">
                  <span className="text-[#062b42]/70">Midday Break</span>
                  <span className="font-mono-tabular font-semibold text-[#062b42]">
                    {activeTiming.middayBreak.enabled
                      ? activeTiming.middayBreak.timeRangeLabel
                      : 'Disabled'}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5 gap-2">
                  <span className="text-[#062b42]/70">Continuous Lab Block</span>
                  <span className="font-mono-tabular font-semibold text-[#062b42]">
                    {labHoursLabel}h ({activeTiming.labDurationMinutes}m)
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5 gap-2">
                  <span className="text-[#062b42]/70">Friday / Jummah</span>
                  <span className="font-mono-tabular font-semibold text-[#062b42] text-right">
                    {activeTiming.fridaySchedule.summaryText}
                  </span>
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: ENROLLED COURSES */}
      {activeOverviewTab === 'courses' && (
        <div className="space-y-6">
          {myEnrolledElectiveGroups.length > 0 && (
            <Card
              title="My Enrolled Electives"
              subtitle="Administrator-assigned elective groups included in your personal weekly timetable."
              action={<Badge tone="violet">{myEnrolledElectiveGroups.length} enrolled</Badge>}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {myEnrolledElectiveGroups.map(eg => (
                  <div
                    key={eg.id}
                    className="rounded-[18px] border border-[#5300ff]/22 bg-[#dddcff]/22 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono-tabular text-[12px] font-bold text-[#062b42]">
                        {eg.courseCode}
                      </span>
                      <Badge tone="violet">{eg.name}</Badge>
                    </div>
                    <div className="font-serif-editorial text-[17px] text-[#062b42] leading-snug">
                      {eg.courseTitle}
                    </div>
                    <div className="pt-2 border-t border-[#062b42]/10 space-y-1 text-[12px] text-[#062b42]/75">
                      <div className="flex items-center justify-between gap-2">
                        <span>Instructor</span>
                        <span className="font-semibold text-[#062b42]">
                          {eg.instructorName || 'Instructor TBA'}
                        </span>
                      </div>
                      {eg.requiresLab && (eg.labEngineerName || eg.assignedLabName) && (
                        <div className="flex items-center justify-between gap-2">
                          <span>Lab Support</span>
                          <span className="font-semibold text-[#062b42]">
                            {[eg.labEngineerName, eg.assignedLabName].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card
            title="Enrolled Courses & Teaching Staff"
            subtitle={`Courses assigned to ${matchedCohort?.code || syncedUser.batchCode || 'your cohort'} and your enrolled electives in ${activeTerm?.name || 'this term'}.`}
            action={<Badge tone="navy">{enrolledCourseSummaries.length} courses</Badge>}
          >
            {enrolledCourseSummaries.length === 0 ? (
              <EmptyState
                icon={<BookOpen className="w-5 h-5" />}
                title="No Enrolled Courses Scheduled Yet"
                description="Course assignments for your section will appear automatically once generated."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {enrolledCourseSummaries.map(course => (
                  <div
                    key={course.courseId}
                    className="rounded-[18px] border border-[#062b42]/12 bg-[#fcf7f1] p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono-tabular text-[12px] font-bold text-[#062b42]">
                        {course.code}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {course.isElectiveGroup && (
                          <Badge tone="violet">
                            Elective · {course.electiveGroupName || 'Group'}
                          </Badge>
                        )}
                        {course.lectureCount > 0 && (
                          <Badge tone="cyan">
                            {course.lectureCount} Lecture{course.lectureCount === 1 ? '' : 's'}
                          </Badge>
                        )}
                        {course.extLectureCount > 0 && (
                          <Badge tone="navy">
                            {course.extLectureCount} Ext. Lecture{course.extLectureCount === 1 ? '' : 's'}
                          </Badge>
                        )}
                        {course.labCount > 0 && (
                          <Badge tone="violet">
                            <span className="inline-flex items-center gap-1">
                              <FlaskConical className="w-3 h-3" />
                              <span>
                                {course.labCount} Lab{course.labCount === 1 ? '' : 's'}
                              </span>
                            </span>
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="font-serif-editorial text-[18px] text-[#062b42] leading-snug">
                      {course.title}
                    </div>

                    <div className="pt-2 border-t border-[#062b42]/10 space-y-1 text-[12px] text-[#062b42]/75">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-[#5300ff]" />
                          <span>Instructor</span>
                        </span>
                        <span className="font-semibold text-[#062b42]">{course.instructorName}</span>
                      </div>
                      {course.labEngineerName && (
                        <div className="flex items-center justify-between gap-2">
                          <span>Lab Engineer</span>
                          <span className="font-semibold text-[#062b42]">
                            {course.labEngineerName}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span>Rooms</span>
                        <span className="font-mono-tabular font-semibold text-[#062b42]">
                          {course.rooms.length > 0 ? course.rooms.join(', ') : 'TBA'}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: ANNOUNCEMENTS & TIMETABLE UPDATES */}
      {activeOverviewTab === 'notifications' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7">
            <RoleNotificationsCard
              notifications={notifications}
              loading={loadingUpdates}
              markingId={markingNotifId}
              onMarkRead={handleMarkNotificationRead}
              onRefresh={loadUpdates}
            />
          </div>

          <div className="lg:col-span-5">
            <Card
              title="Approved Timetable Adjustments"
              subtitle="Session time changes, classroom updates, or cancellations affecting your batch."
            >
              {scheduleUpdates.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 className="w-5 h-5" />}
                  title="No Schedule Changes"
                  description="Your section timetable has no modified or cancelled sessions in approved rescheduling proposals."
                />
              ) : (
                <div className="space-y-3">
                  {scheduleUpdates.map(upd => {
                    const badge = formatChangeTypeBadge(upd.changeType);
                    return (
                      <InfoPanel key={upd.id} title={`${upd.courseCode} · ${upd.courseTitle}`}>
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
                          </div>
                          <div className="font-semibold text-[#062b42]">{upd.summary}</div>
                          {upd.reason && <p>{upd.reason}</p>}
                        </div>
                      </InfoPanel>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
};
