import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  FlaskConical,
  Plus,
  Send,
  Sliders,
  Trash2
} from 'lucide-react';
import { useInstitutionalData, institutionalStore, useWorkspaceLoadState } from '../data/store';
import {
  AuthenticatedVotingUser,
  BackendNotificationDTO,
  BackendReschedulingProposalDTO,
  DisruptionRecordDTO,
  ReschedulingProposalDetailDTO,
  fetchInstructorPreferencesBackend,
  fetchMyStaffAssignmentsApi,
  fetchNotificationsBackend,
  fetchReschedulingDisruptionsBackend,
  fetchReschedulingProposalDetailBackend,
  fetchReschedulingProposalsBackend,
  markNotificationReadBackend,
  reportDisruptionAndRescheduleBackend,
  saveInstructorPreferenceBackend,
  updateInstructorAvailabilityBackend
} from '../services/votingApi';
import { RouteType } from './SmartGridNav';
import {
  AssignmentOfferingDTO,
  DayOfWeek,
  StaffWorkloadDTO,
  computeAcademicScheduleConfig
} from '../types/institutional';
import { resolveFacultyInstructor } from '../utils/userTimetableScope';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton } from './loading';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FormField,
  IconButton,
  InfoPanel,
  Input,
  MetricCard,
  Modal,
  PageHeader,
  ProgressBar,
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
  DAY_ORDER_INDEX,
  extractScopedScheduleUpdates,
  findNextUpcomingSession,
  formatChangeTypeBadge,
  getTodayDayOfWeek,
  normalizeRoleSections
} from './role-workspaces/roleScheduleHelpers';

interface FacultyDashboardPageProps {
  currentUser: AuthenticatedVotingUser;
  subView?: 'dashboard' | 'preferences';
  onNavigate: (route: RouteType) => void;
  onUserSynced?: (user: AuthenticatedVotingUser) => void;
}

type FacultyTabId = 'overview' | 'schedule' | 'preferences' | 'updates';

export const FacultyDashboardPage: React.FC<FacultyDashboardPageProps> = ({
  currentUser,
  subView = 'dashboard',
  onNavigate
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const computedTiming = useMemo(() => computeAcademicScheduleConfig(store.timeStructure), [store.timeStructure]);
  const workingDays = useMemo<DayOfWeek[]>(
    () => (computedTiming.workingDays.length > 0 ? computedTiming.workingDays : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
    [computedTiming.workingDays]
  );
  const activeTerm = store.terms.find(t => t.status === 'active') || store.terms[0];
  const latestScenario = store.scenarios[0];

  const [activeTab, setActiveTab] = useState<FacultyTabId>(
    subView === 'preferences' ? 'preferences' : 'overview'
  );

  useEffect(() => {
    setActiveTab(prev => {
      if (subView === 'preferences') return 'preferences';
      if (prev === 'preferences') return 'overview';
      return prev;
    });
  }, [subView]);

  // Strictly match faculty record from master store (never fall back to another instructor)
  const matchedInstructor = resolveFacultyInstructor(currentUser, store.instructors);

  // Assigned sections in master schedule (matches both Lecture Instructor and Lab Engineer)
  const assignedSections = useMemo(
    () =>
      matchedInstructor
        ? store.sections.filter(
            s => s.instructorId === matchedInstructor.id || s.labEngineerId === matchedInstructor.id
          )
        : [],
    [matchedInstructor, store.sections]
  );

  const [myLoadData, setMyLoadData] = useState<{
    instructor: StaffWorkloadDTO | null;
    offerings: AssignmentOfferingDTO[];
  } | null>(null);
  const [loadingLoadData, setLoadingLoadData] = useState(false);

  // Academic updates & notifications state
  const [notifications, setNotifications] = useState<BackendNotificationDTO[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [markingNotifId, setMarkingNotifId] = useState<string | null>(null);
  const [disruptions, setDisruptions] = useState<DisruptionRecordDTO[]>([]);
  const [proposals, setProposals] = useState<BackendReschedulingProposalDTO[]>([]);
  const [proposalDetails, setProposalDetails] = useState<Record<string, ReschedulingProposalDetailDTO>>({});

  // Preferences state
  const [isSavingPrefs, setIsSavingPrefs] = useState(false);
  const [hasSavedBackendPrefs, setHasSavedBackendPrefs] = useState(false);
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
    matchedInstructor?.maxWeeklyHours || 50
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

  // Add blocked window form
  const [newBlockDay, setNewBlockDay] = useState<DayOfWeek>(workingDays[workingDays.length - 1] || 'Fri');
  const [newBlockSlot, setNewBlockSlot] = useState<string>(computedTiming.periods[0] || '9:00 – 9:50 AM');
  const [newBlockReason, setNewBlockReason] = useState<string>('');

  // Faculty Disruption Report Modal
  const [showDisruptionModal, setShowDisruptionModal] = useState(false);
  const [disruptionDays, setDisruptionDays] = useState<DayOfWeek[]>([getTodayDayOfWeek() === 'Sat' || getTodayDayOfWeek() === 'Sun' ? 'Mon' : getTodayDayOfWeek()]);
  const [disruptionReason, setDisruptionReason] = useState('');
  const [submittingDisruption, setSubmittingDisruption] = useState(false);

  const loadUpdates = useCallback(async () => {
    if (!currentUser?.token) return;
    setLoadingUpdates(true);
    try {
      const [notifRes, disRes, propRes] = await Promise.all([
        fetchNotificationsBackend(currentUser).catch(() => []),
        fetchReschedulingDisruptionsBackend(currentUser, {
          universityId: currentUser.institutionId
        }).catch(() => []),
        fetchReschedulingProposalsBackend(currentUser, currentUser.institutionId).catch(() => [])
      ]);
      setNotifications(notifRes);
      setDisruptions(disRes);
      setProposals(propRes);

      const approved = propRes
        .filter(p => p.status === 'approved' || p.status === 'published')
        .slice(0, 4);
      if (approved.length > 0) {
        const details = await Promise.all(
          approved.map(p =>
            fetchReschedulingProposalDetailBackend(currentUser, p.id).catch(() => null)
          )
        );
        const detailMap: Record<string, ReschedulingProposalDetailDTO> = {};
        details.forEach(d => {
          if (d?.id) detailMap[d.id] = d;
        });
        setProposalDetails(detailMap);
      }
    } finally {
      setLoadingUpdates(false);
    }
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser?.token) return;
    let cancelled = false;
    setLoadingLoadData(true);
    fetchMyStaffAssignmentsApi(currentUser, currentUser.institutionId)
      .then(res => {
        if (cancelled) return;
        setMyLoadData({
          instructor: res.instructor,
          offerings: res.offerings || []
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingLoadData(false);
      });
    void loadUpdates();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.token, currentUser?.institutionId, loadUpdates]);

  useEffect(() => {
    if (!matchedInstructor || !currentUser?.token) return;
    setPreferredDays(matchedInstructor.preferredDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setPreferredStartTime(matchedInstructor.preferredStartTime || '09:00');
    setPreferredEndTime(matchedInstructor.preferredEndTime || '17:00');
    setPreferCompactSchedule(matchedInstructor.preferCompactSchedule ?? true);
    setMaxWeeklyHours(matchedInstructor.maxWeeklyHours || 50);
    setMaxDailyClasses(matchedInstructor.maxDailyClasses || 3);
    setMaxConsecutiveHours(matchedInstructor.maxConsecutiveHours || 3);
    setNotes(matchedInstructor.notes || '');
    setUnavailableSlots(matchedInstructor.unavailableSlots || []);

    fetchInstructorPreferencesBackend(currentUser)
      .then(prefsList => {
        const mine = prefsList.find(p => p.instructor_id === matchedInstructor.id) || prefsList[0];
        if (mine) {
          setHasSavedBackendPrefs(true);
          if (Array.isArray(mine.preferred_days) && mine.preferred_days.length > 0) {
            setPreferredDays(mine.preferred_days as DayOfWeek[]);
          }
          if (mine.preferred_start_time) setPreferredStartTime(mine.preferred_start_time);
          if (mine.preferred_end_time) setPreferredEndTime(mine.preferred_end_time);
          if (typeof mine.prefer_compact_schedule === 'boolean') {
            setPreferCompactSchedule(mine.prefer_compact_schedule);
          }
          if (typeof mine.max_weekly_hours === 'number') setMaxWeeklyHours(mine.max_weekly_hours);
          if (typeof mine.max_daily_classes === 'number') setMaxDailyClasses(mine.max_daily_classes);
          if (typeof mine.max_consecutive_hours === 'number') {
            setMaxConsecutiveHours(mine.max_consecutive_hours);
          } else if (typeof mine.avoid_back_to_back_more_than === 'number') {
            setMaxConsecutiveHours(mine.avoid_back_to_back_more_than);
          }
          if (typeof mine.notes === 'string') setNotes(mine.notes);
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
  }, [matchedInstructor, currentUser]);

  const scopedCourseCodes = useMemo(() => {
    const codes = new Set<string>();
    assignedSections.forEach(s => {
      const c = store.courses.find(course => course.id === s.courseId);
      if (c?.code) codes.add(c.code.toUpperCase());
    });
    (myLoadData?.offerings || []).forEach(off => {
      if (off.courseCode) codes.add(off.courseCode.toUpperCase());
    });
    return codes;
  }, [assignedSections, myLoadData?.offerings, store.courses]);

  const { changeBySectionId, updates: scheduleUpdates, relevantDisruptions } = useMemo(
    () =>
      extractScopedScheduleUpdates({
        proposals,
        proposalDetails,
        disruptions,
        scopedSections: assignedSections,
        scopedCourseCodes
      }),
    [proposals, proposalDetails, disruptions, assignedSections, scopedCourseCodes]
  );

  const normalizedSessions = useMemo(
    () =>
      normalizeRoleSections({
        sections: assignedSections,
        store,
        computedTiming,
        changeBySectionId
      }),
    [assignedSections, store, computedTiming, changeBySectionId]
  );

  const scheduledSessions = useMemo(
    () => normalizedSessions.filter(s => !s.isUnscheduled),
    [normalizedSessions]
  );

  const todayDay = getTodayDayOfWeek();
  const focusDay = workingDays.includes(todayDay) ? todayDay : workingDays[0];
  const todaySessions = useMemo(
    () => scheduledSessions.filter(s => s.day === focusDay),
    [scheduledSessions, focusDay]
  );
  const nextUpcoming = useMemo(() => findNextUpcomingSession(normalizedSessions), [normalizedSessions]);

  // Stats calculation (prefers authoritative backend workload without double counting)
  const myStaffId = myLoadData?.instructor?.id || matchedInstructor?.id;
  const scheduledLectureCount = scheduledSessions.filter(s => !s.isLab).length;
  const scheduledLabCount = scheduledSessions.filter(s => s.isLab).length;
  const lectureCount = myLoadData?.offerings?.length
    ? Math.max(
        scheduledLectureCount,
        myLoadData.offerings.filter(
          o =>
            (o.requiresLecture ?? Number(o.lectureHours ?? o.lectureCredits ?? 0) > 0) &&
            o.instructorId === myStaffId
        ).length
      )
    : assignedSections.filter(
        s =>
          s.instructorId === matchedInstructor?.id &&
          s.sessionType !== 'Lab' &&
          (!s.spanSlots || s.spanSlots === 1)
      ).length;
  const labCount = myLoadData?.offerings?.length
    ? Math.max(
        scheduledLabCount,
        myLoadData.offerings.filter(
          o =>
            (o.requiresLab ?? Number(o.labHours ?? o.labCredits ?? 0) > 0) &&
            (o.labEngineerId === myStaffId || o.instructorId === myStaffId)
        ).length
      )
    : assignedSections.filter(s => s.sessionType === 'Lab' || (s.spanSlots && s.spanSlots > 1)).length;

  const labDurationHours = Math.max(1, Math.round((computedTiming.labDurationMinutes || 180) / 60));
  const totalWeeklyTeachingHours =
    myLoadData?.instructor?.currentWeeklyHours ?? lectureCount * 1 + labCount * labDurationHours;
  const effectiveCapHours = myLoadData?.instructor?.maxWeeklyHours ?? maxWeeklyHours;
  const loadPercent =
    effectiveCapHours > 0 ? Math.min(100, Math.round((totalWeeklyTeachingHours / effectiveCapHours) * 100)) : 0;

  const uniqueCourseCount = useMemo(() => {
    if (myLoadData && myLoadData.offerings.length > 0) return myLoadData.offerings.length;
    return new Set(assignedSections.map(s => s.courseId)).size;
  }, [myLoadData, assignedSections]);

  const unreadNotifsCount = notifications.filter(n => !n.is_read).length;

  const handleToggleDay = (day: DayOfWeek) => {
    setPreferredDays(prev => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter(d => d !== day) : prev;
      }
      return [...prev, day].sort((a, b) => DAY_ORDER_INDEX[a] - DAY_ORDER_INDEX[b]);
    });
  };

  const handleAddUnavailableSlot = () => {
    if (!newBlockSlot) return;
    const exists = unavailableSlots.some(
      u => u.day === newBlockDay && u.timeSlot === newBlockSlot
    );
    if (exists) {
      showAppPopup({
        title: 'Slot Already Blocked',
        message: `${newBlockDay} · ${newBlockSlot} is already in your unavailability list.`,
        variant: 'info'
      });
      return;
    }
    setUnavailableSlots(prev => [
      ...prev,
      { day: newBlockDay, timeSlot: newBlockSlot, reason: newBlockReason.trim() || 'Unavailable' }
    ]);
    setNewBlockReason('');
  };

  const handleRemoveUnavailableSlot = (index: number) => {
    setUnavailableSlots(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleSavePreferences = async () => {
    if (!matchedInstructor || isSavingPrefs) return;
    if (!currentUser?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in as faculty to save availability preferences.',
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
      setHasSavedBackendPrefs(true);
      showAppPopup({
        title: 'Availability Saved',
        message: 'Your teaching window and blocked unavailability slots have been updated.',
        variant: 'success'
      });
    } catch (err) {
      showAppPopup({
        title: 'Save Failed',
        message: err instanceof Error ? err.message : 'Unable to save instructor preferences.',
        variant: 'error'
      });
    } finally {
      setIsSavingPrefs(false);
    }
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    if (!currentUser?.token || markingNotifId) return;
    setMarkingNotifId(notificationId);
    try {
      await markNotificationReadBackend(currentUser, notificationId);
      setNotifications(prev =>
        prev.map(n => (n.id === notificationId ? { ...n, is_read: true } : n))
      );
    } catch {
      // ignore transient error
    } finally {
      setMarkingNotifId(null);
    }
  };

  const handleSubmitDisruption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingDisruption || !currentUser?.token) return;
    if (!matchedInstructor?.id) {
      showAppPopup({
        title: 'Instructor Profile Required',
        message: 'Your account is not linked to an instructor record in the current term yet.',
        variant: 'error'
      });
      return;
    }
    if (!disruptionReason.trim()) {
      showAppPopup({
        title: 'Description Required',
        message: 'Provide a concise note explaining your unavailability or rescheduling request.',
        variant: 'error'
      });
      return;
    }

    setSubmittingDisruption(true);
    try {
      await reportDisruptionAndRescheduleBackend(currentUser, {
        institutionId: currentUser.institutionId,
        disruptionType: 'instructor_unavailable',
        affectedResourceId: matchedInstructor.id,
        affectedDays: disruptionDays,
        affectedStartTimes: [],
        description: disruptionReason.trim(),
        title: `${matchedInstructor.name} Unavailability Notice`,
        autoGenerateProposal: false
      });
      setShowDisruptionModal(false);
      setDisruptionReason('');
      await loadUpdates();
      showAppPopup({
        title: 'Disruption Notice Submitted',
        message: 'Your unavailability alert has been sent to the Timetable Manager for minimal-change repair.',
        variant: 'success'
      });
    } catch (err) {
      showAppPopup({
        title: 'Submission Failed',
        message: err instanceof Error ? err.message : 'Could not report schedule disruption.',
        variant: 'error'
      });
    } finally {
      setSubmittingDisruption(false);
    }
  };

  const isLoadingInitial =
    (workspaceLoad.isLoading || (loadingLoadData && !myLoadData)) &&
    !matchedInstructor &&
    store.sections.length === 0;

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title={`Welcome, ${matchedInstructor?.name || currentUser.name}`}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowDisruptionModal(true)}
              leftIcon={<AlertTriangle className="w-3.5 h-3.5 text-[#ff4a22]" />}
            >
              Report Absence
            </Button>
            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={() => onNavigate('timetables')}
              leftIcon={<Calendar className="w-3.5 h-3.5" />}
            >
              Weekly Timetable
            </Button>
          </>
        }
      />

      {isLoadingInitial ? (
        <DashboardSkeleton showHero={false} metricCount={4} cardCount={2} />
      ) : (
        <>
          {/* Faculty Editorial Hero Strip */}
          <SummaryCard
            tone="navy"
            kicker={
              nextUpcoming
                ? nextUpcoming.statusText
                : `${activeTerm?.name || 'Active Term'} · Teaching Readiness`
            }
            title={
              nextUpcoming
                ? `Next Class: ${nextUpcoming.item.course?.code} — ${nextUpcoming.item.course?.title}`
                : 'Your Teaching Week at a Glance'
            }
            description={
              nextUpcoming
                ? `${nextUpcoming.item.day} · ${nextUpcoming.item.startTime24}–${nextUpcoming.item.endTime24} · ${
                    nextUpcoming.item.room ? `${nextUpcoming.item.room.code} (${nextUpcoming.item.room.name})` : 'Room TBA'
                  } · ${
                    nextUpcoming.item.isElectiveGroup
                      ? `${nextUpcoming.item.electiveGroupName || 'Elective Group'} (${nextUpcoming.item.enrolledCount ?? 0} enrolled)`
                      : `${nextUpcoming.item.cohort?.code || ''} Sec ${nextUpcoming.item.section.sectionNumber}`
                  }`
                : matchedInstructor
                ? `${scheduledSessions.length} scheduled sessions across ${uniqueCourseCount} assigned course offering${uniqueCourseCount === 1 ? '' : 's'}.`
                : 'Your account is active. Course offerings assigned to your staff profile will populate automatically.'
            }
            action={
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setActiveTab('preferences')}
                  leftIcon={<Sliders className="w-4 h-4" />}
                >
                  Update Availability
                </Button>
              </div>
            }
          >
            <div className="pt-4 border-t border-white/12 grid grid-cols-1 md:grid-cols-3 gap-4 items-center text-[12.5px]">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[#f9f0e5]/82">
                  <span>Weekly Workload Utilization</span>
                  <span className="font-mono-tabular font-semibold text-[#c9fcff]">
                    {totalWeeklyTeachingHours} / {effectiveCapHours} hrs ({loadPercent}%)
                  </span>
                </div>
                <ProgressBar value={loadPercent} size="sm" tone="orange" />
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[#f9f0e5]/82 md:justify-center">
                <span>Preferred Days:</span>
                <strong className="font-mono-tabular text-[#c9fcff]">
                  {preferredDays.join(' · ')}
                </strong>
              </div>

              <div className="flex items-center md:justify-end gap-2">
                <Badge tone={hasSavedBackendPrefs ? 'success' : 'neutral'} dot>
                  {hasSavedBackendPrefs ? 'Availability Saved' : 'Default Availability Window'}
                </Badge>
              </div>
            </div>
          </SummaryCard>

          {/* 4 Focused Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <MetricCard
              label="Weekly Teaching Load"
              value={`${totalWeeklyTeachingHours} hrs`}
              sublabel={`Contract cap: ${effectiveCapHours} hrs/wk`}
              accentTone="orange"
              icon={<Clock className="w-5 h-5" />}
            />
            <MetricCard
              label="Assigned Courses"
              value={uniqueCourseCount}
              sublabel={`${lectureCount} lecture block${lectureCount === 1 ? '' : 's'}`}
              accentTone="navy"
              icon={<BookOpen className="w-5 h-5" />}
            />
            <MetricCard
              label="Continuous Labs"
              value={labCount}
              sublabel={`${computedTiming.labDurationHoursLabel} uninterrupted sessions`}
              accentTone="violet"
              icon={<FlaskConical className="w-5 h-5" />}
            />
            <MetricCard
              label="Today & Updates"
              value={todaySessions.length}
              sublabel={
                unreadNotifsCount > 0 || scheduleUpdates.length > 0
                  ? `${unreadNotifsCount} unread · ${scheduleUpdates.length} timetable note${scheduleUpdates.length === 1 ? '' : 's'}`
                  : `Today (${focusDay}) · All clear`
              }
              accentTone="cyan"
              icon={<Bell className="w-5 h-5" />}
            />
          </div>

          {/* Primary Navigation Tabs */}
          <SegmentedTabs<FacultyTabId>
            value={activeTab}
            onChange={setActiveTab}
            layoutId="faculty-workspace-tabs"
            items={[
              { id: 'overview', label: 'Teaching Overview' },
              { id: 'schedule', label: 'Teaching Timetable', badge: scheduledSessions.length },
              { id: 'preferences', label: 'Availability & Preferences' },
              {
                id: 'updates',
                label: 'Academic Updates',
                badge: unreadNotifsCount + scheduleUpdates.length || undefined
              }
            ]}
          />

          {/* TAB 1: TEACHING OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-6">
                {/* Today's Focused Teaching Agenda */}
                <Card
                  title={`Today's Classes (${focusDay})`}
                  subtitle={`${todaySessions.length} scheduled teaching session${todaySessions.length === 1 ? '' : 's'} for ${focusDay}`}
                  action={
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => setActiveTab('schedule')}
                    >
                      View Full Schedule
                    </Button>
                  }
                >
                  {todaySessions.length === 0 ? (
                    <EmptyState
                      icon={<Calendar className="w-5 h-5" />}
                      title={`No Teaching Sessions on ${focusDay}`}
                      description="You have a clear teaching day today. Inspect other working days in Teaching Timetable."
                      action={
                        <Button variant="secondary" size="xs" onClick={() => setActiveTab('schedule')}>
                          Open Weekly Schedule
                        </Button>
                      }
                    />
                  ) : (
                    <div className="space-y-3">
                      {todaySessions.map(item => {
                        const changeBadge = formatChangeTypeBadge(item.changeMeta?.changeType);
                        return (
                          <div
                            key={item.section.id}
                            className={`rounded-[18px] border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              item.isLab
                                ? 'bg-[#dddcff]/35 border-[#5300ff]/25'
                                : 'bg-[#fcf7f1] border-[#062b42]/12'
                            }`}
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono-tabular text-[12px] font-bold text-[#062b42]">
                                  {item.course?.code}
                                </span>
                                <Badge tone={item.isExtendedLecture ? 'navy' : item.isLab ? 'violet' : 'cyan'}>
                                  {item.isExtendedLecture
                                    ? `Extended Lecture · ${item.durationLabel}`
                                    : item.isLab
                                    ? `Lab · ${item.durationLabel}`
                                    : `Lecture · ${item.durationLabel}`}
                                </Badge>
                                {item.isElectiveGroup && (
                                  <Badge tone="violet">Elective</Badge>
                                )}
                                {changeBadge && (
                                  <Badge tone={changeBadge.tone} dot>
                                    {changeBadge.label}
                                  </Badge>
                                )}
                              </div>
                              <div className="font-serif-editorial text-[17px] text-[#062b42] truncate">
                                {item.course?.title}
                              </div>
                              <div className="text-[12px] text-[#062b42]/72 flex flex-wrap items-center gap-3">
                                <span className="font-mono-tabular font-semibold">
                                  {item.room ? `${item.room.code} (${item.room.name})` : 'Room TBA'}
                                </span>
                                <span>·</span>
                                <span>
                                  {item.isElectiveGroup
                                    ? `${item.electiveGroupName || 'Elective Group'} (${item.enrolledCount ?? 0} enrolled)${
                                        item.sourceSectionsSummary ? ` · ${item.sourceSectionsSummary}` : ''
                                      }`
                                    : `${item.cohort?.code || ''} · Sec ${item.section.sectionNumber}`}
                                </span>
                              </div>
                            </div>

                            <div className="shrink-0 font-mono-tabular sm:text-right">
                              <div className="text-[14px] font-bold text-[#062b42]">
                                {item.startTime24} – {item.endTime24}
                              </div>
                              <div className="text-[11px] text-[#062b42]/60">
                                {item.timeWindowLabel}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>

                {/* Assigned Course Offerings & Sections */}
                <Card
                  title="Assigned Courses & Sections"
                  subtitle="Authorized lecture assignments and laboratory engineering supervision for the current term."
                  action={
                    <Badge tone="neutral">
                      {uniqueCourseCount} course{uniqueCourseCount === 1 ? '' : 's'}
                    </Badge>
                  }
                >
                  {myLoadData && myLoadData.offerings.length > 0 ? (
                    <div className="space-y-2.5">
                      {myLoadData.offerings.map(off => {
                        const isLecRole = off.instructorId === myStaffId && off.requiresLecture;
                        const isLabRole = off.labEngineerId === myStaffId && off.requiresLab;
                        return (
                          <div
                            key={off.id}
                            className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono-tabular text-[12px] font-bold text-[#062b42]">
                                  {off.courseCode}
                                </span>
                                <Badge tone={isLabRole && !isLecRole ? 'violet' : 'navy'}>
                                  {isLecRole && isLabRole
                                    ? 'Lecture & Lab'
                                    : isLabRole
                                    ? 'Lab Engineer'
                                    : off.isExtendedLecture
                                    ? 'Extended Lecture Instructor'
                                    : 'Lecture Instructor'}
                                </Badge>
                                {off.isElectiveGroup && (
                                  <Badge tone="violet">Elective Group</Badge>
                                )}
                                <span className="text-[11.5px] font-mono-tabular text-[#062b42]/70">
                                  {off.isElectiveGroup
                                    ? `${off.electiveGroupName || off.sectionCode || 'Elective'} (${off.enrolledCount ?? off.expectedStudents ?? 0} enrolled)`
                                    : off.batchCode || off.sectionCode}
                                </span>
                              </div>
                              <div className="text-[13.5px] font-semibold text-[#062b42] truncate">
                                {off.courseTitle}
                              </div>
                              {off.isElectiveGroup && off.sourceSectionsSummary && (
                                <div className="text-[11.5px] text-[#062b42]/70">
                                  Source Sections:{' '}
                                  <span className="font-mono-tabular">{off.sourceSectionsSummary}</span>
                                </div>
                              )}
                              {off.requiresLab && off.assignedLabName && (
                                <div className="text-[11.5px] text-[#062b42]/68 font-mono-tabular">
                                  Pinned Lab: {off.assignedLabName}
                                </div>
                              )}
                            </div>

                            <div className="shrink-0 font-mono-tabular text-[13px] font-bold text-[#062b42]">
                              {off.totalWeeklyHours} hrs/wk
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : assignedSections.length > 0 ? (
                    <div className="space-y-2.5">
                      {Array.from(
                        new Map(assignedSections.map(s => [`${s.courseId}-${s.studentGroupId}`, s])).values()
                      ).map(sec => {
                        const course = store.courses.find(c => c.id === sec.courseId);
                        const egId =
                          sec.electiveGroupId ||
                          (sec.studentGroupId?.startsWith('eg::') ? sec.studentGroupId.slice(4) : undefined);
                        const electiveGroup = egId
                          ? (store.electiveGroups || []).find(eg => eg.id === egId)
                          : undefined;
                        const cohort = egId
                          ? undefined
                          : store.studentGroups.find(g => g.id === sec.studentGroupId);
                        const isLabRole = sec.labEngineerId === matchedInstructor?.id && sec.instructorId !== matchedInstructor?.id;
                        return (
                          <div
                            key={sec.id}
                            className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] p-3.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono-tabular text-[12px] font-bold text-[#062b42]">
                                  {course?.code || sec.courseId}
                                </span>
                                <Badge tone={isLabRole ? 'violet' : 'navy'}>
                                  {isLabRole ? 'Lab Engineer' : 'Lecture Instructor'}
                                </Badge>
                                {egId && <Badge tone="violet">Elective Group</Badge>}
                              </div>
                              <div className="text-[13.5px] font-semibold text-[#062b42] truncate">
                                {course?.title || 'Assigned Course'}
                              </div>
                              {egId && (sec.sourceSectionsSummary || typeof electiveGroup?.sourceSectionsSummary === 'string') && (
                                <div className="text-[11.5px] text-[#062b42]/68 font-mono-tabular">
                                  Source Sections: {sec.sourceSectionsSummary || (electiveGroup?.sourceSectionsSummary as string)}
                                </div>
                              )}
                            </div>
                            <span className="font-mono-tabular text-[12px] font-semibold text-[#062b42]/75 shrink-0">
                              {egId
                                ? `${sec.electiveGroupName || electiveGroup?.name || 'Elective'} (${sec.enrolledCount ?? electiveGroup?.enrolledCount ?? 0} enrolled)`
                                : `${cohort?.code || sec.studentGroupId} · Sec ${sec.sectionNumber}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <EmptyState
                      icon={<BookOpen className="w-5 h-5" />}
                      title="No Courses Assigned Yet"
                      description="Once your department or registrar assigns sections to your faculty profile, they will list here."
                    />
                  )}
                </Card>
              </div>

              {/* Right 5 Columns: Availability Snapshot + Notifications */}
              <div className="lg:col-span-5 space-y-6">
                <Card
                  title="Availability Snapshot"
                  subtitle="Your current scheduling preferences and blocked time windows."
                  action={
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => setActiveTab('preferences')}
                    >
                      Edit
                    </Button>
                  }
                >
                  <div className="space-y-3 text-[12.5px]">
                    <div className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] divide-y divide-[#062b42]/10">
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-[#062b42]/70">Preferred Window</span>
                        <span className="font-mono-tabular font-semibold text-[#062b42]">
                          {preferredStartTime} – {preferredEndTime}
                        </span>
                      </div>
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-[#062b42]/70">Daily / Consecutive Limit</span>
                        <span className="font-mono-tabular font-semibold text-[#062b42]">
                          {maxDailyClasses} classes · {maxConsecutiveHours}h max
                        </span>
                      </div>
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-[#062b42]/70">Compact Blocks</span>
                        <Badge tone={preferCompactSchedule ? 'success' : 'neutral'}>
                          {preferCompactSchedule ? 'Preferred' : 'Flexible'}
                        </Badge>
                      </div>
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-[#062b42]/70">Blocked Windows</span>
                        <span className="font-mono-tabular font-semibold text-[#062b42]">
                          {unavailableSlots.length} slot{unavailableSlots.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>

                    {notes.trim() && (
                      <InfoPanel title="Saved Scheduling Notes">
                        {notes}
                      </InfoPanel>
                    )}
                  </div>
                </Card>

                <RoleNotificationsCard
                  title="Recent Updates"
                  subtitle="Timetable publications & approved rescheduling adjustments."
                  notifications={notifications.slice(0, 4)}
                  loading={loadingUpdates}
                  markingId={markingNotifId}
                  onMarkRead={handleMarkNotificationRead}
                  onRefresh={loadUpdates}
                />
              </div>
            </div>
          )}

          {/* TAB 2: TEACHING TIMETABLE */}
          {activeTab === 'schedule' && (
            <PersonalSchedulePanel
              title="Teaching Schedule"
              subtitle="Daily and weekly teaching slots across classrooms and continuous laboratory blocks."
              items={normalizedSessions}
              workingDays={workingDays}
              roleKind="faculty"
              isDraftTimetable={latestScenario?.status === 'draft'}
              onOpenFullMatrix={() => onNavigate('timetables')}
              fullMatrixLabel="Open Full Weekly Timetable"
            />
          )}

          {/* TAB 3: AVAILABILITY & PREFERENCES */}
          {activeTab === 'preferences' && (
            <div className="space-y-6 max-w-4xl">
              <StatusCard
                status={hasSavedBackendPrefs ? 'success' : 'info'}
                title={
                  hasSavedBackendPrefs
                    ? 'Availability Preferences Active in Solver'
                    : 'Using Default Teaching Availability Window'
                }
                description={
                  hasSavedBackendPrefs
                    ? `Preferred teaching window ${preferredStartTime}–${preferredEndTime} across ${preferredDays.join(', ')} with ${unavailableSlots.length} blocked unavailability window${unavailableSlots.length === 1 ? '' : 's'}.`
                    : 'Customize your preferred days, teaching hours, and research/committee blocks below, then save to sync with the timetable optimizer.'
                }
              />

              <Card
                title="Teaching Availability & Constraints"
                subtitle="Specify when you are available for lectures, laboratory supervision, and compact teaching blocks."
                footer={
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[12px] text-[#062b42]/68">
                      Changes persist directly to Supabase and inform future optimization sweeps.
                    </span>
                    <Button
                      variant="primary"
                      fillStyle="filled"
                      loading={isSavingPrefs}
                      loadingText="Saving Availability..."
                      disabled={!matchedInstructor}
                      onClick={handleSavePreferences}
                      leftIcon={<Send className="w-4 h-4" />}
                    >
                      Save Availability
                    </Button>
                  </div>
                }
              >
                <div className="space-y-6">
                  {/* Preferred Teaching Days */}
                  <div className="space-y-2">
                    <label className="block text-[12px] font-semibold text-[#062b42]">
                      Preferred Teaching Days
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {workingDays.map(day => {
                        const isSelected = preferredDays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => handleToggleDay(day)}
                            className={`px-3.5 py-2 rounded-xl text-[12.5px] font-semibold transition-colors cursor-pointer border inline-flex items-center gap-1.5 ${
                              isSelected
                                ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/16 hover:border-[#062b42]/38'
                            }`}
                          >
                            {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-[#c9fcff]" />}
                            <span>{day}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Preferred Teaching Window & Compactness */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-5 border-t border-[#062b42]/10 items-end">
                    <FormField label="Preferred Start Time" htmlFor="faculty-pref-start">
                      <Input
                        id="faculty-pref-start"
                        type="time"
                        value={preferredStartTime}
                        onChange={e => setPreferredStartTime(e.target.value)}
                        className="font-mono-tabular"
                      />
                    </FormField>

                    <FormField label="Preferred End Time" htmlFor="faculty-pref-end">
                      <Input
                        id="faculty-pref-end"
                        type="time"
                        value={preferredEndTime}
                        onChange={e => setPreferredEndTime(e.target.value)}
                        className="font-mono-tabular"
                      />
                    </FormField>

                    <div className="rounded-2xl border border-[#062b42]/14 bg-[#fcf7f1] px-4 py-2.5 flex items-center justify-between gap-3 h-[42px]">
                      <Switch
                        checked={preferCompactSchedule}
                        onChange={setPreferCompactSchedule}
                        label="Compact Daily Blocks"
                      />
                    </div>
                  </div>

                  {/* Weekly / Daily / Consecutive Caps */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-5 border-t border-[#062b42]/10">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[12px] font-semibold text-[#062b42]">
                        <span>Max Weekly Teaching Load</span>
                        <span className="font-mono-tabular text-[#ff4a22]">{maxWeeklyHours} hrs</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={50}
                        step={1}
                        value={maxWeeklyHours}
                        onChange={e => setMaxWeeklyHours(Number(e.target.value))}
                        className="w-full accent-[#ff4a22]"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[12px] font-semibold text-[#062b42]">
                        <span>Max Daily Classes</span>
                        <span className="font-mono-tabular text-[#5300ff]">{maxDailyClasses} / day</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={8}
                        step={1}
                        value={maxDailyClasses}
                        onChange={e => setMaxDailyClasses(Number(e.target.value))}
                        className="w-full accent-[#5300ff]"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-[12px] font-semibold text-[#062b42]">
                        Max Consecutive Hours
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[2, 3, 4, 5].map(hours => (
                          <button
                            key={hours}
                            type="button"
                            onClick={() => setMaxConsecutiveHours(hours)}
                            className={`px-3 py-1.5 rounded-xl text-[12px] font-mono-tabular font-semibold border cursor-pointer transition-colors ${
                              maxConsecutiveHours === hours
                                ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/14 hover:border-[#062b42]/35'
                            }`}
                          >
                            {hours}h
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Scheduling Notes */}
                  <FormField
                    label="Scheduling & Research Notes (Optional)"
                    htmlFor="faculty-sched-notes"
                    hint="Share research lab hours, thesis supervision windows, or committee commitments."
                  >
                    <Textarea
                      id="faculty-sched-notes"
                      rows={2}
                      maxLength={500}
                      placeholder="Note research commitments, office hour clustering preferences, or lab coordination notes..."
                      value={notes}
                      onChange={e => setNotes(e.target.value)}
                    />
                  </FormField>

                  {/* Blocked Unavailability Windows */}
                  <div className="space-y-3 pt-5 border-t border-[#062b42]/10">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-[13.5px] font-semibold text-[#062b42]">
                          Blocked Unavailability &amp; Research Windows
                        </h4>
                        <p className="text-[12px] text-[#062b42]/65">
                          Time slots where you cannot be scheduled for classes or laboratory supervision.
                        </p>
                      </div>
                      <Badge tone="neutral">{unavailableSlots.length} blocked</Badge>
                    </div>

                    {unavailableSlots.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-[#062b42]/18 bg-[#fcf7f1] px-4 py-4 text-[12.5px] text-[#062b42]/65">
                        No unavailable slots configured. Add a blocked window below if you have recurring commitments.
                      </div>
                    ) : (
                      <div className="border border-[#062b42]/14 rounded-2xl divide-y divide-[#062b42]/10 overflow-hidden bg-white">
                        {unavailableSlots.map((slot, idx) => (
                          <div
                            key={`${slot.day}-${slot.timeSlot}-${idx}`}
                            className="px-4 py-3 flex items-center justify-between gap-3 text-[12.5px]"
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <Badge tone="navy">{slot.day}</Badge>
                              <span className="font-mono-tabular font-semibold text-[#062b42]">
                                {slot.timeSlot}
                              </span>
                              {slot.reason && (
                                <span className="text-[#062b42]/68 truncate">· {slot.reason}</span>
                              )}
                            </div>
                            <IconButton
                              aria-label="Remove unavailable slot"
                              variant="destructive"
                              size="sm"
                              icon={<Trash2 className="w-3.5 h-3.5" />}
                              onClick={() => handleRemoveUnavailableSlot(idx)}
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Add New Block Form */}
                    <div className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] p-4 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <FormField label="Day" htmlFor="faculty-block-day">
                          <div className="w-full min-w-0">
                            <Select
                              id="faculty-block-day"
                              size="sm"
                              value={newBlockDay}
                              onChange={e => setNewBlockDay(e.target.value as DayOfWeek)}
                            >
                              {workingDays.map(d => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </Select>
                          </div>
                        </FormField>

                        <FormField label="Time Slot" htmlFor="faculty-block-slot">
                          <div className="w-full min-w-0">
                            <Select
                              id="faculty-block-slot"
                              size="sm"
                              value={newBlockSlot}
                              onChange={e => setNewBlockSlot(e.target.value)}
                              className="font-mono-tabular"
                            >
                              {computedTiming.periods.map(p => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </Select>
                          </div>
                        </FormField>

                        <FormField label="Reason (Optional)" htmlFor="faculty-block-reason">
                          <Input
                            id="faculty-block-reason"
                            size="sm"
                            placeholder="e.g. Research Lab / Committee"
                            value={newBlockReason}
                            onChange={e => setNewBlockReason(e.target.value)}
                          />
                        </FormField>
                      </div>

                      <div className="flex justify-end">
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={handleAddUnavailableSlot}
                          leftIcon={<Plus className="w-3.5 h-3.5" />}
                        >
                          Add Blocked Window
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>
            </div>
          )}

          {/* TAB 4: ACADEMIC UPDATES & DISRUPTIONS */}
          {activeTab === 'updates' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-6">
                <RoleNotificationsCard
                  notifications={notifications}
                  loading={loadingUpdates}
                  markingId={markingNotifId}
                  onMarkRead={handleMarkNotificationRead}
                  onRefresh={loadUpdates}
                />
              </div>

              <div className="lg:col-span-5 space-y-6">
                <Card
                  title="Timetable Changes & Disruptions"
                  subtitle="Approved rescheduling moves and unavailability notices affecting your classes."
                  action={
                    <Button
                      variant="primary"
                      size="xs"
                      onClick={() => setShowDisruptionModal(true)}
                      leftIcon={<AlertTriangle className="w-3.5 h-3.5" />}
                    >
                      Report Absence
                    </Button>
                  }
                >
                  {scheduleUpdates.length === 0 && relevantDisruptions.length === 0 ? (
                    <EmptyState
                      icon={<CheckCircle2 className="w-5 h-5" />}
                      title="No Schedule Changes Pending"
                      description="All of your assigned classes match the active published timetable with zero disruptions."
                    />
                  ) : (
                    <div className="space-y-3">
                      {scheduleUpdates.map(upd => {
                        const badge = formatChangeTypeBadge(upd.changeType);
                        return (
                          <div
                            key={upd.id}
                            className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] p-3.5 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono-tabular text-[12px] font-bold text-[#062b42]">
                                {upd.courseCode}
                              </span>
                              {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
                            </div>
                            <div className="text-[13px] font-semibold text-[#062b42]">
                              {upd.summary}
                            </div>
                            {upd.reason && (
                              <p className="text-[12px] text-[#062b42]/70">{upd.reason}</p>
                            )}
                          </div>
                        );
                      })}

                      {relevantDisruptions.map(dis => (
                        <div
                          key={dis.id}
                          className="rounded-2xl border border-[#d97706]/30 bg-[#fef3c7]/55 p-3.5 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12.5px] font-semibold text-[#92400e]">
                              {dis.title || dis.resourceLabel || 'Submitted Disruption'}
                            </span>
                            <Badge tone="warning">{dis.status}</Badge>
                          </div>
                          <p className="text-[12px] text-[#92400e]/85">{dis.description}</p>
                          {dis.affected_days?.length > 0 && (
                            <div className="text-[11px] font-mono-tabular text-[#92400e]/75">
                              Affected Days: {dis.affected_days.join(', ')}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          )}
        </>
      )}

      {/* Faculty Disruption / Absence Modal */}
      <Modal
        open={showDisruptionModal}
        onClose={() => {
          if (!submittingDisruption) setShowDisruptionModal(false);
        }}
        title="Report Faculty Unavailability / Schedule Conflict"
        subtitle="Submit an unavailability notice to the Timetable Manager for minimal-perturbation rescheduling."
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={submittingDisruption}
              onClick={() => setShowDisruptionModal(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              loading={submittingDisruption}
              loadingText="Submitting..."
              onClick={handleSubmitDisruption}
              leftIcon={<Send className="w-3.5 h-3.5" />}
            >
              Submit Notice
            </Button>
          </>
        }
      >
        <form onSubmit={handleSubmitDisruption} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-[12px] font-semibold text-[#062b42]">
              Affected Day(s)
            </label>
            <div className="flex flex-wrap gap-2">
              {workingDays.map(day => {
                const selected = disruptionDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() =>
                      setDisruptionDays(prev =>
                        prev.includes(day)
                          ? prev.length > 1
                            ? prev.filter(d => d !== day)
                            : prev
                          : [...prev, day]
                      )
                    }
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold border cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#ff4a22] text-[#f9f0e5] border-[#ff4a22]'
                        : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/14'
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          <FormField
            label="Reason & Preferred Alternative Window"
            htmlFor="faculty-disruption-reason"
            required
          >
            <Textarea
              id="faculty-disruption-reason"
              rows={3}
              required
              placeholder="Explain the absence, conference travel, or laboratory conflict and note preferred replacement days..."
              value={disruptionReason}
              onChange={e => setDisruptionReason(e.target.value)}
            />
          </FormField>
        </form>
      </Modal>
    </div>
  );
};
