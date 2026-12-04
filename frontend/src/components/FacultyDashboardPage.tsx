import React, { useState, useEffect } from 'react';
import {
  Clock,
  BookOpen,
  CheckCircle2,
  Plus,
  Trash2,
  Sliders,
  Send,
  AlertTriangle,
  X
} from 'lucide-react';
import { useInstitutionalData, institutionalStore, useWorkspaceLoadState } from '../data/store';
import {
  AuthenticatedVotingUser,
  BackendAnalyticsOverviewDTO,
  saveInstructorPreferenceBackend,
  updateInstructorAvailabilityBackend,
  fetchInstructorPreferencesBackend,
  fetchMyStaffAssignmentsApi,
  fetchAnalyticsOverviewBackend,
  reportDisruptionAndRescheduleBackend
} from '../services/votingApi';
import { RouteType } from './SmartGridNav';
import {
  AssignmentOfferingDTO,
  DayOfWeek,
  StaffWorkloadDTO,
  computeAcademicScheduleConfig,
  getLabBlockByStartPeriod,
  getEffectiveSlotDisplayForDay
} from '../types/institutional';
import { resolveFacultyInstructor } from '../utils/userTimetableScope';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton, InlineButtonLoader } from './loading';

interface FacultyDashboardPageProps {
  currentUser: AuthenticatedVotingUser;
  subView?: 'dashboard' | 'preferences';
  onNavigate: (route: RouteType) => void;
  onUserSynced?: (user: AuthenticatedVotingUser) => void;
}

export const FacultyDashboardPage: React.FC<FacultyDashboardPageProps> = ({
  currentUser,
  subView = 'dashboard',
  onNavigate
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const computedTiming = computeAcademicScheduleConfig(store.timeStructure);

  const [activeTab, setActiveTab] = useState<'schedule' | 'preferences'>(
    subView === 'preferences' ? 'preferences' : 'schedule'
  );

  // Strictly match faculty record from master store (never fall back to another instructor)
  const matchedInstructor = resolveFacultyInstructor(currentUser, store.instructors);

  // Assigned sections in master schedule (matches both Lecture Instructor and Lab Engineer)
  const assignedSections = matchedInstructor
    ? store.sections.filter(
        s => s.instructorId === matchedInstructor.id || s.labEngineerId === matchedInstructor.id
      )
    : [];
  const scheduledSessions = assignedSections.filter(s => Boolean(s.assignedSlot));

  const [myLoadData, setMyLoadData] = useState<{
    instructor: StaffWorkloadDTO | null;
    offerings: AssignmentOfferingDTO[];
  } | null>(null);
  const [loadingLoadData, setLoadingLoadData] = useState(false);
  const [isSavingPrefs, setIsSavingPrefs] = useState(false);
  const [facultyAnalytics, setFacultyAnalytics] = useState<BackendAnalyticsOverviewDTO['facultyMetrics'] | null>(null);
  const [showUnavailModal, setShowUnavailModal] = useState(false);
  const [disrDays, setDisrDays] = useState<DayOfWeek[]>(['Mon']);
  const [disrSlots, setDisrSlots] = useState<string[]>([]);
  const [disrReason, setDisrReason] = useState('');
  const [submittingDisr, setSubmittingDisr] = useState(false);

  // Teaching Preferences State
  const [preferredDays, setPreferredDays] = useState<DayOfWeek[]>(
    matchedInstructor?.preferredDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
  );
  const [preferredStartTime, setPreferredStartTime] = useState<string>(
    matchedInstructor?.preferredStartTime || '09:00'
  );
  const [preferredEndTime, setPreferredEndTime] = useState<string>(
    matchedInstructor?.preferredEndTime || '17:00'
  );
  const [preferCompactSchedule, setPreferCompactSchedule] = useState<boolean>(
    matchedInstructor?.preferCompactSchedule ?? true
  );
  const [maxWeeklyHours, setMaxWeeklyHours] = useState<number>(
    matchedInstructor?.maxWeeklyHours || 16
  );
  const [maxDailyClasses, setMaxDailyClasses] = useState<number>(
    matchedInstructor?.maxDailyClasses || 3
  );
  const [maxConsecutiveHours, setMaxConsecutiveHours] = useState<number>(
    matchedInstructor?.maxConsecutiveHours || 3
  );
  const [notes, setNotes] = useState<string>(matchedInstructor?.notes || '');
  const [unavailableSlots, setUnavailableSlots] = useState<
    Array<{ day: DayOfWeek; timeSlot: string; reason?: string }>
  >(matchedInstructor?.unavailableSlots || []);

  // Form for adding blocked window
  const [newBlockDay, setNewBlockDay] = useState<DayOfWeek>('Fri');
  const [newBlockSlot, setNewBlockSlot] = useState<string>(computedTiming.periods[0] || '09:00 – 09:50');
  const [newBlockReason, setNewBlockReason] = useState<string>('');

  useEffect(() => {
    if (!currentUser?.token) return;
    let cancelled = false;
    setLoadingLoadData(true);
    Promise.all([
      fetchMyStaffAssignmentsApi(currentUser, currentUser.institutionId),
      fetchAnalyticsOverviewBackend(currentUser, currentUser.institutionId).catch(() => null)
    ])
      .then(([res, analyticsRes]) => {
        if (cancelled) return;
        setMyLoadData({
          instructor: res.instructor,
          offerings: res.offerings || []
        });
        if (analyticsRes?.facultyMetrics) {
          setFacultyAnalytics(analyticsRes.facultyMetrics);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingLoadData(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.token, currentUser?.institutionId]);

  useEffect(() => {
    if (!matchedInstructor || !currentUser?.token) return;
    setPreferredDays(matchedInstructor.preferredDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setPreferredStartTime(matchedInstructor.preferredStartTime || '09:00');
    setPreferredEndTime(matchedInstructor.preferredEndTime || '17:00');
    setPreferCompactSchedule(matchedInstructor.preferCompactSchedule ?? true);
    setMaxWeeklyHours(matchedInstructor.maxWeeklyHours || 16);
    setMaxDailyClasses(matchedInstructor.maxDailyClasses || 3);
    setMaxConsecutiveHours(matchedInstructor.maxConsecutiveHours || 3);
    setNotes(matchedInstructor.notes || '');
    setUnavailableSlots(matchedInstructor.unavailableSlots || []);
    fetchInstructorPreferencesBackend(currentUser)
      .then(prefsList => {
        const mine = prefsList.find(p => p.instructor_id === matchedInstructor.id) || prefsList[0];
        if (mine) {
          if (Array.isArray(mine.preferred_days) && mine.preferred_days.length > 0) {
            setPreferredDays(mine.preferred_days as DayOfWeek[]);
          }
          if (mine.preferred_start_time) {
            setPreferredStartTime(mine.preferred_start_time);
          }
          if (mine.preferred_end_time) {
            setPreferredEndTime(mine.preferred_end_time);
          }
          if (typeof mine.prefer_compact_schedule === 'boolean') {
            setPreferCompactSchedule(mine.prefer_compact_schedule);
          }
          if (typeof mine.max_weekly_hours === 'number') {
            setMaxWeeklyHours(mine.max_weekly_hours);
          }
          if (typeof mine.max_daily_classes === 'number') {
            setMaxDailyClasses(mine.max_daily_classes);
          }
          if (typeof mine.max_consecutive_hours === 'number') {
            setMaxConsecutiveHours(mine.max_consecutive_hours);
          } else if (typeof mine.avoid_back_to_back_more_than === 'number') {
            setMaxConsecutiveHours(mine.avoid_back_to_back_more_than);
          }
          if (typeof mine.notes === 'string') {
            setNotes(mine.notes);
          }
          if (Array.isArray(mine.unavailableSlotItems)) {
            setUnavailableSlots(
              mine.unavailableSlotItems.map(item => ({
                day: item.day as DayOfWeek,
                timeSlot: item.timeSlot || `${item.startTime} – ${item.endTime}`,
                reason: item.reason
              }))
            );
          }
        }
      })
      .catch(() => {});
  }, [matchedInstructor?.id, currentUser?.token]);

  // Stats calculation (prefers authoritative backend workload without double counting)
  const myStaffId = myLoadData?.instructor?.id || matchedInstructor?.id;
  const lectureCount = myLoadData
    ? (myLoadData.offerings || []).filter(o => o.requiresLecture && o.instructorId === myStaffId).length
    : assignedSections.filter(
        s =>
          s.instructorId === matchedInstructor?.id &&
          s.sessionType !== 'Lab' &&
          (!s.spanSlots || s.spanSlots === 1)
      ).length;
  const labCount = myLoadData
    ? (myLoadData.offerings || []).filter(
        o => o.requiresLab && (o.labEngineerId === myStaffId || o.instructorId === myStaffId)
      ).length
    : assignedSections.filter(
        s => s.sessionType === 'Lab' || (s.spanSlots && s.spanSlots > 1)
      ).length;
  const labDurationHours = Math.max(1, Math.round((computedTiming.labDurationMinutes || 180) / 60));
  const totalWeeklyTeachingHours =
    myLoadData?.instructor?.currentWeeklyHours ?? lectureCount * 1 + labCount * labDurationHours;
  const effectiveCapHours = myLoadData?.instructor?.maxWeeklyHours ?? maxWeeklyHours;

  const handleToggleDay = (day: DayOfWeek) => {
    if (preferredDays.includes(day)) {
      if (preferredDays.length > 1) {
        setPreferredDays(preferredDays.filter(d => d !== day));
      }
    } else {
      setPreferredDays([...preferredDays, day]);
    }
  };

  const handleAddUnavailableSlot = () => {
    if (!newBlockSlot) return;
    const exists = unavailableSlots.some(
      u => u.day === newBlockDay && u.timeSlot === newBlockSlot
    );
    if (exists) return;
    setUnavailableSlots([
      ...unavailableSlots,
      { day: newBlockDay, timeSlot: newBlockSlot, reason: newBlockReason.trim() || 'Unavailable' }
    ]);
    setNewBlockReason('');
  };

  const handleRemoveUnavailableSlot = (index: number) => {
    setUnavailableSlots(unavailableSlots.filter((_, idx) => idx !== index));
  };

  const handleSavePreferences = async () => {
    if (!matchedInstructor || isSavingPrefs) return;
    if (!currentUser?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in as faculty to save teaching preferences to Supabase.',
        variant: 'error'
      });
      return;
    }
    if (preferredStartTime >= preferredEndTime) {
      showAppPopup({
        title: 'Invalid Time Window',
        message: 'Preferred start time must be earlier than preferred end time.',
        variant: 'error'
      });
      return;
    }
    setIsSavingPrefs(true);
    try {
      await Promise.all([
        saveInstructorPreferenceBackend(currentUser, {
          instructorId: matchedInstructor.id,
          preferredDays,
          preferredStartTime,
          preferredEndTime,
          maxWeeklyHours,
          maxDailyClasses,
          avoidBackToBackMoreThan: maxConsecutiveHours,
          maxConsecutiveHours,
          preferCompactSchedule,
          notes: notes.trim()
        }),
        updateInstructorAvailabilityBackend(
          currentUser,
          matchedInstructor.id,
          unavailableSlots
        )
      ]);
      institutionalStore.updateInstructorPreferences(matchedInstructor.id, {
        preferredDays,
        preferredStartTime,
        preferredEndTime,
        preferCompactSchedule,
        maxWeeklyHours,
        maxDailyClasses,
        maxConsecutiveHours,
        notes: notes.trim(),
        unavailableSlots
      });
      showAppPopup({
        title: 'Preferences Saved',
        message: 'Availability preferences persisted to Supabase and Timetable Solver successfully.',
        variant: 'success'
      });
    } catch (err) {
      showAppPopup({
        title: 'Save Failed',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to save instructor preferences to Supabase.',
        variant: 'error'
      });
    } finally {
      setIsSavingPrefs(false);
    }
  };

  const daysOrder: Record<DayOfWeek, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7
  };

  const [scheduleSearch, setScheduleSearch] = useState('');
  const [scheduleDayFilter, setScheduleDayFilter] = useState<string>('ALL');

  const sortedSessions = [...scheduledSessions].sort((a, b) => {
    const dayA = daysOrder[a.assignedSlot?.day as DayOfWeek] || 99;
    const dayB = daysOrder[b.assignedSlot?.day as DayOfWeek] || 99;
    if (dayA !== dayB) return dayA - dayB;
    return (a.assignedSlot?.timeSlot || '').localeCompare(b.assignedSlot?.timeSlot || '');
  });

  const filteredSessions = sortedSessions.filter(sec => {
    if (scheduleDayFilter !== 'ALL' && sec.assignedSlot?.day !== scheduleDayFilter) {
      return false;
    }
    const q = scheduleSearch.trim().toLowerCase();
    if (!q) return true;
    const course = store.courses.find(c => c.id === sec.courseId);
    const cohort = store.studentGroups.find(g => g.id === sec.studentGroupId);
    const room = store.rooms.find(r => r.id === sec.assignedSlot?.roomId);
    return (
      (course?.code || '').toLowerCase().includes(q) ||
      (course?.title || '').toLowerCase().includes(q) ||
      (cohort?.code || '').toLowerCase().includes(q) ||
      (room?.code || '').toLowerCase().includes(q) ||
      (room?.name || '').toLowerCase().includes(q) ||
      sec.sectionNumber.toLowerCase().includes(q)
    );
  });

  return (
    <div className="max-w-[1200px] mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
      {/* 1. Header */}
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-[#E4E2DA]">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-[#77766F]">
            <span>
              {matchedInstructor?.staffRole === 'lab_engineer'
                ? 'Lab Engineer'
                : matchedInstructor?.title || 'Professor'}
            </span>
            <span>·</span>
            <span>{currentUser.email}</span>
          </div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl text-[#171717] tracking-tight">
            Welcome, {matchedInstructor?.name || currentUser.name}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {matchedInstructor && (
            <button
              type="button"
              onClick={() => setShowUnavailModal(true)}
              className="btn-secondary h-9 text-xs"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Report Unavailability</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('timetables')}
            className="btn-secondary h-9 text-xs"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>My Weekly Timetable</span>
          </button>
        </div>
      </header>

      {(workspaceLoad.isLoading || (loadingLoadData && !myLoadData)) &&
      !matchedInstructor &&
      store.sections.length === 0 ? (
        <DashboardSkeleton showHero={false} metricCount={4} cardCount={2} />
      ) : (
        <>
          {/* 2. Compact Hairline Key Metrics Strip */}
          <div className="sf-card-white overflow-hidden grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E2DA]">
        <div className="px-4 py-3.5 space-y-0.5">
          <div className="text-[11px] font-medium text-[#77766F] flex items-center justify-between">
            <span>Weekly Workload</span>
            <Clock className="w-3.5 h-3.5 text-[#77766F]" />
          </div>
          <div className="font-serif-editorial text-2xl text-[#171717] font-mono-tabular">
            {totalWeeklyTeachingHours} <span className="text-xs font-sans text-[#77766F] font-normal">/ {effectiveCapHours} hrs</span>
          </div>
        </div>

        <div className="px-4 py-3.5 space-y-0.5">
          <div className="text-[11px] font-medium text-[#77766F] flex items-center justify-between">
            <span>Lectures</span>
            <BookOpen className="w-3.5 h-3.5 text-[#77766F]" />
          </div>
          <div className="font-serif-editorial text-2xl text-[#171717] font-mono-tabular">
            {lectureCount}
          </div>
        </div>

        <div className="px-4 py-3.5 space-y-0.5">
          <div className="text-[11px] font-medium text-[#77766F] flex items-center justify-between">
            <span>Continuous Labs</span>
            <Sliders className="w-3.5 h-3.5 text-[#77766F]" />
          </div>
          <div className="font-serif-editorial text-2xl text-[#171717] font-mono-tabular">
            {labCount} <span className="text-xs font-sans text-[#77766F] font-normal">({computedTiming.labDurationHoursLabel})</span>
          </div>
        </div>

        <div className="px-4 py-3.5 space-y-0.5">
          <div className="text-[11px] font-medium text-[#77766F] flex items-center justify-between">
            <span>Max Consecutive Streak</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-[#1B5E20]" />
          </div>
          <div className="font-serif-editorial text-2xl text-[#171717] font-mono-tabular">
            {facultyAnalytics ? `${facultyAnalytics.maxConsecutiveHours}h` : '0h'}
            <span className="text-xs font-sans text-[#77766F] font-normal ml-1.5">
              ({facultyAnalytics ? `${facultyAnalytics.maxDailyHours}h peak/day` : '0 conflicts'})
            </span>
          </div>
        </div>
      </div>

      {facultyAnalytics &&
        (facultyAnalytics.affectingDisruptions.length > 0 ||
          facultyAnalytics.recentScheduleChanges.length > 0) && (
          <div className="sf-card-white p-4 sm:px-5 space-y-2.5 text-xs">
            <div className="font-semibold text-[#171717] flex items-center justify-between">
              <span>Operational Alerts &amp; Approved Schedule Adjustments</span>
              <span className="font-mono-tabular text-[11px] text-[#77766F]">
                {facultyAnalytics.affectingDisruptions.length} disruption(s) ·{' '}
                {facultyAnalytics.recentScheduleChanges.length} change(s)
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {facultyAnalytics.affectingDisruptions.slice(0, 4).map(d => (
                <span
                  key={d.id}
                  className="px-2.5 py-1 rounded-lg bg-[#FFF5D6] border border-[#F0D58C] text-[#8B5E00]"
                >
                  {d.days?.join(', ') || 'Schedule'} · {d.status?.replace('_', ' ')} — {d.description}
                </span>
              ))}
              {facultyAnalytics.recentScheduleChanges.slice(0, 4).map((ch, idx) => (
                <span
                  key={`${ch.proposalId}-${idx}`}
                  className="px-2.5 py-1 rounded-lg bg-[#E6F4FA] border border-[#B4DEEE] text-[#115E78]"
                >
                  {ch.courseCode} ({ch.sectionCode}): {ch.before?.day} {ch.before?.startTime} →{' '}
                  {ch.after?.day} {ch.after?.startTime}
                </span>
              ))}
            </div>
          </div>
        )}

      {/* 3. Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-[#EDEAE0] rounded-xl border border-[#E4E2DA] max-w-sm">
        <button
          type="button"
          onClick={() => setActiveTab('schedule')}
          className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer text-center ${
            activeTab === 'schedule'
              ? 'bg-[#171717] text-white shadow-2xs'
              : 'text-[#57564F] hover:text-[#171717]'
          }`}
        >
          My Weekly Schedule
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('preferences')}
          className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer text-center ${
            activeTab === 'preferences'
              ? 'bg-[#171717] text-white shadow-2xs'
              : 'text-[#57564F] hover:text-[#171717]'
          }`}
        >
          Availability &amp; Preferences
        </button>
      </div>

      {/* 4. Tab Content: My Weekly Schedule & Official Assigned Course Offerings */}
      {activeTab === 'schedule' && (
        <div className="space-y-5">
          {myLoadData && myLoadData.offerings.length > 0 && (
            <div className="sf-card-white overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E4E2DA] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h2 className="font-serif-editorial text-xl text-[#171717]">
                  Assigned Course Offerings
                </h2>
                <span className="text-xs font-mono-tabular text-[#57564F]">
                  {myLoadData.offerings.length} course{myLoadData.offerings.length === 1 ? '' : 's'} · {totalWeeklyTeachingHours} hrs/wk
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      <th className="py-2.5 px-4">Course</th>
                      <th className="py-2.5 px-4">Section</th>
                      <th className="py-2.5 px-4">Assigned Role</th>
                      <th className="py-2.5 px-4">Pinned Laboratory</th>
                      <th className="py-2.5 px-4 text-right">Weekly Load</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E2DA] text-xs">
                    {myLoadData.offerings.map(off => {
                      const staffId = myLoadData.instructor?.id || matchedInstructor?.id;
                      const isLecRole = off.instructorId === staffId && off.requiresLecture;
                      const isLabRole = off.labEngineerId === staffId && off.requiresLab;
                      const roleLabel =
                        isLecRole && isLabRole
                          ? 'Lecture Instructor & Lab Engineer'
                          : isLabRole
                          ? 'Lab Engineer'
                          : 'Lecture Instructor';
                      return (
                        <tr key={off.id} className="hover:bg-[#F7F6EF]/60 transition-colors">
                          <td className="py-2.5 px-4">
                            <span className="font-mono-tabular font-semibold text-[#171717] mr-2">
                              {off.courseCode}
                            </span>
                            <span className="text-[#57564F]">{off.courseTitle}</span>
                          </td>
                          <td className="py-2.5 px-4 font-mono-tabular text-[#171717]">
                            {off.batchCode || off.sectionCode}
                          </td>
                          <td className="py-2.5 px-4 text-[#171717] font-medium">
                            {roleLabel}
                          </td>
                          <td className="py-2.5 px-4 text-[#57564F] font-mono-tabular">
                            {off.assignedLabName || '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono-tabular text-[#171717]">
                            {off.totalWeeklyHours} hrs
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="sf-card-white overflow-hidden">
            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E4E2DA]">
              <h2 className="font-serif-editorial text-xl text-[#171717]">
                Assigned Teaching Schedule
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={scheduleSearch}
                  onChange={e => setScheduleSearch(e.target.value)}
                  placeholder="Search course, section, room..."
                  className="input-field h-8 text-xs w-48"
                />
                <select
                  value={scheduleDayFilter}
                  onChange={e => setScheduleDayFilter(e.target.value)}
                  className="input-field h-8 text-xs w-28"
                >
                  <option value="ALL">All Days</option>
                  {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as DayOfWeek[]).map(d => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <span className="text-xs font-mono-tabular text-[#77766F] pl-1">
                  {filteredSessions.length} sessions
                </span>
              </div>
            </div>

            {filteredSessions.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <BookOpen className="w-8 h-8 text-[#77766F] mx-auto opacity-50" />
                <div className="text-sm font-semibold text-[#171717]">No matching sessions</div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      <th className="py-3 px-4">Course Code &amp; Name</th>
                      <th className="py-3 px-4">Type &amp; Role</th>
                      <th className="py-3 px-4">Batch &amp; Section</th>
                      <th className="py-3 px-4">Day &amp; Time Window</th>
                      <th className="py-3 px-4">Classroom / Lab</th>
                      <th className="py-3 px-4 text-right">Enrolled</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E2DA] text-xs">
                    {filteredSessions.map(sec => {
                      const course = store.courses.find(c => c.id === sec.courseId);
                      const cohort = store.studentGroups.find(g => g.id === sec.studentGroupId);
                      const room = store.rooms.find(r => r.id === sec.assignedSlot?.roomId);
                      const isLab = sec.sessionType === 'Lab' || (sec.spanSlots && sec.spanSlots > 1);
                      const isLabEngineerOnSec = matchedInstructor && sec.labEngineerId === matchedInstructor.id && sec.instructorId !== matchedInstructor.id;
                      const slotDay = sec.assignedSlot?.day || 'Mon';
                      const basePeriod = sec.assignedSlot?.timeSlot || '';
                      const effSlot = getEffectiveSlotDisplayForDay(slotDay, basePeriod, computedTiming);
                      const labBlock = isLab ? getLabBlockByStartPeriod(basePeriod, store.timeStructure, slotDay) : undefined;
                      const timeWindow = isLab
                        ? (slotDay === 'Fri'
                            ? (labBlock?.continuousLabel || sec.assignedSlot?.continuousTimeLabel || basePeriod)
                            : (sec.assignedSlot?.continuousTimeLabel || labBlock?.continuousLabel || basePeriod))
                        : (effSlot.isOpen ? effSlot.period : basePeriod);
                      const effMinutes = isLab
                        ? (labBlock?.durationMinutes || computedTiming.labDurationMinutes)
                        : (effSlot.isOpen ? effSlot.durationMinutes : computedTiming.periodLengthMinutes);

                      return (
                        <tr
                          key={sec.id}
                          className="hover:bg-[#F7F6EF]/60 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <span className="font-mono-tabular font-semibold text-[#171717]">
                                {course?.code || sec.courseId}
                              </span>
                              <span className="text-[#57564F]">
                                {course?.title || 'Academic Course'}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-[#57564F]">
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#171717]">
                              <span className={`w-1.5 h-1.5 rounded-full ${isLab ? 'bg-[#9C52B5]' : 'bg-[#2C7A7B]'}`} />
                              {isLab
                                ? `Lab (${effMinutes === computedTiming.labDurationMinutes ? computedTiming.labDurationHoursLabel : `${effMinutes}m`})${isLabEngineerOnSec ? ' · Lab Eng' : ''}`
                                : `Lecture (${effMinutes}m)`}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span className="font-mono-tabular font-semibold text-[#171717]">
                              {cohort?.code || sec.studentGroupId}
                            </span>
                            <span className="text-[#77766F] ml-1.5">· Sec {sec.sectionNumber}</span>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular">
                            <span className="font-bold text-[#171717] mr-1.5">
                              {sec.assignedSlot?.day}
                            </span>
                            <span className="text-[#57564F]">{timeWindow}</span>
                          </td>
                          <td className="py-3 px-4">
                            <span className="font-mono-tabular font-semibold text-[#171717]">
                              {room?.code || sec.assignedSlot?.roomId}
                            </span>
                            <span className="text-[#77766F] ml-1">({room?.name || 'Classroom'})</span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular text-[#57564F]">
                            {sec.expectedEnrollment || cohort?.size || 40}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. Tab Content: Teaching Availability & Preferences */}
      {activeTab === 'preferences' && (
        <div className="space-y-4">
          <div className="sf-card-white p-5 sm:p-6 space-y-6">
            <h2 className="font-serif-editorial text-xl text-[#171717] border-b border-[#E4E2DA] pb-3">
              Teaching Availability &amp; Preferences
            </h2>

            {/* Preferred Teaching Days */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#171717]">
                Preferred Teaching Days
              </label>
              <div className="flex flex-wrap gap-2">
                {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as DayOfWeek[]).map(day => {
                  const isSelected = preferredDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => handleToggleDay(day)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer border ${
                        isSelected
                          ? 'bg-[#171717] text-white border-[#171717]'
                          : 'bg-[#F7F6EF] text-[#57564F] border-[#E4E2DA] hover:border-[#171717]'
                      }`}
                    >
                      {day} {isSelected ? '✓' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Preferred Teaching Window & Compactness */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-[#E4E2DA]">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Preferred Start Time
                </label>
                <input
                  type="time"
                  value={preferredStartTime}
                  onChange={e => setPreferredStartTime(e.target.value)}
                  className="input-field h-9 text-xs font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Preferred End Time
                </label>
                <input
                  type="time"
                  value={preferredEndTime}
                  onChange={e => setPreferredEndTime(e.target.value)}
                  className="input-field h-9 text-xs font-mono-tabular"
                />
              </div>

              <div className="flex items-end">
                <label className="flex items-center justify-between gap-3 w-full px-3.5 h-9 rounded-xl border border-[#E4E2DA] bg-[#F7F6EF] cursor-pointer text-xs font-semibold text-[#171717]">
                  <span>Prefer Compact Daily Blocks</span>
                  <input
                    type="checkbox"
                    checked={preferCompactSchedule}
                    onChange={e => setPreferCompactSchedule(e.target.checked)}
                    className="rounded border-[#E4E2DA]"
                  />
                </label>
              </div>
            </div>

            {/* Teaching Hours & Daily Limits */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4 border-t border-[#E4E2DA]">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-[#171717]">
                  <span>Maximum Weekly Teaching Load</span>
                  <span className="font-mono-tabular">{maxWeeklyHours} hrs</span>
                </div>
                <input
                  type="range"
                  min="1"
                  max="40"
                  step="1"
                  value={maxWeeklyHours}
                  onChange={e => setMaxWeeklyHours(Number(e.target.value))}
                  className="w-full accent-[#171717]"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-[#171717]">
                  <span>Maximum Daily Classes</span>
                  <span className="font-mono-tabular">{maxDailyClasses} / day</span>
                </div>
                <input
                  type="range"
                  min="1"
                  max="8"
                  step="1"
                  value={maxDailyClasses}
                  onChange={e => setMaxDailyClasses(Number(e.target.value))}
                  className="w-full accent-[#171717]"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#171717]">
                  Maximum Consecutive Hours
                </label>
                <div className="flex items-center gap-2">
                  {[2, 3, 4, 5].map(hours => (
                    <button
                      key={hours}
                      type="button"
                      onClick={() => setMaxConsecutiveHours(hours)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                        maxConsecutiveHours === hours
                          ? 'bg-[#171717] text-white border-[#171717]'
                          : 'bg-[#F7F6EF] text-[#57564F] border-[#E4E2DA]'
                      }`}
                    >
                      {hours}h Max
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-2">
              <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                Scheduling Notes (Optional)
              </label>
              <textarea
                rows={2}
                maxLength={500}
                placeholder="Note research commitments, office hour clustering preferences, or lab coordination notes..."
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="input-field py-2 text-xs"
              />
            </div>

            {/* Blocked Unavailability / Research Windows */}
            <div className="space-y-3 pt-4 border-t border-[#E4E2DA]">
              <label className="block text-xs font-semibold text-[#171717]">
                Blocked Unavailability &amp; Research Windows
              </label>

              {/* Current Blocked Slots */}
              {unavailableSlots.length === 0 ? (
                <div className="py-3 text-xs text-[#77766F]">
                  No unavailable slots configured.
                </div>
              ) : (
                <div className="border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA]">
                  {unavailableSlots.map((slot, idx) => (
                    <div
                      key={`${slot.day}-${slot.timeSlot}-${idx}`}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2 font-mono-tabular">
                        <span className="font-semibold text-[#171717]">{slot.day}</span>
                        <span>·</span>
                        <span className="text-[#171717] font-medium">{slot.timeSlot}</span>
                        {slot.reason && (
                          <span className="text-[#77766F] font-sans">· {slot.reason}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveUnavailableSlot(idx)}
                        className="text-[#77766F] hover:text-[#8B1E1E] p-1 rounded hover:bg-[#F7F6EF] transition-colors cursor-pointer"
                        title="Remove unavailable window"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Add New Block Form */}
              <div className="pt-3 border-t border-[#E4E2DA] space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-[#77766F] mb-1">Day</label>
                    <select
                      value={newBlockDay}
                      onChange={e => setNewBlockDay(e.target.value as DayOfWeek)}
                      className="input-field h-8 text-xs"
                    >
                      {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as DayOfWeek[]).map(d => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10.5px] text-[#77766F] mb-1">Time Slot</label>
                    <select
                      value={newBlockSlot}
                      onChange={e => setNewBlockSlot(e.target.value)}
                      className="input-field h-8 text-xs font-mono-tabular"
                    >
                      {computedTiming.periods.map(p => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10.5px] text-[#77766F] mb-1">Reason (Optional)</label>
                    <input
                      type="text"
                      placeholder="e.g. Research / Faculty Board"
                      value={newBlockReason}
                      onChange={e => setNewBlockReason(e.target.value)}
                      className="input-field h-8 text-xs"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleAddUnavailableSlot}
                    className="btn-secondary h-8 text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Blocked Window</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Submit Action Button */}
            <div className="pt-4 border-t border-[#E4E2DA] flex justify-end">
              <button
                type="button"
                disabled={isSavingPrefs}
                onClick={handleSavePreferences}
                className="btn-primary h-10 px-5 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <InlineButtonLoader loading={isSavingPrefs} loadingText="Saving...">
                  <Send className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}

      {showUnavailModal && matchedInstructor && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setShowUnavailModal(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3">
              <h3 className="font-serif-editorial text-xl text-[#171717]">
                Report Personal Unavailability
              </h3>
              <button
                type="button"
                onClick={() => setShowUnavailModal(false)}
                className="text-[#77766F] hover:text-[#171717] p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Affected Days
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as DayOfWeek[]).map(day => {
                    const active = disrDays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() =>
                          setDisrDays(prev =>
                            prev.includes(day)
                              ? prev.length > 1
                                ? prev.filter(x => x !== day)
                                : prev
                              : [...prev, day]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer ${
                          active
                            ? 'bg-[#171717] text-white border-[#171717]'
                            : 'bg-[#F7F6EF] text-[#57564F] border-[#E4E2DA]'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Affected Start Times (Optional — blank means whole day)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {computedTiming.periods.map(p => {
                    const st = p.split(/[–-]/)[0]?.trim() || p;
                    const active = disrSlots.includes(st);
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          setDisrSlots(prev =>
                            prev.includes(st) ? prev.filter(x => x !== st) : [...prev, st]
                          )
                        }
                        className={`px-2 py-1 rounded-md text-[11px] font-mono-tabular border cursor-pointer ${
                          active
                            ? 'bg-[#171717] text-white border-[#171717]'
                            : 'bg-[#F7F6EF] text-[#57564F] border-[#E4E2DA]'
                        }`}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Reason
                </label>
                <input
                  type="text"
                  placeholder="e.g. Academic conference / medical leave"
                  value={disrReason}
                  onChange={e => setDisrReason(e.target.value)}
                  className="input-field h-9 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E4E2DA]">
              <button
                type="button"
                onClick={() => setShowUnavailModal(false)}
                className="btn-secondary h-9 px-3.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingDisr}
                onClick={async () => {
                  if (!currentUser?.token || submittingDisr) return;
                  setSubmittingDisr(true);
                  try {
                    await reportDisruptionAndRescheduleBackend(currentUser, {
                      universityId: currentUser.institutionId,
                      disruptionType:
                        matchedInstructor.staffRole === 'lab_engineer'
                          ? 'lab_engineer_unavailable'
                          : 'instructor_unavailable',
                      affectedResourceId: matchedInstructor.id,
                      affectedDays: disrDays,
                      affectedStartTimes: disrSlots.length > 0 ? disrSlots : undefined,
                      reportOnly: true,
                      description:
                        disrReason.trim() || 'Faculty member reported temporary unavailability.'
                    });
                    setShowUnavailModal(false);
                    setDisrReason('');
                    const refreshed = await fetchAnalyticsOverviewBackend(
                      currentUser,
                      currentUser.institutionId
                    ).catch(() => null);
                    if (refreshed?.facultyMetrics) setFacultyAnalytics(refreshed.facultyMetrics);
                    showAppPopup({
                      title: 'Unavailability Submitted',
                      message:
                        'Administrators have been notified to evaluate Tabu Search rescheduling.',
                      variant: 'success'
                    });
                  } catch (err: any) {
                    showAppPopup({
                      title: 'Submission Failed',
                      message: err?.message || 'Unable to log unavailability.',
                      variant: 'error'
                    });
                  } finally {
                    setSubmittingDisr(false);
                  }
                }}
                className="btn-primary h-9 px-4 text-xs"
              >
                <InlineButtonLoader loading={submittingDisr} loadingText="Submitting...">
                  <span>Submit to Admin</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
