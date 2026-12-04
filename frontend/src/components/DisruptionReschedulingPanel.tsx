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
import { InlineButtonLoader, TableSkeleton } from './loading';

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
      const ws = await fetchInstitutionWorkspace(authUser, instId);
      institutionalStore.hydrateFromWorkspacePayload(instId, ws, authUser.id);
      setInspectingProposalId(null);
      setProposalDetail(null);
      await loadOperationalData();
      onApprovedRefresh?.();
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

  const formatChangeBadge = (type: string) => {
    switch (type) {
      case 'moved':
        return { label: 'Time Moved', cls: 'bg-[#FFF5D6] text-[#8B5E00] border-[#F0D58C]' };
      case 'room_changed':
        return { label: 'Room Swapped', cls: 'bg-[#E6F4FA] text-[#115E78] border-[#B4DEEE]' };
      case 'moved_and_room_changed':
        return { label: 'Time + Room', cls: 'bg-[#F2D8FA] text-[#6B21A8] border-[#DFB9EC]' };
      case 'unplaced':
        return { label: 'Unplaced', cls: 'bg-[#FDE8E8] text-[#8B1E1E] border-[#F5B5B5]' };
      case 'invalid':
        return { label: 'Invalid', cls: 'bg-[#FDE8E8] text-[#8B1E1E] border-[#F5B5B5]' };
      default:
        return { label: 'Unchanged', cls: 'bg-[#F7F6EF] text-[#57564F] border-[#E4E2DA]' };
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Operational KPI Strip */}
      <section className="sf-card-white overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E2DA]">
          <div className="p-4 sm:px-5 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
              Open Disruptions
            </div>
            <div className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
              {openDisruptionsCount}
            </div>
          </div>

          <div className="p-4 sm:px-5 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
              Pending Proposals
            </div>
            <div className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
              {pendingProposalsCount}
            </div>
          </div>

          <div className="p-4 sm:px-5 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
              Resolved Incidents
            </div>
            <div className="font-serif-editorial text-2xl font-bold text-[#1B5E20] font-mono-tabular">
              {resolvedCount}
            </div>
          </div>

          <div className="p-4 sm:px-5 space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
              Sessions Rescheduled
            </div>
            <div className="font-serif-editorial text-2xl font-bold text-[#171717] font-mono-tabular">
              {totalMovedSessions}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Report Disruption & Run Controlled Tabu Repair */}
      <section className="sf-card-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E4E2DA] pb-3.5">
          <div>
            <h2 className="font-serif-editorial text-xl text-[#171717]">
              Report Disruption &amp; Tabu Search Repair
            </h2>
            <p className="text-xs text-[#77766F] mt-0.5">
              Computes minimal-perturbation repairs directly against the published baseline without modifying unrelated locked slots.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadOperationalData()}
            disabled={loading}
            className="btn-secondary h-8 px-3 text-xs shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Queue</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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
            <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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
            <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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
            <label className="block text-xs font-semibold text-[#171717] mb-1.5">
              Department Filter (Optional)
            </label>
            <select
              value={deptId}
              onChange={e => setDeptId(e.target.value)}
              className="input-field h-9 text-xs"
            >
              <option value="">All Departments</option>
              {store.departments.map(d => (
                <option key={d.id} value={d.id}>
                  {d.code} — {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-2">
            <label className="block text-xs font-semibold text-[#171717]">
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
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#171717] text-white border-[#171717]'
                        : 'bg-[#F7F6EF] text-[#57564F] border-[#E4E2DA] hover:border-[#171717]'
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
              <label className="block text-xs font-semibold text-[#171717]">
                Affected Start Slots (Leave empty for full day)
              </label>
              {affectedStartTimes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAffectedStartTimes([])}
                  className="text-[11px] font-semibold text-[#171717] underline cursor-pointer"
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
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono-tabular font-semibold border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#171717] text-white border-[#171717]'
                        : 'bg-[#F7F6EF] text-[#57564F] border-[#E4E2DA] hover:border-[#171717]'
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
            <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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
            <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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
            <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-7">
            <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#171717] cursor-pointer pr-2">
              <input
                type="checkbox"
                checked={preserveRooms}
                onChange={e => setPreserveRooms(e.target.checked)}
                className="rounded border-[#E4E2DA]"
              />
              <span>Preserve Original Rooms</span>
            </label>

            <button
              type="button"
              disabled={submittingMode !== null}
              onClick={() => void handleSubmitDisruption(true)}
              className="btn-secondary h-9 px-3.5 text-xs disabled:opacity-60"
            >
              <InlineButtonLoader loading={submittingMode === 'report'} loadingText="Logging...">
                <span>Report Only</span>
              </InlineButtonLoader>
            </button>

            <button
              type="button"
              disabled={submittingMode !== null}
              onClick={() => void handleSubmitDisruption(false)}
              className="btn-primary h-9 px-4 text-xs disabled:opacity-60"
            >
              <InlineButtonLoader loading={submittingMode === 'repair'} loadingText="Running Tabu...">
                <Wrench className="w-3.5 h-3.5" />
                <span>Report &amp; Run Tabu Repair</span>
              </InlineButtonLoader>
            </button>
          </div>
        </div>
      </section>

      {/* 3. Active Disruptions Queue */}
      <section className="sf-card-white overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E2DA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-serif-editorial text-xl text-[#171717]">
            Disruptions Queue ({disruptions.length})
          </h2>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#EDEAE0] border border-[#E4E2DA] text-xs">
            {(['ALL', 'open', 'proposal_generated', 'resolved', 'dismissed'] as const).map(st => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold capitalize transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#171717] text-white'
                    : 'text-[#57564F] hover:text-[#171717]'
                }`}
              >
                {st === 'ALL' ? 'All' : st.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        {loading && disruptions.length === 0 ? (
          <div className="p-5">
            <TableSkeleton showHeader={false} rows={4} columns={5} />
          </div>
        ) : disruptions.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#77766F]">
            No disruptions recorded under the current scope.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                  <th className="py-3 px-5">Incident &amp; Resource</th>
                  <th className="py-3 px-4">Affected Window</th>
                  <th className="py-3 px-4">Published Impact</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E2DA]">
                {disruptions.map(d => {
                  const linkedProp = proposals.find(p => p.disruption_id === d.id);
                  const canManage = d.status === 'open' || d.status === 'proposal_generated';
                  return (
                    <tr key={d.id} className="hover:bg-[#F7F6EF]/60 transition-colors">
                      <td className="py-3 px-5 space-y-0.5 max-w-md">
                        <div className="font-semibold text-[#171717]">
                          {d.resourceLabel || d.title || d.disruption_type}
                        </div>
                        <div className="text-[11px] text-[#57564F] line-clamp-2">
                          {d.description}
                        </div>
                        {d.dismissedReason && (
                          <div className="text-[11px] text-[#77766F] italic">
                            Dismissed: {d.dismissedReason}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                        <div className="font-semibold text-[#171717]">
                          {(d.affected_days || []).join(', ') || 'All days'}
                        </div>
                        <div className="text-[11px]">
                          {d.affected_start_times && d.affected_start_times.length <= 4
                            ? d.affected_start_times.join(', ')
                            : `${d.affected_start_times?.length || 0} slot(s)`}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-[#171717]">
                        {d.affectedPublishedSessionsCount ?? linkedProp?.affected_sessions_count ?? '—'} session(s)
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize border ${
                            d.status === 'resolved'
                              ? 'bg-[#E8F8E0] text-[#1B5E20] border-[#B7E4A3]'
                              : d.status === 'proposal_generated'
                              ? 'bg-[#E6F4FA] text-[#115E78] border-[#B4DEEE]'
                              : d.status === 'dismissed'
                              ? 'bg-[#F7F6EF] text-[#77766F] border-[#E4E2DA]'
                              : 'bg-[#FFF5D6] text-[#8B5E00] border-[#F0D58C]'
                          }`}
                        >
                          {d.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {linkedProp && (
                            <button
                              type="button"
                              onClick={() => void openProposalDetail(linkedProp.id)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-[#E4E2DA] hover:border-[#171717] text-[11px] font-semibold text-[#171717] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <GitCompare className="w-3 h-3" />
                              <span>Inspect Proposal</span>
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              disabled={runningRepairDisruptionId !== null}
                              onClick={() => void handleRunRepairForDisruption(d.id)}
                              className="px-2.5 py-1 rounded-lg bg-[#171717] text-white hover:bg-[#2E2E2E] disabled:opacity-50 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <InlineButtonLoader
                                loading={runningRepairDisruptionId === d.id}
                                loadingText="Repairing..."
                              >
                                <Wrench className="w-3 h-3" />
                                <span>{linkedProp ? 'Regenerate' : 'Generate Repair'}</span>
                              </InlineButtonLoader>
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => {
                                setDismissTarget(d);
                                setDismissReason('');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] hover:border-[#8B1E1E] text-[11px] font-semibold text-[#57564F] hover:text-[#8B1E1E] cursor-pointer"
                            >
                              Dismiss
                            </button>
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
      </section>

      {/* 4. Rescheduling Proposals Queue */}
      <section className="sf-card-white overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E2DA] flex items-center justify-between">
          <h2 className="font-serif-editorial text-xl text-[#171717]">
            Tabu Search Rescheduling Proposals ({proposals.length})
          </h2>
          <span className="text-xs text-[#77766F]">
            Review side-by-side diffs before approving publication
          </span>
        </div>

        {proposals.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#77766F]">
            No Tabu Search rescheduling proposals generated yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                  <th className="py-3 px-5">Proposal &amp; Disruption</th>
                  <th className="py-3 px-4">Baseline Version</th>
                  <th className="py-3 px-4">Stability &amp; Diff</th>
                  <th className="py-3 px-4">Feasibility &amp; Status</th>
                  <th className="py-3 px-5 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E2DA]">
                {proposals.map(p => (
                  <tr key={p.id} className="hover:bg-[#F7F6EF]/60 transition-colors">
                    <td className="py-3 px-5 space-y-0.5">
                      <div className="font-semibold text-[#171717]">
                        {p.resource_label || p.disruption_title || p.disruption_type || p.id}
                      </div>
                      <div className="font-mono-tabular text-[11px] text-[#77766F]">
                        {p.id} · {new Date(p.created_at).toLocaleString()}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#57564F]">
                      {p.base_version_name || p.base_timetable_version_id || 'Active Published'}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular">
                      <strong className="text-[#171717]">
                        {Number(p.stability_percentage ?? p.stability_score ?? 100).toFixed(1)}%
                      </strong>{' '}
                      <span className="text-[#57564F]">
                        ({p.changed_sessions_count} changed / {p.unchanged_sessions_count} kept)
                      </span>
                    </td>
                    <td className="py-3 px-4 space-x-1.5">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize border ${
                          p.status === 'approved' || p.status === 'published'
                            ? 'bg-[#E8F8E0] text-[#1B5E20] border-[#B7E4A3]'
                            : p.status === 'rejected'
                            ? 'bg-[#FDE8E8] text-[#8B1E1E] border-[#F5B5B5]'
                            : 'bg-[#FFF5D6] text-[#8B5E00] border-[#F0D58C]'
                        }`}
                      >
                        {p.status.replace('_', ' ')}
                      </span>
                      {p.isStale && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#FDE8E8] text-[#8B1E1E] border border-[#F5B5B5]">
                          Stale
                        </span>
                      )}
                      {p.feasible === false && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#FDE8E8] text-[#8B1E1E] border border-[#F5B5B5]">
                          Infeasible
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => void openProposalDetail(p.id)}
                        className="btn-secondary h-8 px-3 text-xs inline-flex items-center gap-1.5"
                      >
                        <GitCompare className="w-3.5 h-3.5" />
                        <span>Compare &amp; Review</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 5. Rescheduling Audit History */}
      {historyRows.length > 0 && (
        <section className="sf-card-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E4E2DA]">
            <h3 className="font-serif-editorial text-lg text-[#171717]">
              Rescheduling Decision History
            </h3>
          </div>
          <div className="divide-y divide-[#E4E2DA] max-h-60 overflow-y-auto text-xs">
            {historyRows.slice(0, 12).map((h, i) => (
              <div
                key={`${String(h.id || h.proposal_id || i)}`}
                className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono-tabular font-semibold uppercase text-[#171717]">
                    {String(h.action || 'event')}
                  </span>
                  <span className="text-[#77766F]">·</span>
                  <span className="font-semibold text-[#171717]">
                    {String(h.actor_name || 'Administrator')}
                  </span>
                  <span className="text-[#57564F] truncate">
                    — {String(h.notes || h.proposal_id || '')}
                  </span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[#77766F]">
                  {h.created_at ? new Date(String(h.created_at)).toLocaleString() : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* MODAL: Dismiss Disruption */}
      {dismissTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setDismissTarget(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3">
              <h3 className="font-serif-editorial text-xl text-[#171717]">
                Dismiss Disruption
              </h3>
              <button
                type="button"
                onClick={() => setDismissTarget(null)}
                className="text-[#77766F] hover:text-[#171717] p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#57564F]">
              Dismissing <strong className="text-[#171717]">{dismissTarget.resourceLabel || dismissTarget.id}</strong> will mark the disruption as dismissed and close any pending repair proposal for it.
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E4E2DA]">
              <button
                type="button"
                disabled={isDismissing}
                onClick={() => setDismissTarget(null)}
                className="btn-secondary h-9 px-3.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDismissing}
                onClick={() => void handleConfirmDismiss()}
                className="btn-primary h-9 px-4 text-xs"
              >
                <InlineButtonLoader loading={isDismissing} loadingText="Dismissing...">
                  <Ban className="w-3.5 h-3.5" />
                  <span>Confirm Dismiss</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Published vs Proposed Side-by-Side Comparison */}
      {inspectingProposalId && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => {
            if (!decisionLoading) setInspectingProposalId(null);
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-5xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-[#E4E2DA] flex items-center justify-between gap-3 bg-[#F7F6EF]">
              <div>
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  Published vs. Proposed Schedule Comparison
                </h3>
                <p className="text-xs text-[#77766F] font-mono-tabular mt-0.5">
                  Proposal {inspectingProposalId}
                  {proposalDetail?.baseVersionName
                    ? ` · Baseline: ${proposalDetail.baseVersionName}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={decisionLoading !== null}
                onClick={() => setInspectingProposalId(null)}
                className="p-1.5 rounded-lg text-[#77766F] hover:text-[#171717] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {loadingDetail || !proposalDetail ? (
                <TableSkeleton showHeader={true} rows={5} columns={5} />
              ) : (
                <>
                  {/* Stale & Infeasibility Alerts */}
                  {proposalDetail.isStale && (
                    <div className="p-3.5 rounded-xl bg-[#FDE8E8] border border-[#F5B5B5] flex items-start gap-2.5 text-xs text-[#8B1E1E]">
                      <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">Stale Proposal Against Published Baseline</div>
                        <div>
                          {proposalDetail.staleReason ||
                            'A newer timetable was published after this proposal was generated. Regenerate repair from the disruption queue.'}
                        </div>
                      </div>
                    </div>
                  )}

                  {!proposalDetail.feasible && (
                    <div className="p-3.5 rounded-xl bg-[#FDE8E8] border border-[#F5B5B5] flex items-start gap-2.5 text-xs text-[#8B1E1E]">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="font-bold">
                          Infeasible Repair ({proposalDetail.remaining_hard_violations} hard violation(s),{' '}
                          {proposalDetail.summary?.unplacedSessions ?? 0} unplaced)
                        </div>
                        {proposalDetail.infeasibleReason && (
                          <div>{proposalDetail.infeasibleReason}</div>
                        )}
                        {(proposalDetail.blockingConstraints || []).slice(0, 4).map((msg, idx) => (
                          <div key={idx} className="text-[11px]">
                            • {msg}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Summary Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 border border-[#E4E2DA] rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-[#E4E2DA] text-xs">
                    <div className="p-3">
                      <div className="text-[11px] text-[#77766F]">Stability</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717]">
                        {Number(proposalDetail.summary?.stabilityPercentage ?? proposalDetail.stability_percentage ?? 100).toFixed(1)}%
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-[#77766F]">Changed Sessions</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717]">
                        {proposalDetail.summary?.changedSessions ?? proposalDetail.changed_sessions_count}
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-[#77766F]">Time Moves</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717]">
                        {proposalDetail.summary?.movedSlots ?? 0}
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-[#77766F]">Room Swaps</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717]">
                        {proposalDetail.summary?.roomChanges ?? 0}
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-[#77766F]">Quality Score</div>
                      <div className="font-mono-tabular text-lg font-bold text-[#171717]">
                        {Number(proposalDetail.summary?.originalQualityScore ?? 0).toFixed(1)} →{' '}
                        {Number(proposalDetail.summary?.proposedQualityScore ?? 0).toFixed(1)}
                      </div>
                    </div>
                  </div>

                  {/* Filter Toggle */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#171717]">
                      Session-by-Session Comparison ({visibleComparisonRows.length})
                    </div>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[#EDEAE0] border border-[#E4E2DA] text-[11px]">
                      <button
                        type="button"
                        onClick={() => setComparisonFilter('changed')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          comparisonFilter === 'changed'
                            ? 'bg-[#171717] text-white'
                            : 'text-[#57564F]'
                        }`}
                      >
                        Changed &amp; Affected
                      </button>
                      <button
                        type="button"
                        onClick={() => setComparisonFilter('all')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          comparisonFilter === 'all'
                            ? 'bg-[#171717] text-white'
                            : 'text-[#57564F]'
                        }`}
                      >
                        All Rows ({(proposalDetail.comparisonRows || []).length})
                      </button>
                    </div>
                  </div>

                  {/* Side-by-Side Table */}
                  <div className="border border-[#E4E2DA] rounded-xl overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                          <th className="py-2.5 px-4">Course &amp; Batch</th>
                          <th className="py-2.5 px-3">Change</th>
                          <th className="py-2.5 px-3">Published (Before)</th>
                          <th className="py-2.5 px-3">Proposed (After)</th>
                          <th className="py-2.5 px-4">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E2DA]">
                        {visibleComparisonRows.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-[#77766F]">
                              No modified sessions under this disruption.
                            </td>
                          </tr>
                        ) : (
                          visibleComparisonRows.map((row, idx) => {
                            const badge = formatChangeBadge(row.changeType);
                            return (
                              <tr key={`${row.sessionId}-${idx}`} className="hover:bg-[#F7F6EF]/60">
                                <td className="py-2.5 px-4">
                                  <div className="font-semibold text-[#171717]">
                                    {row.courseCode || row.sectionId}{' '}
                                    <span className="font-mono-tabular text-[#57564F] font-normal">
                                      ({row.batchCode || ''} {row.sectionCode || ''})
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-[#77766F]">
                                    {row.sessionType || 'Theory'}
                                    {row.instructorName ? ` · ${row.instructorName}` : ''}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span
                                    className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold border ${badge.cls}`}
                                  >
                                    {badge.label}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-mono-tabular text-[#57564F]">
                                  {row.before ? (
                                    <>
                                      <div className="font-semibold text-[#171717]">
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
                                <td className="py-2.5 px-3 font-mono-tabular text-[#57564F]">
                                  {row.after ? (
                                    <>
                                      <div className="font-semibold text-[#171717]">
                                        {row.after.day} {row.after.startTime}
                                        {row.after.endTime ? `–${row.after.endTime}` : ''}
                                      </div>
                                      <div className="text-[11px]">
                                        {row.after.roomCode || row.after.roomId}
                                      </div>
                                    </>
                                  ) : (
                                    <span className="text-[#8B1E1E] font-semibold">Unplaced</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 text-[#57564F] max-w-xs">
                                  {row.reason || '—'}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Review Notes */}
                  {proposalDetail.status === 'pending_approval' && (
                    <div>
                      <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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

            {proposalDetail && (
              <div className="px-6 py-4 border-t border-[#E4E2DA] bg-[#F7F6EF] flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[#57564F]">
                  {proposalDetail.status === 'pending_approval'
                    ? 'Approving creates and validates a new published timetable version without modifying drafts.'
                    : `Status: ${proposalDetail.status.toUpperCase()}${
                        proposalDetail.review_notes ? ` — ${proposalDetail.review_notes}` : ''
                      }`}
                </div>

                <div className="flex items-center gap-2.5">
                  {proposalDetail.status === 'pending_approval' && (
                    <>
                      <button
                        type="button"
                        disabled={decisionLoading !== null}
                        onClick={() => void handleRejectProposal()}
                        className="btn-secondary h-9 px-4 text-xs text-[#8B1E1E] border-[#F5B5B5] hover:bg-[#FDE8E8]"
                      >
                        <InlineButtonLoader
                          loading={decisionLoading === 'reject'}
                          loadingText="Rejecting..."
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject Proposal</span>
                        </InlineButtonLoader>
                      </button>

                      <button
                        type="button"
                        disabled={
                          decisionLoading !== null ||
                          Boolean(proposalDetail.isStale) ||
                          proposalDetail.feasible === false
                        }
                        onClick={() => void handleApproveProposal()}
                        className="btn-primary h-9 px-4 text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <InlineButtonLoader
                          loading={decisionLoading === 'approve'}
                          loadingText="Publishing..."
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve &amp; Publish</span>
                        </InlineButtonLoader>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
