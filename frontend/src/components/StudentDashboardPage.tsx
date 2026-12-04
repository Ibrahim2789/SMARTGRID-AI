import React, { useState, useEffect, useCallback } from 'react';
import {
  Calendar,
  Vote,
  Sliders,
  Clock,
  GraduationCap,
  CheckCircle2,
  ArrowRight,
  Download,
  RotateCcw,
  History,
  AlertTriangle,
  X
} from 'lucide-react';
import { RouteType } from './SmartGridNav';
import { useInstitutionalData, useWorkspaceLoadState } from '../data/store';
import { DayOfWeek, computeAcademicScheduleConfig } from '../types/institutional';
import { buildMatrixSchedule } from '../data/solverAdapter';
import { exportTimetableToGoogleSheetsWorkbook } from '../utils/googleSheetsExport';
import {
  AuthenticatedVotingUser,
  PollDTO,
  BatchDTO,
  StudentPreferenceHistoryItemDTO,
  BackendAnalyticsOverviewDTO,
  fetchVotingOverview,
  fetchStudentPreferencesBackend,
  saveStudentPreferenceBackend,
  fetchAnalyticsOverviewBackend,
  reportDisruptionAndRescheduleBackend
} from '../services/votingApi';
import { resolveUserCohort } from '../utils/userTimetableScope';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton, SkeletonBlock, InlineButtonLoader } from './loading';

interface StudentDashboardPageProps {
  currentUser: AuthenticatedVotingUser;
  subView?: 'dashboard' | 'preferences';
  onNavigate: (route: RouteType) => void;
  onUserSynced?: (user: AuthenticatedVotingUser) => void;
}

type TriStateBool = '' | 'true' | 'false';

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
  const activeTiming = computeAcademicScheduleConfig(store.timeStructure);
  const activeTerm = store.terms.find(t => t.status === 'active') || store.terms[0];

  const [selectedTermId, setSelectedTermId] = useState<string>(activeTerm?.id || '');
  const [polls, setPolls] = useState<PollDTO[]>([]);
  const [batches, setBatches] = useState<BatchDTO[]>([]);
  const [syncedUser, setSyncedUser] = useState<AuthenticatedVotingUser>(currentUser);
  const [loadingPolls, setLoadingPolls] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [isSavingPrefs, setIsSavingPrefs] = useState(false);
  const [hasSavedTermPrefs, setHasSavedTermPrefs] = useState(false);
  const [prefHistory, setPrefHistory] = useState<StudentPreferenceHistoryItemDTO[]>([]);
  const [studentMetrics, setStudentMetrics] = useState<BackendAnalyticsOverviewDTO['studentMetrics'] | null>(null);
  const [showBrDisruptionModal, setShowBrDisruptionModal] = useState(false);
  const [brDisrCourseId, setBrDisrCourseId] = useState('');
  const [brDisrDay, setBrDisrDay] = useState<DayOfWeek>('Mon');
  const [brDisrReason, setBrDisrReason] = useState('');
  const [submittingBrDisr, setSubmittingBrDisr] = useState(false);

  const [prefs, setPrefs] = useState<StudentPersonalPreferences>(DEFAULT_STUDENT_PREFS);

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
        defaultTimetableView:
          ui.defaultTimetableView === 'compact' ? 'compact' : 'cohort',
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

  const loadStudentOverview = useCallback(async (showSkeleton = false) => {
    if (showSkeleton || !hasLoadedOnceRef.current) {
      setLoadingPolls(true);
    }
    try {
      const [data, prefRows, analyticsRes] = await Promise.all([
        fetchVotingOverview(currentUserRef.current),
        fetchStudentPreferencesBackend(currentUserRef.current, selectedTermId || undefined).catch(() => []),
        fetchAnalyticsOverviewBackend(currentUserRef.current, {
          universityId: currentUserRef.current.institutionId,
          termId: selectedTermId || undefined
        }).catch(() => null)
      ]);
      hasLoadedOnceRef.current = true;
      setPolls(data.polls);
      setBatches(data.batches);
      if (analyticsRes?.studentMetrics) {
        setStudentMetrics(analyticsRes.studentMetrics);
      }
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
  }, [currentUser.id, currentUser.email, selectedTermId, hydratePrefsFromBackend]);

  useEffect(() => {
    loadStudentOverview(!hasLoadedOnceRef.current);
  }, [loadStudentOverview]);

  const studentBatch = batches.find(b => b.id === syncedUser.batchId) || null;

  // Strictly match student's exact cohort/section (no unrelated fallback)
  const matchedCohort = resolveUserCohort(syncedUser, store.studentGroups);

  const cohortSections = matchedCohort
    ? store.sections.filter(
        s =>
          (s.studentGroupId === matchedCohort.id || Boolean(s.sharedGroupIds?.includes(matchedCohort.id))) &&
          s.assignedSlot
      )
    : [];

  const cohortLecturesCount = cohortSections.filter(s => s.sessionType !== 'Lab').length;
  const cohortLabsCount = cohortSections.filter(s => s.sessionType === 'Lab').length;

  const activePolls = polls.filter(p => p.isActiveVotingWindow);
  const pendingMyVotePolls = activePolls.filter(p => !p.hasVoted);
  const participatedPolls = polls.filter(p => p.hasVoted);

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
        filterClass: c =>
          matchedCohort
            ? c.studentGroupId === matchedCohort.id || Boolean(c.sharedGroupIds?.includes(matchedCohort.id))
            : false,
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
        message: 'Sign in to persist your preferences to Supabase.',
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
        message: 'Your term-scoped schedule preferences have been saved to Supabase.',
        variant: 'success'
      });
    } catch (err) {
      showAppPopup({
        title: 'Save Failed',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to save student preferences to Supabase.',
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

  // =========================================================
  // SUB-VIEW: MY PREFERENCES (STUDENT PERSONAL SETTINGS)
  // =========================================================
  if (subView === 'preferences') {
    const workingDaysList = activeTiming.workingDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
    return (
      <div className="space-y-6 pb-12">
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#E4E2DA]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#77766F]">
              <span>
                {syncedUser.batchCode || 'Academic Cohort'} · {syncedUser.section || 'Section A'}
              </span>
              <span>·</span>
              <span
                className={`px-2 py-0.5 rounded-md font-semibold ${
                  hasSavedTermPrefs
                    ? 'bg-[#E8F8E0] text-[#1B5E20]'
                    : 'bg-[#F7F6EF] text-[#57564F]'
                }`}
              >
                {hasSavedTermPrefs ? 'Active Preferences Saved' : 'Neutral (No Optimizer Bias)'}
              </span>
            </div>
            <h1 className="font-serif-editorial text-3xl text-[#171717] tracking-tight">
              Schedule &amp; Voting Preferences
            </h1>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('student-dashboard')}
            className="btn-secondary text-xs h-9 px-3.5 shrink-0"
          >
            Back to Dashboard
          </button>
        </header>

        <form
          onSubmit={handleSavePreferences}
          className="bg-white border border-[#E4E2DA] rounded-2xl p-6 space-y-6 max-w-4xl"
        >
          {/* Term Selector */}
          {store.terms.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E4E2DA]">
              <div>
                <div className="text-xs font-semibold text-[#171717]">Academic Term Scope</div>
                <div className="text-[11px] text-[#77766F]">
                  Preferences are stored independently per academic term. Leave fields neutral if you have no preference.
                </div>
              </div>
              <select
                value={selectedTermId}
                onChange={e => setSelectedTermId(e.target.value)}
                className="input-field h-9 text-xs sm:w-64 shrink-0"
              >
                {store.terms.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.code}){t.status === 'active' ? ' · Active' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Scheduling Preferences (Optimizer Soft Constraints) */}
          <div className="space-y-4">
            <h2 className="font-serif-editorial text-xl text-[#171717] border-b border-[#E4E2DA] pb-2.5">
              Personal Scheduling Preferences
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Preferred Lecture Window
                </label>
                <select
                  value={prefs.preferredTimeWindow}
                  onChange={e =>
                    setPrefs(prev => ({
                      ...prev,
                      preferredTimeWindow: e.target.value as StudentPersonalPreferences['preferredTimeWindow']
                    }))
                  }
                  className="input-field h-10 text-xs"
                >
                  <option value="">No Preference (Neutral)</option>
                  <option value="morning">Morning (09:00 AM – 12:00 PM)</option>
                  <option value="midday">Midday (11:00 AM – 02:00 PM)</option>
                  <option value="afternoon">Afternoon (02:00 PM – 05:00 PM)</option>
                  <option value="balanced">Balanced Across Day</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Early 8:00 AM Classes
                </label>
                <select
                  value={prefs.avoidEarly8am}
                  onChange={e =>
                    setPrefs(prev => ({ ...prev, avoidEarly8am: e.target.value as TriStateBool }))
                  }
                  className="input-field h-10 text-xs"
                >
                  <option value="">Neutral (No Preference)</option>
                  <option value="true">Avoid Early 8:00 AM Starts</option>
                  <option value="false">Okay with 8:00 AM Starts</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Late After 4:00 PM Classes
                </label>
                <select
                  value={prefs.avoidLateAfter4pm}
                  onChange={e =>
                    setPrefs(prev => ({ ...prev, avoidLateAfter4pm: e.target.value as TriStateBool }))
                  }
                  className="input-field h-10 text-xs"
                >
                  <option value="">Neutral (No Preference)</option>
                  <option value="true">Avoid Late Classes After 4:00 PM</option>
                  <option value="false">Okay with Late Classes</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Daily Schedule Density &amp; Breaks
                </label>
                <select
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
                  className="input-field h-10 text-xs"
                >
                  <option value="">Neutral (No Preference)</option>
                  <option value="compact">Compact Blocks (Minimal Idle Gaps)</option>
                  <option value="balanced">Balanced (Short Recovery Breaks)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Preferred Lab Session Window
                </label>
                <select
                  value={prefs.preferredLabWindow}
                  onChange={e =>
                    setPrefs(prev => ({
                      ...prev,
                      preferredLabWindow: e.target.value as StudentPersonalPreferences['preferredLabWindow']
                    }))
                  }
                  className="input-field h-10 text-xs"
                >
                  <option value="">Neutral (No Preference)</option>
                  <option value="morning">Morning Lab Window</option>
                  <option value="afternoon">Afternoon Lab Window</option>
                  <option value="continuous_block">Continuous {labHoursLabel}-Hour Lab Block</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Preferred Free / Light Day
                </label>
                <select
                  value={prefs.preferredFreeDay}
                  onChange={e =>
                    setPrefs(prev => ({
                      ...prev,
                      preferredFreeDay: e.target.value as '' | DayOfWeek
                    }))
                  }
                  className="input-field h-10 text-xs"
                >
                  <option value="">None (Neutral)</option>
                  {workingDaysList.map(d => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Max Acceptable Gap (Minutes)
                </label>
                <input
                  type="number"
                  min={0}
                  max={300}
                  step={15}
                  placeholder="Neutral (e.g. 60)"
                  value={prefs.maxAcceptableGapMinutes}
                  onChange={e =>
                    setPrefs(prev => ({ ...prev, maxAcceptableGapMinutes: e.target.value }))
                  }
                  className="input-field h-10 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Max Daily Lectures
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  step={1}
                  placeholder="Neutral (e.g. 4)"
                  value={prefs.maxDailyLectures}
                  onChange={e =>
                    setPrefs(prev => ({ ...prev, maxDailyLectures: e.target.value }))
                  }
                  className="input-field h-10 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[#171717]">
                Preferred Attending Days (Optional)
              </label>
              <div className="flex flex-wrap gap-2">
                {workingDaysList.map(day => {
                  const selected = prefs.preferredDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => togglePreferredDay(day)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                        selected
                          ? 'bg-[#171717] text-white border-[#171717]'
                          : 'bg-[#F7F6EF] text-[#57564F] border-[#E4E2DA] hover:border-[#171717]'
                      }`}
                    >
                      {day} {selected ? '✓' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                General Academic Suggestion (Advisory Only — Does Not Override Solver Constraints)
              </label>
              <textarea
                rows={2}
                maxLength={500}
                placeholder="Share optional timetable notes or requests for Registrar & BR review..."
                value={prefs.generalSuggestion}
                onChange={e => setPrefs(prev => ({ ...prev, generalSuggestion: e.target.value }))}
                className="input-field py-2 text-xs"
              />
            </div>
          </div>

          {/* Timetable Display Settings */}
          <div className="space-y-4 pt-2 border-t border-[#E4E2DA]">
            <h2 className="font-serif-editorial text-xl text-[#171717] pb-1">
              Timetable Display
            </h2>

            <div className="max-w-sm">
              <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                Default Timetable Layout
              </label>
              <select
                value={prefs.defaultTimetableView}
                onChange={e =>
                  setPrefs(prev => ({
                    ...prev,
                    defaultTimetableView: e.target.value as 'cohort' | 'compact'
                  }))
                }
                className="input-field h-10 text-xs"
              >
                <option value="cohort">Landscape Weekly Cohort Grid</option>
                <option value="compact">Compact Printable View</option>
              </select>
            </div>

            <div className="border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA]">
              {[
                {
                  key: 'showInstructorNames' as const,
                  title: 'Display Course Instructor Names on Timetable Cells'
                },
                {
                  key: 'showRoomCodes' as const,
                  title: 'Display Lecture Hall & Laboratory Room Codes'
                },
                {
                  key: 'highlightLabSessions' as const,
                  title: `Highlight Continuous ${labHoursLabel}-Hour Laboratory Sessions`
                },
                {
                  key: 'votingDeadlineAlerts' as const,
                  title: 'Batch Representative Poll & Deadline Reminders'
                }
              ].map(item => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-4 px-4 py-3.5 cursor-pointer hover:bg-[#F7F6EF]/50 transition-colors"
                >
                  <span className="text-xs font-semibold text-[#171717]">{item.title}</span>
                  <input
                    type="checkbox"
                    checked={prefs[item.key]}
                    onChange={e =>
                      setPrefs(prev => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="w-4 h-4 rounded border-[#E4E2DA] shrink-0"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#E4E2DA]">
            <button
              type="button"
              disabled={isSavingPrefs}
              onClick={handleResetPreferences}
              className="btn-secondary py-2 px-4 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to Neutral</span>
            </button>

            <button
              type="submit"
              disabled={isSavingPrefs}
              className="btn-primary py-2.5 px-5 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <InlineButtonLoader loading={isSavingPrefs} loadingText="Saving...">
                <Sliders className="w-4 h-4" />
                <span>Save Preferences</span>
              </InlineButtonLoader>
            </button>
          </div>
        </form>

        {/* Saved Preference History */}
        {prefHistory.length > 0 && (
          <section className="bg-white border border-[#E4E2DA] rounded-2xl p-6 max-w-4xl space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#171717]">
              <History className="w-4 h-4 text-[#77766F]" />
              <span>Preference Change History</span>
            </div>
            <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl text-xs">
              {prefHistory.slice(0, 6).map((h, i) => (
                <div key={`${h.savedAt}-${i}`} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[#171717]">{h.summary}</span>
                  <span className="font-mono-tabular text-[11px] text-[#77766F]">
                    {new Date(h.savedAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  // =========================================================
  // DEFAULT SUB-VIEW: STUDENT DASHBOARD
  // =========================================================
  if (workspaceLoad.isLoading && loadingPolls && polls.length === 0 && store.sections.length === 0) {
    return (
      <div className="space-y-6 pb-12">
        <DashboardSkeleton showHero={true} metricCount={2} cardCount={2} />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* 1. Student Hero & Enrollment Summary */}
      <section className="bg-white border border-[#E4E2DA] rounded-2xl p-6 sm:p-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#77766F]">
              <span className="font-semibold text-[#171717]">
                {store.institutionProfile?.name || syncedUser.institution || 'University Workspace'}
              </span>
              <span>·</span>
              <span>{activeTerm?.name || 'Current Term'}</span>
              <span>·</span>
              <span className="font-mono-tabular font-semibold text-[#171717]">
                {syncedUser.registrationNumber || 'Registered Student'}
              </span>
            </div>

            <h1 className="font-serif-editorial text-3xl sm:text-4xl leading-[1.12] text-[#171717] tracking-tight">
              Welcome, {syncedUser.name}.
            </h1>

            <p className="text-sm text-[#57564F]">
              <strong className="text-[#171717]">
                {syncedUser.batchCode || 'Unassigned Cohort'}
                {syncedUser.batchName ? ` (${syncedUser.batchName})` : ''}
              </strong>{' '}
              · <strong className="text-[#171717]">{syncedUser.section || 'Section A'}</strong>
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('timetables')}
                className="btn-primary h-9 px-4 text-xs"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>Open My Timetable</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('student-voting')}
                className="btn-secondary h-9 px-4 text-xs"
              >
                <Vote className="w-3.5 h-3.5" />
                <span>Student Voting ({activePolls.length} Active)</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('student-preferences')}
                className="btn-secondary h-9 px-3.5 text-xs"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>My Preferences</span>
              </button>

              <button
                type="button"
                disabled={isExporting}
                onClick={handleExportMyTimetable}
                className="h-9 px-3.5 rounded-xl bg-[#B7F77C] hover:bg-[#a5eb68] border border-[#98DF58] text-[#171717] font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <InlineButtonLoader loading={isExporting} loadingText="Exporting...">
                  <Download className="w-3.5 h-3.5" />
                  <span>Export (.xlsx)</span>
                </InlineButtonLoader>
              </button>

              {(syncedUser.systemRole === 'br' || syncedUser.role?.toLowerCase() === 'br') && (
                <button
                  type="button"
                  onClick={() => setShowBrDisruptionModal(true)}
                  className="btn-secondary h-9 px-3.5 text-xs"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Report Disruption</span>
                </button>
              )}
            </div>
          </div>

          {/* Right 5 Columns: Crisp Hairline Enrollment Summary */}
          <div className="lg:col-span-5 border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA] overflow-hidden">
            <div className="px-4 py-3 bg-[#F7F6EF]/60 flex items-center justify-between">
              <div className="text-xs font-semibold text-[#171717]">
                Enrollment Summary · {syncedUser.batchCode || '2K25-BSCS'}
              </div>
              <GraduationCap className="w-4 h-4 text-[#77766F]" />
            </div>

            <div className="grid grid-cols-2 divide-x divide-[#E4E2DA]">
              <div className="px-4 py-3">
                <div className="text-[11px] text-[#77766F]">Weekly Sessions</div>
                <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-0.5">
                  {studentMetrics
                    ? `${studentMetrics.lectureCount}L · ${studentMetrics.labCount}Lab`
                    : `${cohortLecturesCount}L · ${cohortLabsCount}Lab`}
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] text-[#77766F]">Idle Gaps (Excl. Breaks)</div>
                <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-0.5">
                  {studentMetrics ? `${studentMetrics.totalIdleGapMinutes}m` : `${participatedPolls.length} / ${polls.length} polls`}
                </div>
              </div>
            </div>

            {studentMetrics && (
              <div className="px-4 py-2.5 grid grid-cols-3 gap-2 text-[11px] font-mono-tabular text-[#57564F] bg-[#F7F6EF]/40">
                <span>{studentMetrics.weeklyScheduledHours}h / wk</span>
                <span>{studentMetrics.earlyClassesCount} early · {studentMetrics.lateClassesCount} late</span>
                <span className="text-right font-semibold text-[#171717]">
                  {studentMetrics.activeDisruptionsCount} active disr
                </span>
              </div>
            )}

            {studentBatch && (
              <div className="px-4 py-3 space-y-1 text-xs">
                <div className="flex items-center justify-between text-[#57564F]">
                  <span>Male BR</span>
                  <span className="font-semibold text-[#171717]">
                    {studentBatch.maleRepresentative?.name.replace(/\s*\(.*\)$/, '') || 'Unassigned'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[#57564F]">
                  <span>Female BR</span>
                  <span className="font-semibold text-[#171717]">
                    {studentBatch.femaleRepresentative?.name.replace(/\s*\(.*\)$/, '') || 'Unassigned'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {studentMetrics && studentMetrics.recentApprovedChanges.length > 0 && (
        <section className="bg-white border border-[#E4E2DA] rounded-2xl p-4 sm:px-6 space-y-2 text-xs">
          <div className="font-semibold text-[#171717]">
            Recent Approved Timetable Adjustments for {syncedUser.batchCode}
          </div>
          <div className="flex flex-wrap gap-2">
            {studentMetrics.recentApprovedChanges.slice(0, 6).map((ch, i) => (
              <span
                key={`${ch.proposalId}-${i}`}
                className="px-2.5 py-1 rounded-lg bg-[#E6F4FA] border border-[#B4DEEE] text-[#115E78] font-mono-tabular"
              >
                {ch.courseCode}: {ch.before?.day} {ch.before?.startTime} → {ch.after?.day}{' '}
                {ch.after?.startTime} ({ch.after?.roomCode || ch.after?.roomId})
              </span>
            ))}
          </div>
        </section>
      )}

      {/* 2. Active Batch Polls + Schedule Timings */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 Columns: Active Batch Questions */}
        <div className="lg:col-span-7 bg-white border border-[#E4E2DA] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3.5">
            <div>
              <h3 className="font-serif-editorial text-xl text-[#171717]">
                Active Batch Questions
              </h3>
              {pendingMyVotePolls.length > 0 && (
                <p className="text-xs text-[#77766F] mt-0.5">
                  {pendingMyVotePolls.length} awaiting your vote
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('student-voting')}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              <span>View All Polls</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loadingPolls ? (
            <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
              {[1, 2].map(n => (
                <div key={n} className="p-4 flex items-center justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <SkeletonBlock className="h-3 w-36 rounded-md" />
                    <SkeletonBlock className="h-4 w-3/4 rounded-md" />
                  </div>
                  <SkeletonBlock className="h-8 w-24 rounded-xl shrink-0" />
                </div>
              ))}
            </div>
          ) : activePolls.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#77766F]">
              No active voting questions are open right now.
            </div>
          ) : (
            <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
              {activePolls.slice(0, 3).map(poll => (
                <div
                  key={poll.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[11px] text-[#77766F]">
                      <span className="font-mono-tabular font-semibold text-[#171717]">{poll.batchCode}</span>
                      {' · '}
                      <span>{poll.submittedByName}</span>
                    </div>
                    <div className="text-sm font-semibold text-[#171717]">{poll.title}</div>
                    {poll.description && (
                      <div className="text-xs text-[#57564F] line-clamp-1">{poll.description}</div>
                    )}
                  </div>

                  <div className="shrink-0">
                    {poll.hasVoted ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B5E20]">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Voted</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNavigate('student-voting')}
                        className="btn-primary py-1.5 px-3.5 text-xs font-semibold"
                      >
                        Cast Vote
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right 5 Columns: University Schedule Timings */}
        <div className="lg:col-span-5 bg-white border border-[#E4E2DA] rounded-2xl p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3.5">
              <div>
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  Schedule Timings
                </h3>
                <p className="text-xs text-[#77766F]">
                  {activeTerm?.name || 'Fall 2026'} · {activeTiming.workingDays.join('–')}
                </p>
              </div>
              <Clock className="w-4 h-4 text-[#77766F]" />
            </div>

            <div className="border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA] text-xs">
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#57564F]">Operating Hours</span>
                <span className="font-mono-tabular font-semibold text-[#171717]">
                  {activeTiming.operatingHoursLabel}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#57564F]">Lecture &amp; Break</span>
                <span className="font-mono-tabular font-semibold text-[#171717]">
                  {activeTiming.periodLengthMinutes}m
                  {activeTiming.shortBreakEnabled && activeTiming.shortBreakMinutes > 0
                    ? ` + ${activeTiming.shortBreakMinutes}m break`
                    : ''}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#57564F]">Midday Break</span>
                <span className="font-mono-tabular font-semibold text-[#171717]">
                  {activeTiming.middayBreak.enabled
                    ? activeTiming.middayBreak.timeRangeLabel
                    : 'Disabled'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#57564F]">Friday / Jummah</span>
                <span className="font-mono-tabular font-semibold text-[#171717] text-right">
                  {activeTiming.fridaySchedule.summaryText}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#57564F]">Laboratory Block</span>
                <span className="font-mono-tabular font-semibold text-[#171717]">
                  {labHoursLabel}h ({activeTiming.labDurationMinutes}m)
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('timetables')}
            className="w-full btn-secondary text-xs py-2.5 justify-center"
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Open Weekly Class Timetable</span>
          </button>
        </div>
      </section>

      {showBrDisruptionModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setShowBrDisruptionModal(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3">
              <h3 className="font-serif-editorial text-xl text-[#171717]">
                Report Batch Schedule Disruption
              </h3>
              <button
                type="button"
                onClick={() => setShowBrDisruptionModal(false)}
                className="text-[#77766F] hover:text-[#171717] p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Affected Class Session
                </label>
                <select
                  value={brDisrCourseId}
                  onChange={e => setBrDisrCourseId(e.target.value)}
                  className="input-field h-9 text-xs"
                >
                  <option value="">Select scheduled session...</option>
                  {cohortSections.map(sec => {
                    const c = store.courses.find(cr => cr.id === sec.courseId);
                    return (
                      <option key={sec.id} value={sec.id}>
                        {c?.code || sec.courseId} · {sec.assignedSlot?.day} {sec.assignedSlot?.timeSlot}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Affected Day
                </label>
                <select
                  value={brDisrDay}
                  onChange={e => setBrDisrDay(e.target.value as DayOfWeek)}
                  className="input-field h-9 text-xs"
                >
                  {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as DayOfWeek[]).map(d => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Reason
                </label>
                <input
                  type="text"
                  placeholder="e.g. Exam clash or departmental seminar conflict"
                  value={brDisrReason}
                  onChange={e => setBrDisrReason(e.target.value)}
                  className="input-field h-9 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E4E2DA]">
              <button
                type="button"
                onClick={() => setShowBrDisruptionModal(false)}
                className="btn-secondary h-9 px-3.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingBrDisr || !brDisrCourseId}
                onClick={async () => {
                  if (!syncedUser?.token || !brDisrCourseId || submittingBrDisr) return;
                  setSubmittingBrDisr(true);
                  try {
                    await reportDisruptionAndRescheduleBackend(syncedUser, {
                      universityId: syncedUser.institutionId,
                      disruptionType: 'forced_course_move',
                      affectedResourceId: brDisrCourseId,
                      affectedSessionId: brDisrCourseId,
                      batchId: syncedUser.batchId || undefined,
                      sectionCode: syncedUser.section || undefined,
                      affectedDays: [brDisrDay],
                      reportOnly: true,
                      description:
                        brDisrReason.trim() || 'Batch representative reported class schedule disruption.'
                    });
                    setShowBrDisruptionModal(false);
                    setBrDisrReason('');
                    await loadStudentOverview(false);
                    showAppPopup({
                      title: 'Disruption Logged',
                      message: 'Your disruption report has been sent to the timetable administrators.',
                      variant: 'success'
                    });
                  } catch (err: any) {
                    showAppPopup({
                      title: 'Report Failed',
                      message: err?.message || 'Unable to log batch disruption.',
                      variant: 'error'
                    });
                  } finally {
                    setSubmittingBrDisr(false);
                  }
                }}
                className="btn-primary h-9 px-4 text-xs disabled:opacity-50"
              >
                <InlineButtonLoader loading={submittingBrDisr} loadingText="Sending...">
                  <span>Submit Report</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
