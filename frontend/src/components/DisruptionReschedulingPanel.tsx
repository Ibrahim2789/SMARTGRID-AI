import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Wrench,
  GitCompare,
  Clock,
  ShieldAlert,
  X,
  Ban
} from 'lucide-react';
import { useInstitutionalData, institutionalStore } from '../data/store';
import { computeAcademicScheduleConfig, DayOfWeek } from '../types/institutional';
import {
  AuthenticatedVotingUser,
  DisruptionRecordDTO,
  BackendReschedulingProposalDTO,
  ReschedulingProposalDetailDTO,
  getStoredUser,
  fetchReschedulingDisruptionsBackend,
  fetchReschedulingProposalsBackend,
  fetchReschedulingHistoryBackend,
  fetchReschedulingProposalDetailBackend,
  reportDisruptionAndRescheduleBackend,
  rescheduleDisruptionBackend,
  dismissDisruptionBackend,
  approveReschedulingProposalBackend,
  rejectReschedulingProposalBackend,
  fetchInstitutionWorkspace
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import { TableSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  MetricCard,
  Modal,
  SegmentedTabs
} from './ui';

interface DisruptionReschedulingPanelProps {
  currentUser?: AuthenticatedVotingUser | null;
  selectedTermId?: string;
  selectedDeptId?: string;
  onApprovedRefresh?: () => void;
}

const DISRUPTION_TYPE_OPTIONS = [
  { value: 'instructor_unavailable', label: 'Faculty Unavailable' },
  { value: 'lab_engineer_unavailable', label: 'Lab Engineer Unavailable' },
  { value: 'room_unavailable', label: 'Classroom Unavailable' },
  { value: 'lab_unavailable', label: 'Laboratory Unavailable' },
  { value: 'forced_course_move', label: 'Forced Course / Section Move' },
  { value: 'operating_hours_changed', label: 'Operating Hours Changed' },
  { value: 'capacity_or_equipment_changed', label: 'Room Capacity / Equipment Changed' },
  { value: 'admin_slot_adjustment', label: 'Admin Slot Adjustment' }
] as const;

type DisruptionTypeValue = (typeof DISRUPTION_TYPE_OPTIONS)[number]['value'];

export const DisruptionReschedulingPanel: React.FC<DisruptionReschedulingPanelProps> = ({
  currentUser,
  selectedTermId = 'ALL',
  selectedDeptId = 'ALL',
  onApprovedRefresh
}) => {
  const store = useInstitutionalData();
  const computedTiming = computeAcademicScheduleConfig(store.timeStructure);

  const authUser = useMemo<AuthenticatedVotingUser | null>(() => {
    if (currentUser?.token) return currentUser;
    return getStoredUser();
  }, [currentUser]);

  const instId =
    store.institutionProfile?.id ||
    authUser?.institutionId ||
    institutionalStore.getCurrentInstitutionId();

  const [disruptions, setDisruptions] = useState<DisruptionRecordDTO[]>([]);
  const [proposals, setProposals] = useState<BackendReschedulingProposalDTO[]>([]);
  const [historyRows, setHistoryRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Form state
  const [disruptionType, setDisruptionType] = useState<DisruptionTypeValue>('instructor_unavailable');
  const [termId, setTermId] = useState<string>(selectedTermId !== 'ALL' ? selectedTermId : '');
  const [deptId, setDeptId] = useState<string>(selectedDeptId !== 'ALL' ? selectedDeptId : '');
  const [affectedResourceId, setAffectedResourceId] = useState<string>('');
  const [affectedSessionId, setAffectedSessionId] = useState<string>('');
  const [affectedDays, setAffectedDays] = useState<DayOfWeek[]>(['Mon']);
  const [affectedStartTimes, setAffectedStartTimes] = useState<string[]>([]);
  const [affectedDate, setAffectedDate] = useState<string>('');
  const [preserveRooms, setPreserveRooms] = useState<boolean>(true);
  const [title, setTitle] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [submittingMode, setSubmittingMode] = useState<'report' | 'repair' | null>(null);

  // Action loaders
  const [runningRepairDisruptionId, setRunningRepairDisruptionId] = useState<string | null>(null);
  const [dismissTarget, setDismissTarget] = useState<DisruptionRecordDTO | null>(null);
  const [dismissReason, setDismissReason] = useState<string>('');
  const [isDismissing, setIsDismissing] = useState(false);

  // Proposal Inspection Modal
  const [inspectingProposalId, setInspectingProposalId] = useState<string | null>(null);
  const [proposalDetail, setProposalDetail] = useState<ReschedulingProposalDetailDTO | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [comparisonFilter, setComparisonFilter] = useState<'changed' | 'all'>('changed');
  const [reviewNotes, setReviewNotes] = useState<string>('');
  const [decisionLoading, setDecisionLoading] = useState<'approve' | 'reject' | null>(null);

  const workingDays = (
    computedTiming.workingDays.length > 0
      ? computedTiming.workingDays
      : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
  ) as DayOfWeek[];

  const startTimesList = useMemo(() => {
    const raw = computedTiming.periods || [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of raw) {
      const start = p.split(/[–-]/)[0]?.trim();
      if (start && !seen.has(start)) {
        seen.add(start);
        out.push(start);
      }
    }
    return out;
  }, [computedTiming.periods]);

  const loadOperationalData = useCallback(async () => {
    if (!authUser?.token || !instId) return;
    setLoading(true);
    try {
      const [dList, pList, hList] = await Promise.all([
        fetchReschedulingDisruptionsBackend(authUser, {
          universityId: instId,
          termId: selectedTermId,
          departmentId: selectedDeptId,
          status: statusFilter
        }),
        fetchReschedulingProposalsBackend(authUser, instId),
        fetchReschedulingHistoryBackend(authUser, instId)
      ]);
      setDisruptions(dList);
      setProposals(pList);
      setHistoryRows(hList);
    } catch {
      // Keep current state on transient failure
    } finally {
      setLoading(false);
    }
  }, [authUser, instId, selectedTermId, selectedDeptId, statusFilter]);

  useEffect(() => {
    void loadOperationalData();
  }, [loadOperationalData]);

  useEffect(() => {
    if (selectedTermId !== 'ALL') setTermId(selectedTermId);
  }, [selectedTermId]);

  useEffect(() => {
    if (selectedDeptId !== 'ALL') setDeptId(selectedDeptId);
  }, [selectedDeptId]);

  // Dynamic resource options based on disruption type
  const resourceOptions = useMemo(() => {
    if (disruptionType === 'instructor_unavailable') {
      return store.instructors
        .filter(i => i.staffRole !== 'lab_engineer')
        .map(i => ({ id: i.id, label: `${i.name}${i.title ? ` (${i.title})` : ''}` }));
    }
    if (disruptionType === 'lab_engineer_unavailable') {
      const engs = store.instructors.filter(i => i.staffRole === 'lab_engineer');
      const pool = engs.length > 0 ? engs : store.instructors;
      return pool.map(i => ({ id: i.id, label: `${i.name}${i.staffRole === 'lab_engineer' ? ' · Lab Eng' : ''}` }));
    }
    if (disruptionType === 'room_unavailable') {
      return store.rooms
        .filter(r => r.type !== 'lab')
        .map(r => ({ id: r.id, label: `${r.code} — ${r.name} (${r.capacity} seats)` }));
    }
    if (disruptionType === 'lab_unavailable') {
      return store.rooms
        .filter(r => r.type === 'lab')
        .map(r => ({ id: r.id, label: `${r.code} — ${r.name} (${r.capacity} seats)` }));
    }
    if (disruptionType === 'capacity_or_equipment_changed') {
      return store.rooms.map(r => ({
        id: r.id,
        label: `${r.code} — ${r.name} (${r.type === 'lab' ? 'Lab' : 'Room'})`
      }));
    }
    if (disruptionType === 'forced_course_move' || disruptionType === 'admin_slot_adjustment') {
      return store.courses.map(c => ({
        id: c.id,
        label: `${c.code} — ${c.title}`
      }));
    }
    return [];
  }, [disruptionType, store.instructors, store.rooms, store.courses]);

  // Reset selected resource when type changes cleanly
  useEffect(() => {
    if (resourceOptions.length > 0) {
      if (!resourceOptions.some(r => r.id === affectedResourceId)) {
        setAffectedResourceId(resourceOptions[0].id);
      }
    } else {
      setAffectedResourceId('');
    }
  }, [disruptionType, resourceOptions, affectedResourceId]);

  const scheduledSectionsOptions = useMemo(() => {
    return store.sections
      .filter(sec => Boolean(sec.assignedSlot))
      .map(sec => {
        const course = store.courses.find(c => c.id === sec.courseId);
        const group = store.studentGroups.find(g => g.id === sec.studentGroupId);
        return {
          id: sec.id,
          label: `${course?.code || sec.courseId} · ${group?.code || sec.studentGroupId} Sec ${sec.sectionNumber} (${sec.assignedSlot?.day} ${sec.assignedSlot?.timeSlot})`
        };
      });
  }, [store.sections, store.courses, store.studentGroups]);

  const handleToggleDay = (d: DayOfWeek) => {
    setAffectedDays(prev =>
      prev.includes(d) ? (prev.length > 1 ? prev.filter(x => x !== d) : prev) : [...prev, d]
    );
  };

  const handleToggleTime = (t: string) => {
    setAffectedStartTimes(prev =>
      prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]
    );
  };

  const openProposalDetail = async (proposalId: string) => {
    if (!authUser?.token) return;
    setInspectingProposalId(proposalId);
    setProposalDetail(null);
    setReviewNotes('');
    setComparisonFilter('changed');
    setLoadingDetail(true);
    try {
      const detail = await fetchReschedulingProposalDetailBackend(authUser, proposalId);
      setProposalDetail(detail);
    } catch (err: any) {
      showAppPopup({
        title: 'Unable to Load Proposal',
        message: err?.message || 'Failed to fetch rescheduling proposal comparison.',
        variant: 'error'
      });
      setInspectingProposalId(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSubmitDisruption = async (reportOnly: boolean) => {
    if (!authUser?.token || submittingMode) return;
    if (
      disruptionType !== 'operating_hours_changed' &&
      disruptionType !== 'admin_slot_adjustment' &&
      !affectedResourceId
    ) {
      showAppPopup({
        title: 'Resource Required',
        message: 'Select the affected instructor, room, lab, or course before submitting.',
        variant: 'error'
      });
      return;
    }

    setSubmittingMode(reportOnly ? 'report' : 'repair');
    try {
      const payload: Record<string, unknown> = {
        universityId: instId,
        disruptionType,
        affectedResourceId: affectedResourceId || undefined,
        affectedSessionId: affectedSessionId || undefined,
        affectedDays,
        affectedStartTimes: affectedStartTimes.length > 0 ? affectedStartTimes : undefined,
        affectedDate: affectedDate || undefined,
        termId: termId || undefined,
        departmentId: deptId || undefined,
        preserveRooms,
        reportOnly,
        title:
          title.trim() ||
          DISRUPTION_TYPE_OPTIONS.find(o => o.value === disruptionType)?.label ||
          'Schedule Disruption',
        description: description.trim() || 'Operational disruption logged for schedule repair.'
      };

      const res = await reportDisruptionAndRescheduleBackend(authUser, payload);
      setTitle('');
      setDescription('');
      setAffectedSessionId('');
      await loadOperationalData();

      const proposalId = res.proposalId ? String(res.proposalId) : null;
      if (proposalId) {
        showAppPopup({
          title: 'Tabu Search Repair Proposal Ready',
          message: `Proposal ${proposalId} generated (${res.changedSessionsCount ?? 0} changed session(s), ${res.stabilityPercentage ?? 100}% stability).`,
          variant: res.feasible === false ? 'error' : 'success'
        });
        await openProposalDetail(proposalId);
      } else {
        showAppPopup({
          title: 'Disruption Logged',
          message: String(res.message || 'Disruption logged in queue for Tabu Search repair.'),
          variant: 'success'
        });
      }
    } catch (err: any) {
      showAppPopup({
        title: 'Disruption Request Failed',
        message: err?.message || 'Unable to process schedule disruption.',
        variant: 'error'
      });
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleRunRepairForDisruption = async (disruptionId: string) => {
    if (!authUser?.token || runningRepairDisruptionId) return;
    setRunningRepairDisruptionId(disruptionId);
    try {
      const res = await rescheduleDisruptionBackend(authUser, disruptionId, {
        preserveRooms
      });
      await loadOperationalData();
      const proposalId = res.proposalId ? String(res.proposalId) : null;
      showAppPopup({
        title: 'Tabu Search Completed',
        message: proposalId
          ? `Proposal ${proposalId} ready for side-by-side review.`
          : 'Rescheduling proposal generated.',
        variant: res.feasible === false ? 'error' : 'success'
      });
      if (proposalId) {
        await openProposalDetail(proposalId);
      }
    } catch (err: any) {
      showAppPopup({
        title: 'Rescheduling Failed',
        message: err?.message || 'Unable to run Tabu Search rescheduling for this disruption.',
        variant: 'error'
      });
    } finally {
      setRunningRepairDisruptionId(null);
    }
  };

  const handleConfirmDismiss = async () => {
    if (!authUser?.token || !dismissTarget || isDismissing) return;
    setIsDismissing(true);
    try {
      await dismissDisruptionBackend(
        authUser,
        dismissTarget.id,
        dismissReason.trim() || 'Dismissed by administrator after review.'
      );
      setDismissTarget(null);
      setDismissReason('');
      await loadOperationalData();
      showAppPopup({
        title: 'Disruption Dismissed',
        message: 'Disruption dismissed and closed cleanly.',
        variant: 'success'
      });
    } catch (err: any) {
      showAppPopup({
        title: 'Dismiss Failed',
        message: err?.message || 'Unable to dismiss disruption.',
        variant: 'error'
      });
    } finally {
      setIsDismissing(false);
    }
  };

  const handleApproveProposal = async () => {
    if (!authUser?.token || !proposalDetail || decisionLoading) return;
    setDecisionLoading('approve');
    try {
      const res = await approveReschedulingProposalBackend(
        authUser,
        proposalDetail.id,
        reviewNotes.trim() || undefined
      );
      setInspectingProposalId(null);
      setProposalDetail(null);
      if (onApprovedRefresh) {
        onApprovedRefresh();
      } else {
        void fetchInstitutionWorkspace(authUser, instId)
          .then(ws => {
            institutionalStore.hydrateFromWorkspacePayload(instId, ws, authUser.id);
          })
          .catch(() => {});
      }
      await loadOperationalData();
      showAppPopup({
        title: 'Proposal Approved & Published',
        message: String(
          res.message ||
            'Validated schedule published as the active timetable version and stakeholders notified.'
        ),
        variant: 'success'
      });
    } catch (err: any) {
      showAppPopup({
        title: 'Approval Blocked',
        message: err?.message || 'Unable to approve and publish rescheduling proposal.',
        variant: 'error'
      });
    } finally {
      setDecisionLoading(null);
    }
  };

  const handleRejectProposal = async () => {
    if (!authUser?.token || !proposalDetail || decisionLoading) return;
    setDecisionLoading('reject');
    try {
      await rejectReschedulingProposalBackend(
        authUser,
        proposalDetail.id,
        reviewNotes.trim() || undefined
      );
      setInspectingProposalId(null);
      setProposalDetail(null);
      await loadOperationalData();
      showAppPopup({
        title: 'Proposal Rejected',
        message: 'Proposal rejected. Baseline published schedule remains active.',
        variant: 'success'
      });
    } catch (err: any) {
      showAppPopup({
        title: 'Reject Failed',
        message: err?.message || 'Unable to reject rescheduling proposal.',
        variant: 'error'
      });
    } finally {
      setDecisionLoading(null);
    }
  };

  const openDisruptionsCount = disruptions.filter(d => d.status === 'open').length;
  const pendingProposalsCount = proposals.filter(p => p.status === 'pending_approval').length;
  const resolvedCount = disruptions.filter(d => d.status === 'resolved').length;
  const totalMovedSessions = proposals
    .filter(p => p.status === 'approved' || p.status === 'published')
    .reduce((acc, p) => acc + Number(p.changed_sessions_count || 0), 0);

  const visibleComparisonRows = useMemo(() => {
    if (!proposalDetail) return [];
    const rows = proposalDetail.comparisonRows || [];
    if (comparisonFilter === 'all') return rows;
    const filtered = rows.filter(r => r.changeType !== 'unchanged' || r.isAffected);
    return filtered.length > 0 ? filtered : rows;
  }, [proposalDetail, comparisonFilter]);

  const formatChangeBadge = (type: string): { label: string; tone: 'warning' | 'cyan' | 'violet' | 'error' | 'neutral' } => {
    switch (type) {
      case 'moved':
        return { label: 'Time Moved', tone: 'warning' };
      case 'room_changed':
        return { label: 'Room Swapped', tone: 'cyan' };
      case 'moved_and_room_changed':
        return { label: 'Time + Room', tone: 'violet' };
      case 'unplaced':
        return { label: 'Unplaced', tone: 'error' };
      case 'invalid':
        return { label: 'Invalid', tone: 'error' };
      default:
        return { label: 'Unchanged', tone: 'neutral' };
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Operational KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Open Disruptions"
          value={openDisruptionsCount}
          sublabel="Awaiting repair or dismissal"
          accentTone="orange"
          icon={<AlertTriangle className="w-4 h-4" />}
        />
        <MetricCard
          label="Pending Proposals"
          value={pendingProposalsCount}
          sublabel="Tabu repairs awaiting approval"
          accentTone="violet"
          icon={<GitCompare className="w-4 h-4" />}
        />
        <MetricCard
          label="Resolved Incidents"
          value={resolvedCount}
          sublabel="Closed cleanly"
          accentTone="cyan"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <MetricCard
          label="Sessions Rescheduled"
          value={totalMovedSessions}
          sublabel="Across approved baselines"
          accentTone="navy"
          icon={<Clock className="w-4 h-4" />}
        />
      </div>

      {/* 2. Report Disruption & Run Controlled Tabu Repair */}
      <Card
        title="Report Disruption & Tabu Search Repair"
        subtitle="Computes minimal-perturbation repairs directly against the published baseline without modifying unrelated locked slots."
        action={
          <Button
            variant="secondary"
            size="xs"
            loading={loading}
            loadingText="Refreshing..."
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void loadOperationalData()}
          >
            Refresh Queue
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Disruption Type
              </label>
              <select
                value={disruptionType}
                onChange={e => setDisruptionType(e.target.value as DisruptionTypeValue)}
                className="input-field h-9 text-xs"
              >
                {DISRUPTION_TYPE_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Affected Resource
              </label>
              {resourceOptions.length > 0 ? (
                <select
                  value={affectedResourceId}
                  onChange={e => setAffectedResourceId(e.target.value)}
                  className="input-field h-9 text-xs"
                >
                  {resourceOptions.map(opt => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  disabled
                  value="Institutional Policy Scope"
                  className="input-field h-9 text-xs opacity-60"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Semester Scope
              </label>
              <select
                value={termId}
                onChange={e => setTermId(e.target.value)}
                className="input-field h-9 text-xs"
              >
                <option value="">Active Published Scope</option>
                {store.terms.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Department Filter (Optional)
              </label>
              <select
                value={deptId}
                disabled={selectedDeptId !== 'ALL'}
                onChange={e => setDeptId(e.target.value)}
                className="input-field h-9 text-xs disabled:opacity-75"
              >
                {selectedDeptId === 'ALL' && <option value="">All Departments</option>}
                {store.departments
                  .filter(d => selectedDeptId === 'ALL' || d.id === selectedDeptId)
                  .map(d => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 space-y-2">
              <label className="block text-xs font-semibold text-[#062b42]">
                Affected Working Days
              </label>
              <div className="flex flex-wrap gap-1.5">
                {workingDays.map(day => {
                  const active = affectedDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => handleToggleDay(day)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                          : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/14 hover:border-[#062b42]/40'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7 space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-[#062b42]">
                  Affected Start Slots (Leave empty for full day)
                </label>
                {affectedStartTimes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAffectedStartTimes([])}
                    className="text-[11px] font-semibold text-[#ff4a22] hover:underline cursor-pointer"
                  >
                    Clear (Full Day)
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {startTimesList.map(st => {
                  const active = affectedStartTimes.includes(st);
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => handleToggleTime(st)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-mono-tabular font-semibold border cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                          : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/14 hover:border-[#062b42]/40'
                      }`}
                    >
                      {st}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Target Scheduled Session (Optional)
              </label>
              <select
                value={affectedSessionId}
                onChange={e => setAffectedSessionId(e.target.value)}
                className="input-field h-9 text-xs"
              >
                <option value="">Auto-detect from resource &amp; slots</option>
                {scheduledSectionsOptions.map(opt => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Incident Headline (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Lab 2 power maintenance"
                value={title}
                onChange={e => setTitle(e.target.value)}
                className="input-field h-9 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Effective Date (Optional)
              </label>
              <input
                type="date"
                value={affectedDate}
                onChange={e => setAffectedDate(e.target.value)}
                className="input-field h-9 text-xs font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end pt-1">
            <div className="lg:col-span-7">
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Operational Reason / Notes
              </label>
              <input
                type="text"
                placeholder="Document faculty leave, room outage, or schedule adjustment rationale..."
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="input-field h-9 text-xs"
              />
            </div>

            <div className="lg:col-span-5 flex flex-wrap items-center justify-between lg:justify-end gap-2.5">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#062b42] cursor-pointer pr-2">
                <input
                  type="checkbox"
                  checked={preserveRooms}
                  onChange={e => setPreserveRooms(e.target.checked)}
                  className="rounded border-[#062b42]/28 accent-[#ff4a22]"
                />
                <span>Preserve Original Rooms</span>
              </label>

              <Button
                variant="secondary"
                size="sm"
                loading={submittingMode === 'report'}
                loadingText="Logging..."
                disabled={submittingMode !== null}
                onClick={() => void handleSubmitDisruption(true)}
              >
                Report Only
              </Button>

              <Button
                variant="primary"
                size="sm"
                loading={submittingMode === 'repair'}
                loadingText="Running Tabu..."
                disabled={submittingMode !== null}
                leftIcon={<Wrench className="w-3.5 h-3.5" />}
                onClick={() => void handleSubmitDisruption(false)}
              >
                Report &amp; Run Tabu Repair
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* 3. Active Disruptions Queue */}
      <Card
        padding="none"
        title={`Disruptions Queue (${disruptions.length})`}
        subtitle="Active schedule incidents queued for Tabu Search minimal-perturbation repair"
        action={
          <SegmentedTabs
            layoutId="sg-disruption-status"
            value={statusFilter}
            onChange={setStatusFilter}
            items={[
              { id: 'ALL', label: 'All' },
              { id: 'open', label: 'Open' },
              { id: 'proposal_generated', label: 'Repaired' },
              { id: 'resolved', label: 'Resolved' },
              { id: 'dismissed', label: 'Dismissed' }
            ]}
          />
        }
      >
        {loading && disruptions.length === 0 ? (
          <div className="p-5">
            <TableSkeleton showHeader={false} rows={4} columns={5} />
          </div>
        ) : disruptions.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No Disruptions Recorded"
              description="No schedule incidents or resource outages have been logged under the active scope."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/70">
                  <th className="py-3 px-5">Incident &amp; Resource</th>
                  <th className="py-3 px-4">Affected Window</th>
                  <th className="py-3 px-4">Published Impact</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#062b42]/8">
                {disruptions.map(d => {
                  const linkedProp = proposals.find(p => p.disruption_id === d.id);
                  const canManage = d.status === 'open' || d.status === 'proposal_generated';
                  const tone =
                    d.status === 'resolved'
                      ? 'success'
                      : d.status === 'proposal_generated'
                      ? 'cyan'
                      : d.status === 'dismissed'
                      ? 'neutral'
                      : 'warning';
                  return (
                    <tr key={d.id} className="hover:bg-[#fcf7f1] transition-colors">
                      <td className="py-3.5 px-5 space-y-0.5 max-w-md">
                        <div className="font-semibold text-[#062b42]">
                          {d.resourceLabel || d.title || d.disruption_type}
                        </div>
                        <div className="text-[11px] text-[#062b42]/68 line-clamp-2">
                          {d.description}
                        </div>
                        {d.dismissedReason && (
                          <div className="text-[11px] text-[#062b42]/55 italic">
                            Dismissed: {d.dismissedReason}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]/72">
                        <div className="font-semibold text-[#062b42]">
                          {(d.affected_days || []).join(', ') || 'All days'}
                        </div>
                        <div className="text-[11px]">
                          {d.affected_start_times && d.affected_start_times.length <= 4
                            ? d.affected_start_times.join(', ')
                            : `${d.affected_start_times?.length || 0} slot(s)`}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-[#062b42]">
                        {d.affectedPublishedSessionsCount ?? linkedProp?.affected_sessions_count ?? '—'}{' '}
                        session(s)
                      </td>
                      <td className="py-3.5 px-4">
                        <Badge tone={tone} dot>
                          {d.status.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {linkedProp && (
                            <Button
                              variant="secondary"
                              size="xs"
                              leftIcon={<GitCompare className="w-3 h-3" />}
                              onClick={() => void openProposalDetail(linkedProp.id)}
                            >
                              Inspect Proposal
                            </Button>
                          )}
                          {canManage && (
                            <Button
                              variant="secondary"
                              fillStyle="filled"
                              size="xs"
                              loading={runningRepairDisruptionId === d.id}
                              loadingText="Repairing..."
                              disabled={runningRepairDisruptionId !== null}
                              leftIcon={<Wrench className="w-3 h-3" />}
                              onClick={() => void handleRunRepairForDisruption(d.id)}
                            >
                              {linkedProp ? 'Regenerate' : 'Generate Repair'}
                            </Button>
                          )}
                          {canManage && (
                            <Button
                              variant="destructive"
                              size="xs"
                              onClick={() => {
                                setDismissTarget(d);
                                setDismissReason('');
                              }}
                            >
                              Dismiss
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* 4. Rescheduling Proposals Queue */}
      <Card
        padding="none"
        title={`Tabu Search Rescheduling Proposals (${proposals.length})`}
        subtitle="Review side-by-side session diffs and stability retention before approving publication"
      >
        {proposals.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No Rescheduling Proposals Yet"
              description="Report a disruption and run Tabu Repair to inspect proposed minimal-change timetables here."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/70">
                  <th className="py-3 px-5">Proposal &amp; Disruption</th>
                  <th className="py-3 px-4">Baseline Version</th>
                  <th className="py-3 px-4">Stability &amp; Diff</th>
                  <th className="py-3 px-4">Feasibility &amp; Status</th>
                  <th className="py-3 px-5 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#062b42]/8">
                {proposals.map(p => {
                  const statusTone =
                    p.status === 'approved' || p.status === 'published'
                      ? 'success'
                      : p.status === 'rejected'
                      ? 'error'
                      : 'warning';
                  return (
                    <tr key={p.id} className="hover:bg-[#fcf7f1] transition-colors">
                      <td className="py-3.5 px-5 space-y-0.5">
                        <div className="font-semibold text-[#062b42]">
                          {p.resource_label || p.disruption_title || p.disruption_type || p.id}
                        </div>
                        <div className="font-mono-tabular text-[11px] text-[#062b42]/60">
                          {p.id} · {new Date(p.created_at).toLocaleString()}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-[#062b42]/75">
                        {p.base_version_name || p.base_timetable_version_id || 'Active Published'}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular">
                        <strong className="text-[#062b42]">
                          {Number(p.stability_percentage ?? p.stability_score ?? 100).toFixed(1)}%
                        </strong>{' '}
                        <span className="text-[#062b42]/68">
                          ({p.changed_sessions_count} changed / {p.unchanged_sessions_count} kept)
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={statusTone} dot>
                            {p.status.replace('_', ' ')}
                          </Badge>
                          {p.isStale && <Badge tone="error">Stale</Badge>}
                          {p.feasible === false && <Badge tone="error">Infeasible</Badge>}
                        </div>
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <Button
                          variant="secondary"
                          size="xs"
                          leftIcon={<GitCompare className="w-3.5 h-3.5" />}
                          onClick={() => void openProposalDetail(p.id)}
                        >
                          Compare &amp; Review
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* 5. Rescheduling Audit History */}
      {historyRows.length > 0 && (
        <Card padding="none" title="Rescheduling Decision History">
          <div className="divide-y divide-[#062b42]/8 max-h-60 overflow-y-auto text-xs">
            {historyRows.slice(0, 12).map((h, i) => (
              <div
                key={`${String(h.id || h.proposal_id || i)}`}
                className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-[#fcf7f1]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono-tabular font-semibold uppercase text-[#062b42]">
                    {String(h.action || 'event')}
                  </span>
                  <span className="text-[#062b42]/40">·</span>
                  <span className="font-semibold text-[#062b42]">
                    {String(h.actor_name || 'Administrator')}
                  </span>
                  <span className="text-[#062b42]/70 truncate">
                    — {String(h.notes || h.proposal_id || '')}
                  </span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[#062b42]/60">
                  {h.created_at ? new Date(String(h.created_at)).toLocaleString() : ''}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* MODAL: Dismiss Disruption */}
      <Modal
        open={Boolean(dismissTarget)}
        onClose={() => !isDismissing && setDismissTarget(null)}
        title="Dismiss Disruption"
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={isDismissing}
              onClick={() => setDismissTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              fillStyle="filled"
              size="sm"
              loading={isDismissing}
              loadingText="Dismissing..."
              leftIcon={<Ban className="w-3.5 h-3.5" />}
              onClick={() => void handleConfirmDismiss()}
            >
              Confirm Dismiss
            </Button>
          </>
        }
      >
        {dismissTarget && (
          <div className="space-y-4">
            <p className="text-xs text-[#062b42]/75 leading-relaxed">
              Dismissing{' '}
              <strong className="text-[#062b42]">
                {dismissTarget.resourceLabel || dismissTarget.id}
              </strong>{' '}
              will mark the disruption as dismissed and close any pending repair proposal for it.
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Dismissal Reason
              </label>
              <input
                type="text"
                placeholder="e.g. Faculty resumed availability / resolved manually"
                value={dismissReason}
                onChange={e => setDismissReason(e.target.value)}
                className="input-field h-9 text-xs"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL: Published vs Proposed Side-by-Side Comparison */}
      <Modal
        open={Boolean(inspectingProposalId)}
        onClose={() => {
          if (!decisionLoading) setInspectingProposalId(null);
        }}
        title="Published vs. Proposed Schedule Comparison"
        subtitle={
          inspectingProposalId
            ? `Proposal ${inspectingProposalId}${
                proposalDetail?.baseVersionName ? ` · Baseline: ${proposalDetail.baseVersionName}` : ''
              }`
            : undefined
        }
        size="xl"
        footer={
          proposalDetail ? (
            <div className="w-full flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#062b42]/70">
                {proposalDetail.status === 'pending_approval'
                  ? 'Approving creates and validates a new published timetable version without modifying drafts.'
                  : `Status: ${proposalDetail.status.toUpperCase()}${
                      proposalDetail.review_notes ? ` — ${proposalDetail.review_notes}` : ''
                    }`}
              </div>

              <div className="flex items-center gap-2.5">
                {proposalDetail.status === 'pending_approval' && (
                  <>
                    <Button
                      variant="destructive"
                      size="sm"
                      loading={decisionLoading === 'reject'}
                      loadingText="Rejecting..."
                      disabled={decisionLoading !== null}
                      leftIcon={<XCircle className="w-3.5 h-3.5" />}
                      onClick={() => void handleRejectProposal()}
                    >
                      Reject Proposal
                    </Button>

                    <Button
                      variant="primary"
                      fillStyle="filled"
                      size="sm"
                      loading={decisionLoading === 'approve'}
                      loadingText="Publishing..."
                      disabled={
                        decisionLoading !== null ||
                        Boolean(proposalDetail.isStale) ||
                        proposalDetail.feasible === false
                      }
                      leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                      onClick={() => void handleApproveProposal()}
                    >
                      Approve &amp; Publish
                    </Button>
                  </>
                )}
              </div>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-5">
          {loadingDetail || !proposalDetail ? (
            <TableSkeleton showHeader={true} rows={5} columns={5} />
          ) : (
            <>
              {proposalDetail.isStale && (
                <Alert variant="error" title="Stale Proposal Against Published Baseline">
                  {proposalDetail.staleReason ||
                    'A newer timetable was published after this proposal was generated. Regenerate repair from the disruption queue.'}
                </Alert>
              )}

              {!proposalDetail.feasible && (
                <Alert
                  variant="error"
                  title={`Infeasible Repair (${proposalDetail.remaining_hard_violations} hard violation(s), ${
                    proposalDetail.summary?.unplacedSessions ?? 0
                  } unplaced)`}
                >
                  <div className="space-y-1">
                    {proposalDetail.infeasibleReason && <div>{proposalDetail.infeasibleReason}</div>}
                    {(proposalDetail.blockingConstraints || []).slice(0, 4).map((msg, idx) => (
                      <div key={idx} className="text-[11px]">
                        • {msg}
                      </div>
                    ))}
                  </div>
                </Alert>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-5 border border-[#062b42]/12 rounded-2xl divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10 bg-[#fcf7f1] text-xs">
                <div className="p-3">
                  <div className="text-[11px] text-[#062b42]/62">Stability</div>
                  <div className="font-mono-tabular text-lg font-bold text-[#062b42]">
                    {Number(
                      proposalDetail.summary?.stabilityPercentage ??
                        proposalDetail.stability_percentage ??
                        100
                    ).toFixed(1)}
                    %
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-[#062b42]/62">Changed Sessions</div>
                  <div className="font-mono-tabular text-lg font-bold text-[#062b42]">
                    {proposalDetail.summary?.changedSessions ?? proposalDetail.changed_sessions_count}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-[#062b42]/62">Time Moves</div>
                  <div className="font-mono-tabular text-lg font-bold text-[#062b42]">
                    {proposalDetail.summary?.movedSlots ?? 0}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-[#062b42]/62">Room Swaps</div>
                  <div className="font-mono-tabular text-lg font-bold text-[#062b42]">
                    {proposalDetail.summary?.roomChanges ?? 0}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-[#062b42]/62">Quality Score</div>
                  <div className="font-mono-tabular text-lg font-bold text-[#062b42]">
                    {Number(proposalDetail.summary?.originalQualityScore ?? 0).toFixed(1)} →{' '}
                    {Number(proposalDetail.summary?.proposedQualityScore ?? 0).toFixed(1)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#062b42]">
                  Session-by-Session Comparison ({visibleComparisonRows.length})
                </div>
                <SegmentedTabs
                  layoutId="sg-resched-compare"
                  value={comparisonFilter}
                  onChange={setComparisonFilter}
                  items={[
                    { id: 'changed', label: 'Changed & Affected' },
                    {
                      id: 'all',
                      label: `All Rows (${(proposalDetail.comparisonRows || []).length})`
                    }
                  ]}
                />
              </div>

              <div className="border border-[#062b42]/12 rounded-2xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/70">
                      <th className="py-2.5 px-4">Course &amp; Batch</th>
                      <th className="py-2.5 px-3">Change</th>
                      <th className="py-2.5 px-3">Published (Before)</th>
                      <th className="py-2.5 px-3">Proposed (After)</th>
                      <th className="py-2.5 px-4">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#062b42]/8">
                    {visibleComparisonRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-[#062b42]/60">
                          No modified sessions under this disruption.
                        </td>
                      </tr>
                    ) : (
                      visibleComparisonRows.map((row, idx) => {
                        const badge = formatChangeBadge(row.changeType);
                        return (
                          <tr key={`${row.sessionId}-${idx}`} className="hover:bg-[#fcf7f1]">
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-[#062b42]">
                                {row.courseCode || row.sectionId}{' '}
                                <span className="font-mono-tabular text-[#062b42]/68 font-normal">
                                  ({row.batchCode || ''} {row.sectionCode || ''})
                                </span>
                              </div>
                              <div className="text-[11px] text-[#062b42]/60">
                                {row.sessionType || 'Theory'}
                                {row.instructorName ? ` · ${row.instructorName}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <Badge tone={badge.tone}>{badge.label}</Badge>
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular text-[#062b42]/72">
                              {row.before ? (
                                <>
                                  <div className="font-semibold text-[#062b42]">
                                    {row.before.day} {row.before.startTime}
                                    {row.before.endTime ? `–${row.before.endTime}` : ''}
                                  </div>
                                  <div className="text-[11px]">
                                    {row.before.roomCode || row.before.roomId}
                                  </div>
                                </>
                              ) : (
                                'Unscheduled'
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular text-[#062b42]/72">
                              {row.after ? (
                                <>
                                  <div className="font-semibold text-[#062b42]">
                                    {row.after.day} {row.after.startTime}
                                    {row.after.endTime ? `–${row.after.endTime}` : ''}
                                  </div>
                                  <div className="text-[11px]">
                                    {row.after.roomCode || row.after.roomId}
                                  </div>
                                </>
                              ) : (
                                <span className="text-[#dc2626] font-semibold">Unplaced</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-[#062b42]/72 max-w-xs">
                              {row.reason || '—'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {proposalDetail.status === 'pending_approval' && (
                <div>
                  <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                    Administrator Review Notes (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Record operational rationale for approval or rejection..."
                    value={reviewNotes}
                    onChange={e => setReviewNotes(e.target.value)}
                    className="input-field h-9 text-xs"
                  />
                </div>
              )}
            </>
          )}
        </div>
      </Modal>
    </div>
  );
};
