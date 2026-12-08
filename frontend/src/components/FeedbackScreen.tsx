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
  ChevronDown,
  ChevronUp,
  RotateCcw,
  GitCompare,
  Plus,
  UserCheck,
  FileCheck2,
  Eye,
  Clock,
  Sparkles,
  Award,
  Layers,
  ShieldAlert,
  Scale,
  Building2,
  Activity,
  MoreHorizontal
} from 'lucide-react';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton, TableSkeleton } from './loading';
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
import {
  Alert,
  Badge,
  Button,
  Card,
  DropdownMenu,
  IconButton,
  EmptyState,
  FormField,
  Input,
  MetricCard,
  Modal,
  PageHeader,
  ProgressBar,
  SearchInput,
  SectionContainer,
  SegmentedTabs,
  Select,
  Textarea
} from './ui';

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
      institutionalStore.restoreScenario(scenarioId);
      void fetchInstitutionWorkspace(authUser, instId)
        .then(workspace => {
          institutionalStore.hydrateFromWorkspacePayload(instId, workspace, authUser.id);
        })
        .catch(() => {});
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
    <SectionContainer className="max-w-[1440px] mx-auto">
      {/* Shared Page Header with Direct Screen Switcher */}
      <PageHeader
        title={activeTab === 'analytics' ? 'Schedule Analytics' : 'Schedule History'}
        actions={
          <>
            <SegmentedTabs
              layoutId="sg-insights-view"
              ariaLabel="Analytics and History Views"
              value={activeTab}
              onChange={handleSwitchScreen}
              items={[
                { id: 'analytics', label: 'Analytics' },
                { id: 'history', label: 'History', badge: store.scenarios.length }
              ]}
            />
            {activeTab === 'history' ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => setShowNewProposalModal(true)}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                New Proposal
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                onClick={() => onNavigate('generate')}
                rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              >
                Generate
              </Button>
            )}
            <DropdownMenu
              align="right"
              trigger={
                <IconButton
                  variant="outline"
                  size="sm"
                  aria-label="More schedule views"
                  icon={<MoreHorizontal className="w-4 h-4" />}
                />
              }
              items={[
                {
                  id: 'nav-timetables',
                  label: 'Timetable Matrix',
                  icon: <Calendar className="w-3.5 h-3.5" />,
                  onSelect: () => onNavigate('timetables')
                },
                {
                  id: 'nav-validation',
                  label: 'Validation & Reports',
                  icon: <FileCheck2 className="w-3.5 h-3.5" />,
                  onSelect: () => onNavigate('validation-reports')
                }
              ]}
            />
          </>
        }
      />

      {(workspaceLoad.isLoading && store.sections.length === 0 && store.scenarios.length === 0) ||
      (activeTab === 'analytics' && loadingAnalytics && !backendAnalytics && store.rooms.length === 0) ? (
        activeTab === 'history' ? (
          <TableSkeleton showHeader={true} rows={5} columns={5} />
        ) : (
          <DashboardSkeleton showHero={false} metricCount={4} cardCount={2} />
        )
      ) : (
        <>
          {/* =================================================================
              SCREEN 1: SCHEDULE ANALYTICS
             ================================================================= */}
          {activeTab === 'analytics' && (
            <div className="space-y-6">
              {/* Context Scope Bar */}
              <div className="rounded-[20px] bg-white border border-[#062b42]/12 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[0_4px_16px_-10px_rgba(6,43,66,0.1)]">
                <div className="text-[12px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                  Analytics Scope
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <Select
                    size="sm"
                    aria-label="Filter by Semester"
                    value={selectedTermId}
                    onChange={e => setSelectedTermId(e.target.value)}
                    className="w-48"
                  >
                    <option value="ALL">All Semesters ({store.terms.length})</option>
                    {store.terms.map(t => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.status})
                      </option>
                    ))}
                  </Select>

                  <Select
                    size="sm"
                    aria-label="Filter by Department"
                    value={selectedDeptId}
                    disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                    onChange={e => setSelectedDeptId(e.target.value)}
                    className="w-56"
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
                  </Select>

                  {(selectedTermId !== 'ALL' || (!isDeptAdmin && selectedDeptId !== 'ALL')) && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setSelectedTermId('ALL');
                        if (!isDeptAdmin) setSelectedDeptId('ALL');
                      }}
                    >
                      Reset Scope
                    </Button>
                  )}
                </div>
              </div>

              {/* 1. Overall Timetable Quality Scoreboard */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MetricCard
                  label="Overall Performance"
                  value={`${qualityMetrics.overallPerformance}%`}
                  sublabel={`${coveragePct}% sessions placed`}
                  icon={<Award className="w-4 h-4" />}
                  accentTone="navy"
                />
                <MetricCard
                  label="Student Satisfaction"
                  value={`${qualityMetrics.studentSatisfaction}%`}
                  sublabel={`${qualityMetrics.compactnessScore}% compact routing`}
                  icon={<Sparkles className="w-4 h-4" />}
                  accentTone="orange"
                />
                <MetricCard
                  label="Batch & Rawlsian Fairness"
                  value={`${qualityMetrics.batchFairness}%`}
                  sublabel={`Worst batch floor: ${qualityMetrics.rawlsianFairness}%`}
                  icon={<Scale className="w-4 h-4" />}
                  accentTone="violet"
                />
                <MetricCard
                  label="Classroom · Lab Util."
                  value={`${classroomUtilPct}% · ${laboratoryUtilPct}%`}
                  sublabel={`${lectureRoomsStats.length} rooms · ${labRoomsStats.length} labs`}
                  icon={<Building2 className="w-4 h-4" />}
                  accentTone="cyan"
                />
              </div>

              {/* 2. Structure, Gaps & Distribution + Facility Balance */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                <Card
                  className="lg:col-span-7 flex flex-col justify-between"
                  title="Structure, Gaps & Class Distribution"
                  subtitle="Cohort compactness, faculty workload balance, and slot timing spread."
                  action={
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => setShowBatchFairnessTable(!showBatchFairnessTable)}
                      leftIcon={<Scale className="w-3.5 h-3.5" />}
                    >
                      {showBatchFairnessTable ? 'Hide Cohort Fairness' : 'Cohort Breakdown'}
                    </Button>
                  }
                >
                  <div className="space-y-5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3.5 rounded-[16px] bg-[#fcf7f1] border border-[#062b42]/10">
                        <div className="text-[11px] font-medium text-[#062b42]/65">Student Idle Gaps</div>
                        <div className="font-mono-tabular text-xl font-bold text-[#062b42] mt-0.5">
                          {qualityMetrics.studentGapMinutesAvg}m
                        </div>
                        <div className="text-[10.5px] text-[#062b42]/58">avg per cohort-day</div>
                      </div>

                      <div className="p-3.5 rounded-[16px] bg-[#fcf7f1] border border-[#062b42]/10">
                        <div className="text-[11px] font-medium text-[#062b42]/65">Timetable Density</div>
                        <div className="font-mono-tabular text-xl font-bold text-[#062b42] mt-0.5">
                          {timetableQualityStats.timetableDensityPct}%
                        </div>
                        <div className="text-[10.5px] text-[#062b42]/58">cohort occupancy</div>
                      </div>

                      <div className="p-3.5 rounded-[16px] bg-[#fcf7f1] border border-[#062b42]/10">
                        <div className="text-[11px] font-medium text-[#062b42]/65">Faculty Workload</div>
                        <div className="font-mono-tabular text-xl font-bold text-[#062b42] mt-0.5">
                          {qualityMetrics.avgWeeklyHours}h/wk
                        </div>
                        <div className="text-[10.5px] text-[#062b42]/58">
                          {qualityMetrics.withinCapPct}% within cap
                        </div>
                      </div>

                      <div className="p-3.5 rounded-[16px] bg-[#fcf7f1] border border-[#062b42]/10">
                        <div className="text-[11px] font-medium text-[#062b42]/65">Faculty Alignment</div>
                        <div className="font-mono-tabular text-xl font-bold text-[#062b42] mt-0.5">
                          {qualityMetrics.instructorSatisfaction}%
                        </div>
                        <div className="text-[10.5px] text-[#062b42]/58 font-mono-tabular">
                          {scopedLecturesCount}L · {scopedLabsCount}Lab
                        </div>
                      </div>
                    </div>

                    {/* Early / Core / Late Class Distribution Bar */}
                    <div className="pt-2 border-t border-[#062b42]/10 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#062b42]">
                          Early &amp; Late Class Distribution ({scopedScheduled.length} placed)
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[#062b42]/70">
                          Early ({periods[0] || 'Slot 1'}): {timetableQualityStats.earlyPct}% · Core:{' '}
                          {timetableQualityStats.corePct}% · Late: {timetableQualityStats.latePct}%
                        </span>
                      </div>
                      <div className="h-3 rounded-full bg-[#f3e6d6] overflow-hidden flex">
                        {timetableQualityStats.earlyPct > 0 && (
                          <div
                            className="h-full bg-[#5300ff]"
                            style={{ width: `${timetableQualityStats.earlyPct}%` }}
                            title={`Early classes: ${timetableQualityStats.earlyCount}`}
                          />
                        )}
                        {timetableQualityStats.corePct > 0 && (
                          <div
                            className="h-full bg-[#062b42]"
                            style={{ width: `${timetableQualityStats.corePct}%` }}
                            title={`Core midday classes: ${timetableQualityStats.coreCount}`}
                          />
                        )}
                        {timetableQualityStats.latePct > 0 && (
                          <div
                            className="h-full bg-[#ff4a22]"
                            style={{ width: `${timetableQualityStats.latePct}%` }}
                            title={`Late afternoon classes: ${timetableQualityStats.lateCount}`}
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-[#062b42]/72 font-mono-tabular">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm bg-[#5300ff]" />
                          Early Slot ({timetableQualityStats.earlyCount})
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm bg-[#062b42]" />
                          Core Hours ({timetableQualityStats.coreCount})
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm bg-[#ff4a22]" />
                          Late Slots ({timetableQualityStats.lateCount})
                        </span>
                      </div>
                    </div>
                  </div>
                </Card>

                {/* Right: Deep Navy Facility & Fairness Balance Card */}
                <section className="lg:col-span-5 rounded-[22px] bg-[#062b42] text-[#f9f0e5] border border-white/10 p-6 flex flex-col justify-between space-y-5 shadow-[0_22px_54px_-26px_rgba(6,43,66,0.48)]">
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#c9fcff]">
                      Capacity &amp; Equity Balance
                    </div>
                    <h2 className="font-serif-editorial text-[22px] font-light text-[#f9f0e5]">
                      Facility &amp; Fairness Balance
                    </h2>
                    <p className="text-xs text-[#f9f0e5]/72 leading-relaxed">
                      Lecture classroom and specialized laboratory demand relative to institutional capacity.
                    </p>
                  </div>

                  <div className="space-y-4 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#f9f0e5]">
                          Classroom Utilization ({lectureRoomsStats.length} rooms)
                        </span>
                        <span className="font-mono-tabular font-bold text-[#c9fcff]">
                          {classroomUtilPct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-white/12 overflow-hidden">
                        <div
                          className="h-full bg-[#c9fcff] rounded-full transition-all duration-300"
                          style={{ width: `${Math.min(100, classroomUtilPct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#f9f0e5]">
                          Laboratory Utilization ({labRoomsStats.length} labs)
                        </span>
                        <span className="font-mono-tabular font-bold text-[#ff4a22]">
                          {laboratoryUtilPct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-white/12 overflow-hidden">
                        <div
                          className="h-full bg-[#ff4a22] rounded-full transition-all duration-300"
                          style={{ width: `${Math.min(100, laboratoryUtilPct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#f9f0e5]">
                          Rawlsian Worst-Batch Floor
                        </span>
                        <span className="font-mono-tabular font-bold text-[#dddcff]">
                          {qualityMetrics.rawlsianFairness}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-white/12 overflow-hidden">
                        <div
                          className="h-full bg-[#dddcff] rounded-full transition-all duration-300"
                          style={{ width: `${Math.min(100, qualityMetrics.rawlsianFairness)}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-white/12 flex items-center justify-between text-[11.5px] text-[#f9f0e5]/78">
                    <span>
                      Midday Break:{' '}
                      <strong className="font-mono-tabular text-[#f9f0e5]">
                        {computedTiming.middayBreak.enabled
                          ? computedTiming.middayBreak.timeRangeLabel
                          : 'Disabled'}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigate('validation-reports')}
                      className="font-semibold text-[#c9fcff] hover:text-[#ff4a22] underline cursor-pointer transition-colors"
                    >
                      Validation Audit →
                    </button>
                  </div>
                </section>
              </section>

              {/* Optional Expandable Cohort-Level Fairness & Gap Breakdown */}
              {showBatchFairnessTable && (
                <Card
                  padding="none"
                  title="Cohort Fairness, Idle Gaps & Time Distribution"
                  action={
                    <Badge tone="violet">
                      {timetableQualityStats.cohortStatsMap.size} active cohorts
                    </Badge>
                  }
                >
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12.5px]">
                      <thead>
                        <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                          <th className="py-3 px-5">Cohort / Section</th>
                          <th className="py-3 px-4">Sessions</th>
                          <th className="py-3 px-4">Early / Late</th>
                          <th className="py-3 px-4">Avg Idle Gap / Day</th>
                          <th className="py-3 px-5 text-right">Satisfaction Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#062b42]/8">
                        {Array.from(timetableQualityStats.cohortStatsMap.entries()).map(([groupId, st]) => {
                          const group = store.studentGroups.find(g => g.id === groupId);
                          const batchSat =
                            qualityMetrics.batchBreakdown[groupId] ??
                            qualityMetrics.batchBreakdown[group?.code || ''];
                          const avgGap =
                            st.activeDays > 0 ? Math.round((st.gapMinutes / st.activeDays) * 10) / 10 : 0;
                          return (
                            <tr key={groupId} className="hover:bg-[#fcf7f1] transition-colors">
                              <td className="py-3 px-5 font-semibold text-[#062b42]">
                                {group?.code || groupId}
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                                {st.sessions} sessions
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                                {st.early} early · {st.late} late
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#062b42]">
                                {avgGap} mins
                              </td>
                              <td className="py-3 px-5 text-right font-mono-tabular font-bold text-[#062b42]">
                                {batchSat !== undefined ? `${Number(batchSat).toFixed(1)}%` : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}

              {/* 3. Daily Workload & Study Windows */}
              <Card
                padding="none"
                title="Daily Workload & Study Windows"
                subtitle="Teaching session density across working weekdays and preserved study gaps."
                action={
                  <Button variant="secondary" size="xs" onClick={() => onNavigate('setup')}>
                    Adjust Caps
                  </Button>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                        <th className="py-3 px-5">Teaching Day</th>
                        <th className="py-3 px-4">Scheduled Sessions</th>
                        <th className="py-3 px-4">Lectures vs. Labs</th>
                        <th className="py-3 px-4">Active Sections</th>
                        <th className="py-3 px-4">Open Study Windows</th>
                        <th className="py-3 px-5 w-60">Daily Workload</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8 text-[12.5px]">
                      {dailyRows.map(row => (
                        <tr key={row.day} className="hover:bg-[#fcf7f1] transition-colors">
                          <td className="py-3.5 px-5 font-semibold text-[#062b42]">
                            <span className="inline-block w-10 font-mono-tabular font-bold">
                              {row.day}
                            </span>
                            <span className="text-[#062b42]/60 font-normal ml-1">
                              {row.day === 'Fri' ? '(Half-Day / PM Break)' : 'Full Operating Day'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-mono-tabular font-bold text-[#062b42]">
                            {row.totalSessions} sessions
                          </td>
                          <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/75">
                            {row.dayLectures} Lec · {row.dayLabs} Lab
                          </td>
                          <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/75">
                            {row.activeCohortsCount} cohorts
                          </td>
                          <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/75">
                            {row.openStudyWindows} open periods
                          </td>
                          <td className="py-3.5 px-5">
                            <div className="flex items-center gap-3">
                              <ProgressBar value={row.loadPct} tone="navy" size="sm" className="flex-1" />
                              <span className="font-mono-tabular font-semibold text-[#062b42] w-10 text-right">
                                {row.loadPct}%
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              {/* 4. Classroom & Laboratory Utilization */}
              <Card
                padding="none"
                title={`Classroom & Laboratory Utilization (${filteredRoomStats.length} of ${store.rooms.length})`}
                subtitle="Search rooms, filter lecture halls vs. laboratories, and inspect booked periods."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <SearchInput
                      size="sm"
                      placeholder="Search room code..."
                      value={roomSearch}
                      onValueChange={setRoomSearch}
                      className="w-48"
                    />
                    <SegmentedTabs
                      layoutId="sg-room-type-filter"
                      ariaLabel="Filter room type"
                      value={roomTypeFilter}
                      onChange={setRoomTypeFilter}
                      items={[
                        { id: 'ALL', label: `All (${allRoomStats.length})` },
                        { id: 'lecture', label: `Rooms (${lectureRoomsStats.length})` },
                        { id: 'lab', label: `Labs (${labRoomsStats.length})` }
                      ]}
                    />
                    <Select
                      size="sm"
                      aria-label="Sort Rooms"
                      value={roomSortBy}
                      onChange={e =>
                        setRoomSortBy(e.target.value as 'occupancy' | 'code' | 'capacity')
                      }
                      className="w-40"
                    >
                      <option value="occupancy">Sort: Occupancy</option>
                      <option value="code">Sort: Room Code</option>
                      <option value="capacity">Sort: Capacity</option>
                    </Select>
                  </div>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                        <th className="py-3 px-5">Room / Lab</th>
                        <th className="py-3 px-4">Facility Type</th>
                        <th className="py-3 px-4">Capacity</th>
                        <th className="py-3 px-4">Assigned Load</th>
                        <th className="py-3 px-4 w-52">Weekly Occupancy</th>
                        <th className="py-3 px-5 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8 text-[12.5px]">
                      {filteredRoomStats.map(room => {
                        const isExpanded = expandedRoomId === room.id;
                        const isLab = room.type === 'lab';
                        return (
                          <React.Fragment key={room.id}>
                            <tr className="hover:bg-[#fcf7f1] transition-colors">
                              <td className="py-3.5 px-5">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono-tabular font-bold text-[#062b42]">
                                    {room.code}
                                  </span>
                                  <span className="text-[#062b42]/45">—</span>
                                  <span className="font-semibold text-[#062b42]">{room.name}</span>
                                </div>
                              </td>
                              <td className="py-3.5 px-4">
                                <Badge tone={isLab ? 'violet' : 'cyan'}>
                                  {isLab ? 'Laboratory' : 'Classroom'}
                                </Badge>
                              </td>
                              <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/75">
                                {room.capacity} seats
                              </td>
                              <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/75">
                                <strong className="text-[#062b42]">{room.assignedSections.length}</strong>{' '}
                                sessions ({room.occupiedSlotHours}/{totalWeeklySlotsPerRoom} slots)
                              </td>
                              <td className="py-3.5 px-4">
                                <div className="flex items-center gap-3">
                                  <ProgressBar
                                    value={room.utilPct}
                                    tone={isLab ? 'violet' : 'orange'}
                                    size="sm"
                                    className="flex-1"
                                  />
                                  <span className="font-mono-tabular font-semibold text-[#062b42] w-9 text-right">
                                    {room.utilPct}%
                                  </span>
                                </div>
                              </td>
                              <td className="py-3.5 px-5 text-right">
                                <button
                                  type="button"
                                  onClick={() => setExpandedRoomId(isExpanded ? null : room.id)}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#062b42] hover:text-[#ff4a22] cursor-pointer transition-colors"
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
                              <tr className="bg-[#fcf7f1]">
                                <td colSpan={6} className="py-3.5 px-5 border-t border-[#062b42]/8">
                                  <div className="space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#062b42]/70">
                                      <span>
                                        Equipment:{' '}
                                        <strong className="text-[#062b42]">
                                          {room.equipment.join(', ') || 'Standard AV'}
                                        </strong>
                                      </span>
                                      <span>
                                        Accessibility:{' '}
                                        <strong className="text-[#062b42]">
                                          {room.isAccessible ? 'ADA Accessible' : 'Standard'}
                                        </strong>
                                      </span>
                                    </div>

                                    {room.assignedSections.length === 0 ? (
                                      <div className="text-xs text-[#062b42]/65 py-1">
                                        No sessions currently assigned to {room.code} under the active filter.
                                      </div>
                                    ) : (
                                      <div className="flex flex-wrap gap-2 pt-0.5">
                                        {room.assignedSections.map(sec => {
                                          const c = store.courses.find(cr => cr.id === sec.courseId);
                                          const g = store.studentGroups.find(
                                            gr => gr.id === sec.studentGroupId
                                          );
                                          return (
                                            <span
                                              key={sec.id}
                                              className="px-2.5 py-1 rounded-xl bg-white border border-[#062b42]/12 text-[11px] font-mono-tabular text-[#062b42]"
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
              </Card>

              {/* 5. Course Assignment Readiness & Staff Workload */}
              <Card
                padding="none"
                title="Course Assignment Readiness & Staff Workload"
                subtitle="Staffing coverage prior to solver execution and weekly faculty hours relative to caps."
                action={
                  (!currentUser?.systemRole ||
                    [
                      'admin',
                      'registrar',
                      'coordinator',
                      'university_admin',
                      'super_admin',
                      'timetable_manager',
                      'department_admin'
                    ].includes(String(currentUser.systemRole).toLowerCase())) && (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => onNavigate('assignments')}
                      leftIcon={<UserCheck className="w-3.5 h-3.5" />}
                    >
                      Manage Assignments
                    </Button>
                  )
                }
              >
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
                    <div className="divide-y divide-[#062b42]/10">
                      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10">
                        <div className="px-5 py-4">
                          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#062b42]/65">
                            Solver Readiness
                          </div>
                          <div className="font-serif-editorial text-[28px] text-[#062b42] font-mono-tabular mt-1">
                            {readinessPct}%
                          </div>
                        </div>
                        <div className="px-5 py-4">
                          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#062b42]/65">
                            Fully Assigned Offerings
                          </div>
                          <div className="font-serif-editorial text-[28px] text-[#062b42] font-mono-tabular mt-1">
                            {assignedOff}{' '}
                            <span className="text-xs font-sans text-[#062b42]/55">/ {totalOff}</span>
                          </div>
                        </div>
                        <div className="px-5 py-4">
                          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#062b42]/65">
                            Unassigned Offerings
                          </div>
                          <div
                            className={`font-serif-editorial text-[28px] font-mono-tabular mt-1 ${
                              unassignedOff > 0 ? 'text-[#d97706]' : 'text-[#062b42]'
                            }`}
                          >
                            {unassignedOff}
                          </div>
                        </div>
                        <div className="px-5 py-4">
                          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#062b42]/65">
                            Validation Blockers
                          </div>
                          <div
                            className={`font-serif-editorial text-[28px] font-mono-tabular mt-1 ${
                              invalidOff > 0 ? 'text-[#dc2626]' : 'text-[#062b42]'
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
                              <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                                <th className="py-3 px-5">Staff Member</th>
                                <th className="py-3 px-4">Role</th>
                                <th className="py-3 px-4">Courses</th>
                                <th className="py-3 px-4">Weekly Load</th>
                                <th className="py-3 px-4 w-48">Utilization</th>
                                <th className="py-3 px-5 text-right">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#062b42]/8 text-[12.5px]">
                              {staffRows.slice(0, 12).map(st => {
                                const isOverloaded = st.currentWeeklyHours > st.maxWeeklyHours;
                                const isNearCap = !isOverloaded && st.utilizationPct >= 85;
                                const isIdle = st.currentWeeklyHours === 0;
                                const statusTone = isOverloaded
                                  ? 'error'
                                  : isNearCap
                                  ? 'warning'
                                  : isIdle
                                  ? 'neutral'
                                  : 'success';
                                const statusLabel = isOverloaded
                                  ? 'Overloaded'
                                  : isNearCap
                                  ? 'Near Cap'
                                  : isIdle
                                  ? 'Idle'
                                  : 'Balanced';

                                return (
                                  <tr key={st.id} className="hover:bg-[#fcf7f1] transition-colors">
                                    <td className="py-3 px-5 font-semibold text-[#062b42]">
                                      {st.name}
                                      {st.departmentCode && (
                                        <span className="ml-2 text-[11px] font-mono-tabular font-normal text-[#062b42]/58">
                                          · {st.departmentCode}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-3 px-4 text-[#062b42]/75">
                                      {st.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty'}
                                    </td>
                                    <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                                      {st.assignedCoursesCount}
                                    </td>
                                    <td className="py-3 px-4 font-mono-tabular text-[#062b42]">
                                      {st.currentWeeklyHours} / {st.maxWeeklyHours} hrs
                                    </td>
                                    <td className="py-3 px-4">
                                      <div className="flex items-center gap-2.5">
                                        <ProgressBar
                                          value={st.utilizationPct}
                                          tone={isOverloaded ? 'orange' : 'navy'}
                                          size="sm"
                                          className="flex-1"
                                        />
                                        <span className="font-mono-tabular text-[#062b42] w-9 text-right">
                                          {st.utilizationPct}%
                                        </span>
                                      </div>
                                    </td>
                                    <td className="py-3 px-5 text-right">
                                      <Badge tone={statusTone}>{statusLabel}</Badge>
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
              </Card>
            </div>
          )}

          {/* =================================================================
              SCREEN 2: SCHEDULE HISTORY
             ================================================================= */}
          {activeTab === 'history' && (
            <div className="space-y-6">
              {/* 1. Top History Metric Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MetricCard
                  label="Saved Schedules"
                  value={store.scenarios.length}
                  sublabel={`${store.scenarios.filter(s => s.status === 'published').length} pub · ${store.scenarios.filter(s => s.status === 'draft').length} draft · ${store.scenarios.filter(s => s.status === 'archived').length} arch`}
                  icon={<Layers className="w-4 h-4" />}
                  accentTone="navy"
                />
                <MetricCard
                  label="Optimization Runs"
                  value={optRuns.length}
                  sublabel={
                    optRuns[0]?.execution_time_ms
                      ? `Latest: ${optRuns[0].execution_time_ms}ms`
                      : loadingHistoryData
                      ? 'Loading runs...'
                      : 'Solver Archive'
                  }
                  icon={<Activity className="w-4 h-4" />}
                  accentTone="violet"
                />
                <MetricCard
                  label="Published Baseline"
                  value={`${publishedScenario?.metrics.satisfactionScore ?? 0}%`}
                  sublabel={`${publishedScenario?.version || 'v1.0'} · ${publishedScenario?.metrics.clashCount ?? 0} clashes`}
                  icon={<Award className="w-4 h-4" />}
                  accentTone="cyan"
                />
                <MetricCard
                  label="Rescheduling & Proposals"
                  value={reschedulingProposals.length + polls.length}
                  sublabel={`${reschedulingProposals.length} repair · ${polls.length} feedback`}
                  icon={<MessageSquarePlus className="w-4 h-4" />}
                  accentTone="orange"
                />
              </div>

              {/* 2. Saved Timetable Versions & Historical Optimization Archive Table */}
              <Card
                padding="none"
                title="Saved Timetable Versions & Optimization History"
                subtitle="Compare versions against the active published baseline, inspect solver traces, or restore baselines."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <SearchInput
                      size="sm"
                      placeholder="Search version or author..."
                      value={historySearch}
                      onValueChange={setHistorySearch}
                      className="w-52"
                    />
                    <SegmentedTabs
                      layoutId="sg-history-status-filter"
                      ariaLabel="Filter timetable version status"
                      value={historyStatusFilter}
                      onChange={setHistoryStatusFilter}
                      items={[
                        { id: 'ALL', label: `All (${store.scenarios.length})` },
                        {
                          id: 'published',
                          label: `Published (${store.scenarios.filter(s => s.status === 'published').length})`
                        },
                        {
                          id: 'draft',
                          label: `Draft (${store.scenarios.filter(s => s.status === 'draft').length})`
                        },
                        {
                          id: 'archived',
                          label: `Archived (${store.scenarios.filter(s => s.status === 'archived').length})`
                        }
                      ]}
                    />
                  </div>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                        <th className="py-3 px-5">Version &amp; Algorithm</th>
                        <th className="py-3 px-4">Generated / Timestamp</th>
                        <th className="py-3 px-4">Status &amp; Audit</th>
                        <th className="py-3 px-4">Optimization Metrics</th>
                        <th className="py-3 px-5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8 text-[12.5px]">
                      {filteredScenarios.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-6">
                            <EmptyState
                              title="No saved timetable versions match"
                              description="Clear your search or status filter to browse historical timetable snapshots."
                            />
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
                                className={`transition-colors ${
                                  isPublished ? 'bg-[#c9fcff]/22 hover:bg-[#c9fcff]/32' : 'hover:bg-[#fcf7f1]'
                                }`}
                              >
                                <td className="py-3.5 px-5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono-tabular font-bold text-[#062b42]">
                                      {sc.version}
                                    </span>
                                    <span className="text-[#062b42]/40">·</span>
                                    <span className="font-semibold text-[#062b42]">{sc.name}</span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-mono-tabular text-[#062b42]/62">
                                    <span>
                                      {matchedRun?.algorithm_pipeline || matchedRun?.algorithm || 'Hybrid Solver'}
                                    </span>
                                    {matchedRun?.execution_time_ms ? (
                                      <span>· {matchedRun.execution_time_ms}ms</span>
                                    ) : null}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-[#062b42]/78">
                                  <div className="font-medium text-[#062b42]">{sc.author}</div>
                                  <div className="text-[11px] font-mono-tabular text-[#062b42]/60">
                                    {new Date(sc.createdAt).toLocaleDateString()} ·{' '}
                                    {new Date(sc.createdAt).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit'
                                    })}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 space-y-1">
                                  <Badge
                                    tone={
                                      isPublished
                                        ? 'success'
                                        : sc.status === 'draft'
                                        ? 'warning'
                                        : 'neutral'
                                    }
                                    className="capitalize"
                                  >
                                    {isPublished ? 'Published Baseline' : sc.status}
                                  </Badge>
                                  {matchedVal && (
                                    <div className="text-[10.5px] font-mono-tabular text-[#062b42]/62">
                                      Audit: {matchedVal.validation_status}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3.5 px-4 font-mono-tabular">
                                  <div className="font-bold text-[#062b42]">
                                    Fitness {Number(fitnessVal ?? 0).toFixed(1)}
                                    {fairnessVal !== undefined && fairnessVal !== null
                                      ? ` · Fair ${Number(fairnessVal).toFixed(1)}%`
                                      : ''}
                                  </div>
                                  <div className="text-[11px] text-[#062b42]/65 mt-0.5">
                                    {sc.metrics.clashCount} conflicts · {sc.metrics.roomUtilizationPercent}% room util
                                    {placedStr ? ` · ${placedStr}` : ''}
                                  </div>
                                </td>
                                <td className="py-3.5 px-5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <Button
                                      variant="secondary"
                                      fillStyle="filled"
                                      size="xs"
                                      onClick={() => openInspectModal(sc)}
                                      leftIcon={<Eye className="w-3 h-3" />}
                                    >
                                      Inspect
                                    </Button>

                                    <Button
                                      variant="secondary"
                                      size="xs"
                                      onClick={() => onNavigate('timetables')}
                                    >
                                      Matrix
                                    </Button>

                                    <Button
                                      variant={isComparing ? 'violet' : 'tertiary'}
                                      fillStyle={isComparing ? 'filled' : 'outline'}
                                      size="xs"
                                      onClick={() =>
                                        setComparingScenarioId(isComparing ? null : sc.id)
                                      }
                                      leftIcon={<GitCompare className="w-3 h-3" />}
                                    >
                                      Compare
                                    </Button>

                                    {!isPublished && (
                                      <Button
                                        variant="primary"
                                        size="xs"
                                        loading={restoringScenarioId === sc.id}
                                        loadingText="Restoring..."
                                        disabled={(sc.metrics?.clashCount ?? 0) > 0 || restoringScenarioId !== null}
                                        title={
                                          (sc.metrics?.clashCount ?? 0) > 0
                                            ? 'Resolve hard clashes before publishing'
                                            : 'Restore & Publish this version'
                                        }
                                        onClick={() =>
                                          handleRestoreVersion(sc.id, sc.name, sc.version)
                                        }
                                        leftIcon={<RotateCcw className="w-3 h-3" />}
                                      >
                                        {(sc.metrics?.clashCount ?? 0) > 0
                                          ? 'Invalid'
                                          : sc.status === 'draft'
                                          ? 'Publish'
                                          : 'Restore'}
                                      </Button>
                                    )}
                                  </div>
                                </td>
                              </tr>

                              {isComparing && publishedScenario && (
                                <tr className="bg-[#fcf7f1]">
                                  <td colSpan={5} className="py-4 px-5 border-t border-[#062b42]/10 space-y-3">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                                      <div className="font-semibold text-[#062b42]">
                                        Version Comparison vs. Active Baseline ({publishedScenario.version} —{' '}
                                        {publishedScenario.name})
                                      </div>
                                      <div className="flex flex-wrap items-center gap-4 font-mono-tabular text-[#062b42]/75">
                                        <span>
                                          Satisfaction:{' '}
                                          <strong className="text-[#062b42]">
                                            {sc.metrics.satisfactionScore}% vs{' '}
                                            {publishedScenario.metrics.satisfactionScore}%
                                          </strong>
                                        </span>
                                        <span>
                                          Hard Clashes:{' '}
                                          <strong className="text-[#062b42]">
                                            {sc.metrics.clashCount} vs {publishedScenario.metrics.clashCount}
                                          </strong>
                                        </span>
                                        <span>
                                          Room Util:{' '}
                                          <strong className="text-[#062b42]">
                                            {sc.metrics.roomUtilizationPercent}% vs{' '}
                                            {publishedScenario.metrics.roomUtilizationPercent}%
                                          </strong>
                                        </span>
                                        <span>
                                          Faculty Match:{' '}
                                          <strong className="text-[#062b42]">
                                            {sc.metrics.instructorSatisfaction}% vs{' '}
                                            {publishedScenario.metrics.instructorSatisfaction}%
                                          </strong>
                                        </span>
                                      </div>
                                    </div>

                                    {sc.id === publishedScenario.id ? (
                                      <div className="text-[11.5px] text-[#062b42]/65">
                                        This version is currently the active published baseline.
                                      </div>
                                    ) : sessionDiffs.length === 0 ? (
                                      <div className="text-[11.5px] text-[#062b42]/65">
                                        No slot or room placement changes detected relative to the active baseline.
                                      </div>
                                    ) : (
                                      <div className="space-y-1.5">
                                        <div className="text-[11.5px] font-semibold text-[#062b42]">
                                          Changed Slot Placements ({sessionDiffs.length} differences)
                                        </div>
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                                          {sessionDiffs.slice(0, 12).map((d, i) => (
                                            <div
                                              key={i}
                                              className="px-3 py-1.5 rounded-xl bg-white border border-[#062b42]/12 text-[11px] flex items-center justify-between gap-2"
                                            >
                                              <span className="font-semibold text-[#062b42]">
                                                {d.courseLabel} ({d.sectionLabel})
                                              </span>
                                              <span className="font-mono-tabular text-[#062b42]/68 truncate">
                                                {d.baselineSlot} → <strong className="text-[#062b42]">{d.targetSlot}</strong>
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

                {/* Unlinked Historical Optimization Runs */}
                {unlinkedOptRuns.length > 0 && (
                  <div className="border-t border-[#062b42]/10 p-5 bg-[#fcf7f1] space-y-3">
                    <div className="text-xs font-semibold text-[#062b42]">
                      Additional Archived Optimization Runs ({unlinkedOptRuns.length})
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {unlinkedOptRuns.slice(0, 6).map(run => {
                        const fitness = run.summary_metrics?.totalScore ?? run.sa_final_fitness ?? 0;
                        return (
                          <div
                            key={run.id}
                            className="p-3.5 rounded-2xl bg-white border border-[#062b42]/12 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[#062b42] truncate">
                                {run.algorithm_pipeline || run.algorithm} · {run.status}
                              </div>
                              <div className="text-[11px] font-mono-tabular text-[#062b42]/62 mt-0.5">
                                {new Date(run.created_at).toLocaleString()} · Fitness{' '}
                                {Number(fitness).toFixed(1)} · {run.placed_sessions}/{run.total_sessions} placed ·{' '}
                                {run.execution_time_ms}ms
                              </div>
                            </div>
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => openRunModal(run)}
                              leftIcon={<Eye className="w-3 h-3" />}
                            >
                              Inspect
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </Card>

              {/* 3. Rescheduling Proposals & Disruption Outcomes */}
              <Card
                padding="none"
                title={`Rescheduling Proposals & Disruption Outcomes (${reschedulingProposals.length})`}
                subtitle="Minimal-disruption repair proposals, stability retention, quality deltas, and approval outcomes."
                action={
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => onNavigate('rescheduling')}
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  >
                    Open Rescheduling
                  </Button>
                }
              >
                {reschedulingProposals.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#062b42]/65">
                    No disruption repair or rescheduling proposals recorded for this institution yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                          <th className="py-3 px-5">Disruption &amp; Algorithm</th>
                          <th className="py-3 px-4">Outcome Status</th>
                          <th className="py-3 px-4">Stability &amp; Impact</th>
                          <th className="py-3 px-4">Quality Score &amp; Time</th>
                          <th className="py-3 px-5 text-right">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#062b42]/8 text-[12.5px]">
                        {reschedulingProposals.map(rp => {
                          const isExp = expandedRescheduleId === rp.id;
                          const stLower = String(rp.status || '').toLowerCase();
                          const statusTone =
                            stLower === 'approved'
                              ? 'success'
                              : stLower === 'rejected'
                              ? 'error'
                              : 'warning';

                          return (
                            <React.Fragment key={rp.id}>
                              <tr className="hover:bg-[#fcf7f1] transition-colors">
                                <td className="py-3.5 px-5">
                                  <div className="font-semibold text-[#062b42]">
                                    {rp.disruption_title || rp.disruption_type || 'Schedule Disruption Repair'}
                                  </div>
                                  <div className="text-[11px] font-mono-tabular text-[#062b42]/60 mt-0.5">
                                    {rp.algorithm_used} · {new Date(rp.created_at).toLocaleDateString()}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4">
                                  <Badge tone={statusTone} className="capitalize">
                                    {rp.status.replace(/_/g, ' ')}
                                  </Badge>
                                </td>
                                <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/75">
                                  <strong className="text-[#062b42]">
                                    {Number(rp.stability_percentage ?? rp.stability_score ?? 0).toFixed(1)}% stability
                                  </strong>{' '}
                                  · {rp.changed_sessions_count} moved / {rp.affected_sessions_count} affected
                                </td>
                                <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/75">
                                  <strong className="text-[#062b42]">
                                    {Number(rp.original_quality_score ?? 0).toFixed(1)} →{' '}
                                    {Number(rp.proposed_quality_score ?? rp.new_fitness_score ?? 0).toFixed(1)}
                                  </strong>{' '}
                                  ({rp.repair_execution_time_ms}ms)
                                </td>
                                <td className="py-3.5 px-5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => setExpandedRescheduleId(isExp ? null : rp.id)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#062b42] hover:text-[#ff4a22] cursor-pointer transition-colors"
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
                                <tr className="bg-[#fcf7f1]">
                                  <td colSpan={5} className="py-3.5 px-5 border-t border-[#062b42]/8 space-y-2.5">
                                    {rp.disruption_description && (
                                      <p className="text-xs text-[#062b42]/78 leading-relaxed">
                                        {rp.disruption_description}
                                      </p>
                                    )}
                                    {!rp.changes || rp.changes.length === 0 ? (
                                      <div className="text-xs text-[#062b42]/65">
                                        No individual session movements recorded in this proposal.
                                      </div>
                                    ) : (
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                        {rp.changes.map((chg, idx) => (
                                          <div
                                            key={idx}
                                            className="p-2.5 rounded-xl bg-white border border-[#062b42]/12 text-[11px] flex items-center justify-between gap-2"
                                          >
                                            <span className="font-semibold text-[#062b42]">
                                              {chg.courseCode || chg.sectionId}
                                            </span>
                                            <span className="font-mono-tabular text-[#062b42]/68">
                                              {chg.oldDay || ''} {chg.oldStartTime || ''} →{' '}
                                              <strong className="text-[#062b42]">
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
                  <div className="border-t border-[#062b42]/10 px-5 py-3 bg-[#fcf7f1] flex flex-wrap items-center gap-2.5 text-[11.5px] text-[#062b42]/72">
                    <span className="font-semibold text-[#062b42]">Recent Rescheduling Events:</span>
                    {reschedulingHistory.slice(0, 4).map((ev, i) => (
                      <span key={i} className="font-mono-tabular">
                        {i > 0 && <span className="mr-2.5 text-[#062b42]/35">·</span>}
                        {String(ev.summary || ev.action || 'Reschedule action')}
                      </span>
                    ))}
                  </div>
                )}
              </Card>

              {/* 4. Schedule Change Proposals & Adjustment Log */}
              <Card
                padding="none"
                title={`Schedule Change Proposals (${filteredPolls.length})`}
                subtitle="Stakeholder policy suggestions and slot adjustment endorsements."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <SearchInput
                      size="sm"
                      placeholder="Search proposals..."
                      value={proposalSearch}
                      onValueChange={setProposalSearch}
                      className="w-48"
                    />
                    <Select
                      size="sm"
                      aria-label="Filter Proposal Category"
                      value={proposalCategoryFilter}
                      onChange={e => setProposalCategoryFilter(e.target.value)}
                      className="w-48"
                    >
                      <option value="ALL">All Categories</option>
                      <option value="Student Wellbeing">Student Wellbeing</option>
                      <option value="Campus Transit">Campus Transit</option>
                      <option value="Circadian Alertness">Circadian Alertness</option>
                      <option value="Faculty Research">Faculty Research</option>
                      <option value="Lab Safety Buffer">Lab Safety Buffer</option>
                    </Select>
                    <Button
                      variant="primary"
                      size="xs"
                      onClick={() => setShowNewProposalModal(true)}
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                    >
                      New Proposal
                    </Button>
                  </div>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                        <th className="py-3 px-5">Proposal Title</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4">Target Window</th>
                        <th className="py-3 px-4">Submitted By</th>
                        <th className="py-3 px-4">Status &amp; Support</th>
                        <th className="py-3 px-5 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8 text-[12.5px]">
                      {filteredPolls.map(poll => {
                        const totalVotes = Math.max(1, poll.votesApprove + poll.votesRevise);
                        const approvePct = Math.round((poll.votesApprove / totalVotes) * 100);
                        const isExpanded = expandedPollId === poll.id;

                        return (
                          <React.Fragment key={poll.id}>
                            <tr
                              onClick={() => setExpandedPollId(isExpanded ? null : poll.id)}
                              className="hover:bg-[#fcf7f1] transition-colors cursor-pointer"
                            >
                              <td className="py-3.5 px-5 font-semibold text-[#062b42]">
                                {poll.title}
                              </td>
                              <td className="py-3.5 px-4 text-[#062b42]/75 font-medium">
                                {poll.category}
                              </td>
                              <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/75">
                                {poll.targetSlot}
                              </td>
                              <td className="py-3.5 px-4 text-[#062b42]/75">{poll.submittedBy}</td>
                              <td className="py-3.5 px-4 font-mono-tabular">
                                <span className="font-bold text-[#062b42] mr-1.5">
                                  {approvePct}% Favorable
                                </span>
                                <span className="text-[#062b42]/60">({totalVotes} votes)</span>
                              </td>
                              <td className="py-3.5 px-5 text-right">
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setExpandedPollId(isExpanded ? null : poll.id);
                                  }}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#062b42] hover:text-[#ff4a22] cursor-pointer transition-colors"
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
                              <tr className="bg-[#fcf7f1]">
                                <td colSpan={6} className="py-4 px-5 border-t border-[#062b42]/8">
                                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                    <div className="space-y-2.5 max-w-2xl">
                                      <div className="text-[11px] font-mono-tabular text-[#062b42]/65">
                                        Logged on {poll.createdAt} · Status: {poll.status}
                                      </div>
                                      <p className="text-xs text-[#062b42] leading-relaxed">
                                        {poll.description}
                                      </p>
                                      <div className="flex items-center gap-3 pt-0.5 max-w-md">
                                        <ProgressBar value={approvePct} tone="navy" size="sm" className="flex-1" />
                                        <span className="text-[11px] font-mono-tabular text-[#062b42]/70 whitespace-nowrap">
                                          {poll.votesApprove} endorse · {poll.votesRevise} revise
                                        </span>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      <Button
                                        variant={poll.userVote === 'approve' ? 'primary' : 'secondary'}
                                        fillStyle={poll.userVote === 'approve' ? 'filled' : 'outline'}
                                        size="xs"
                                        loading={votingPollKey === `${poll.id}:approve`}
                                        loadingText="Endorsing..."
                                        disabled={Boolean(votingPollKey?.startsWith(`${poll.id}:`))}
                                        leftIcon={<ThumbsUp className="w-3.5 h-3.5" />}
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
                                      >
                                        Endorse ({poll.votesApprove})
                                      </Button>

                                      <Button
                                        variant={poll.userVote === 'revise' ? 'primary' : 'secondary'}
                                        fillStyle={poll.userVote === 'revise' ? 'filled' : 'outline'}
                                        size="xs"
                                        loading={votingPollKey === `${poll.id}:revise`}
                                        loadingText="Submitting..."
                                        disabled={Boolean(votingPollKey?.startsWith(`${poll.id}:`))}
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
                                      >
                                        Request Revision ({poll.votesRevise})
                                      </Button>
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
              </Card>
            </div>
          )}
        </>
      )}

      {/* =====================================================================
          MODAL: INSPECT HISTORICAL GENERATION & OPTIMIZATION RESULT RECORD
         ===================================================================== */}
      {(() => {
        if (!inspectedRecord) {
          return (
            <Modal open={false} onClose={() => setInspectedRecord(null)} size="xl" title="">
              <span />
            </Modal>
          );
        }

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
          <Modal
            open={true}
            onClose={() => setInspectedRecord(null)}
            size="xl"
            title={
              scenario
                ? `${scenario.version} — ${scenario.name}`
                : `Optimization Run ${run?.id || ''}`
            }
            subtitle={
              <span className="inline-flex flex-wrap items-center gap-2 font-mono-tabular text-[11.5px]">
                <span className="uppercase">{scenario?.status || run?.status || 'Archived Run'}</span>
                <span aria-hidden="true">·</span>
                <span>{run?.algorithm_pipeline || run?.algorithm || 'Hybrid DSatur + GA + SA'}</span>
                {execMs > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {execMs}ms
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>
                  Recorded{' '}
                  {new Date(
                    run?.created_at || scenario?.createdAt || new Date().toISOString()
                  ).toLocaleString()}
                </span>
              </span>
            }
            footer={
              <div className="w-full flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setInspectedRecord(null);
                      onNavigate('timetables');
                    }}
                    leftIcon={<Calendar className="w-3.5 h-3.5" />}
                  >
                    Open Timetable Matrix
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setInspectedRecord(null);
                      onNavigate('validation-reports');
                    }}
                    leftIcon={<FileCheck2 className="w-3.5 h-3.5" />}
                  >
                    Validation Reports
                  </Button>
                </div>
                <Button variant="primary" size="sm" onClick={() => setInspectedRecord(null)}>
                  Close Record
                </Button>
              </div>
            }
          >
            <div className="space-y-6">
              {/* Primary Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 rounded-[18px] bg-[#fcf7f1] border border-[#062b42]/12 divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10 overflow-hidden">
                <div className="p-4">
                  <div className="text-[11px] font-medium text-[#062b42]/65">Fitness Score</div>
                  <div className="font-serif-editorial font-mono-tabular text-2xl text-[#062b42] mt-0.5">
                    {fitnessScore}
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-[11px] font-medium text-[#062b42]/65">Satisfaction</div>
                  <div className="font-serif-editorial font-mono-tabular text-2xl text-[#062b42] mt-0.5">
                    {studentSat}%
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-[11px] font-medium text-[#062b42]/65">Fairness / Floor</div>
                  <div className="font-serif-editorial font-mono-tabular text-2xl text-[#062b42] mt-0.5">
                    {fairnessScore}%
                  </div>
                  <div className="text-[10.5px] font-mono-tabular text-[#062b42]/60">
                    Worst batch: {rawlsianFloor}%
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-[11px] font-medium text-[#062b42]/65">Sessions &amp; Clashes</div>
                  <div className="font-serif-editorial font-mono-tabular text-2xl text-[#062b42] mt-0.5">
                    {placed}/{total}
                  </div>
                  <div className="text-[10.5px] font-mono-tabular text-[#062b42]/60">
                    {unplaced} unplaced · {hardViolations} hard clashes
                  </div>
                </div>
              </div>

              {/* Quality & Facility Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-2xl border border-[#062b42]/12 bg-white flex justify-between">
                  <span className="text-[#062b42]/72">Instructor Satisfaction</span>
                  <strong className="font-mono-tabular text-[#062b42]">{instructorSat}%</strong>
                </div>
                <div className="p-3.5 rounded-2xl border border-[#062b42]/12 bg-white flex justify-between">
                  <span className="text-[#062b42]/72">Facility Utilization</span>
                  <strong className="font-mono-tabular text-[#062b42]">{roomUtil}%</strong>
                </div>
                <div className="p-3.5 rounded-2xl border border-[#062b42]/12 bg-white flex justify-between">
                  <span className="text-[#062b42]/72">Validation Status</span>
                  <strong className="font-mono-tabular text-[#062b42]">
                    {validation?.validation_status || (hardViolations === 0 ? 'VALID' : 'CONFLICTS')}
                  </strong>
                </div>
              </div>

              {/* Algorithm Execution Stages & Convergence History */}
              {(algoExec.stages?.length || run?.convergence_history?.length) ? (
                <div className="p-4 rounded-[18px] bg-[#fcf7f1] border border-[#062b42]/12 space-y-3">
                  <div className="text-xs font-semibold text-[#062b42]">
                    Algorithm Execution &amp; Convergence Progression
                  </div>
                  {algoExec.stages && algoExec.stages.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {algoExec.stages.map((st, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-xl bg-white border border-[#062b42]/12 text-xs"
                        >
                          <div className="font-semibold text-[#062b42] uppercase">{st.stage}</div>
                          <div className="font-mono-tabular text-[11px] text-[#062b42]/70 mt-0.5">
                            Score: <strong className="text-[#062b42]">{Number(st.score).toFixed(2)}</strong> ·{' '}
                            {st.hardViolations} clashes · {st.elapsedMs}ms
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {run?.convergence_history && run.convergence_history.length > 0 && (
                    <div className="text-[11px] font-mono-tabular text-[#062b42]/70">
                      Convergence trace ({run.convergence_history.length} checkpoints):{' '}
                      <span className="text-[#062b42]">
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
                  <div className="text-xs font-semibold text-[#062b42]">
                    Per-Batch Satisfaction Breakdown
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(batchBreakdown).map(([bKey, bScore]) => (
                      <span
                        key={bKey}
                        className="px-2.5 py-1 rounded-xl bg-[#fcf7f1] border border-[#062b42]/12 text-[11px] font-mono-tabular text-[#062b42]"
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
                  <div className="text-xs font-semibold text-[#991b1b] flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Unplaced Session Diagnostics ({unplacedDiag.length})</span>
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {unplacedDiag.map((d, i) => (
                      <Alert
                        key={i}
                        variant="warning"
                        title={`${d.courseCode || 'Course'} (${d.batchCode || 'Batch'})`}
                      >
                        {d.reasonCode ? `[${d.reasonCode}] ` : ''}
                        {d.message}
                      </Alert>
                    ))}
                  </div>
                </div>
              )}

              {/* Version Changes vs Published Baseline */}
              {diffs.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#062b42]">
                    Changes vs. Published Baseline ({diffs.length} slot updates)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-36 overflow-y-auto">
                    {diffs.slice(0, 10).map((d, i) => (
                      <div
                        key={i}
                        className="p-2.5 rounded-xl bg-[#fcf7f1] border border-[#062b42]/12 text-[11px] flex justify-between gap-2"
                      >
                        <span className="font-semibold text-[#062b42]">
                          {d.courseLabel} ({d.sectionLabel})
                        </span>
                        <span className="font-mono-tabular text-[#062b42]/68 truncate">
                          {d.baselineSlot} → <strong className="text-[#062b42]">{d.targetSlot}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Modal>
        );
      })()}

      {/* =====================================================================
          MODAL: + NEW SCHEDULE ADJUSTMENT PROPOSAL
         ===================================================================== */}
      <Modal
        open={showNewProposalModal}
        onClose={() => !isSubmittingProposal && setShowNewProposalModal(false)}
        size="md"
        title="Propose Schedule Adjustment"
        subtitle="Submit a policy or timing recommendation for administrative and stakeholder review."
      >
        <form onSubmit={handleSubmitProposal} className="space-y-4">
          <FormField label="Proposal Headline" required>
            <Input
              required
              placeholder="e.g. Reserve Wednesday 14:00 for Engineering Colloquium"
              value={title}
              onChange={e => setTitle(e.target.value)}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Policy Category">
              <Select value={category} onChange={e => setCategory(e.target.value)}>
                <option value="Student Wellbeing">Student Wellbeing</option>
                <option value="Campus Transit">Campus Transit</option>
                <option value="Circadian Alertness">Circadian Alertness</option>
                <option value="Faculty Research">Faculty Research</option>
                <option value="Lab Safety Buffer">Lab Safety Buffer</option>
              </Select>
            </FormField>

            <FormField label="Target Time Window">
              <Input
                value={targetSlot}
                onChange={e => setTargetSlot(e.target.value)}
                placeholder="e.g. Wed 14:00 - 16:00"
                className="font-mono-tabular"
              />
            </FormField>
          </div>

          <FormField label="Submitted By">
            <Input value={submittedBy} onChange={e => setSubmittedBy(e.target.value)} />
          </FormField>

          <FormField label="Rationale & Impact" required>
            <Textarea
              rows={3}
              required
              placeholder="Describe how this rule improves student workload balance or room utilization..."
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
          </FormField>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#062b42]/10">
            <Button
              variant="secondary"
              size="sm"
              disabled={isSubmittingProposal}
              onClick={() => setShowNewProposalModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              fillStyle="filled"
              size="sm"
              loading={isSubmittingProposal}
              loadingText="Publishing..."
              disabled={isSubmittingProposal}
            >
              Publish Proposal
            </Button>
          </div>
        </form>
      </Modal>
    </SectionContainer>
  );
};

