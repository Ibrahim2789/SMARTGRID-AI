import React, { useState, useEffect, useMemo } from 'react';
import { RouteType } from './SmartGridNav';
import { useInstitutionalData, institutionalStore, useWorkspaceLoadState } from '../data/store';
import {
  TimetableScenario,
  computeAcademicScheduleConfig,
  getCoveredPeriodsForAssignment
} from '../types/institutional';
import {
  ThumbsUp,
  MessageSquarePlus,
  ArrowRight,
  Calendar,
  Search,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  GitCompare,
  Plus,
  X,
  BarChart3,
  History,
  UserCheck,
  FileCheck2,
  Eye,
  Clock,
  Sparkles,
  Award,
  Layers,
  ShieldAlert,
  Scale
} from 'lucide-react';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton, TableSkeleton, InlineButtonLoader } from './loading';
import {
  getStoredUser,
  AuthenticatedVotingUser,
  BackendAnalyticsOverviewDTO,
  BackendOptimizationRunHistoryDTO,
  BackendReschedulingProposalDTO,
  ValidationReportDTO,
  createFeedbackProposalBackend,
  voteFeedbackProposalBackend,
  restoreTimetableBackend,
  fetchInstitutionWorkspace,
  fetchAnalyticsOverviewBackend,
  fetchOptimizationRunsBackend,
  fetchValidationReportsApi,
  fetchReschedulingProposalsBackend,
  fetchReschedulingHistoryBackend
} from '../services/votingApi';
import { isDepartmentAdminRole, getAuthorizedDepartmentId } from '../utils/userTimetableScope';

interface FeedbackScreenProps {
  onNavigate: (route: RouteType) => void;
  currentUser?: any;
}

type InsightTab = 'analytics' | 'history';

interface VersionSessionDiff {
  courseLabel: string;
  sectionLabel: string;
  changeType: 'Moved' | 'Added' | 'Removed';
  baselineSlot: string;
  targetSlot: string;
}

function buildScenarioDiffs(
  target: TimetableScenario,
  baseline: TimetableScenario | undefined,
  courses: Array<{ id: string; code: string; title: string }>,
  rooms: Array<{ id: string; code: string }>,
  sections: Array<{ id: string; courseId: string; sectionNumber: string }>
): VersionSessionDiff[] {
  if (!baseline || target.id === baseline.id) return [];

  const diffs: VersionSessionDiff[] = [];
  const roomMap = new Map(rooms.map(r => [r.id, r.code]));
  const courseMap = new Map(courses.map(c => [c.id, c]));
  const secMap = new Map(sections.map(s => [s.id, s]));

  // Prefer structured timetableEntries when available for accurate comparison
  const targetEntries = target.timetableEntries || [];
  const baseEntries = baseline.timetableEntries || [];

  if (targetEntries.length > 0 || baseEntries.length > 0) {
    const keyOf = (e: Record<string, unknown>) =>
      `${String(e.course_session_id || e.sectionId || '')}::${String(e.meeting_index ?? 0)}`;
    const fmt = (e: Record<string, unknown>) => {
      const day = String(e.day_of_week || e.day || '');
      const st = String(e.start_time || e.timeSlot || '');
      const rId = String(e.classroom_id || e.laboratory_id || e.roomId || '');
      const rCode = roomMap.get(rId) || String(e.room_code || rId || 'Room');
      return `${day} ${st} (${rCode})`.trim();
    };

    const tMap = new Map(targetEntries.map(e => [keyOf(e), e]));
    const bMap = new Map(baseEntries.map(e => [keyOf(e), e]));
    const allKeys = new Set([...tMap.keys(), ...bMap.keys()]);

    allKeys.forEach(k => {
      const t = tMap.get(k);
      const b = bMap.get(k);
      if (t && !b) {
        diffs.push({
          courseLabel: String(t.course_code || t.courseCode || 'Course'),
          sectionLabel: String(t.section_code || t.sectionCode || 'Section'),
          changeType: 'Added',
          baselineSlot: 'Unplaced',
          targetSlot: fmt(t)
        });
      } else if (!t && b) {
        diffs.push({
          courseLabel: String(b.course_code || b.courseCode || 'Course'),
          sectionLabel: String(b.section_code || b.sectionCode || 'Section'),
          changeType: 'Removed',
          baselineSlot: fmt(b),
          targetSlot: 'Unplaced'
        });
      } else if (t && b) {
        const bStr = fmt(b);
        const tStr = fmt(t);
        if (bStr !== tStr) {
          diffs.push({
            courseLabel: String(t.course_code || b.course_code || 'Course'),
            sectionLabel: String(t.section_code || b.section_code || 'Section'),
            changeType: 'Moved',
            baselineSlot: bStr,
            targetSlot: tStr
          });
        }
      }
    });
    return diffs;
  }

  // Fallback: compare assignment maps
  const allSecIds = new Set([
    ...Object.keys(target.assignments || {}),
    ...Object.keys(baseline.assignments || {})
  ]);
  allSecIds.forEach(secId => {
    const t = target.assignments?.[secId];
    const b = baseline.assignments?.[secId];
    const sec = secMap.get(secId);
    const course = sec ? courseMap.get(sec.courseId) : undefined;
    const courseLabel = course?.code || secId;
    const sectionLabel = sec?.sectionNumber || 'Sec';

    const fmtA = (a?: typeof t) =>
      a
        ? `${a.day} ${a.continuousTimeLabel || a.timeSlot} (${roomMap.get(a.roomId) || a.roomId})`
        : 'Unplaced';

    if (t && !b) {
      diffs.push({
        courseLabel,
        sectionLabel,
        changeType: 'Added',
        baselineSlot: 'Unplaced',
        targetSlot: fmtA(t)
      });
    } else if (!t && b) {
      diffs.push({
        courseLabel,
        sectionLabel,
        changeType: 'Removed',
        baselineSlot: fmtA(b),
        targetSlot: 'Unplaced'
      });
    } else if (t && b) {
      const bStr = fmtA(b);
      const tStr = fmtA(t);
      if (bStr !== tStr) {
        diffs.push({
          courseLabel,
          sectionLabel,
          changeType: 'Moved',
          baselineSlot: bStr,
          targetSlot: tStr
        });
      }
    }
  });

  return diffs;
}

export const FeedbackScreen: React.FC<FeedbackScreenProps> = ({ onNavigate, currentUser }) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const computedTiming = computeAcademicScheduleConfig(store.timeStructure);
  const polls = store.feedbackPolls || [];

  const effectiveAuthUser = currentUser?.token ? (currentUser as AuthenticatedVotingUser) : getStoredUser();
  const isDeptAdmin = isDepartmentAdminRole(effectiveAuthUser);
  const authorizedDeptId = getAuthorizedDepartmentId(effectiveAuthUser);

  const [activeTab, setActiveTab] = useState<InsightTab>(() => {
    try {
      const saved = sessionStorage.getItem('smartgrid_insight_tab');
      if (saved === 'analytics' || saved === 'history') {
        return saved;
      }
      if (saved === 'optimization') {
        return 'history';
      }
    } catch {}
    return 'analytics';
  });

  useEffect(() => {
    const handleTabEvent = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail === 'analytics' || custom.detail === 'history') {
        setActiveTab(custom.detail);
      } else if (custom.detail === 'optimization') {
        setActiveTab('history');
      }
    };
    window.addEventListener('smartgrid:insight-tab', handleTabEvent);
    return () => window.removeEventListener('smartgrid:insight-tab', handleTabEvent);
  }, []);

  const handleSwitchScreen = (tab: InsightTab) => {
    setActiveTab(tab);
    try {
      sessionStorage.setItem('smartgrid_insight_tab', tab);
      window.dispatchEvent(new CustomEvent('smartgrid:insight-tab', { detail: tab }));
    } catch {}
  };

  // =========================================================================
  // SCREEN 1 STATE: SCHEDULE ANALYTICS FILTERS & EXPANDABLE ROOM ROWS
  // =========================================================================
  const [selectedTermId, setSelectedTermId] = useState<string>('ALL');
  const [selectedDeptId, setSelectedDeptId] = useState<string>(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'ALL'
  );
  const [roomSearch, setRoomSearch] = useState<string>('');
  const [roomTypeFilter, setRoomTypeFilter] = useState<'ALL' | 'lecture' | 'lab'>('ALL');
  const [roomSortBy, setRoomSortBy] = useState<'occupancy' | 'code' | 'capacity'>('occupancy');
  const [expandedRoomId, setExpandedRoomId] = useState<string | null>(null);
  const [showBatchFairnessTable, setShowBatchFairnessTable] = useState<boolean>(false);
  const [backendAnalytics, setBackendAnalytics] = useState<BackendAnalyticsOverviewDTO | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  useEffect(() => {
    if (isDeptAdmin && authorizedDeptId && selectedDeptId !== authorizedDeptId) {
      setSelectedDeptId(authorizedDeptId);
    }
  }, [isDeptAdmin, authorizedDeptId, selectedDeptId]);

  useEffect(() => {
    if (activeTab !== 'analytics') return;
    const authUser = currentUser?.token ? (currentUser as AuthenticatedVotingUser) : getStoredUser();
    if (!authUser?.token) return;
    const instId =
      store.institutionProfile?.id ||
      authUser.institutionId ||
      institutionalStore.getCurrentInstitutionId();
    const deptScope =
      isDeptAdmin && authorizedDeptId
        ? authorizedDeptId
        : selectedDeptId !== 'ALL'
        ? selectedDeptId
        : undefined;
    let cancelled = false;
    setLoadingAnalytics(true);
    fetchAnalyticsOverviewBackend(authUser, instId, deptScope)
      .then(data => {
        if (!cancelled) setBackendAnalytics(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingAnalytics(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, currentUser?.token, store.institutionProfile?.id, selectedDeptId, isDeptAdmin, authorizedDeptId]);

  // =========================================================================
  // SCREEN 2 STATE: SCHEDULE HISTORY, OPTIMIZATION ARCHIVE, RESCHEDULING & PROPOSALS
  // =========================================================================
  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'published' | 'draft' | 'archived'>('ALL');
  const [comparingScenarioId, setComparingScenarioId] = useState<string | null>(null);
  const [expandedPollId, setExpandedPollId] = useState<string | null>(null);
  const [proposalSearch, setProposalSearch] = useState<string>('');
  const [proposalCategoryFilter, setProposalCategoryFilter] = useState<string>('ALL');
  const [showNewProposalModal, setShowNewProposalModal] = useState<boolean>(false);
  const [isSubmittingProposal, setIsSubmittingProposal] = useState(false);
  const [votingPollKey, setVotingPollKey] = useState<string | null>(null);
  const [restoringScenarioId, setRestoringScenarioId] = useState<string | null>(null);

  const [optRuns, setOptRuns] = useState<BackendOptimizationRunHistoryDTO[]>([]);
  const [optScores, setOptScores] = useState<Array<Record<string, unknown>>>([]);
  const [historyValidationReports, setHistoryValidationReports] = useState<ValidationReportDTO[]>([]);
  const [reschedulingProposals, setReschedulingProposals] = useState<BackendReschedulingProposalDTO[]>([]);
  const [reschedulingHistory, setReschedulingHistory] = useState<Array<Record<string, unknown>>>([]);
  const [loadingHistoryData, setLoadingHistoryData] = useState<boolean>(false);
  const [expandedRescheduleId, setExpandedRescheduleId] = useState<string | null>(null);
  const [pendingOpenVersionId, setPendingOpenVersionId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('smartgrid_history_selected_version');
    } catch {
      return null;
    }
  });
  const [inspectedRecord, setInspectedRecord] = useState<{
    scenario?: TimetableScenario;
    run?: BackendOptimizationRunHistoryDTO;
    score?: Record<string, unknown>;
    validation?: ValidationReportDTO;
  } | null>(null);

  // Proposal Form State (inside Modal)
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Student Wellbeing');
  const [targetSlot, setTargetSlot] = useState('12:00 - 13:00');
  const [submittedBy, setSubmittedBy] = useState('Academic Department Representative');
  const [description, setDescription] = useState('');

  useEffect(() => {
    const handleOpenVersion = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail) {
        setPendingOpenVersionId(custom.detail);
      }
    };
    window.addEventListener('smartgrid:history-open-version', handleOpenVersion);
    return () => window.removeEventListener('smartgrid:history-open-version', handleOpenVersion);
  }, []);

  useEffect(() => {
    if (activeTab !== 'history') return;
    const authUser = currentUser?.token ? (currentUser as AuthenticatedVotingUser) : getStoredUser();
    if (!authUser?.token) return;
    const instId =
      store.institutionProfile?.id ||
      authUser.institutionId ||
      institutionalStore.getCurrentInstitutionId();
    let cancelled = false;
    setLoadingHistoryData(true);

    Promise.allSettled([
      fetchOptimizationRunsBackend(authUser, instId),
      fetchValidationReportsApi(authUser, instId),
      fetchReschedulingProposalsBackend(authUser, instId),
      fetchReschedulingHistoryBackend(authUser, instId)
    ])
      .then(([runsRes, valRes, reschedPropRes, reschedHistRes]) => {
        if (cancelled) return;
        if (runsRes.status === 'fulfilled') {
          setOptRuns(runsRes.value.runs || []);
          setOptScores(runsRes.value.scores || []);
        }
        if (valRes.status === 'fulfilled') {
          setHistoryValidationReports(valRes.value.reports || []);
        }
        if (reschedPropRes.status === 'fulfilled') {
          setReschedulingProposals(reschedPropRes.value || []);
        }
        if (reschedHistRes.status === 'fulfilled') {
          setReschedulingHistory(reschedHistRes.value || []);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHistoryData(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, currentUser?.token, store.institutionProfile?.id]);

  // Auto-open historical record when navigated directly from post-generation summary
  useEffect(() => {
    if (activeTab !== 'history' || !pendingOpenVersionId) return;
    const matchedScenario = store.scenarios.find(s => s.id === pendingOpenVersionId);
    const matchedRun = optRuns.find(
      r => r.timetable_version_id === pendingOpenVersionId || r.id === pendingOpenVersionId
    );
    if (!matchedScenario && !matchedRun && loadingHistoryData) return;

    if (matchedScenario || matchedRun) {
      const targetVersionId = matchedScenario?.id || matchedRun?.timetable_version_id || '';
      const matchedScore = matchedRun
        ? optScores.find(sc => String(sc.optimization_run_id || '') === matchedRun.id)
        : undefined;
      const matchedVal = targetVersionId
        ? historyValidationReports.find(v => v.timetable_version_id === targetVersionId)
        : undefined;
      setInspectedRecord({
        scenario: matchedScenario,
        run: matchedRun,
        score: matchedScore,
        validation: matchedVal
      });
    }
    setPendingOpenVersionId(null);
    try {
      sessionStorage.removeItem('smartgrid_history_selected_version');
    } catch {}
  }, [
    activeTab,
    pendingOpenVersionId,
    store.scenarios,
    optRuns,
    optScores,
    historyValidationReports,
    loadingHistoryData
  ]);

  const triggerNotice = (msg: string) => {
    showAppPopup({
      title: 'Schedule Updated',
      message: msg,
      variant: 'success'
    });
  };

  const resolveAuthUser = (): AuthenticatedVotingUser | null => {
    if (currentUser?.token) return currentUser as AuthenticatedVotingUser;
    return getStoredUser();
  };

  const handleSubmitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingProposal) return;
    if (!title.trim() || !description.trim()) return;
    const authUser = resolveAuthUser();
    const instId =
      store.institutionProfile?.id ||
      authUser?.institutionId ||
      institutionalStore.getCurrentInstitutionId();

    if (!authUser?.token) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to publish schedule proposals to Supabase.',
        variant: 'error'
      });
      return;
    }

    setIsSubmittingProposal(true);
    try {
      const res = await createFeedbackProposalBackend(authUser, {
        universityId: instId,
        title: title.trim(),
        category,
        targetSlot,
        description: description.trim()
      });
      const created = (res.proposal || {}) as Record<string, unknown>;
      const rawStatus = String(created.status || 'Active');
      const createdDate = String(created.createdAt || created.created_at || new Date().toISOString());
      institutionalStore.upsertFeedbackPoll({
        id: String(created.id || `poll-${Date.now()}`),
        title: String(created.title || title.trim()),
        category: String(created.category || category) as
          | 'Timing'
          | 'Break Duration'
          | 'Lab Continuity'
          | 'Workload Balance',
        targetSlot: String(created.targetSlot || created.target_slot || targetSlot),
        submittedBy: String(
          created.submittedBy || created.submitted_by || submittedBy.trim() || authUser.name || 'Campus Stakeholder'
        ),
        description: String(created.description || description.trim()),
        status: (rawStatus === 'Open' ? 'Active' : rawStatus) as 'Active' | 'Under Review' | 'Implemented',
        votesApprove: Number(created.votesApprove ?? created.votes_approve ?? 1),
        votesRevise: Number(created.votesRevise ?? created.votes_revise ?? 0),
        createdAt: createdDate.split('T')[0]
      });
      setTitle('');
      setDescription('');
      setShowNewProposalModal(false);
      triggerNotice('Saved new schedule adjustment proposal to Supabase.');
    } catch (err: any) {
      showAppPopup({
        title: 'Failed to Publish Proposal',
        message: err?.message || 'Unable to save schedule proposal to Supabase.',
        variant: 'error'
      });
    } finally {
      setIsSubmittingProposal(false);
    }
  };

  const handleRestoreVersion = async (scenarioId: string, scenarioName: string, version: string) => {
    if (restoringScenarioId) return;
    const authUser = resolveAuthUser();
    const instId =
      store.institutionProfile?.id ||
      authUser?.institutionId ||
      institutionalStore.getCurrentInstitutionId();
    if (!authUser?.token) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to restore a timetable version in Supabase.',
        variant: 'error'
      });
      return;
    }

    setRestoringScenarioId(scenarioId);
    try {
      await restoreTimetableBackend(authUser, scenarioId);
      const workspace = await fetchInstitutionWorkspace(authUser, instId);
      institutionalStore.hydrateFromWorkspacePayload(instId, workspace, authUser.id);
      triggerNotice(`Restored ${version} (${scenarioName}) as the active published timetable baseline in Supabase.`);
    } catch (err: any) {
      showAppPopup({
        title: 'Restore Failed',
        message: err?.message || 'Unable to restore timetable baseline in Supabase.',
        variant: 'error'
      });
    } finally {
      setRestoringScenarioId(null);
    }
  };

  // =========================================================================
  // COMPUTED DATA FOR SCREEN 1: SCHEDULE ANALYTICS (TIMETABLE QUALITY FOCUS)
  // =========================================================================
  const days =
    computedTiming.workingDays.length > 0
      ? computedTiming.workingDays
      : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const periods = computedTiming.periods;

  const scopedSections = useMemo(() => {
    return store.sections.filter(sec => {
      if (selectedTermId !== 'ALL' && sec.termId !== selectedTermId) {
        return false;
      }
      if (selectedDeptId !== 'ALL') {
        const course = store.courses.find(c => c.id === sec.courseId);
        const group = store.studentGroups.find(g => g.id === sec.studentGroupId);
        const prog = store.programs.find(p => p.id === group?.programId);
        const dept = store.departments.find(d => d.id === selectedDeptId);
        const matchesCourseDept = course?.departmentId === selectedDeptId;
        const matchesProgDept = prog?.departmentId === selectedDeptId;
        const matchesGroupCode = dept && group?.departmentCode === dept.code;
        if (!matchesCourseDept && !matchesProgDept && !matchesGroupCode) {
          return false;
        }
      }
      return true;
    });
  }, [store.sections, store.courses, store.studentGroups, store.programs, store.departments, selectedTermId, selectedDeptId]);

  const scopedScheduled = useMemo(
    () => scopedSections.filter(s => Boolean(s.assignedSlot)),
    [scopedSections]
  );

  const scopedLecturesCount = useMemo(
    () =>
      scopedScheduled.filter(
        s => s.sessionType !== 'Lab' && (!s.spanSlots || s.spanSlots === 1)
      ).length,
    [scopedScheduled]
  );

  const scopedLabsCount = useMemo(
    () =>
      scopedScheduled.filter(
        s => s.sessionType === 'Lab' || (s.spanSlots && s.spanSlots > 1)
      ).length,
    [scopedScheduled]
  );

  const coveragePct =
    scopedSections.length > 0
      ? Math.round((scopedScheduled.length / scopedSections.length) * 100)
      : 100;

  const dailyRows = useMemo(() => {
    return days.map(day => {
      const daySections = scopedScheduled.filter(s => s.assignedSlot?.day === day);
      const dayLectures = daySections.filter(
        s => s.sessionType !== 'Lab' && (!s.spanSlots || s.spanSlots === 1)
      ).length;
      const dayLabs = daySections.filter(
        s => s.sessionType === 'Lab' || (s.spanSlots && s.spanSlots > 1)
      ).length;
      const activeCohortsCount = new Set(daySections.map(s => s.studentGroupId)).size;

      const occupiedPeriods = new Set<string>();
      daySections.forEach(sec => {
        if (!sec.assignedSlot) return;
        const span =
          sec.assignedSlot.spanSlots ||
          sec.spanSlots ||
          (sec.sessionType === 'Lab' ? computedTiming.labSpanSlots || 3 : 1);
        const covered = getCoveredPeriodsForAssignment(
          sec.assignedSlot.timeSlot,
          span,
          store.timeStructure,
          day
        );
        covered.forEach(p => occupiedPeriods.add(p));
      });

      const openStudyWindows = Math.max(0, periods.length - occupiedPeriods.size);
      const targetDailyCapacity = Math.max(1, Math.ceil(scopedScheduled.length / days.length) * 1.25);
      const loadPct = Math.min(
        100,
        Math.max(12, Math.round((daySections.length / targetDailyCapacity) * 100))
      );

      return {
        day,
        totalSessions: daySections.length,
        dayLectures,
        dayLabs,
        activeCohortsCount,
        openStudyWindows,
        loadPct
      };
    });
  }, [days, periods.length, scopedScheduled, computedTiming.labSpanSlots, store.timeStructure]);

  const totalWeeklySlotsPerRoom = Math.max(1, days.length * periods.length);
  const allRoomStats = useMemo(() => {
    return store.rooms.map(room => {
      const assignedSections = scopedScheduled.filter(
        s => s.assignedSlot?.roomId === room.id
      );
      const occupiedSlotHours = assignedSections.reduce((sum, sec) => {
        const isLab = sec.sessionType === 'Lab' || (sec.spanSlots && sec.spanSlots > 1);
        return sum + (isLab ? computedTiming.labSpanSlots || 3 : 1);
      }, 0);

      const rawPct = Math.round((occupiedSlotHours / totalWeeklySlotsPerRoom) * 100);
      const utilPct = assignedSections.length > 0 ? Math.min(100, Math.max(15, rawPct)) : 0;

      return {
        ...room,
        assignedSections,
        occupiedSlotHours,
        utilPct
      };
    });
  }, [store.rooms, scopedScheduled, totalWeeklySlotsPerRoom, computedTiming.labSpanSlots]);

  const filteredRoomStats = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    return allRoomStats
      .filter(r => {
        if (roomTypeFilter === 'lecture' && r.type === 'lab') return false;
        if (roomTypeFilter === 'lab' && r.type !== 'lab') return false;
        if (!q) return true;
        return (
          r.code.toLowerCase().includes(q) ||
          r.name.toLowerCase().includes(q) ||
          r.type.toLowerCase().includes(q) ||
          r.equipment.some(eq => eq.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (roomSortBy === 'occupancy') return b.utilPct - a.utilPct;
        if (roomSortBy === 'capacity') return b.capacity - a.capacity;
        return a.code.localeCompare(b.code);
      });
  }, [allRoomStats, roomSearch, roomTypeFilter, roomSortBy]);

  const lectureRoomsStats = useMemo(() => allRoomStats.filter(r => r.type !== 'lab'), [allRoomStats]);
  const labRoomsStats = useMemo(() => allRoomStats.filter(r => r.type === 'lab'), [allRoomStats]);

  const classroomUtilPct =
    lectureRoomsStats.length > 0
      ? Math.round(lectureRoomsStats.reduce((acc, r) => acc + r.utilPct, 0) / lectureRoomsStats.length)
      : 0;
  const laboratoryUtilPct =
    labRoomsStats.length > 0
      ? Math.round(labRoomsStats.reduce((acc, r) => acc + r.utilPct, 0) / labRoomsStats.length)
      : 0;

  // Live Timetable Quality Analytics: Idle gaps, Density, Early/Late distribution, Cohort breakdown
  const timetableQualityStats = useMemo(() => {
    const slotDuration =
      (computedTiming.periodLengthMinutes || 50) +
      (computedTiming.shortBreakEnabled ? computedTiming.shortBreakMinutes || 10 : 0);

    let earlyCount = 0;
    let coreCount = 0;
    let lateCount = 0;
    let totalCohortSlotHours = 0;

    // Group occupied slot indices per (studentGroupId, day)
    const cohortDaySlots = new Map<string, Set<number>>();
    const cohortStatsMap = new Map<
      string,
      { sessions: number; early: number; late: number; gapMinutes: number; activeDays: number }
    >();

    const lateStartIndex = Math.max(2, periods.length - 2);

    scopedScheduled.forEach(sec => {
      if (!sec.assignedSlot) return;
      const day = sec.assignedSlot.day;
      const span =
        sec.assignedSlot.spanSlots ||
        sec.spanSlots ||
        (sec.sessionType === 'Lab' ? computedTiming.labSpanSlots || 3 : 1);

      totalCohortSlotHours += span;
      const covered = getCoveredPeriodsForAssignment(
        sec.assignedSlot.timeSlot,
        span,
        store.timeStructure,
        day
      );

      const startIdx = periods.indexOf(sec.assignedSlot.timeSlot);
      const isEarly = startIdx === 0;
      const isLate = startIdx >= lateStartIndex;

      if (isEarly) earlyCount += 1;
      else if (isLate) lateCount += 1;
      else coreCount += 1;

      const cKey = `${sec.studentGroupId}::${day}`;
      if (!cohortDaySlots.has(cKey)) cohortDaySlots.set(cKey, new Set<number>());
      const idxSet = cohortDaySlots.get(cKey)!;
      covered.forEach(p => {
        const idx = periods.indexOf(p);
        if (idx >= 0) idxSet.add(idx);
      });

      const prev = cohortStatsMap.get(sec.studentGroupId) || {
        sessions: 0,
        early: 0,
        late: 0,
        gapMinutes: 0,
        activeDays: 0
      };
      prev.sessions += 1;
      if (isEarly) prev.early += 1;
      if (isLate) prev.late += 1;
      cohortStatsMap.set(sec.studentGroupId, prev);
    });

    let totalGapMins = 0;
    let cohortDayPairs = 0;
    cohortDaySlots.forEach((idxSet, key) => {
      const [groupId] = key.split('::');
      const sorted = Array.from(idxSet).sort((a, b) => a - b);
      let dayGap = 0;
      for (let i = 1; i < sorted.length; i++) {
        const diff = sorted[i] - sorted[i - 1] - 1;
        if (diff > 0) dayGap += diff * slotDuration;
      }
      totalGapMins += dayGap;
      cohortDayPairs += 1;
      const existing = cohortStatsMap.get(groupId);
      if (existing) {
        existing.gapMinutes += dayGap;
        existing.activeDays += 1;
      }
    });

    const avgIdleGapMinutes =
      cohortDayPairs > 0 ? Math.round((totalGapMins / cohortDayPairs) * 10) / 10 : 0;

    const activeCohortsCount = Math.max(1, cohortStatsMap.size);
    const totalWeeklySlotCapacity = activeCohortsCount * Math.max(1, days.length * periods.length);
    const timetableDensityPct =
      scopedScheduled.length > 0
        ? Math.min(100, Math.round((totalCohortSlotHours / totalWeeklySlotCapacity) * 100))
        : 0;

    const totalPlaced = Math.max(1, scopedScheduled.length);
    const earlyPct = scopedScheduled.length > 0 ? Math.round((earlyCount / totalPlaced) * 100) : 0;
    const corePct = scopedScheduled.length > 0 ? Math.round((coreCount / totalPlaced) * 100) : 0;
    const latePct = scopedScheduled.length > 0 ? Math.round((lateCount / totalPlaced) * 100) : 0;

    return {
      avgIdleGapMinutes,
      timetableDensityPct,
      earlyCount,
      coreCount,
      lateCount,
      earlyPct,
      corePct,
      latePct,
      cohortStatsMap
    };
  }, [scopedScheduled, periods, days.length, computedTiming, store.timeStructure]);

  const publishedScenario =
    store.scenarios.find(sc => sc.status === 'published') || store.scenarios[0];

  const qualityMetrics = useMemo(() => {
    const m = backendAnalytics?.latestOptimizationRun?.metrics;
    const studentSatisfaction = Number(
      m?.studentSatisfaction ?? publishedScenario?.metrics?.satisfactionScore ?? coveragePct
    );
    const overallPerformance = Number(
      m?.totalScore ?? publishedScenario?.metrics?.satisfactionScore ?? studentSatisfaction
    );
    const batchFairness = Number(m?.fairnessScore ?? publishedScenario?.metrics?.satisfactionScore ?? coveragePct);
    const rawlsianFairness = Number(
      m?.worstBatchSatisfaction ?? m?.leastSatisfiedBatchScore ?? batchFairness
    );
    const instructorSatisfaction = Number(
      m?.instructorSatisfaction ?? publishedScenario?.metrics?.instructorSatisfaction ?? 0
    );
    const compactnessScore = Number(
      m?.compactnessScore ?? publishedScenario?.metrics?.studentTransitScore ?? 0
    );
    const studentGapMinutesAvg =
      selectedTermId === 'ALL' && selectedDeptId === 'ALL' && m?.studentGapMinutesAvg !== undefined
        ? Number(m.studentGapMinutesAvg)
        : timetableQualityStats.avgIdleGapMinutes;

    const staffRows = backendAnalytics?.staffWorkloadSummary || [];
    const activeStaffCount = staffRows.filter(s => s.currentWeeklyHours > 0).length;
    const avgWeeklyHours =
      staffRows.length > 0
        ? Math.round(
            (staffRows.reduce((sum, s) => sum + s.currentWeeklyHours, 0) /
              Math.max(1, activeStaffCount || staffRows.length)) *
              10
          ) / 10
        : 0;
    const overloadedCount = staffRows.filter(s => s.currentWeeklyHours > s.maxWeeklyHours).length;
    const withinCapPct =
      staffRows.length > 0
        ? Math.round(((staffRows.length - overloadedCount) / staffRows.length) * 100)
        : 100;

    return {
      overallPerformance: Math.round(overallPerformance * 10) / 10,
      studentSatisfaction: Math.round(studentSatisfaction * 10) / 10,
      batchFairness: Math.round(batchFairness * 10) / 10,
      rawlsianFairness: Math.round(rawlsianFairness * 10) / 10,
      instructorSatisfaction: Math.round(instructorSatisfaction * 10) / 10,
      compactnessScore: Math.round(compactnessScore * 10) / 10,
      studentGapMinutesAvg: Math.round(studentGapMinutesAvg * 10) / 10,
      avgWeeklyHours,
      withinCapPct,
      overloadedCount,
      batchBreakdown: m?.batchSatisfactionByBatch || {}
    };
  }, [
    backendAnalytics,
    publishedScenario,
    coveragePct,
    selectedTermId,
    selectedDeptId,
    timetableQualityStats.avgIdleGapMinutes
  ]);

  // =========================================================================
  // COMPUTED DATA FOR SCREEN 2: SCHEDULE HISTORY & PROPOSALS
  // =========================================================================
  const runByVersionId = useMemo(() => {
    const map = new Map<string, BackendOptimizationRunHistoryDTO>();
    optRuns.forEach(r => {
      if (r.timetable_version_id && !map.has(r.timetable_version_id)) {
        map.set(r.timetable_version_id, r);
      }
    });
    return map;
  }, [optRuns]);

  const scoreByRunId = useMemo(() => {
    const map = new Map<string, Record<string, unknown>>();
    optScores.forEach(sc => {
      const rid = String(sc.optimization_run_id || '');
      if (rid && !map.has(rid)) map.set(rid, sc);
    });
    return map;
  }, [optScores]);

  const validationByVersionId = useMemo(() => {
    const map = new Map<string, ValidationReportDTO>();
    historyValidationReports.forEach(rep => {
      if (rep.timetable_version_id && !map.has(rep.timetable_version_id)) {
        map.set(rep.timetable_version_id, rep);
      }
    });
    return map;
  }, [historyValidationReports]);

  const unlinkedOptRuns = useMemo(() => {
    const scenarioIds = new Set(store.scenarios.map(s => s.id));
    return optRuns.filter(r => !r.timetable_version_id || !scenarioIds.has(r.timetable_version_id));
  }, [optRuns, store.scenarios]);

  const filteredScenarios = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return store.scenarios.filter(sc => {
      if (historyStatusFilter !== 'ALL' && sc.status !== historyStatusFilter) return false;
      if (!q) return true;
      return (
        sc.name.toLowerCase().includes(q) ||
        sc.version.toLowerCase().includes(q) ||
        sc.author.toLowerCase().includes(q)
      );
    });
  }, [store.scenarios, historySearch, historyStatusFilter]);

  const filteredPolls = useMemo(() => {
    const q = proposalSearch.trim().toLowerCase();
    return polls.filter(p => {
      if (proposalCategoryFilter !== 'ALL' && p.category !== proposalCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.submittedBy.toLowerCase().includes(q) ||
        p.targetSlot.toLowerCase().includes(q)
      );
    });
  }, [polls, proposalSearch, proposalCategoryFilter]);

  const openInspectModal = (sc: TimetableScenario) => {
    const run = runByVersionId.get(sc.id);
    const score = run ? scoreByRunId.get(run.id) : undefined;
    const validation = validationByVersionId.get(sc.id);
    setInspectedRecord({ scenario: sc, run, score, validation });
  };

  const openRunModal = (run: BackendOptimizationRunHistoryDTO) => {
    const score = scoreByRunId.get(run.id);
    const validation = run.timetable_version_id
      ? validationByVersionId.get(run.timetable_version_id)
      : undefined;
    setInspectedRecord({ run, score, validation });
  };

  return (
    <div className="space-y-6">
      {/* =====================================================================
          SHARED PAGE HEADER WITH SCREEN-SPECIFIC TITLE & NAVIGATION ACTIONS
         ===================================================================== */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E4E2DA]">
        <div>
          <h1 className="font-serif-editorial text-3xl sm:text-4xl text-[#171717] tracking-tight">
            {activeTab === 'analytics' ? 'Schedule Analytics' : 'Schedule History'}
          </h1>
          <p className="text-xs text-[#77766F] mt-1">
            {activeTab === 'analytics'
              ? 'Timetable-wide quality, satisfaction, fairness, facility utilization, instructor workload, and gap balance.'
              : 'Historical generation runs, saved draft/published/archived versions, optimization outcomes, validation records, and rescheduling logs.'}
          </p>
        </div>

        {/* Right Controls: Direct Screen Switcher + Quick Actions */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div
            role="tablist"
            aria-label="Analytics & History Views"
            className="inline-flex items-center p-1 rounded-xl bg-[#EDEAE0] border border-[#E4E2DA]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'analytics'}
              onClick={() => handleSwitchScreen('analytics')}
              className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'analytics'
                  ? 'bg-[#171717] text-white'
                  : 'text-[#57564F] hover:text-[#171717]'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Schedule Analytics</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              onClick={() => handleSwitchScreen('history')}
              className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-[#171717] text-white'
                  : 'text-[#57564F] hover:text-[#171717]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Schedule History</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('validation-reports')}
            className="btn-secondary text-xs h-9 px-3.5"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Validation &amp; Reports</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('timetables')}
            className="btn-secondary text-xs h-9 px-3.5"
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Timetable Matrix</span>
          </button>

          {activeTab === 'history' ? (
            <button
              type="button"
              onClick={() => setShowNewProposalModal(true)}
              className="btn-primary text-xs h-9 px-4"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Proposal</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('generate')}
              className="btn-primary text-xs h-9 px-4"
            >
              <span>Generate / Re-Optimize</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {(workspaceLoad.isLoading && store.sections.length === 0 && store.scenarios.length === 0) ||
      (activeTab === 'analytics' && loadingAnalytics && !backendAnalytics && store.rooms.length === 0) ? (
        activeTab === 'history' ? (
          <TableSkeleton showHeader={true} rows={5} columns={5} />
        ) : (
          <DashboardSkeleton showHero={false} metricCount={4} cardCount={2} />
        )
      ) : (
        <>
          {/* =====================================================================
              SCREEN 1: SCHEDULE ANALYTICS
              Focus: Overall Timetable Quality, Fairness, Room vs Lab Util, Workload,
                     Student Idle Gaps, Density, Early/Late Distribution
             ===================================================================== */}
          {activeTab === 'analytics' && (
            <div className="space-y-6">
              {/* Context Filter Bar (Semester & Department Scope) */}
              <div className="sf-card-white p-3.5 px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="text-xs font-semibold text-[#171717]">Scope</span>

                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    aria-label="Filter by Semester"
                    value={selectedTermId}
                    onChange={e => setSelectedTermId(e.target.value)}
                    className="input-field h-8 text-xs w-44 py-1"
                  >
                    <option value="ALL">All Semesters ({store.terms.length})</option>
                    {store.terms.map(t => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.status})
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter by Department"
                    value={selectedDeptId}
                    disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                    onChange={e => setSelectedDeptId(e.target.value)}
                    className="input-field h-8 text-xs w-52 py-1 disabled:opacity-75"
                  >
                    {!isDeptAdmin && (
                      <option value="ALL">All Departments ({store.departments.length})</option>
                    )}
                    {store.departments
                      .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                      .map(d => (
                        <option key={d.id} value={d.id}>
                          {d.code} — {d.name}
                        </option>
                      ))}
                  </select>

                  {(selectedTermId !== 'ALL' || (!isDeptAdmin && selectedDeptId !== 'ALL')) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTermId('ALL');
                        if (!isDeptAdmin) setSelectedDeptId('ALL');
                      }}
                      className="text-xs font-semibold text-[#171717] underline cursor-pointer px-1"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {/* 1. Overall Timetable Quality Scoreboard (Satisfaction, Fairness, Room vs Lab Utilization) */}
              <section className="sf-card-white overflow-hidden">
                <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E2DA]">
                  <div className="p-4 sm:px-5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Overall Performance
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
                        {qualityMetrics.overallPerformance}%
                      </span>
                      <span className="text-xs font-mono-tabular text-[#57564F]">
                        ({coveragePct}% placed)
                      </span>
                    </div>
                  </div>

                  <div className="p-4 sm:px-5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Student Satisfaction
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
                        {qualityMetrics.studentSatisfaction}%
                      </span>
                      <span className="text-xs text-[#57564F] font-mono-tabular">
                        ({qualityMetrics.compactnessScore}% compact)
                      </span>
                    </div>
                  </div>

                  <div className="p-4 sm:px-5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Batch &amp; Rawlsian Fairness
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
                        {qualityMetrics.batchFairness}%
                      </span>
                      <span className="text-xs font-mono-tabular text-[#57564F]">
                        (Worst batch: {qualityMetrics.rawlsianFairness}%)
                      </span>
                    </div>
                  </div>

                  <div className="p-4 sm:px-5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Classroom vs. Lab Util.
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
                        {classroomUtilPct}% · {laboratoryUtilPct}%
                      </span>
                      <span className="text-xs text-[#57564F]">
                        (Rm · Lab)
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              {/* 2. Timetable Structure, Student Gaps, Instructor Workload & Early/Late Distribution */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                <div className="lg:col-span-7 sf-card-white p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-serif-editorial text-xl text-[#171717]">
                      Structure, Gaps &amp; Class Distribution
                    </h2>
                    <button
                      type="button"
                      onClick={() => setShowBatchFairnessTable(!showBatchFairnessTable)}
                      className="btn-secondary h-8 px-3 text-xs shrink-0"
                    >
                      <Scale className="w-3.5 h-3.5" />
                      <span>{showBatchFairnessTable ? 'Hide Cohort Fairness' : 'Cohort Breakdown'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-xl bg-[#F7F6EF] border border-[#E4E2DA]">
                      <div className="text-[11px] text-[#77766F]">Student Idle Gaps</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-0.5">
                        {qualityMetrics.studentGapMinutesAvg}m
                      </div>
                      <div className="text-[10px] text-[#77766F]">avg per cohort-day</div>
                    </div>

                    <div className="p-3 rounded-xl bg-[#F7F6EF] border border-[#E4E2DA]">
                      <div className="text-[11px] text-[#77766F]">Timetable Density</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-0.5">
                        {timetableQualityStats.timetableDensityPct}%
                      </div>
                      <div className="text-[10px] text-[#77766F]">cohort slot occupancy</div>
                    </div>

                    <div className="p-3 rounded-xl bg-[#F7F6EF] border border-[#E4E2DA]">
                      <div className="text-[11px] text-[#77766F]">Instructor Workload</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-0.5">
                        {qualityMetrics.avgWeeklyHours}h/wk
                      </div>
                      <div className="text-[10px] text-[#77766F]">
                        {qualityMetrics.withinCapPct}% within cap
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-[#F7F6EF] border border-[#E4E2DA]">
                      <div className="text-[11px] text-[#77766F]">Faculty Alignment</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-0.5">
                        {qualityMetrics.instructorSatisfaction}%
                      </div>
                      <div className="text-[10px] text-[#77766F]">
                        {scopedLecturesCount}L · {scopedLabsCount}Lab
                      </div>
                    </div>
                  </div>

                  {/* Early / Core / Late Class Distribution Bar */}
                  <div className="pt-1 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#171717]">
                        Early &amp; Late Class Distribution ({scopedScheduled.length} placed sessions)
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[#57564F]">
                        Early ({periods[0] || 'Slot 1'}): {timetableQualityStats.earlyPct}% · Core:{' '}
                        {timetableQualityStats.corePct}% · Late: {timetableQualityStats.latePct}%
                      </span>
                    </div>
                    <div className="h-3 rounded-full bg-[#F7F6EF] border border-[#E4E2DA] overflow-hidden flex">
                      {timetableQualityStats.earlyPct > 0 && (
                        <div
                          className="h-full bg-[#64748B]"
                          style={{ width: `${timetableQualityStats.earlyPct}%` }}
                          title={`Early classes: ${timetableQualityStats.earlyCount}`}
                        />
                      )}
                      {timetableQualityStats.corePct > 0 && (
                        <div
                          className="h-full bg-[#171717]"
                          style={{ width: `${timetableQualityStats.corePct}%` }}
                          title={`Core midday classes: ${timetableQualityStats.coreCount}`}
                        />
                      )}
                      {timetableQualityStats.latePct > 0 && (
                        <div
                          className="h-full bg-[#B45309]"
                          style={{ width: `${timetableQualityStats.latePct}%` }}
                          title={`Late afternoon classes: ${timetableQualityStats.lateCount}`}
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#57564F]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-[#64748B]" />
                        Early Slot ({timetableQualityStats.earlyCount})
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-[#171717]" />
                        Core Hours ({timetableQualityStats.coreCount})
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-[#B45309]" />
                        Late Slots ({timetableQualityStats.lateCount})
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right: Facility & Fairness Summary Card */}
                <div className="lg:col-span-5 sf-card-white p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-1">
                    <h2 className="font-serif-editorial text-xl text-[#171717]">
                      Facility &amp; Fairness Balance
                    </h2>
                    <p className="text-xs text-[#77766F]">
                      Separate lecture classroom and laboratory demand relative to institutional capacity.
                    </p>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-semibold text-[#171717]">
                          Classroom Utilization ({lectureRoomsStats.length} rooms)
                        </span>
                        <span className="font-mono-tabular font-bold text-[#171717]">{classroomUtilPct}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F7F6EF] border border-[#E4E2DA] overflow-hidden">
                        <div
                          className="h-full bg-[#171717] rounded-full"
                          style={{ width: `${Math.min(100, classroomUtilPct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-semibold text-[#171717]">
                          Laboratory Utilization ({labRoomsStats.length} labs)
                        </span>
                        <span className="font-mono-tabular font-bold text-[#171717]">{laboratoryUtilPct}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F7F6EF] border border-[#E4E2DA] overflow-hidden">
                        <div
                          className="h-full bg-[#171717] rounded-full"
                          style={{ width: `${Math.min(100, laboratoryUtilPct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-semibold text-[#171717]">
                          Rawlsian Worst-Batch Floor
                        </span>
                        <span className="font-mono-tabular font-bold text-[#171717]">
                          {qualityMetrics.rawlsianFairness}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F7F6EF] border border-[#E4E2DA] overflow-hidden">
                        <div
                          className="h-full bg-[#166534] rounded-full"
                          style={{ width: `${Math.min(100, qualityMetrics.rawlsianFairness)}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[#E4E2DA] flex items-center justify-between text-[11px] text-[#77766F]">
                    <span>
                      Midday Break:{' '}
                      <strong className="text-[#171717]">
                        {computedTiming.middayBreak.enabled
                          ? computedTiming.middayBreak.timeRangeLabel
                          : 'Disabled'}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigate('validation-reports')}
                      className="font-semibold text-[#171717] underline cursor-pointer"
                    >
                      Validation Audit
                    </button>
                  </div>
                </div>
              </section>

              {/* Optional Expandable Cohort-Level Fairness & Gap Breakdown */}
              {showBatchFairnessTable && (
                <section className="sf-card-white overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#E4E2DA] flex items-center justify-between">
                    <h3 className="font-serif-editorial text-lg text-[#171717]">
                      Cohort Fairness, Idle Gaps &amp; Time Distribution
                    </h3>
                    <span className="text-xs font-mono-tabular text-[#77766F]">
                      {timetableQualityStats.cohortStatsMap.size} active cohorts
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                          <th className="py-2.5 px-5">Cohort / Section</th>
                          <th className="py-2.5 px-4">Sessions</th>
                          <th className="py-2.5 px-4">Early / Late</th>
                          <th className="py-2.5 px-4">Avg Idle Gap / Day</th>
                          <th className="py-2.5 px-5 text-right">Satisfaction Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E2DA]">
                        {Array.from(timetableQualityStats.cohortStatsMap.entries()).map(([groupId, st]) => {
                          const group = store.studentGroups.find(g => g.id === groupId);
                          const batchSat =
                            qualityMetrics.batchBreakdown[groupId] ??
                            qualityMetrics.batchBreakdown[group?.code || ''];
                          const avgGap =
                            st.activeDays > 0 ? Math.round((st.gapMinutes / st.activeDays) * 10) / 10 : 0;
                          return (
                            <tr key={groupId} className="hover:bg-[#F7F6EF]/50">
                              <td className="py-2.5 px-5 font-semibold text-[#171717]">
                                {group?.code || groupId}
                              </td>
                              <td className="py-2.5 px-4 font-mono-tabular text-[#57564F]">
                                {st.sessions} sessions
                              </td>
                              <td className="py-2.5 px-4 font-mono-tabular text-[#57564F]">
                                {st.early} early · {st.late} late
                              </td>
                              <td className="py-2.5 px-4 font-mono-tabular text-[#171717]">
                                {avgGap} mins
                              </td>
                              <td className="py-2.5 px-5 text-right font-mono-tabular font-bold text-[#171717]">
                                {batchSat !== undefined ? `${Number(batchSat).toFixed(1)}%` : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* 3. Daily Workload & Study Window Distribution (Compact Horizontal Table) */}
              <section className="sf-card-white overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E4E2DA] flex items-center justify-between gap-3">
                  <h2 className="font-serif-editorial text-xl text-[#171717]">
                    Daily Workload &amp; Study Windows
                  </h2>

                  <button
                    type="button"
                    onClick={() => onNavigate('setup')}
                    className="btn-secondary h-8 px-3 text-xs shrink-0"
                  >
                    Adjust Caps
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                        <th className="py-3 px-5">Teaching Day</th>
                        <th className="py-3 px-4">Scheduled Sessions</th>
                        <th className="py-3 px-4">Lectures vs. Labs</th>
                        <th className="py-3 px-4">Active Sections</th>
                        <th className="py-3 px-4">Open Study Windows</th>
                        <th className="py-3 px-5 w-60">Daily Workload</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E2DA] text-xs">
                      {dailyRows.map(row => (
                        <tr key={row.day} className="hover:bg-[#F7F6EF]/60 transition-colors">
                          <td className="py-3 px-5 font-semibold text-[#171717]">
                            <span className="inline-block w-10 font-mono-tabular font-bold">
                              {row.day}
                            </span>
                            <span className="text-[#77766F] font-normal ml-1">
                              {row.day === 'Fri' ? '(Half-Day / PM Break)' : 'Full Operating Day'}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular font-bold text-[#171717]">
                            {row.totalSessions} sessions
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                            {row.dayLectures} Lec · {row.dayLabs} Lab
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                            {row.activeCohortsCount} cohorts
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                            {row.openStudyWindows} open periods
                          </td>
                          <td className="py-3 px-5">
                            <div className="flex items-center gap-2.5">
                              <div className="flex-1 h-2 rounded-full bg-[#F7F6EF] border border-[#E4E2DA] overflow-hidden">
                                <div
                                  className="h-full bg-[#171717] rounded-full transition-all duration-300"
                                  style={{ width: `${row.loadPct}%` }}
                                />
                              </div>
                              <span className="font-mono-tabular font-semibold text-[#171717] w-10 text-right">
                                {row.loadPct}%
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 4. Classroom & Laboratory Utilization (Searchable & Filterable) */}
              <section className="sf-card-white overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E4E2DA] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <h2 className="font-serif-editorial text-xl text-[#171717]">
                    Classroom &amp; Laboratory Utilization ({filteredRoomStats.length} of {store.rooms.length})
                  </h2>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="input-group-field h-8 w-52">
                      <Search className="w-3.5 h-3.5 text-[#77766F]" />
                      <input
                        type="text"
                        placeholder="Search room code or name..."
                        value={roomSearch}
                        onChange={e => setRoomSearch(e.target.value)}
                      />
                    </div>

                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[#EDEAE0] border border-[#E4E2DA] text-xs">
                      {(
                        [
                          { key: 'ALL', label: `All (${allRoomStats.length})` },
                          {
                            key: 'lecture',
                            label: `Classrooms (${lectureRoomsStats.length})`
                          },
                          {
                            key: 'lab',
                            label: `Labs (${labRoomsStats.length})`
                          }
                        ] as const
                      ).map(tab => (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setRoomTypeFilter(tab.key)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                            roomTypeFilter === tab.key
                              ? 'bg-[#171717] text-white'
                              : 'text-[#57564F] hover:text-[#171717]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <select
                      aria-label="Sort Rooms"
                      value={roomSortBy}
                      onChange={e =>
                        setRoomSortBy(e.target.value as 'occupancy' | 'code' | 'capacity')
                      }
                      className="input-field h-8 text-xs w-36 py-1"
                    >
                      <option value="occupancy">Sort: Occupancy</option>
                      <option value="code">Sort: Room Code</option>
                      <option value="capacity">Sort: Capacity</option>
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                        <th className="py-3 px-5">Room / Lab</th>
                        <th className="py-3 px-4">Facility Type</th>
                        <th className="py-3 px-4">Capacity</th>
                        <th className="py-3 px-4">Assigned Load</th>
                        <th className="py-3 px-4 w-52">Weekly Occupancy</th>
                        <th className="py-3 px-5 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E2DA] text-xs">
                      {filteredRoomStats.map(room => {
                        const isExpanded = expandedRoomId === room.id;
                        const isLab = room.type === 'lab';
                        return (
                          <React.Fragment key={room.id}>
                            <tr className="hover:bg-[#F7F6EF]/60 transition-colors">
                              <td className="py-3 px-5">
                                <div className="flex items-center gap-2.5">
                                  <span className="font-mono-tabular font-bold text-[#171717]">
                                    {room.code}
                                  </span>
                                  <span className="text-[#77766F]">—</span>
                                  <span className="font-semibold text-[#171717]">{room.name}</span>
                                </div>
                              </td>
                              <td className="py-3 px-4 text-[#57564F] capitalize">
                                {isLab ? 'Specialized Laboratory' : 'Lecture Classroom'}
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                                {room.capacity} seats
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                                <strong className="text-[#171717]">{room.assignedSections.length}</strong>{' '}
                                sessions ({room.occupiedSlotHours}/{totalWeeklySlotsPerRoom} slots)
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2.5">
                                  <div className="flex-1 h-2 rounded-full bg-[#F7F6EF] border border-[#E4E2DA] overflow-hidden">
                                    <div
                                      className="h-full bg-[#171717] rounded-full"
                                      style={{ width: `${room.utilPct}%` }}
                                    />
                                  </div>
                                  <span className="font-mono-tabular font-semibold text-[#171717] w-9 text-right">
                                    {room.utilPct}%
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedRoomId(isExpanded ? null : room.id)
                                  }
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#171717] hover:underline cursor-pointer"
                                >
                                  <span>{isExpanded ? 'Hide' : 'Sessions'}</span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-[#F7F6EF]/60">
                                <td colSpan={6} className="py-3.5 px-5 border-t border-[#E4E2DA]">
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#77766F]">
                                      <span>
                                        Equipment: <strong className="text-[#171717]">{room.equipment.join(', ') || 'Standard AV'}</strong>
                                      </span>
                                      <span>
                                        Accessibility: <strong className="text-[#171717]">{room.isAccessible ? 'ADA Accessible' : 'Standard'}</strong>
                                      </span>
                                    </div>

                                    {room.assignedSections.length === 0 ? (
                                      <div className="text-xs text-[#77766F] py-1">
                                        No sessions currently assigned to {room.code} under the active filter.
                                      </div>
                                    ) : (
                                      <div className="flex flex-wrap gap-2 pt-1">
                                        {room.assignedSections.map(sec => {
                                          const c = store.courses.find(cr => cr.id === sec.courseId);
                                          const g = store.studentGroups.find(
                                            gr => gr.id === sec.studentGroupId
                                          );
                                          return (
                                            <span
                                              key={sec.id}
                                              className="px-2.5 py-1 rounded-lg bg-white border border-[#E4E2DA] text-[11px] font-mono-tabular text-[#171717]"
                                            >
                                              <strong>{sec.assignedSlot?.day}</strong>{' '}
                                              {sec.assignedSlot?.continuousTimeLabel ||
                                                sec.assignedSlot?.timeSlot}{' '}
                                              · {c?.code || sec.courseId} ({g?.code || sec.sectionNumber})
                                            </span>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 5. Course Staff & Laboratory Assignment Readiness + Staff Workload Overview */}
              <section className="sf-card-white overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E4E2DA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h2 className="font-serif-editorial text-xl text-[#171717]">
                    Course Assignment Readiness &amp; Staff Workload
                  </h2>
                  {(!currentUser?.systemRole ||
                    [
                      'admin',
                      'registrar',
                      'coordinator',
                      'university_admin',
                      'super_admin',
                      'timetable_manager',
                      'department_admin'
                    ].includes(String(currentUser.systemRole).toLowerCase())) && (
                    <button
                      type="button"
                      onClick={() => onNavigate('assignments')}
                      className="btn-secondary h-8 px-3 text-xs shrink-0 inline-flex items-center gap-1.5"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Manage Assignments</span>
                    </button>
                  )}
                </div>

                {(() => {
                  const readiness = backendAnalytics?.assignmentReadiness;
                  const staffRows = backendAnalytics?.staffWorkloadSummary || [];
                  const totalOff = readiness?.totalOfferings ?? store.sections.length;
                  const assignedOff =
                    readiness?.completeCount ??
                    store.sections.filter(
                      s => Boolean(s.instructorId) && (s.sessionType !== 'Lab' || Boolean(s.labEngineerId))
                    ).length;
                  const unassignedOff =
                    readiness?.unassignedCount ??
                    store.sections.filter(s => !s.instructorId).length;
                  const invalidOff = readiness?.invalidCount ?? 0;
                  const readinessPct =
                    totalOff > 0
                      ? Math.round(((readiness?.generationReadyCount ?? assignedOff) / totalOff) * 100)
                      : 100;

                  return (
                    <div className="divide-y divide-[#E4E2DA]">
                      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E2DA]">
                        <div className="px-5 py-3.5">
                          <div className="text-[11px] font-medium text-[#77766F]">Solver Readiness</div>
                          <div className="font-serif-editorial text-2xl text-[#171717] font-mono-tabular mt-0.5">
                            {readinessPct}%
                          </div>
                        </div>
                        <div className="px-5 py-3.5">
                          <div className="text-[11px] font-medium text-[#77766F]">Fully Assigned Offerings</div>
                          <div className="font-serif-editorial text-2xl text-[#171717] font-mono-tabular mt-0.5">
                            {assignedOff} <span className="text-xs font-sans text-[#77766F]">/ {totalOff}</span>
                          </div>
                        </div>
                        <div className="px-5 py-3.5">
                          <div className="text-[11px] font-medium text-[#77766F]">Unassigned Offerings</div>
                          <div
                            className={`font-serif-editorial text-2xl font-mono-tabular mt-0.5 ${
                              unassignedOff > 0 ? 'text-[#8B5E00]' : 'text-[#171717]'
                            }`}
                          >
                            {unassignedOff}
                          </div>
                        </div>
                        <div className="px-5 py-3.5">
                          <div className="text-[11px] font-medium text-[#77766F]">Validation Blockers</div>
                          <div
                            className={`font-serif-editorial text-2xl font-mono-tabular mt-0.5 ${
                              invalidOff > 0 ? 'text-[#8B1E1E]' : 'text-[#171717]'
                            }`}
                          >
                            {invalidOff}
                          </div>
                        </div>
                      </div>

                      {staffRows.length > 0 && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                                <th className="py-2.5 px-5">Staff Member</th>
                                <th className="py-2.5 px-4">Role</th>
                                <th className="py-2.5 px-4">Courses</th>
                                <th className="py-2.5 px-4">Weekly Load</th>
                                <th className="py-2.5 px-4 w-48">Utilization</th>
                                <th className="py-2.5 px-5 text-right">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E4E2DA] text-xs">
                              {staffRows.slice(0, 12).map(st => {
                                const isOverloaded = st.currentWeeklyHours > st.maxWeeklyHours;
                                const isNearCap = !isOverloaded && st.utilizationPct >= 85;
                                const isIdle = st.currentWeeklyHours === 0;
                                const statusColor = isOverloaded
                                  ? 'text-[#8B1E1E]'
                                  : isNearCap
                                  ? 'text-[#8B5E00]'
                                  : isIdle
                                  ? 'text-[#77766F]'
                                  : 'text-[#1B5E20]';
                                const statusLabel = isOverloaded
                                  ? 'Overloaded'
                                  : isNearCap
                                  ? 'Near Cap'
                                  : isIdle
                                  ? 'Idle'
                                  : 'Balanced';
                                return (
                                  <tr key={st.id} className="hover:bg-[#F7F6EF]/60 transition-colors">
                                    <td className="py-2.5 px-5 font-semibold text-[#171717]">
                                      {st.name}
                                      {st.departmentCode && (
                                        <span className="ml-2 text-[11px] font-mono-tabular font-normal text-[#77766F]">
                                          {st.departmentCode}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-4 text-[#57564F]">
                                      {st.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty'}
                                    </td>
                                    <td className="py-2.5 px-4 font-mono-tabular text-[#57564F]">
                                      {st.assignedCoursesCount}
                                    </td>
                                    <td className="py-2.5 px-4 font-mono-tabular text-[#171717]">
                                      {st.currentWeeklyHours} / {st.maxWeeklyHours} hrs
                                    </td>
                                    <td className="py-2.5 px-4">
                                      <div className="flex items-center gap-2">
                                        <div className="flex-1 h-2 rounded-full bg-[#F7F6EF] border border-[#E4E2DA] overflow-hidden">
                                          <div
                                            className="h-full bg-[#171717] rounded-full"
                                            style={{
                                              width: `${Math.min(100, Math.max(0, st.utilizationPct))}%`
                                            }}
                                          />
                                        </div>
                                        <span className="font-mono-tabular text-[#171717] w-9 text-right">
                                          {st.utilizationPct}%
                                        </span>
                                      </div>
                                    </td>
                                    <td className={`py-2.5 px-5 text-right font-semibold ${statusColor}`}>
                                      {statusLabel}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </section>
            </div>
          )}

          {/* =====================================================================
              SCREEN 2: SCHEDULE HISTORY
              Focus: Saved Timetable Versions (Draft/Published/Archived) + Historical
                     Optimization Results + Inspect Run Modal + Version Diff +
                     Rescheduling Proposals & Outcomes + Schedule Change Proposals
             ===================================================================== */}
          {activeTab === 'history' && (
            <div className="space-y-6">
              {/* 1. Compact Top History Metric Strip */}
              <section className="sf-card-white overflow-hidden">
                <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E2DA]">
                  <div className="p-4 sm:px-5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Saved Schedules
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
                        {store.scenarios.length}
                      </span>
                      <span className="text-xs font-mono-tabular text-[#57564F]">
                        ({store.scenarios.filter(s => s.status === 'published').length} pub ·{' '}
                        {store.scenarios.filter(s => s.status === 'draft').length} draft ·{' '}
                        {store.scenarios.filter(s => s.status === 'archived').length} arch)
                      </span>
                    </div>
                  </div>

                  <div className="p-4 sm:px-5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Optimization Runs
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
                        {optRuns.length}
                      </span>
                      <span className="text-xs font-mono-tabular text-[#57564F]">
                        {optRuns[0]?.execution_time_ms
                          ? `Latest: ${optRuns[0].execution_time_ms}ms`
                          : loadingHistoryData
                          ? 'Loading runs...'
                          : 'Archive'}
                      </span>
                    </div>
                  </div>

                  <div className="p-4 sm:px-5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Published Baseline
                    </div>
                    <div className="flex items-baseline gap-2 truncate">
                      <span className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
                        {publishedScenario?.metrics.satisfactionScore ?? 0}%
                      </span>
                      <span className="text-xs text-[#57564F] truncate">
                        {publishedScenario?.version || 'v1.0'} · {publishedScenario?.metrics.clashCount ?? 0} clashes
                      </span>
                    </div>
                  </div>

                  <div className="p-4 sm:px-5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Rescheduling &amp; Proposals
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
                        {reschedulingProposals.length + polls.length}
                      </span>
                      <span className="text-xs text-[#57564F] font-mono-tabular">
                        ({reschedulingProposals.length} repair · {polls.length} feedback)
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              {/* 2. Saved Timetable Versions & Historical Optimization Archive Table */}
              <section className="sf-card-white overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E4E2DA] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <h2 className="font-serif-editorial text-xl text-[#171717]">
                    Saved Timetable Versions &amp; Optimization History
                  </h2>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="input-group-field h-8 w-52">
                      <Search className="w-3.5 h-3.5 text-[#77766F]" />
                      <input
                        type="text"
                        placeholder="Search version or author..."
                        value={historySearch}
                        onChange={e => setHistorySearch(e.target.value)}
                      />
                    </div>

                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[#EDEAE0] border border-[#E4E2DA] text-xs">
                      {(
                        [
                          { key: 'ALL', label: `All (${store.scenarios.length})` },
                          {
                            key: 'published',
                            label: `Published (${store.scenarios.filter(s => s.status === 'published').length})`
                          },
                          {
                            key: 'draft',
                            label: `Draft (${store.scenarios.filter(s => s.status === 'draft').length})`
                          },
                          {
                            key: 'archived',
                            label: `Archived (${store.scenarios.filter(s => s.status === 'archived').length})`
                          }
                        ] as const
                      ).map(tab => (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setHistoryStatusFilter(tab.key)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                            historyStatusFilter === tab.key
                              ? 'bg-[#171717] text-white'
                              : 'text-[#57564F] hover:text-[#171717]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                        <th className="py-3 px-5">Version &amp; Algorithm</th>
                        <th className="py-3 px-4">Generated / Timestamp</th>
                        <th className="py-3 px-4">Status &amp; Audit</th>
                        <th className="py-3 px-4">Optimization Metrics</th>
                        <th className="py-3 px-5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E2DA] text-xs">
                      {filteredScenarios.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-10 text-center text-[#77766F]">
                            No saved timetable versions match the active search or status filter.
                          </td>
                        </tr>
                      ) : (
                        filteredScenarios.map(sc => {
                          const isPublished = sc.status === 'published';
                          const isComparing = comparingScenarioId === sc.id;
                          const matchedRun = runByVersionId.get(sc.id);
                          const matchedVal = validationByVersionId.get(sc.id);
                          const matchedScore = matchedRun ? scoreByRunId.get(matchedRun.id) : undefined;
                          const fitnessVal =
                            matchedScore?.total_fitness_score ??
                            matchedRun?.summary_metrics?.totalScore ??
                            sc.metrics.satisfactionScore;
                          const fairnessVal =
                            matchedScore?.fairness_score ??
                            matchedRun?.summary_metrics?.fairnessScore;
                          const placedStr = matchedRun
                            ? `${matchedRun.placed_sessions}/${matchedRun.total_sessions} placed`
                            : matchedVal
                            ? `${matchedVal.total_scheduled_sessions}/${matchedVal.total_required_sessions} placed`
                            : null;
                          const sessionDiffs = isComparing
                            ? buildScenarioDiffs(
                                sc,
                                publishedScenario,
                                store.courses,
                                store.rooms,
                                store.sections
                              )
                            : [];

                          return (
                            <React.Fragment key={sc.id}>
                              <tr
                                className={`hover:bg-[#F7F6EF]/60 transition-colors ${
                                  isPublished ? 'bg-[#B7F77C]/10' : ''
                                }`}
                              >
                                <td className="py-3.5 px-5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono-tabular font-bold text-[#171717]">
                                      {sc.version}
                                    </span>
                                    <span className="text-[#77766F]">·</span>
                                    <span className="font-semibold text-[#171717]">{sc.name}</span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-mono-tabular text-[#77766F]">
                                    <span>{matchedRun?.algorithm_pipeline || matchedRun?.algorithm || 'Hybrid Solver'}</span>
                                    {matchedRun?.execution_time_ms ? (
                                      <span>· {matchedRun.execution_time_ms}ms</span>
                                    ) : null}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-[#57564F]">
                                  <div>{sc.author}</div>
                                  <div className="text-[11px] font-mono-tabular text-[#77766F]">
                                    {new Date(sc.createdAt).toLocaleDateString()} ·{' '}
                                    {new Date(sc.createdAt).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit'
                                    })}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 space-y-1">
                                  <span
                                    className={`inline-flex items-center gap-1.5 text-xs font-semibold capitalize ${
                                      isPublished
                                        ? 'text-[#1B5E20]'
                                        : sc.status === 'draft'
                                        ? 'text-[#854D0E]'
                                        : 'text-[#57564F]'
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        isPublished
                                          ? 'bg-[#1B5E20]'
                                          : sc.status === 'draft'
                                          ? 'bg-[#D97706]'
                                          : 'bg-[#77766F]'
                                      }`}
                                    />
                                    {isPublished ? 'Published Baseline' : sc.status}
                                  </span>
                                  {matchedVal && (
                                    <div className="text-[10px] font-mono-tabular text-[#57564F]">
                                      Audit: {matchedVal.validation_status}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3.5 px-4 font-mono-tabular">
                                  <div className="font-bold text-[#171717]">
                                    Fitness {Number(fitnessVal ?? 0).toFixed(1)}
                                    {fairnessVal !== undefined && fairnessVal !== null
                                      ? ` · Fair ${Number(fairnessVal).toFixed(1)}%`
                                      : ''}
                                  </div>
                                  <div className="text-[11px] text-[#57564F] mt-0.5">
                                    {sc.metrics.clashCount} conflicts · {sc.metrics.roomUtilizationPercent}% room util
                                    {placedStr ? ` · ${placedStr}` : ''}
                                  </div>
                                </td>
                                <td className="py-3.5 px-5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openInspectModal(sc)}
                                      className="px-2.5 py-1 rounded-lg bg-[#171717] hover:bg-[#333333] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                      title="Open Historical Optimization & Validation Record"
                                    >
                                      <Eye className="w-3 h-3" />
                                      <span>Inspect Run</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => onNavigate('timetables')}
                                      className="px-2.5 py-1 rounded-lg bg-white border border-[#E4E2DA] hover:border-[#171717] text-[11px] font-semibold text-[#171717] cursor-pointer"
                                    >
                                      Matrix
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        setComparingScenarioId(isComparing ? null : sc.id)
                                      }
                                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                        isComparing
                                          ? 'bg-[#171717] text-white border-[#171717]'
                                          : 'bg-white text-[#171717] border-[#E4E2DA] hover:border-[#171717]'
                                      }`}
                                    >
                                      <GitCompare className="w-3 h-3" />
                                      <span>Compare</span>
                                    </button>

                                    {!isPublished && (
                                      <button
                                        type="button"
                                        disabled={(sc.metrics?.clashCount ?? 0) > 0 || restoringScenarioId !== null}
                                        title={
                                          (sc.metrics?.clashCount ?? 0) > 0
                                            ? 'Resolve hard clashes before publishing'
                                            : 'Restore & Publish this version'
                                        }
                                        onClick={() =>
                                          handleRestoreVersion(sc.id, sc.name, sc.version)
                                        }
                                        className="px-2.5 py-1 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] hover:bg-[#EDEAE0] disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-semibold text-[#171717] inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <InlineButtonLoader
                                          loading={restoringScenarioId === sc.id}
                                          loadingText="Restoring..."
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                          <span>
                                            {(sc.metrics?.clashCount ?? 0) > 0
                                              ? 'Invalid'
                                              : sc.status === 'draft'
                                              ? 'Publish'
                                              : 'Restore'}
                                          </span>
                                        </InlineButtonLoader>
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>

                              {isComparing && publishedScenario && (
                                <tr className="bg-[#F7F6EF]/85">
                                  <td colSpan={5} className="py-4 px-5 border-t border-[#E4E2DA] space-y-3">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                                      <div className="font-semibold text-[#171717]">
                                        Version Comparison vs. Active Baseline ({publishedScenario.version} —{' '}
                                        {publishedScenario.name}):
                                      </div>
                                      <div className="flex flex-wrap items-center gap-4 font-mono-tabular">
                                        <span>
                                          Satisfaction:{' '}
                                          <strong className="text-[#171717]">
                                            {sc.metrics.satisfactionScore}% vs{' '}
                                            {publishedScenario.metrics.satisfactionScore}%
                                          </strong>
                                        </span>
                                        <span>
                                          Hard Clashes:{' '}
                                          <strong className="text-[#171717]">
                                            {sc.metrics.clashCount} vs {publishedScenario.metrics.clashCount}
                                          </strong>
                                        </span>
                                        <span>
                                          Room Util:{' '}
                                          <strong className="text-[#171717]">
                                            {sc.metrics.roomUtilizationPercent}% vs{' '}
                                            {publishedScenario.metrics.roomUtilizationPercent}%
                                          </strong>
                                        </span>
                                        <span>
                                          Faculty Match:{' '}
                                          <strong className="text-[#171717]">
                                            {sc.metrics.instructorSatisfaction}% vs{' '}
                                            {publishedScenario.metrics.instructorSatisfaction}%
                                          </strong>
                                        </span>
                                      </div>
                                    </div>

                                    {sc.id === publishedScenario.id ? (
                                      <div className="text-[11px] text-[#77766F]">
                                        This version is currently the active published baseline.
                                      </div>
                                    ) : sessionDiffs.length === 0 ? (
                                      <div className="text-[11px] text-[#57564F]">
                                        No slot or room placement changes detected relative to the active baseline.
                                      </div>
                                    ) : (
                                      <div className="space-y-1.5">
                                        <div className="text-[11px] font-semibold text-[#171717]">
                                          Changed Slot Placements ({sessionDiffs.length} differences):
                                        </div>
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                                          {sessionDiffs.slice(0, 12).map((d, i) => (
                                            <div
                                              key={i}
                                              className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E4E2DA] text-[11px] flex items-center justify-between gap-2"
                                            >
                                              <span className="font-semibold text-[#171717]">
                                                {d.courseLabel} ({d.sectionLabel})
                                              </span>
                                              <span className="font-mono-tabular text-[#57564F] truncate">
                                                {d.baselineSlot} → <strong className="text-[#171717]">{d.targetSlot}</strong>
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Unlinked Historical Optimization Runs (if any runs exist without a matching scenario card) */}
                {unlinkedOptRuns.length > 0 && (
                  <div className="border-t border-[#E4E2DA] p-4 bg-[#F7F6EF]/50 space-y-2.5">
                    <div className="text-xs font-bold text-[#171717]">
                      Additional Archived Optimization Runs ({unlinkedOptRuns.length})
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {unlinkedOptRuns.slice(0, 6).map(run => {
                        const fitness = run.summary_metrics?.totalScore ?? run.sa_final_fitness ?? 0;
                        return (
                          <div
                            key={run.id}
                            className="p-3 rounded-xl bg-white border border-[#E4E2DA] flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[#171717] truncate">
                                {run.algorithm_pipeline || run.algorithm} · {run.status}
                              </div>
                              <div className="text-[11px] font-mono-tabular text-[#77766F]">
                                {new Date(run.created_at).toLocaleString()} · Fitness{' '}
                                {Number(fitness).toFixed(1)} · {run.placed_sessions}/{run.total_sessions} placed ·{' '}
                                {run.execution_time_ms}ms
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => openRunModal(run)}
                              className="btn-secondary h-7 px-2.5 text-[11px] shrink-0"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Inspect</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>

              {/* 3. Rescheduling Proposals & Outcomes */}
              <section className="sf-card-white overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E4E2DA] flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-serif-editorial text-xl text-[#171717]">
                      Rescheduling Proposals &amp; Disruption Outcomes ({reschedulingProposals.length})
                    </h2>
                    <p className="text-xs text-[#77766F] mt-0.5">
                      Minimal-disruption repair proposals, stability retention, quality deltas, and approval outcomes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('rescheduling')}
                    className="btn-secondary h-8 px-3 text-xs shrink-0"
                  >
                    <span>Open Rescheduling</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {reschedulingProposals.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#77766F]">
                    No disruption repair or rescheduling proposals recorded for this institution yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                          <th className="py-3 px-5">Disruption &amp; Algorithm</th>
                          <th className="py-3 px-4">Outcome Status</th>
                          <th className="py-3 px-4">Stability &amp; Impact</th>
                          <th className="py-3 px-4">Quality Score &amp; Time</th>
                          <th className="py-3 px-5 text-right">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E2DA] text-xs">
                        {reschedulingProposals.map(rp => {
                          const isExp = expandedRescheduleId === rp.id;
                          const stLower = String(rp.status || '').toLowerCase();
                          const statusBadgeClass =
                            stLower === 'approved'
                              ? 'bg-[#DCFCE7] text-[#166534]'
                              : stLower === 'rejected'
                              ? 'bg-[#FEE2E2] text-[#991B1B]'
                              : 'bg-[#FEF9C3] text-[#854D0E]';

                          return (
                            <React.Fragment key={rp.id}>
                              <tr className="hover:bg-[#F7F6EF]/60 transition-colors">
                                <td className="py-3 px-5">
                                  <div className="font-semibold text-[#171717]">
                                    {rp.disruption_title || rp.disruption_type || 'Schedule Disruption Repair'}
                                  </div>
                                  <div className="text-[11px] font-mono-tabular text-[#77766F]">
                                    {rp.algorithm_used} · {new Date(rp.created_at).toLocaleDateString()}
                                  </div>
                                </td>
                                <td className="py-3 px-4">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize ${statusBadgeClass}`}
                                  >
                                    {rp.status.replace(/_/g, ' ')}
                                  </span>
                                </td>
                                <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                                  <strong className="text-[#171717]">
                                    {Number(rp.stability_percentage ?? rp.stability_score ?? 0).toFixed(1)}% stability
                                  </strong>{' '}
                                  · {rp.changed_sessions_count} moved / {rp.affected_sessions_count} affected
                                </td>
                                <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                                  <strong className="text-[#171717]">
                                    {Number(rp.original_quality_score ?? 0).toFixed(1)} →{' '}
                                    {Number(rp.proposed_quality_score ?? rp.new_fitness_score ?? 0).toFixed(1)}
                                  </strong>{' '}
                                  ({rp.repair_execution_time_ms}ms)
                                </td>
                                <td className="py-3 px-5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => setExpandedRescheduleId(isExp ? null : rp.id)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#171717] hover:underline cursor-pointer"
                                  >
                                    <span>{isExp ? 'Hide' : `Changes (${rp.changes?.length || 0})`}</span>
                                    {isExp ? (
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    ) : (
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </td>
                              </tr>

                              {isExp && (
                                <tr className="bg-[#F7F6EF]/70">
                                  <td colSpan={5} className="py-3.5 px-5 border-t border-[#E4E2DA] space-y-2">
                                    {rp.disruption_description && (
                                      <p className="text-xs text-[#57564F]">{rp.disruption_description}</p>
                                    )}
                                    {!rp.changes || rp.changes.length === 0 ? (
                                      <div className="text-xs text-[#77766F]">
                                        No individual session movements recorded in this proposal.
                                      </div>
                                    ) : (
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                        {rp.changes.map((chg, idx) => (
                                          <div
                                            key={idx}
                                            className="p-2.5 rounded-lg bg-white border border-[#E4E2DA] text-[11px] flex items-center justify-between gap-2"
                                          >
                                            <span className="font-semibold text-[#171717]">
                                              {chg.courseCode || chg.sectionId}
                                            </span>
                                            <span className="font-mono-tabular text-[#57564F]">
                                              {chg.oldDay || ''} {chg.oldStartTime || ''} →{' '}
                                              <strong className="text-[#171717]">
                                                {chg.newDay || ''} {chg.newStartTime || ''}
                                              </strong>
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {reschedulingHistory.length > 0 && (
                  <div className="border-t border-[#E4E2DA] px-5 py-3 bg-[#F7F6EF]/50 flex flex-wrap items-center gap-3 text-[11px] text-[#57564F]">
                    <span className="font-semibold text-[#171717]">Recent Rescheduling Events:</span>
                    {reschedulingHistory.slice(0, 4).map((ev, i) => (
                      <span key={i} className="px-2 py-0.5 rounded bg-white border border-[#E4E2DA] font-mono-tabular">
                        {String(ev.summary || ev.action || 'Reschedule action')}
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {/* 4. Schedule Change Proposals & Adjustment Log */}
              <section className="sf-card-white overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E4E2DA] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <h2 className="font-serif-editorial text-xl text-[#171717]">
                    Schedule Change Proposals ({filteredPolls.length})
                  </h2>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="input-group-field h-8 w-52">
                      <Search className="w-3.5 h-3.5 text-[#77766F]" />
                      <input
                        type="text"
                        placeholder="Search proposals..."
                        value={proposalSearch}
                        onChange={e => setProposalSearch(e.target.value)}
                      />
                    </div>

                    <select
                      aria-label="Filter Proposal Category"
                      value={proposalCategoryFilter}
                      onChange={e => setProposalCategoryFilter(e.target.value)}
                      className="input-field h-8 text-xs w-44 py-1"
                    >
                      <option value="ALL">All Categories</option>
                      <option value="Student Wellbeing">Student Wellbeing</option>
                      <option value="Campus Transit">Campus Transit</option>
                      <option value="Circadian Alertness">Circadian Alertness</option>
                      <option value="Faculty Research">Faculty Research</option>
                      <option value="Lab Safety Buffer">Lab Safety Buffer</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => setShowNewProposalModal(true)}
                      className="btn-primary h-8 px-3.5 text-xs"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Proposal</span>
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                        <th className="py-3 px-5">Proposal Title</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4">Target Window</th>
                        <th className="py-3 px-4">Submitted By</th>
                        <th className="py-3 px-4">Status &amp; Support</th>
                        <th className="py-3 px-5 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E2DA] text-xs">
                      {filteredPolls.map(poll => {
                        const totalVotes = Math.max(1, poll.votesApprove + poll.votesRevise);
                        const approvePct = Math.round((poll.votesApprove / totalVotes) * 100);
                        const isExpanded = expandedPollId === poll.id;

                        return (
                          <React.Fragment key={poll.id}>
                            <tr
                              onClick={() => setExpandedPollId(isExpanded ? null : poll.id)}
                              className="hover:bg-[#F7F6EF]/60 transition-colors cursor-pointer"
                            >
                              <td className="py-3 px-5 font-semibold text-[#171717]">
                                {poll.title}
                              </td>
                              <td className="py-3 px-4 text-[#57564F] font-medium">
                                {poll.category}
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                                {poll.targetSlot}
                              </td>
                              <td className="py-3 px-4 text-[#57564F]">{poll.submittedBy}</td>
                              <td className="py-3 px-4 font-mono-tabular">
                                <span className="font-bold text-[#171717] mr-1.5">
                                  {approvePct}% Favorable
                                </span>
                                <span className="text-[#77766F]">({totalVotes} votes)</span>
                              </td>
                              <td className="py-3 px-5 text-right">
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setExpandedPollId(isExpanded ? null : poll.id);
                                  }}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#171717] hover:underline cursor-pointer"
                                >
                                  <span>{isExpanded ? 'Hide' : 'Expand'}</span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-[#F7F6EF]/70">
                                <td colSpan={6} className="py-4 px-5 border-t border-[#E4E2DA]">
                                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                    <div className="space-y-2 max-w-2xl">
                                      <div className="text-[11px] font-mono-tabular text-[#77766F]">
                                        Logged on {poll.createdAt} · Status: {poll.status}
                                      </div>
                                      <p className="text-xs text-[#171717] leading-relaxed">
                                        {poll.description}
                                      </p>
                                      <div className="flex items-center gap-3 pt-1 max-w-md">
                                        <div className="flex-1 h-2 bg-white border border-[#E4E2DA] rounded-full overflow-hidden">
                                          <div
                                            className="h-full bg-[#171717] rounded-full"
                                            style={{ width: `${approvePct}%` }}
                                          />
                                        </div>
                                        <span className="text-[11px] font-mono-tabular text-[#57564F]">
                                          {poll.votesApprove} endorse · {poll.votesRevise} revise
                                        </span>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      <button
                                        type="button"
                                        disabled={votingPollKey?.startsWith(`${poll.id}:`)}
                                        onClick={async () => {
                                          if (votingPollKey) return;
                                          const authUser = resolveAuthUser();
                                          if (!authUser?.token) {
                                            showAppPopup({
                                              title: 'Authentication Required',
                                              message: 'Please sign in to vote on schedule proposals.',
                                              variant: 'error'
                                            });
                                            return;
                                          }
                                          setVotingPollKey(`${poll.id}:approve`);
                                          try {
                                            const res = await voteFeedbackProposalBackend(
                                              authUser,
                                              poll.id,
                                              'approve'
                                            );
                                            const updated = (res.proposal || {}) as Record<string, unknown>;
                                            institutionalStore.upsertFeedbackPoll({
                                              ...poll,
                                              votesApprove: Number(
                                                updated.votesApprove ?? updated.votes_approve ?? poll.votesApprove
                                              ),
                                              votesRevise: Number(
                                                updated.votesRevise ?? updated.votes_revise ?? poll.votesRevise
                                              ),
                                              userVote:
                                                ((updated.userVote ?? updated.user_vote) as
                                                  | 'approve'
                                                  | 'revise') || 'approve'
                                            });
                                          } catch (err: any) {
                                            showAppPopup({
                                              title: 'Vote Failed',
                                              message: err?.message || 'Unable to record vote in Supabase.',
                                              variant: 'error'
                                            });
                                          } finally {
                                            setVotingPollKey(null);
                                          }
                                        }}
                                        className={`${
                                          poll.userVote === 'approve'
                                            ? 'btn-primary h-8 text-xs'
                                            : 'btn-secondary h-8 text-xs'
                                        } disabled:opacity-60 disabled:cursor-not-allowed`}
                                      >
                                        <InlineButtonLoader
                                          loading={votingPollKey === `${poll.id}:approve`}
                                          loadingText="Endorsing..."
                                        >
                                          <ThumbsUp className="w-3.5 h-3.5" />
                                          <span>Endorse ({poll.votesApprove})</span>
                                        </InlineButtonLoader>
                                      </button>

                                      <button
                                        type="button"
                                        disabled={votingPollKey?.startsWith(`${poll.id}:`)}
                                        onClick={async () => {
                                          if (votingPollKey) return;
                                          const authUser = resolveAuthUser();
                                          if (!authUser?.token) {
                                            showAppPopup({
                                              title: 'Authentication Required',
                                              message: 'Please sign in to vote on schedule proposals.',
                                              variant: 'error'
                                            });
                                            return;
                                          }
                                          setVotingPollKey(`${poll.id}:revise`);
                                          try {
                                            const res = await voteFeedbackProposalBackend(
                                              authUser,
                                              poll.id,
                                              'revise'
                                            );
                                            const updated = (res.proposal || {}) as Record<string, unknown>;
                                            institutionalStore.upsertFeedbackPoll({
                                              ...poll,
                                              votesApprove: Number(
                                                updated.votesApprove ?? updated.votes_approve ?? poll.votesApprove
                                              ),
                                              votesRevise: Number(
                                                updated.votesRevise ?? updated.votes_revise ?? poll.votesRevise
                                              ),
                                              userVote:
                                                ((updated.userVote ?? updated.user_vote) as
                                                  | 'approve'
                                                  | 'revise') || 'revise'
                                            });
                                          } catch (err: any) {
                                            showAppPopup({
                                              title: 'Vote Failed',
                                              message: err?.message || 'Unable to record vote in Supabase.',
                                              variant: 'error'
                                            });
                                          } finally {
                                            setVotingPollKey(null);
                                          }
                                        }}
                                        className={`${
                                          poll.userVote === 'revise'
                                            ? 'btn-primary h-8 text-xs'
                                            : 'btn-secondary h-8 text-xs'
                                        } disabled:opacity-60 disabled:cursor-not-allowed`}
                                      >
                                        <InlineButtonLoader
                                          loading={votingPollKey === `${poll.id}:revise`}
                                          loadingText="Submitting..."
                                        >
                                          <span>Request Revision ({poll.votesRevise})</span>
                                        </InlineButtonLoader>
                                      </button>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </>
      )}

      {/* =====================================================================
          MODAL: INSPECT HISTORICAL GENERATION & OPTIMIZATION RESULT RECORD
         ===================================================================== */}
      {inspectedRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setInspectedRecord(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-3xl max-w-4xl w-full max-h-[90vh] overflow-y-auto shadow-2xl p-6 sm:p-8 space-y-6"
          >
            {(() => {
              const { scenario, run, score, validation } = inspectedRecord;
              const params = (run?.parameters || {}) as Record<string, unknown>;
              const algoExec = (params.algorithmExecution || {}) as {
                stages?: Array<{ stage: string; score: number; hardViolations: number; elapsedMs: number }>;
                hyperparameters?: Record<string, unknown>;
              };
              const unplacedDiag = (params.unplacedDiagnostics ||
                validation?.report_data?.unplacedDiagnostics ||
                []) as Array<{ courseCode?: string; batchCode?: string; reasonCode?: string; message?: string }>;
              const batchBreakdown = (score?.batch_satisfaction_breakdown ||
                run?.summary_metrics?.batchSatisfactionByBatch ||
                {}) as Record<string, number>;

              const fitnessScore = Number(
                score?.total_fitness_score ??
                  run?.summary_metrics?.totalScore ??
                  scenario?.metrics.satisfactionScore ??
                  0
              ).toFixed(1);
              const studentSat = Number(
                score?.student_satisfaction_score ??
                  run?.summary_metrics?.studentSatisfaction ??
                  scenario?.metrics.satisfactionScore ??
                  0
              ).toFixed(1);
              const instructorSat = Number(
                score?.instructor_satisfaction_score ??
                  run?.summary_metrics?.instructorSatisfaction ??
                  scenario?.metrics.instructorSatisfaction ??
                  0
              ).toFixed(1);
              const fairnessScore = Number(
                score?.fairness_score ?? run?.summary_metrics?.fairnessScore ?? 0
              ).toFixed(1);
              const rawlsianFloor = Number(
                score?.least_satisfied_batch_score ??
                  run?.summary_metrics?.worstBatchSatisfaction ??
                  fairnessScore
              ).toFixed(1);
              const roomUtil = Number(
                score?.room_utilization_score ??
                  run?.summary_metrics?.roomUtilization ??
                  scenario?.metrics.roomUtilizationPercent ??
                  0
              ).toFixed(1);
              const placed = run?.placed_sessions ?? validation?.total_scheduled_sessions ?? 0;
              const total = run?.total_sessions ?? validation?.total_required_sessions ?? 0;
              const unplaced = Math.max(0, total - placed);
              const hardViolations =
                run?.hard_constraint_violations ??
                validation?.total_hard_violations ??
                scenario?.metrics.clashCount ??
                0;
              const execMs = run?.execution_time_ms ?? 0;
              const diffs =
                scenario && publishedScenario && scenario.id !== publishedScenario.id
                  ? buildScenarioDiffs(
                      scenario,
                      publishedScenario,
                      store.courses,
                      store.rooms,
                      store.sections
                    )
                  : [];

              return (
                <>
                  <div className="flex items-start justify-between border-b border-[#E4E2DA] pb-4 gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="px-2 py-0.5 rounded bg-[#171717] text-white text-[10px] font-mono-tabular uppercase font-semibold">
                          {scenario?.status || run?.status || 'Archived Run'}
                        </span>
                        <span className="text-xs font-mono-tabular text-[#77766F]">
                          {run?.algorithm_pipeline || run?.algorithm || 'Hybrid DSatur + GA + SA'}
                        </span>
                        {execMs > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs font-mono-tabular text-[#57564F]">
                            <Clock className="w-3 h-3" /> {execMs}ms
                          </span>
                        )}
                      </div>
                      <h2 className="font-serif-editorial text-2xl text-[#171717]">
                        {scenario
                          ? `${scenario.version} — ${scenario.name}`
                          : `Optimization Run ${run?.id || ''}`}
                      </h2>
                      <p className="text-xs text-[#77766F] mt-0.5">
                        Recorded{' '}
                        {new Date(
                          run?.created_at || scenario?.createdAt || new Date().toISOString()
                        ).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectedRecord(null)}
                      className="p-2 rounded-xl text-[#77766F] hover:bg-[#EDEAE0] hover:text-[#171717] cursor-pointer"
                      aria-label="Close inspection dialog"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Primary Metrics Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-2xl bg-[#F7F6EF] border border-[#E4E2DA]">
                      <div className="text-[11px] text-[#77766F] flex items-center gap-1">
                        <Award className="w-3.5 h-3.5" /> Fitness Score
                      </div>
                      <div className="font-serif-editorial font-mono-tabular text-2xl text-[#171717] mt-1">
                        {fitnessScore}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#F7F6EF] border border-[#E4E2DA]">
                      <div className="text-[11px] text-[#77766F] flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5" /> Satisfaction
                      </div>
                      <div className="font-serif-editorial font-mono-tabular text-2xl text-[#171717] mt-1">
                        {studentSat}%
                      </div>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#F7F6EF] border border-[#E4E2DA]">
                      <div className="text-[11px] text-[#77766F] flex items-center gap-1">
                        <Scale className="w-3.5 h-3.5" /> Fairness / Floor
                      </div>
                      <div className="font-serif-editorial font-mono-tabular text-2xl text-[#171717] mt-1">
                        {fairnessScore}%
                      </div>
                      <div className="text-[10px] font-mono-tabular text-[#77766F]">
                        Worst batch: {rawlsianFloor}%
                      </div>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#F7F6EF] border border-[#E4E2DA]">
                      <div className="text-[11px] text-[#77766F] flex items-center gap-1">
                        <Layers className="w-3.5 h-3.5" /> Sessions &amp; Clashes
                      </div>
                      <div className="font-serif-editorial font-mono-tabular text-2xl text-[#171717] mt-1">
                        {placed}/{total}
                      </div>
                      <div className="text-[10px] font-mono-tabular text-[#57564F]">
                        {unplaced} unplaced · {hardViolations} hard clashes
                      </div>
                    </div>
                  </div>

                  {/* Quality & Facility Breakdown */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-xl border border-[#E4E2DA] bg-white flex justify-between">
                      <span className="text-[#57564F]">Instructor Satisfaction</span>
                      <strong className="font-mono-tabular text-[#171717]">{instructorSat}%</strong>
                    </div>
                    <div className="p-3 rounded-xl border border-[#E4E2DA] bg-white flex justify-between">
                      <span className="text-[#57564F]">Facility Utilization</span>
                      <strong className="font-mono-tabular text-[#171717]">{roomUtil}%</strong>
                    </div>
                    <div className="p-3 rounded-xl border border-[#E4E2DA] bg-white flex justify-between">
                      <span className="text-[#57564F]">Validation Status</span>
                      <strong className="font-mono-tabular text-[#171717]">
                        {validation?.validation_status || (hardViolations === 0 ? 'VALID' : 'CONFLICTS')}
                      </strong>
                    </div>
                  </div>

                  {/* Algorithm Execution Stages & Convergence History */}
                  {(algoExec.stages?.length || run?.convergence_history?.length) ? (
                    <div className="p-4 rounded-2xl bg-[#F7F6EF]/70 border border-[#E4E2DA] space-y-3">
                      <div className="text-xs font-bold text-[#171717]">
                        Algorithm Execution &amp; Convergence Progression
                      </div>
                      {algoExec.stages && algoExec.stages.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          {algoExec.stages.map((st, idx) => (
                            <div
                              key={idx}
                              className="p-2.5 rounded-xl bg-white border border-[#E4E2DA] text-xs"
                            >
                              <div className="font-semibold text-[#171717] uppercase">{st.stage}</div>
                              <div className="font-mono-tabular text-[11px] text-[#57564F] mt-0.5">
                                Score: <strong className="text-[#171717]">{Number(st.score).toFixed(2)}</strong> ·{' '}
                                {st.hardViolations} clashes · {st.elapsedMs}ms
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      {run?.convergence_history && run.convergence_history.length > 0 && (
                        <div className="text-[11px] font-mono-tabular text-[#57564F]">
                          Convergence trace ({run.convergence_history.length} checkpoints):{' '}
                          <span className="text-[#171717]">
                            {run.convergence_history
                              .slice(0, 8)
                              .map(v => Number(v).toFixed(1))
                              .join(' → ')}
                            {run.convergence_history.length > 8
                              ? ` → … → ${Number(
                                  run.convergence_history[run.convergence_history.length - 1]
                                ).toFixed(1)}`
                              : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Batch Satisfaction Breakdown */}
                  {Object.keys(batchBreakdown).length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-[#171717]">
                        Per-Batch Satisfaction Breakdown
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {Object.entries(batchBreakdown).map(([bKey, bScore]) => (
                          <span
                            key={bKey}
                            className="px-2.5 py-1 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-[11px] font-mono-tabular text-[#171717]"
                          >
                            {bKey}: <strong>{Number(bScore).toFixed(1)}%</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Unplaced Diagnostics if any */}
                  {unplacedDiag.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-[#991B1B] flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Unplaced Session Diagnostics ({unplacedDiag.length})</span>
                      </div>
                      <div className="space-y-1.5 max-h-36 overflow-y-auto">
                        {unplacedDiag.map((d, i) => (
                          <div
                            key={i}
                            className="p-2.5 rounded-xl bg-[#FEF3C7]/50 border border-[#FDE68A] text-[11px]"
                          >
                            <strong className="text-[#171717]">
                              {d.courseCode || 'Course'} ({d.batchCode || 'Batch'})
                            </strong>{' '}
                            {d.reasonCode ? `[${d.reasonCode}] ` : ''}
                            <span className="text-[#57564F]">{d.message}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Version Changes vs Published Baseline */}
                  {diffs.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-[#171717]">
                        Changes vs. Published Baseline ({diffs.length} slot updates)
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-36 overflow-y-auto">
                        {diffs.slice(0, 10).map((d, i) => (
                          <div
                            key={i}
                            className="p-2 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-[11px] flex justify-between gap-2"
                          >
                            <span className="font-semibold text-[#171717]">
                              {d.courseLabel} ({d.sectionLabel})
                            </span>
                            <span className="font-mono-tabular text-[#57564F] truncate">
                              {d.baselineSlot} → <strong className="text-[#171717]">{d.targetSlot}</strong>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-[#E4E2DA]">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setInspectedRecord(null);
                          onNavigate('timetables');
                        }}
                        className="btn-secondary h-9 px-3.5 text-xs"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>Open Timetable Matrix</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInspectedRecord(null);
                          onNavigate('validation-reports');
                        }}
                        className="btn-secondary h-9 px-3.5 text-xs"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>Validation Reports</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectedRecord(null)}
                      className="btn-primary h-9 px-5 text-xs"
                    >
                      Close Record
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: + NEW SCHEDULE ADJUSTMENT PROPOSAL
         ===================================================================== */}
      {showNewProposalModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowNewProposalModal(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3.5">
              <div className="flex items-center gap-2">
                <MessageSquarePlus className="w-4 h-4 text-[#171717]" />
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  Propose Schedule Adjustment
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNewProposalModal(false)}
                className="p-1 rounded-lg text-[#77766F] hover:text-[#171717] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitProposal} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Proposal Headline
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Reserve Wednesday 14:00 for Engineering Colloquium"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  className="input-field text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                    Policy Category
                  </label>
                  <select
                    value={category}
                    onChange={e => setCategory(e.target.value)}
                    className="input-field text-xs"
                  >
                    <option value="Student Wellbeing">Student Wellbeing</option>
                    <option value="Campus Transit">Campus Transit</option>
                    <option value="Circadian Alertness">Circadian Alertness</option>
                    <option value="Faculty Research">Faculty Research</option>
                    <option value="Lab Safety Buffer">Lab Safety Buffer</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                    Target Time Window
                  </label>
                  <input
                    type="text"
                    value={targetSlot}
                    onChange={e => setTargetSlot(e.target.value)}
                    placeholder="e.g. Wed 14:00 - 16:00"
                    className="input-field text-xs font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Submitted By
                </label>
                <input
                  type="text"
                  value={submittedBy}
                  onChange={e => setSubmittedBy(e.target.value)}
                  className="input-field text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Rationale &amp; Impact
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="Describe how this rule improves student workload balance or room utilization..."
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  className="w-full p-3 text-xs bg-white border border-[#E4E2DA] rounded-xl text-[#171717] focus:outline-none focus:border-[#171717]"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#E4E2DA]">
                <button
                  type="button"
                  disabled={isSubmittingProposal}
                  onClick={() => setShowNewProposalModal(false)}
                  className="btn-secondary text-xs h-9 px-4 disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingProposal}
                  className="btn-primary text-xs h-9 px-5 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <InlineButtonLoader loading={isSubmittingProposal} loadingText="Publishing...">
                    <span>Publish Proposal</span>
                  </InlineButtonLoader>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
