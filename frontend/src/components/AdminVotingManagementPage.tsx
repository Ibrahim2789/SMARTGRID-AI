import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle2,
  XCircle,
  Globe,
  Lock,
  Trash2,
  Eye,
  Plus,
  Users,
  KeyRound,
  BarChart3,
  Filter,
  Calendar,
  ShieldCheck,
  Copy,
  Check,
  RefreshCw,
  TrendingUp,
  PieChart as PieChartIcon,
  AlertTriangle
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell
} from 'recharts';
import { useInstitutionalData } from '../data/store';
import {
  AuthenticatedVotingUser,
  PollDTO,
  BatchDTO,
  BrAccountDTO,
  BrGenderRole,
  PollStatus,
  ResultVisibility,
  OptimizerApprovalStatus,
  OptimizerVotingConfigDTO,
  PasswordTokenSetupDTO,
  fetchVotingOverview,
  createBatchAdmin,
  createBrAccountAdmin,
  updateBrAccountAdmin,
  updatePollStatusAdmin,
  updatePollOptimizerApprovalAdmin,
  fetchOptimizerVotingConfigAdmin,
  updateOptimizerVotingConfigAdmin,
  fetchActiveVotingPreferencesAdmin,
  deletePollAdmin
} from '../services/votingApi';
import type { PollTraceabilityDTO } from '../types/institutional';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton, TableSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  FormField,
  IconButton,
  Input,
  MetricCard,
  Modal,
  PageHeader,
  ProgressBar,
  SegmentedTabs,
  Select,
  Textarea,
  type BadgeTone
} from './ui';

interface AdminVotingManagementPageProps {
  currentUser: AuthenticatedVotingUser;
  initialSubView?: 'voting' | 'analytics' | 'br-management';
  onSwitchUser?: (user: AuthenticatedVotingUser) => void;
}

export const AdminVotingManagementPage: React.FC<AdminVotingManagementPageProps> = ({
  currentUser,
  initialSubView = 'voting',
  onSwitchUser: _onSwitchUser
}) => {
  const store = useInstitutionalData();
  const [subView, setSubView] = useState<'voting' | 'analytics' | 'br-management'>(initialSubView);
  const [polls, setPolls] = useState<PollDTO[]>([]);
  const [batches, setBatches] = useState<BatchDTO[]>([]);
  const [brAccounts, setBrAccounts] = useState<BrAccountDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyPollId, setBusyPollId] = useState<string | null>(null);
  const [isCreatingBatch, setIsCreatingBatch] = useState(false);
  const [isCreatingBr, setIsCreatingBr] = useState(false);
  const [busyBrActionId, setBusyBrActionId] = useState<string | null>(null);
  const showAdminPopup = (type: 'success' | 'error', text: string, title?: string) => {
    showAppPopup({
      title: title || (type === 'error' ? 'Voting Action Failed' : 'Voting Updated'),
      message: text,
      variant: type
    });
  };

  // Question Moderation Filters (Section 4A)
  const [filterBatch, setFilterBatch] = useState<string>('ALL');
  const [filterGender, setFilterGender] = useState<'ALL' | 'male' | 'female'>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [filterDateRange, setFilterDateRange] = useState<'ALL' | '24h' | '7d'>('ALL');

  // Preview & Publish Modal State
  const [previewPoll, setPreviewPoll] = useState<PollDTO | null>(null);
  const [publishStartAt, setPublishStartAt] = useState<string>('');
  const [publishEndAt, setPublishEndAt] = useState<string>('');
  const [publishVisibility, setPublishVisibility] = useState<ResultVisibility>('after_vote');
  const [publishScope, setPublishScope] = useState<'all_batches' | 'submitting_batch'>(
    'submitting_batch'
  );

  // Reject / Request Corrections Modal State
  const [rejectingPoll, setRejectingPoll] = useState<PollDTO | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState<string>('');
  const [correctingPoll, setCorrectingPoll] = useState<PollDTO | null>(null);
  const [correctionNoteInput, setCorrectionNoteInput] = useState<string>('');

  // Create Batch Form State
  const [showCreateBatchModal, setShowCreateBatchModal] = useState(false);
  const [newBatchCode, setNewBatchCode] = useState('');
  const [newBatchName, setNewBatchName] = useState('');
  const [newBatchDept, setNewBatchDept] = useState('BSCS');
  const [newBatchYear, setNewBatchYear] = useState(1);
  const [newBatchSemester, setNewBatchSemester] = useState(1);
  const [newBatchStudents, setNewBatchStudents] = useState(90);

  // Create / Appoint BR Account & Assign to Parent Batch Form State
  const [brAppointMode, setBrAppointMode] = useState<'existing' | 'create'>('existing');
  const [brFormExistingUserId, setBrFormExistingUserId] = useState<string>('');
  const [brFormBatchId, setBrFormBatchId] = useState<string>('');
  const [brFormGender, setBrFormGender] = useState<BrGenderRole>('male');
  const [brFormName, setBrFormName] = useState<string>('');
  const [brFormEmail, setBrFormEmail] = useState<string>('');
  const [brFormPassword, setBrFormPassword] = useState<string>('');
  const [brFormReplaceExisting, setBrFormReplaceExisting] = useState<boolean>(true);
  const [issuedCredsCard, setIssuedCredsCard] = useState<{
    name: string;
    email: string;
    batchCode?: string;
    genderRole?: string;
    resetSetup?: PasswordTokenSetupDTO | null;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Password Reset Modal State
  const [resettingBr, setResettingBr] = useState<BrAccountDTO | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('');

  // Optimizer Voting Integration Config & Active Aggregated Signals
  const [optConfig, setOptConfig] = useState<OptimizerVotingConfigDTO>({
    useVotingPreferences: true,
    votingPreferenceInfluence: 0.65,
    lowParticipationThreshold: 25
  });
  const [activePrefsReport, setActivePrefsReport] = useState<{
    batchPreferences: Record<string, Record<string, unknown>>;
    traceability: PollTraceabilityDTO[];
    excluded: Array<Record<string, unknown>>;
    conflicts: Array<Record<string, unknown>>;
    lowParticipationAlerts: Array<Record<string, unknown>>;
    advisorySuggestions: Array<Record<string, unknown>>;
  }>({
    batchPreferences: {},
    traceability: [],
    excluded: [],
    conflicts: [],
    lowParticipationAlerts: [],
    advisorySuggestions: []
  });
  const [savingOptConfig, setSavingOptConfig] = useState(false);

  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  const hasLoadedOnceRef = React.useRef(false);
  const currentUserRef = React.useRef(currentUser);
  currentUserRef.current = currentUser;

  const refreshActivePrefsReport = useCallback(async () => {
    try {
      const report = await fetchActiveVotingPreferencesAdmin(currentUserRef.current);
      setActivePrefsReport({
        batchPreferences: report.batchPreferences || {},
        traceability: report.traceability || [],
        excluded: report.excluded || [],
        conflicts: report.conflicts || [],
        lowParticipationAlerts: report.lowParticipationAlerts || [],
        advisorySuggestions: report.advisorySuggestions || []
      });
    } catch {
      // Non-fatal
    }
  }, []);

  const loadAdminOverview = useCallback(async () => {
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    try {
      const [data, cfg, report] = await Promise.all([
        fetchVotingOverview(currentUserRef.current),
        fetchOptimizerVotingConfigAdmin(currentUserRef.current).catch(() => null),
        fetchActiveVotingPreferencesAdmin(currentUserRef.current).catch(() => null)
      ]);
      hasLoadedOnceRef.current = true;
      setPolls(data.polls);
      setBatches(data.batches);
      setBrAccounts(data.brAccounts || []);
      setBrFormBatchId(prev => prev || (data.batches.length > 0 ? data.batches[0].id : ''));
      if (cfg) {
        setOptConfig(cfg);
      }
      if (report) {
        setActivePrefsReport({
          batchPreferences: report.batchPreferences || {},
          traceability: report.traceability || [],
          excluded: report.excluded || [],
          conflicts: report.conflicts || [],
          lowParticipationAlerts: report.lowParticipationAlerts || [],
          advisorySuggestions: report.advisorySuggestions || []
        });
      }
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Failed to load voting administration data.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentUser.id, currentUser.email]);

  useEffect(() => {
    loadAdminOverview();
  }, [loadAdminOverview]);

  const openPublishPreviewModal = (poll: PollDTO) => {
    setPreviewPoll(poll);
    const todayStr = new Date().toISOString().split('T')[0];
    const defaultEndStr = poll.endAt
      ? poll.endAt.split('T')[0]
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    setPublishStartAt(poll.startAt ? poll.startAt.split('T')[0] : todayStr);
    setPublishEndAt(defaultEndStr);
    setPublishVisibility(poll.resultVisibility || 'after_vote');
    setPublishScope(poll.targetScope === 'all_batches' ? 'all_batches' : 'submitting_batch');
  };

  const handleQuickStatusChange = async (
    pollId: string,
    status: PollStatus,
    extra?: {
      rejectionReason?: string;
      correctionNote?: string;
      resultVisibility?: ResultVisibility;
      startAt?: string | null;
      endAt?: string | null;
      targetScope?: 'all_batches' | 'submitting_batch';
    }
  ) => {
    if (busyPollId) return;
    setBusyPollId(pollId);
    try {
      const res = await updatePollStatusAdmin(currentUser, pollId, {
        status,
        ...extra
      });
      setPolls(prev => prev.map(p => (p.id === pollId ? res.poll : p)));
      showAdminPopup('success', res.message, 'Poll Status Updated');
      setPreviewPoll(null);
      setRejectingPoll(null);
      setRejectionReasonInput('');
      setCorrectingPoll(null);
      setCorrectionNoteInput('');
      refreshActivePrefsReport();
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Failed to update status.'
      );
    } finally {
      setBusyPollId(null);
    }
  };

  const handleDeletePoll = async (pollId: string) => {
    if (busyPollId) return;
    setBusyPollId(pollId);
    try {
      const res = await deletePollAdmin(currentUser, pollId);
      setPolls(prev => prev.filter(p => p.id !== pollId));
      showAdminPopup('success', res.message, 'Question Removed');
      refreshActivePrefsReport();
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Failed to remove question.'
      );
    } finally {
      setBusyPollId(null);
    }
  };

  const handleOptimizerApproval = async (
    pollId: string,
    approvalStatus: OptimizerApprovalStatus
  ) => {
    if (busyPollId) return;
    setBusyPollId(pollId);
    try {
      const res = await updatePollOptimizerApprovalAdmin(currentUser, pollId, {
        approvalStatus,
        rejectionReason:
          approvalStatus === 'rejected_from_optimizer'
            ? 'Excluded by Registrar from timetable optimization scoring.'
            : undefined
      });
      setPolls(prev => prev.map(p => (p.id === pollId ? res.poll : p)));
      showAdminPopup('success', res.message, 'Optimizer Integration Updated');
      refreshActivePrefsReport();
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Failed to update optimizer approval.'
      );
    } finally {
      setBusyPollId(null);
    }
  };

  const handleSaveOptimizerConfig = async () => {
    if (savingOptConfig) return;
    const inf = Number(optConfig.votingPreferenceInfluence);
    const thresh = Number(optConfig.lowParticipationThreshold);
    if (!Number.isFinite(inf) || inf < 0 || inf > 1) {
      showAdminPopup('error', 'Influence Weight must be between 0.0 and 1.0.', 'Invalid Weight');
      return;
    }
    if (!Number.isFinite(thresh) || thresh < 1 || thresh > 100) {
      showAdminPopup('error', 'Low-Turnout Threshold must be between 1% and 100%.', 'Invalid Threshold');
      return;
    }
    setSavingOptConfig(true);
    try {
      const res = await updateOptimizerVotingConfigAdmin(currentUser, {
        useVotingPreferences: optConfig.useVotingPreferences,
        votingPreferenceInfluence: Math.round(inf * 100) / 100,
        lowParticipationThreshold: Math.round(thresh * 100) / 100
      });
      showAdminPopup('success', res.message, 'Optimizer Config Saved');
      await refreshActivePrefsReport();
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Failed to save optimizer voting config.'
      );
    } finally {
      setSavingOptConfig(false);
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingBatch) return;
    setIsCreatingBatch(true);
    try {
      const res = await createBatchAdmin(currentUser, {
        code: newBatchCode,
        name: newBatchName,
        departmentCode: newBatchDept,
        year: newBatchYear,
        semester: newBatchSemester,
        studentCount: newBatchStudents
      });
      showAdminPopup('success', res.message, 'Batch Created');
      setShowCreateBatchModal(false);
      setNewBatchCode('');
      setNewBatchName('');
      await loadAdminOverview();
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Failed to create batch.'
      );
    } finally {
      setIsCreatingBatch(false);
    }
  };

  const selectedParentBatch =
    batches.find(b => b.id === brFormBatchId || b.academicBatchId === brFormBatchId) || null;

  const eligibleBatchCandidates = (selectedParentBatch?.eligibleStudents || []).filter(stu => {
    const g = String(stu.gender || '').trim().toLowerCase();
    return !g || g === brFormGender;
  });

  const handleCreateBrAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingBr) return;
    if (brAppointMode === 'existing' && !brFormExistingUserId) {
      showAdminPopup('error', 'Select an eligible student belonging to the batch.', 'Student Required');
      return;
    }
    setIsCreatingBr(true);
    try {
      const res = await createBrAccountAdmin(
        currentUser,
        brAppointMode === 'existing'
          ? {
              existingUserId: brFormExistingUserId,
              batchId: brFormBatchId,
              academicBatchId: selectedParentBatch?.academicBatchId || brFormBatchId,
              genderRole: brFormGender,
              gender: brFormGender,
              replaceExisting: brFormReplaceExisting
            }
          : {
              name: brFormName,
              email: brFormEmail,
              password: brFormPassword.trim() || undefined,
              batchId: brFormBatchId,
              academicBatchId: selectedParentBatch?.academicBatchId || brFormBatchId,
              genderRole: brFormGender,
              gender: brFormGender,
              replaceExisting: brFormReplaceExisting
            }
      );
      if (res.issuedCredentials) {
        setIssuedCredsCard({
          name: res.issuedCredentials.name,
          email: res.issuedCredentials.email,
          batchCode: res.issuedCredentials.batchCode,
          genderRole: res.issuedCredentials.genderRole,
          resetSetup: res.resetSetup || null
        });
      }
      showAdminPopup(
        'success',
        res.message,
        brAppointMode === 'existing' ? 'Batch Representative Appointed' : 'BR Account Issued'
      );
      setBrFormName('');
      setBrFormEmail('');
      setBrFormPassword('');
      setBrFormExistingUserId('');
      await loadAdminOverview();
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Failed to assign Batch Representative.'
      );
    } finally {
      setIsCreatingBr(false);
    }
  };

  const handleBrAccountAction = async (
    userId: string,
    action: 'activate' | 'deactivate' | 'reset_password' | 'remove_slot',
    newPassword?: string
  ) => {
    if (busyBrActionId) return;
    setBusyBrActionId(userId);
    try {
      const cleanNewPw = newPassword?.trim();
      const res = await updateBrAccountAdmin(currentUser, userId, {
        action,
        newPassword: cleanNewPw || undefined
      });
      if (res.issuedCredentials || res.resetSetup) {
        setIssuedCredsCard({
          name: res.issuedCredentials?.name || resettingBr?.name || 'Batch Representative',
          email: res.issuedCredentials?.email || resettingBr?.email || '',
          batchCode: resettingBr?.batchCode || undefined,
          genderRole: resettingBr?.gender || undefined,
          resetSetup: res.resetSetup || null
        });
      }
      setResettingBr(null);
      setResetPasswordInput('');
      showAdminPopup('success', res.message, 'BR Account Updated');
      await loadAdminOverview();
    } catch (err) {
      showAdminPopup('error', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyBrActionId(null);
    }
  };

  // Analytics Computations
  const maleBrQuestionsCount = polls.filter(p => p.brGenderRole === 'male').length;
  const femaleBrQuestionsCount = polls.filter(p => p.brGenderRole === 'female').length;
  const activeQuestionsCount = polls.filter(p => p.status === 'Published').length;
  const closedQuestionsCount = polls.filter(p => p.status === 'Closed').length;
  const pendingApprovalCount = polls.filter(p => p.status === 'Pending').length;

  const batchParticipationChartData = batches.map(batch => {
    const votesCast = batch.totalVotesCast || 0;
    const uniqueVoters = batch.uniqueVoters || 0;
    // Genuine student participation rate from unique voters relative to enrolled cohort size
    const effectiveVoters = uniqueVoters > 0 ? uniqueVoters : votesCast;
    const realEngagementPct =
      batch.studentCount > 0
        ? Math.min(100, Math.round((effectiveVoters / Math.max(1, batch.studentCount)) * 1000) / 10)
        : 0;

    return {
      batchCode: batch.code,
      batchName: batch.name,
      department: batch.departmentCode,
      studentCount: batch.studentCount,
      votesCast,
      uniqueVoters,
      participationRate: realEngagementPct,
      maleBrQuestions: batch.maleBrQuestions || 0,
      femaleBrQuestions: batch.femaleBrQuestions || 0,
      totalQuestions: batch.questionsSubmitted || 0
    };
  });

  const brGenderPieData = [
    { name: 'Regular BR Submissions', value: maleBrQuestionsCount, color: '#062b42' },
    { name: 'Female BR Submissions', value: femaleBrQuestionsCount, color: '#ff4a22' }
  ];

  const pollStatusChartData = [
    { status: 'Published', count: activeQuestionsCount },
    { status: 'Closed', count: closedQuestionsCount },
    { status: 'Pending', count: pendingApprovalCount },
    { status: 'Needs Fix', count: polls.filter(p => p.status === 'Needs Correction').length },
    { status: 'Approved', count: polls.filter(p => p.status === 'Approved').length },
    { status: 'Rejected', count: polls.filter(p => p.status === 'Rejected').length }
  ];

  // Filtered Polls
  const filteredPolls = polls.filter(p => {
    if (filterBatch !== 'ALL') {
      const bObj = batches.find(b => b.id === filterBatch || b.academicBatchId === filterBatch);
      const matchesBatch =
        p.batchId === filterBatch ||
        p.academicBatchId === filterBatch ||
        Boolean(bObj?.sectionIds?.includes(p.batchId));
      if (!matchesBatch) return false;
    }
    if (filterGender !== 'ALL' && p.brGenderRole !== filterGender) return false;
    if (filterStatus !== 'ALL' && p.status !== filterStatus) return false;
    if (filterDateRange !== 'ALL') {
      const createdMs = new Date(p.createdAt).getTime();
      const cutoffMs =
        filterDateRange === '24h'
          ? Date.now() - 24 * 60 * 60 * 1000
          : Date.now() - 7 * 24 * 60 * 60 * 1000;
      if (createdMs < cutoffMs) return false;
    }
    return true;
  });

  const statusBadgeTone = (status: PollDTO['status']): BadgeTone => {
    switch (status) {
      case 'Pending':
      case 'Needs Correction':
        return 'warning';
      case 'Approved':
        return 'cyan';
      case 'Published':
        return 'success';
      case 'Rejected':
        return 'error';
      case 'Closed':
      default:
        return 'neutral';
    }
  };

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        title={
          subView === 'voting'
            ? 'Voting Moderation'
            : subView === 'analytics'
            ? 'Voting Analytics'
            : 'Batch & BR Management'
        }
        actions={
          <>
            <SegmentedTabs
              value={subView}
              onChange={setSubView}
              layoutId="admin-voting-subview"
              ariaLabel="Voting administration tabs"
              items={[
                {
                  id: 'voting',
                  label: 'Moderation',
                  badge: pendingApprovalCount > 0 ? pendingApprovalCount : undefined
                },
                { id: 'analytics', label: 'Analytics' },
                { id: 'br-management', label: 'BR Directory' }
              ]}
            />
            <IconButton
              aria-label="Refresh voting administration data"
              variant="outline"
              size="sm"
              loading={loading || refreshing}
              onClick={loadAdminOverview}
              icon={<RefreshCw className="w-4 h-4" />}
              title="Refresh data"
            />
          </>
        }
      />

      {loading && polls.length === 0 && batches.length === 0 ? (
        subView === 'analytics' ? (
          <DashboardSkeleton showHero={false} metricCount={4} cardCount={2} />
        ) : (
          <TableSkeleton showHeader={true} rows={6} columns={4} />
        )
      ) : (
        <>
          {/* =========================================================
              SUB-VIEW: VOTING ANALYTICS TAB (Recharts Visualizations)
             ========================================================= */}
          {subView === 'analytics' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MetricCard
                  label="Total Proposals"
                  value={polls.length}
                  sublabel={`${pendingApprovalCount} awaiting review`}
                  icon={<ShieldCheck className="w-4 h-4" />}
                  accentTone="navy"
                />
                <MetricCard
                  label="Live Voting"
                  value={activeQuestionsCount}
                  sublabel="Currently open to students"
                  icon={<Globe className="w-4 h-4" />}
                  accentTone="orange"
                />
                <MetricCard
                  label="Closed Polls"
                  value={closedQuestionsCount}
                  sublabel={`${activePrefsReport.traceability.length} optimizer-approved`}
                  icon={<TrendingUp className="w-4 h-4" />}
                  accentTone="violet"
                />
                <MetricCard
                  label="Tracked Cohorts"
                  value={batches.length}
                  sublabel={`${brAccounts.filter(a => a.isActive).length} active BRs`}
                  icon={<Users className="w-4 h-4" />}
                  accentTone="cyan"
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Chart 1 (8 cols): Participation Rate & Votes Cast Across Batches */}
                <Card
                  className="lg:col-span-8"
                  title="Student Participation & Engagement Across Batches"
                  subtitle="Engagement index, total ballots cast, and BR submissions per cohort"
                  action={<TrendingUp className="w-4 h-4 text-[#062b42]/60" />}
                >
                  <div className="h-[320px] w-full pt-1">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={batchParticipationChartData}
                        margin={{ top: 12, right: 20, left: 0, bottom: 8 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(6,43,66,0.12)" vertical={false} />
                        <XAxis
                          dataKey="batchCode"
                          tick={{ fill: '#062b42', fontSize: 12, fontWeight: 600 }}
                          axisLine={{ stroke: 'rgba(6,43,66,0.18)' }}
                        />
                        <YAxis
                          tick={{ fill: 'rgba(6,43,66,0.68)', fontSize: 11 }}
                          axisLine={{ stroke: 'rgba(6,43,66,0.18)' }}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#062b42',
                            borderColor: 'rgba(255,255,255,0.16)',
                            borderRadius: '14px',
                            color: '#f9f0e5',
                            fontSize: '12px'
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Bar
                          dataKey="participationRate"
                          name="Engagement Index (%)"
                          fill="#062b42"
                          radius={[6, 6, 0, 0]}
                        />
                        <Bar
                          dataKey="votesCast"
                          name="Total Votes Cast"
                          fill="#ff4a22"
                          radius={[6, 6, 0, 0]}
                        />
                        <Bar
                          dataKey="totalQuestions"
                          name="BR Questions Submitted"
                          fill="#5300ff"
                          radius={[6, 6, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* Chart 2 (4 cols): Male vs Female BR Submissions */}
                <Card
                  className="lg:col-span-4 flex flex-col justify-between"
                  title="Representative Parity"
                  subtitle="Question share by BR seat"
                  action={<PieChartIcon className="w-4 h-4 text-[#062b42]/60" />}
                >
                  <div className="space-y-4">
                    <div className="h-[200px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={brGenderPieData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={48}
                            outerRadius={78}
                            paddingAngle={4}
                          >
                            {brGenderPieData.map((entry, index) => (
                              <Cell key={`cell-${index}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#062b42',
                              borderColor: 'rgba(255,255,255,0.16)',
                              borderRadius: '14px',
                              color: '#f9f0e5',
                              fontSize: '12px'
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="border-t border-[#062b42]/10 divide-y divide-[#062b42]/10 text-xs">
                      <div className="flex items-center justify-between py-2.5">
                        <span className="inline-flex items-center gap-2 font-medium text-[#062b42]/75">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#062b42]" />
                          Male BR Questions
                        </span>
                        <span className="font-mono-tabular font-bold text-[#062b42]">
                          {maleBrQuestionsCount} (
                          {polls.length > 0
                            ? Math.round((maleBrQuestionsCount / polls.length) * 100)
                            : 0}
                          %)
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-2.5">
                        <span className="inline-flex items-center gap-2 font-medium text-[#062b42]/75">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#ff4a22]" />
                          Female BR Questions
                        </span>
                        <span className="font-mono-tabular font-bold text-[#062b42]">
                          {femaleBrQuestionsCount} (
                          {polls.length > 0
                            ? Math.round((femaleBrQuestionsCount / polls.length) * 100)
                            : 0}
                          %)
                        </span>
                      </div>
                    </div>
                  </div>
                </Card>
              </div>

              {/* Detailed Batch Engagement Table & Question Status Distribution */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <Card
                  className="lg:col-span-8"
                  title="Cohort-by-Cohort Participation"
                  padding="none"
                >
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/72">
                          <th className="py-3 px-4">Batch Cohort</th>
                          <th className="py-3 px-3 text-right">Enrolled</th>
                          <th className="py-3 px-3 text-right">Unique Voters</th>
                          <th className="py-3 px-3 text-right">Total Ballots</th>
                          <th className="py-3 px-3 text-right">BR Submissions (M / F)</th>
                          <th className="py-3 px-4 text-right">Engagement</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#062b42]/8">
                        {batchParticipationChartData.map(row => (
                          <tr key={row.batchCode} className="hover:bg-[#fcf7f1] transition-colors">
                            <td className="py-3 px-4">
                              <div className="font-bold text-[#062b42] font-mono-tabular">{row.batchCode}</div>
                              <div className="text-[11px] text-[#062b42]/65">{row.batchName}</div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono-tabular text-[#062b42]/80">
                              {row.studentCount}
                            </td>
                            <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-[#062b42]">
                              {row.uniqueVoters}
                            </td>
                            <td className="py-3 px-3 text-right font-mono-tabular font-bold text-[#062b42]">
                              {row.votesCast}
                            </td>
                            <td className="py-3 px-3 text-right font-mono-tabular text-[#062b42]/80">
                              {row.maleBrQuestions}M · {row.femaleBrQuestions}F
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular font-bold text-[#062b42]">
                              {row.participationRate}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>

                <Card
                  className="lg:col-span-4"
                  title="Poll Lifecycle Pipeline"
                >
                  <div className="h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={pollStatusChartData}
                        layout="vertical"
                        margin={{ top: 5, right: 20, left: 20, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(6,43,66,0.12)" horizontal={false} />
                        <XAxis type="number" tick={{ fill: 'rgba(6,43,66,0.68)', fontSize: 11 }} />
                        <YAxis
                          type="category"
                          dataKey="status"
                          tick={{ fill: '#062b42', fontSize: 11, fontWeight: 600 }}
                          width={75}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#062b42',
                            borderColor: 'rgba(255,255,255,0.16)',
                            borderRadius: '14px',
                            color: '#f9f0e5',
                            fontSize: '12px'
                          }}
                        />
                        <Bar dataKey="count" name="Questions" fill="#5300ff" radius={[0, 6, 6, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              </div>

              {/* Optimizer Preference Signals, Conflicts & Turnout Alerts */}
              <Card
                title="Optimizer Preference Signals & Conflict Inspector"
                subtitle={`Only approved closed polls with structured scheduling categories influence optimization (${Math.round(
                  optConfig.votingPreferenceInfluence * 100
                )}% max influence · ${optConfig.lowParticipationThreshold}% low-turnout threshold).`}
                action={
                  <Badge tone={optConfig.useVotingPreferences ? 'success' : 'neutral'} dot>
                    {optConfig.useVotingPreferences ? 'Optimizer Integration Enabled' : 'Paused'}
                  </Badge>
                }
              >
                <div className="space-y-5">
                  {activePrefsReport.conflicts.length > 0 && (
                    <Alert
                      variant="error"
                      title={`Conflicting or Tied Poll Signals (${activePrefsReport.conflicts.length})`}
                    >
                      <div className="space-y-1">
                        {activePrefsReport.conflicts.map((c, idx) => (
                          <div key={idx}>
                            · <strong>{String(c.batchCode || c.batchId || 'Batch')}</strong>:{' '}
                            {String(c.message || c.type || 'Preference conflict')}
                          </div>
                        ))}
                      </div>
                    </Alert>
                  )}

                  {activePrefsReport.lowParticipationAlerts.length > 0 && (
                    <Alert
                      variant="warning"
                      title={`Low-Participation Polls Scaled Down (${activePrefsReport.lowParticipationAlerts.length})`}
                    >
                      <div className="space-y-1">
                        {activePrefsReport.lowParticipationAlerts.map((a, idx) => (
                          <div key={idx}>
                            · <strong>{String(a.batchCode || '')}</strong> — {String(a.pollTitle || '')} (
                            {String(a.participationRate ?? 0)}% turnout vs {optConfig.lowParticipationThreshold}% threshold)
                          </div>
                        ))}
                      </div>
                    </Alert>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/65">
                        Active Traceable Decisions ({activePrefsReport.traceability.length})
                      </div>
                      {activePrefsReport.traceability.length === 0 ? (
                        <div className="p-4 rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] text-xs text-[#062b42]/68">
                          No closed &amp; optimizer-approved scheduling polls are currently active.
                        </div>
                      ) : (
                        <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 text-xs overflow-hidden">
                          {activePrefsReport.traceability.map((item, idx) => (
                            <div key={idx} className="p-3.5 bg-white space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[#062b42]">
                                  {String(item.batchCode || '')} · {String(item.pollTitle || '')}
                                </span>
                                <Badge tone="success" className="font-mono-tabular">
                                  {String(item.participationPercentage ?? 0)}% turnout
                                </Badge>
                              </div>
                              <div className="text-[#062b42]/72">
                                Winner: <strong className="text-[#062b42]">{String(item.winningOption || '')}</strong> · Weight{' '}
                                <span className="font-mono-tabular">{String(item.effectiveWeight ?? item.preferenceStrength ?? '')}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/65">
                        Excluded &amp; Advisory Polls (
                        {activePrefsReport.excluded.length + activePrefsReport.advisorySuggestions.length})
                      </div>
                      {activePrefsReport.excluded.length === 0 && activePrefsReport.advisorySuggestions.length === 0 ? (
                        <div className="p-4 rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] text-xs text-[#062b42]/68">
                          No excluded or advisory-only polls recorded.
                        </div>
                      ) : (
                        <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 text-xs max-h-64 overflow-y-auto bg-white">
                          {activePrefsReport.advisorySuggestions.map((adv, idx) => (
                            <div key={`adv-${idx}`} className="p-3.5 flex items-center justify-between gap-2">
                              <span className="font-medium text-[#062b42]">
                                {String(adv.pollTitle || adv.title || '')}
                              </span>
                              <Badge tone="cyan" className="shrink-0">Advisory Only</Badge>
                            </div>
                          ))}
                          {activePrefsReport.excluded.map((ex, idx) => (
                            <div key={`ex-${idx}`} className="p-3.5 flex items-center justify-between gap-2">
                              <span className="font-medium text-[#062b42]">
                                {String(ex.pollTitle || '')}
                              </span>
                              <Badge tone="neutral" className="shrink-0">
                                {String(ex.reason || 'Excluded')}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
            </div>
          )}

          {/* =========================================================
              SUB-VIEW 1: VOTING MODERATION QUEUE (Section 4)
             ========================================================= */}
          {subView === 'voting' && (
            <div className="space-y-6">
              {/* Multi-Dimensional Filter Bar */}
              <div className="rounded-[20px] bg-white border border-[#062b42]/12 p-4 flex flex-wrap items-center justify-between gap-3 shadow-[0_4px_16px_-8px_rgba(6,43,66,0.08)]">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#062b42]">
                  <Filter className="w-4 h-4 text-[#ff4a22]" />
                  <span>Filter Questions:</span>
                </div>

                <div className="w-full lg:w-auto flex flex-wrap items-center gap-2.5">
                  <Select
                    size="sm"
                    value={filterBatch}
                    onChange={e => setFilterBatch(e.target.value)}
                    className="w-full sm:w-48"
                  >
                    <option value="ALL">All Batches</option>
                    {batches.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </Select>

                  <Select
                    size="sm"
                    value={filterGender}
                    onChange={e => setFilterGender(e.target.value as 'ALL' | 'male' | 'female')}
                    className="w-full sm:w-56"
                  >
                    <option value="ALL">All Representatives (Regular &amp; Female BR)</option>
                    <option value="male">Regular BR Only</option>
                    <option value="female">Female BR Only</option>
                  </Select>

                  <Select
                    size="sm"
                    value={filterStatus}
                    onChange={e => setFilterStatus(e.target.value)}
                    className="w-full sm:w-48"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="Pending">Pending Review</option>
                    <option value="Needs Correction">Needs Correction</option>
                    <option value="Approved">Approved (Ready to Publish)</option>
                    <option value="Published">Published (Live Voting)</option>
                    <option value="Closed">Closed</option>
                    <option value="Rejected">Rejected</option>
                  </Select>

                  <Select
                    size="sm"
                    value={filterDateRange}
                    onChange={e => setFilterDateRange(e.target.value as 'ALL' | '24h' | '7d')}
                    className="w-full sm:w-44"
                  >
                    <option value="ALL">Any Submission Date</option>
                    <option value="24h">Submitted in Last 24 Hours</option>
                    <option value="7d">Submitted in Last 7 Days</option>
                  </Select>
                </div>
              </div>

              {/* Optimizer Voting Integration Controls */}
              <div className="rounded-[20px] bg-white border border-[#062b42]/12 p-4 flex flex-wrap items-center justify-between gap-4 shadow-[0_4px_16px_-8px_rgba(6,43,66,0.08)]">
                <Checkbox
                  checked={optConfig.useVotingPreferences}
                  onChange={checked =>
                    setOptConfig(prev => ({ ...prev, useVotingPreferences: checked }))
                  }
                  label="Feed Approved Closed Polls into Timetable Optimizer"
                />

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-2 text-[#062b42]/75 font-medium">
                    <span>Influence Weight:</span>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={optConfig.votingPreferenceInfluence}
                      onChange={e =>
                        setOptConfig(prev => ({
                          ...prev,
                          votingPreferenceInfluence: Number(e.target.value)
                        }))
                      }
                      className="w-20 h-9 px-3 rounded-xl border border-[#062b42]/16 bg-[#fcf7f1] font-mono-tabular text-[#062b42] focus:outline-none focus:ring-2 focus:ring-[#062b42]/20"
                    />
                  </label>

                  <label className="inline-flex items-center gap-2 text-[#062b42]/75 font-medium">
                    <span>Low-Turnout Threshold (%):</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={1}
                      value={optConfig.lowParticipationThreshold}
                      onChange={e =>
                        setOptConfig(prev => ({
                          ...prev,
                          lowParticipationThreshold: Number(e.target.value)
                        }))
                      }
                      className="w-20 h-9 px-3 rounded-xl border border-[#062b42]/16 bg-[#fcf7f1] font-mono-tabular text-[#062b42] focus:outline-none focus:ring-2 focus:ring-[#062b42]/20"
                    />
                  </label>

                  <Button
                    variant="primary"
                    size="sm"
                    fillStyle="filled"
                    loading={savingOptConfig}
                    loadingText="Saving..."
                    onClick={handleSaveOptimizerConfig}
                  >
                    Save Changes
                  </Button>
                </div>
              </div>

              {/* Questions Moderation Cards */}
              {filteredPolls.length === 0 ? (
                <EmptyState
                  icon={<ShieldCheck className="w-5 h-5" />}
                  title="No matching voting proposals"
                  description="Adjust your batch, representative, status, or date filters to inspect other submissions."
                />
              ) : (
                <div className="space-y-5">
                  {filteredPolls.map(poll => (
                    <Card key={poll.id}>
                      <div className="space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#062b42]/10">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Badge tone={statusBadgeTone(poll.status)} dot>
                              {poll.status}
                            </Badge>
                            <span className="font-mono-tabular font-bold text-[#062b42]">
                              {poll.batchCode}
                            </span>
                            {poll.sectionsIncluded && poll.sectionsIncluded.length > 0 && (
                              <span className="text-[11px] font-mono-tabular text-[#062b42]/65">
                                (Sections {poll.sectionsIncluded.join(', ')})
                              </span>
                            )}
                            {poll.termId && (
                              <>
                                <span className="text-[#062b42]/25">·</span>
                                <span className="text-[#062b42] font-semibold font-mono-tabular">
                                  {store.terms.find(t => t.id === poll.termId)?.code || poll.termId}
                                </span>
                              </>
                            )}
                            <span className="text-[#062b42]/25">·</span>
                            <span className="font-medium text-[#062b42]/75">
                              {poll.brGenderRole === 'female' ? 'Female BR' : 'Regular BR'}
                            </span>
                            <span className="text-[#062b42]/25">·</span>
                            <span className="text-[#062b42]/70">{poll.submittedByName}</span>
                            {poll.pollCategory && (
                              <Badge tone="neutral">
                                {poll.pollCategory.replace(/_/g, ' ')}
                              </Badge>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs text-[#062b42]/68">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5" />
                              <span>{new Date(poll.createdAt).toLocaleDateString()}</span>
                            </span>
                            <span className="font-mono-tabular font-bold text-[#062b42]">
                              {poll.totalVotes} Votes
                              {poll.participationRate !== undefined ? ` (${poll.participationRate}% turnout)` : ''}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <h2 className="font-serif-editorial text-2xl text-[#062b42] tracking-[-0.015em]">
                            {poll.title}
                          </h2>
                          <p className="text-xs sm:text-sm text-[#062b42]/72 leading-relaxed">
                            {poll.description}
                          </p>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                          <div
                            className={`${
                              poll.batchBreakdown.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
                            } space-y-2`}
                          >
                            <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/65">
                              Answer Options
                            </div>
                            <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 overflow-hidden">
                              {poll.options.map(opt => {
                                const pct = opt.percentage ?? 0;
                                return (
                                  <div
                                    key={opt.id}
                                    className="relative overflow-hidden bg-white px-3.5 py-2.5"
                                  >
                                    <div
                                      className="absolute inset-y-0 left-0 bg-[#c9fcff]/45 pointer-events-none"
                                      style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                                    />
                                    <div className="relative z-10 flex items-center justify-between gap-3 text-xs">
                                      <span className="font-medium text-[#062b42]">
                                        {opt.label}
                                        {opt.optionKey && (
                                          <span className="ml-2 text-[10px] font-mono-tabular text-[#062b42]/50">
                                            [{opt.optionKey}]
                                          </span>
                                        )}
                                      </span>
                                      <span className="font-mono-tabular font-semibold text-[#062b42] shrink-0">
                                        {opt.percentage ?? 0}% ({opt.votes ?? 0})
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {poll.batchBreakdown.length > 0 && (
                            <div className="lg:col-span-5 space-y-2">
                              <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/65">
                                Turnout by Batch / Section
                              </div>
                              <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 overflow-hidden bg-white">
                                {poll.batchBreakdown.map(b => (
                                  <div key={b.batchId} className="px-3.5 py-2.5 space-y-1.5">
                                    <div className="flex items-center justify-between text-xs">
                                      <span className="font-semibold text-[#062b42] font-mono-tabular">
                                        {b.batchCode}
                                      </span>
                                      <span className="font-mono-tabular text-[#062b42]/72">
                                        {b.votesCast}/{b.studentCount} ({b.participationRate}%)
                                      </span>
                                    </div>
                                    <ProgressBar
                                      value={b.participationRate}
                                      size="sm"
                                      tone="navy"
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>

                        {poll.status === 'Needs Correction' && (poll.correctionNote || poll.rejectionReason) && (
                          <Alert variant="warning" title="Correction Requested from BR">
                            {poll.correctionNote || poll.rejectionReason}
                          </Alert>
                        )}

                        {poll.status === 'Rejected' && poll.rejectionReason && (
                          <Alert variant="error" title="Rejection Feedback Sent to BR">
                            {poll.rejectionReason}
                          </Alert>
                        )}

                        <div className="pt-4 border-t border-[#062b42]/10 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#062b42]/72">
                            <span>
                              Result Visibility:{' '}
                              <strong className="text-[#062b42]">
                                {poll.resultVisibility === 'always'
                                  ? 'Always Live'
                                  : poll.resultVisibility === 'after_vote'
                                  ? 'After Student Votes'
                                  : 'After Voting Closes'}
                              </strong>
                            </span>
                            {poll.endAt && (
                              <span>
                                · Closes{' '}
                                <strong className="text-[#062b42]">
                                  {new Date(poll.endAt).toLocaleDateString()}
                                </strong>
                              </span>
                            )}
                            {poll.status === 'Closed' && poll.options.length > 0 && (() => {
                              const top = [...poll.options].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0))[0];
                              return top && (top.votes ?? 0) > 0 ? (
                                <span>
                                  · Winner: <strong className="text-[#062b42]">{top.label} ({top.percentage ?? 0}%)</strong>
                                </span>
                              ) : null;
                            })()}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              variant="secondary"
                              size="xs"
                              disabled={busyPollId === poll.id}
                              onClick={() => openPublishPreviewModal(poll)}
                              leftIcon={<Eye className="w-3.5 h-3.5" />}
                            >
                              Configure
                            </Button>

                            {(poll.status === 'Pending' || poll.status === 'Needs Correction') && (
                              <Button
                                variant="violet"
                                size="xs"
                                loading={busyPollId === poll.id}
                                loadingText="Approving..."
                                onClick={() => handleQuickStatusChange(poll.id, 'Approved')}
                                leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                              >
                                Approve Poll
                              </Button>
                            )}

                            {(poll.status === 'Pending' || poll.status === 'Approved' || poll.status === 'Needs Correction') && (
                              <Button
                                variant="primary"
                                size="xs"
                                fillStyle="filled"
                                disabled={busyPollId === poll.id}
                                onClick={() => openPublishPreviewModal(poll)}
                                leftIcon={<Globe className="w-3.5 h-3.5" />}
                              >
                                Publish
                              </Button>
                            )}

                            {poll.status !== 'Published' && poll.status !== 'Closed' && poll.status !== 'Rejected' && (
                              <Button
                                variant="secondary"
                                size="xs"
                                disabled={busyPollId === poll.id}
                                onClick={() => {
                                  setCorrectingPoll(poll);
                                  setCorrectionNoteInput(poll.correctionNote || '');
                                }}
                                leftIcon={<AlertTriangle className="w-3.5 h-3.5" />}
                              >
                                Request Corrections
                              </Button>
                            )}

                            {poll.status !== 'Rejected' && poll.status !== 'Closed' && (
                              <Button
                                variant="destructive"
                                size="xs"
                                disabled={busyPollId === poll.id}
                                onClick={() => {
                                  setRejectingPoll(poll);
                                  setRejectionReasonInput(poll.rejectionReason || '');
                                }}
                                leftIcon={<XCircle className="w-3.5 h-3.5" />}
                              >
                                Reject
                              </Button>
                            )}

                            {poll.status === 'Published' && (
                              <Button
                                variant="tertiary"
                                size="xs"
                                loading={busyPollId === poll.id}
                                loadingText="Closing..."
                                onClick={() => handleQuickStatusChange(poll.id, 'Closed')}
                                leftIcon={<Lock className="w-3.5 h-3.5" />}
                              >
                                Close Voting
                              </Button>
                            )}

                            {poll.status === 'Closed' && (
                              poll.pollCategory === 'general_suggestion' || poll.optimizerEligible === false ? (
                                <Badge tone="neutral">Advisory Only · Excluded from Optimizer</Badge>
                              ) : poll.optimizerApprovalStatus !== 'approved_for_optimizer' ? (
                                <Button
                                  variant="primary"
                                  size="xs"
                                  fillStyle="filled"
                                  loading={busyPollId === poll.id}
                                  loadingText="Updating..."
                                  onClick={() =>
                                    handleOptimizerApproval(poll.id, 'approved_for_optimizer')
                                  }
                                  leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                                >
                                  Approve Results for Optimizer
                                </Button>
                              ) : (
                                <Button
                                  variant="tertiary"
                                  size="xs"
                                  loading={busyPollId === poll.id}
                                  loadingText="Updating..."
                                  onClick={() =>
                                    handleOptimizerApproval(poll.id, 'rejected_from_optimizer')
                                  }
                                  leftIcon={<XCircle className="w-3.5 h-3.5" />}
                                >
                                  Optimizer Approved (Exclude)
                                </Button>
                              )
                            )}

                            <IconButton
                              aria-label="Delete question permanently"
                              variant="destructive"
                              size="sm"
                              disabled={busyPollId === poll.id}
                              onClick={() => handleDeletePoll(poll.id)}
                              icon={<Trash2 className="w-3.5 h-3.5" />}
                              title="Delete question permanently"
                            />
                          </div>
                        </div>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}

      {/* =========================================================
          SUB-VIEW 2: BATCH & BR MANAGEMENT (Section 1A & 1B)
         ========================================================= */}
      {subView === 'br-management' && (
        <div className="space-y-6">
          {issuedCredsCard && (
            <div className="bg-[#062b42] text-[#f9f0e5] rounded-[24px] p-5 sm:p-6 border border-white/12 shadow-[0_20px_50px_-22px_rgba(6,43,66,0.45)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-[#ff4a22] text-[#f9f0e5] flex items-center justify-center shrink-0">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#c9fcff]">
                      Batch Representative Invite &amp; Setup Link Ready
                    </div>
                    <div className="text-base font-serif-editorial text-[#f9f0e5]">
                      {issuedCredsCard.name}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {issuedCredsCard.resetSetup?.token && (
                    <button
                      type="button"
                      onClick={() => {
                        const setupLink = `${window.location.origin}/#reset-token=${encodeURIComponent(
                          issuedCredsCard.resetSetup!.token
                        )}`;
                        navigator.clipboard?.writeText(setupLink);
                        setCopiedCreds(true);
                        setTimeout(() => setCopiedCreds(false), 2000);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/12 hover:bg-white/22 text-xs font-semibold text-[#f9f0e5] cursor-pointer transition-colors"
                    >
                      {copiedCreds ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#c9fcff]" />
                          <span>Copied Setup Link</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy One-Time Setup Link</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIssuedCredsCard(null)}
                    className="px-3.5 py-2 rounded-full bg-white/8 hover:bg-white/16 text-xs text-[#f9f0e5]/85 cursor-pointer transition-colors"
                  >
                    Dismiss
                  </button>
                </div>
              </div>

              <div className="border border-white/12 rounded-2xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/12 text-xs font-mono-tabular bg-white/5">
                <div className="p-3.5">
                  <div className="text-[10px] uppercase tracking-wider text-[#f9f0e5]/60">Login Email</div>
                  <div className="text-[#f9f0e5] font-semibold mt-0.5 break-all">{issuedCredsCard.email}</div>
                </div>
                <div className="p-3.5">
                  <div className="text-[10px] uppercase tracking-wider text-[#f9f0e5]/60">Single-Use Password Setup Link</div>
                  <div className="text-[#c9fcff] font-semibold mt-0.5 break-all">
                    {issuedCredsCard.resetSetup?.token
                      ? `#reset-token=${issuedCredsCard.resetSetup.token}`
                      : 'Password configured'}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[10px] uppercase tracking-wider text-[#f9f0e5]/60">Assigned Batch &amp; Role</div>
                  <div className="text-[#f9f0e5] font-semibold mt-0.5 capitalize">
                    {issuedCredsCard.batchCode || 'Assigned Batch'} ·{' '}
                    {issuedCredsCard.genderRole || 'Representative'} BR
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <Card
              className="lg:col-span-7"
              title="Parent Batches & Batch Representatives"
              subtitle="Each parent batch has one active Regular BR and one active Female BR covering all sections."
              padding="none"
              action={
                <Button
                  variant="primary"
                  size="sm"
                  fillStyle="filled"
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() => setShowCreateBatchModal(true)}
                >
                  Create Batch
                </Button>
              }
            >
              {batches.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    title="No batches created yet"
                    description="Create a university batch cohort to assign Regular and Female Batch Representatives."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/72">
                        <th className="py-3 px-4">Batch &amp; Sections</th>
                        <th className="py-3 px-3">Sem / Size</th>
                        <th className="py-3 px-4">Regular BR</th>
                        <th className="py-3 px-4">Female BR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8 text-xs">
                      {batches.map(batch => (
                        <tr key={batch.id} className="hover:bg-[#fcf7f1] transition-colors align-top">
                          <td className="py-3.5 px-4">
                            <div className="font-mono-tabular font-bold text-[#062b42]">
                              {batch.batchCode || batch.code}
                            </div>
                            <div className="text-[11px] text-[#062b42]/75 mt-0.5">{batch.name}</div>
                            <div className="text-[10.5px] text-[#062b42]/58 mt-0.5">
                              {batch.departmentCode}
                              {batch.programCode ? ` · ${batch.programCode}` : ''} · Year {batch.year}
                            </div>
                            {batch.sections && batch.sections.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {batch.sections.map(sec => (
                                  <span
                                    key={sec.id}
                                    className="px-1.5 py-0.5 rounded bg-[#f9f0e5] border border-[#062b42]/12 text-[10px] font-mono-tabular text-[#062b42]"
                                  >
                                    Sec {sec.section || sec.code}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-3 font-mono-tabular text-[11px] text-[#062b42]/75 whitespace-nowrap">
                            <div>Sem {batch.semester}</div>
                            <div className="text-[#062b42]/58">{batch.studentCount} students</div>
                          </td>
                          <td className="py-3.5 px-4">
                            {batch.maleRepresentative ? (
                              <div className="space-y-1">
                                <div className="font-semibold text-[#062b42]">
                                  {batch.maleRepresentative.name.replace(/\s*\(.*\)$/, '')}
                                </div>
                                {batch.maleRepresentative.email && (
                                  <div className="text-[11px] text-[#062b42]/68 font-mono-tabular truncate max-w-[180px]">
                                    {batch.maleRepresentative.email}
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBrFormBatchId(batch.id);
                                      setBrFormGender('male');
                                      setBrFormExistingUserId('');
                                      setBrFormReplaceExisting(true);
                                    }}
                                    className="text-[10.5px] font-semibold text-[#062b42]/75 hover:text-[#062b42] underline cursor-pointer"
                                  >
                                    Replace
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyBrActionId === batch.maleRepresentative.userId}
                                    onClick={() =>
                                      handleBrAccountAction(
                                        batch.maleRepresentative!.userId,
                                        'remove_slot'
                                      )
                                    }
                                    className="text-[10.5px] font-semibold text-[#dc2626] hover:underline cursor-pointer"
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <div className="text-[11px] text-[#062b42]/55">Vacant</div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBrFormBatchId(batch.id);
                                    setBrFormGender('male');
                                    setBrFormExistingUserId('');
                                    setBrFormEmail(
                                      `br.regular.${batch.code.toLowerCase().replace(/[^a-z0-9]/g, '')}@${currentUser?.email?.split('@')[1] || 'university.edu'}`
                                    );
                                  }}
                                  className="text-[11px] font-semibold text-[#ff4a22] hover:text-[#062b42] underline cursor-pointer transition-colors"
                                >
                                  + Appoint Regular BR
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {batch.femaleRepresentative ? (
                              <div className="space-y-1">
                                <div className="font-semibold text-[#062b42]">
                                  {batch.femaleRepresentative.name.replace(/\s*\(.*\)$/, '')}
                                </div>
                                <div className="text-[11px] text-[#062b42]/68 font-mono-tabular truncate max-w-[180px]">
                                  {batch.femaleRepresentative.email}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBrFormBatchId(batch.id);
                                      setBrFormGender('female');
                                      setBrFormExistingUserId('');
                                      setBrFormReplaceExisting(true);
                                    }}
                                    className="text-[10.5px] font-semibold text-[#062b42]/75 hover:text-[#062b42] underline cursor-pointer"
                                  >
                                    Replace
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyBrActionId === batch.femaleRepresentative.userId}
                                    onClick={() =>
                                      handleBrAccountAction(
                                        batch.femaleRepresentative!.userId,
                                        'remove_slot'
                                      )
                                    }
                                    className="text-[10.5px] font-semibold text-[#dc2626] hover:underline cursor-pointer"
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <div className="text-[11px] text-[#062b42]/55">Vacant</div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBrFormBatchId(batch.id);
                                    setBrFormGender('female');
                                    setBrFormExistingUserId('');
                                    setBrFormEmail(
                                      `br.female.${batch.code.toLowerCase().replace(/[^a-z0-9]/g, '')}@${currentUser?.email?.split('@')[1] || 'university.edu'}`
                                    );
                                  }}
                                  className="text-[11px] font-semibold text-[#ff4a22] hover:text-[#062b42] underline cursor-pointer transition-colors"
                                >
                                  + Appoint Female BR
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <div className="lg:col-span-5 space-y-6">
              <Card title="Appoint or Create Batch Representative">
                <form onSubmit={handleCreateBrAccount} className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setBrAppointMode('existing')}
                      className={`py-2 px-3 rounded-2xl border text-xs font-semibold cursor-pointer transition-colors ${
                        brAppointMode === 'existing'
                          ? 'border-[#062b42] bg-[#062b42] text-[#f9f0e5]'
                          : 'border-[#062b42]/14 bg-[#fcf7f1] text-[#062b42]/75'
                      }`}
                    >
                      Appoint Batch Member
                    </button>
                    <button
                      type="button"
                      onClick={() => setBrAppointMode('create')}
                      className={`py-2 px-3 rounded-2xl border text-xs font-semibold cursor-pointer transition-colors ${
                        brAppointMode === 'create'
                          ? 'border-[#062b42] bg-[#062b42] text-[#f9f0e5]'
                          : 'border-[#062b42]/14 bg-[#fcf7f1] text-[#062b42]/75'
                      }`}
                    >
                      Create New Account
                    </button>
                  </div>

                  <FormField label="Target Parent Batch" required>
                    <Select
                      size="sm"
                      value={brFormBatchId}
                      onChange={e => {
                        setBrFormBatchId(e.target.value);
                        setBrFormExistingUserId('');
                      }}
                    >
                      {batches.map(b => (
                        <option key={b.id} value={b.id}>
                          {b.batchCode || b.code} — {b.name}
                          {b.sections && b.sections.length > 0
                            ? ` (${b.sections.map(s => s.section || s.code).join(', ')})`
                            : ''}
                        </option>
                      ))}
                    </Select>
                  </FormField>

                  <div>
                    <label className="block text-[12px] font-semibold text-[#062b42] mb-1.5">
                      Representative Role *
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setBrFormGender('male');
                          setBrFormExistingUserId('');
                        }}
                        className={`py-2.5 px-3 rounded-2xl border text-xs font-semibold cursor-pointer transition-colors ${
                          brFormGender === 'male'
                            ? 'border-[#062b42] bg-[#c9fcff]/60 text-[#062b42]'
                            : 'border-[#062b42]/14 bg-[#fcf7f1] text-[#062b42]/70 hover:text-[#062b42]'
                        }`}
                      >
                        Regular BR (Male)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBrFormGender('female');
                          setBrFormExistingUserId('');
                        }}
                        className={`py-2.5 px-3 rounded-2xl border text-xs font-semibold cursor-pointer transition-colors ${
                          brFormGender === 'female'
                            ? 'border-[#5300ff] bg-[#dddcff]/70 text-[#062b42]'
                            : 'border-[#062b42]/14 bg-[#fcf7f1] text-[#062b42]/70 hover:text-[#062b42]'
                        }`}
                      >
                        Female BR (Female)
                      </button>
                    </div>
                  </div>

                  {brAppointMode === 'existing' ? (
                    <FormField
                      label={`Select Student Belonging to ${selectedParentBatch?.code || 'Batch'}`}
                      required
                    >
                      {eligibleBatchCandidates.length === 0 ? (
                        <div className="p-3 rounded-2xl border border-[#062b42]/14 bg-[#fcf7f1] text-xs text-[#062b42]/72">
                          No matching students registered in this batch yet. Switch to &ldquo;Create New Account&rdquo; or enroll students first.
                        </div>
                      ) : (
                        <Select
                          size="sm"
                          value={brFormExistingUserId}
                          onChange={e => setBrFormExistingUserId(e.target.value)}
                          required
                        >
                          <option value="">Select batch member...</option>
                          {eligibleBatchCandidates.map(stu => (
                            <option key={stu.id} value={stu.id}>
                              {stu.name}
                              {stu.section ? ` · Sec ${stu.section}` : ''}
                              {stu.registrationNumber ? ` · ${stu.registrationNumber}` : ''}
                              {stu.gender ? ` (${stu.gender})` : ''}
                            </option>
                          ))}
                        </Select>
                      )}
                    </FormField>
                  ) : (
                    <>
                      <FormField label="Batch Representative Full Name" required>
                        <Input
                          size="sm"
                          type="text"
                          required
                          placeholder="e.g., Mariam Tariq"
                          value={brFormName}
                          onChange={e => setBrFormName(e.target.value)}
                        />
                      </FormField>

                      <FormField label="Issued Institutional Login Email" required>
                        <Input
                          size="sm"
                          type="email"
                          required
                          placeholder={`br.female.cohort@${currentUser?.email?.split('@')[1] || 'university.edu'}`}
                          value={brFormEmail}
                          onChange={e => setBrFormEmail(e.target.value)}
                          className="font-mono-tabular"
                        />
                      </FormField>

                      <FormField label="Initial Password (Optional)">
                        <Input
                          size="sm"
                          type="password"
                          value={brFormPassword}
                          placeholder="Leave blank to issue a one-time setup link"
                          onChange={e => setBrFormPassword(e.target.value)}
                          className="font-mono-tabular"
                        />
                      </FormField>
                    </>
                  )}

                  <Checkbox
                    checked={brFormReplaceExisting}
                    onChange={setBrFormReplaceExisting}
                    label={`Replace existing active ${
                      brFormGender === 'female' ? 'Female BR' : 'Regular BR'
                    } for this batch if slot is occupied`}
                  />

                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    fillStyle="filled"
                    fullWidth
                    loading={isCreatingBr}
                    loadingText="Assigning..."
                    disabled={brAppointMode === 'existing' && eligibleBatchCandidates.length === 0}
                    leftIcon={<KeyRound className="w-4 h-4" />}
                  >
                    {brAppointMode === 'existing'
                      ? `Appoint ${brFormGender === 'female' ? 'Female BR' : 'Regular BR'}`
                      : `Create ${brFormGender === 'female' ? 'Female BR' : 'Regular BR'} Account`}
                  </Button>
                </form>
              </Card>

              <Card
                title={`Issued BR Accounts Directory (${brAccounts.length})`}
                padding="none"
              >
                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/72">
                        <th className="py-2.5 px-3.5">Representative</th>
                        <th className="py-2.5 px-3">Batch</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8 text-xs">
                      {brAccounts.map(acc => (
                        <tr key={acc.id} className="hover:bg-[#fcf7f1] transition-colors">
                          <td className="py-2.5 px-3.5">
                            <div className="font-semibold text-[#062b42]">{acc.name}</div>
                            <div className="text-[10.5px] font-mono-tabular text-[#062b42]/65 truncate max-w-[160px]">
                              {acc.email}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-[11px] text-[#062b42]/75">
                            {acc.batchCode || '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <Badge tone={acc.isActive ? 'success' : 'error'} dot>
                              {acc.isActive ? 'Active' : 'Inactive'}
                            </Badge>
                          </td>
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                variant="secondary"
                                size="xs"
                                onClick={() => {
                                  setResettingBr(acc);
                                  setResetPasswordInput('');
                                }}
                              >
                                Reset Pass
                              </Button>
                              {acc.isActive ? (
                                <Button
                                  variant="destructive"
                                  size="xs"
                                  loading={busyBrActionId === acc.id}
                                  loadingText="Updating..."
                                  onClick={() => handleBrAccountAction(acc.id, 'deactivate')}
                                >
                                  Deactivate
                                </Button>
                              ) : (
                                <Button
                                  variant="primary"
                                  size="xs"
                                  loading={busyBrActionId === acc.id}
                                  loadingText="Updating..."
                                  onClick={() => handleBrAccountAction(acc.id, 'activate')}
                                >
                                  Activate
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}
        </>
      )}

      {/* PREVIEW & PUBLISH MODAL */}
      <Modal
        open={Boolean(previewPoll)}
        onClose={() => setPreviewPoll(null)}
        title="Preview & Publish Question"
        subtitle={
          previewPoll
            ? `${previewPoll.batchCode} · Submitted by ${previewPoll.submittedByName} (${previewPoll.brGenderRole} BR)`
            : undefined
        }
        size="lg"
        footer={
          previewPoll ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={busyPollId === previewPoll.id}
                onClick={() => setPreviewPoll(null)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                fillStyle="filled"
                loading={busyPollId === previewPoll.id}
                loadingText="Publishing..."
                leftIcon={<Globe className="w-4 h-4" />}
                onClick={() =>
                  handleQuickStatusChange(previewPoll.id, 'Published', {
                    startAt: publishStartAt ? new Date(`${publishStartAt}T00:00:00`).toISOString() : null,
                    endAt: publishEndAt ? new Date(`${publishEndAt}T23:59:59`).toISOString() : null,
                    resultVisibility: publishVisibility,
                    targetScope: publishScope
                  })
                }
              >
                Publish
              </Button>
            </>
          ) : undefined
        }
      >
        {previewPoll && (
          <div className="space-y-5">
            <div className="p-4 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#062b42]/65">
                  Submitted by {previewPoll.submittedByName} ({previewPoll.brGenderRole} BR)
                </span>
                <Badge tone="navy">{previewPoll.batchCode}</Badge>
              </div>
              <div className="text-base font-bold text-[#062b42]">{previewPoll.title}</div>
              <p className="text-xs text-[#062b42]/74 leading-relaxed">{previewPoll.description}</p>
              <div className="space-y-1.5 pt-2">
                {previewPoll.options.map((opt, idx) => (
                  <div
                    key={opt.id}
                    className="px-3.5 py-2 rounded-xl bg-white border border-[#062b42]/12 text-xs font-medium text-[#062b42]"
                  >
                    {idx + 1}. {opt.label}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Voting Start Date">
                <Input
                  size="sm"
                  type="date"
                  value={publishStartAt}
                  onChange={e => setPublishStartAt(e.target.value)}
                />
              </FormField>
              <FormField label="Voting End Date / Deadline">
                <Input
                  size="sm"
                  type="date"
                  value={publishEndAt}
                  onChange={e => setPublishEndAt(e.target.value)}
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Result Visibility Condition">
                <Select
                  size="sm"
                  value={publishVisibility}
                  onChange={e => setPublishVisibility(e.target.value as ResultVisibility)}
                >
                  <option value="after_vote">Show results immediately after voting</option>
                  <option value="always">Always show live results to students</option>
                  <option value="after_close">Reveal results only after voting closes</option>
                </Select>
              </FormField>

              <FormField label="Eligible Student Voters">
                <Select
                  size="sm"
                  value={publishScope}
                  onChange={e =>
                    setPublishScope(e.target.value as 'all_batches' | 'submitting_batch')
                  }
                >
                  <option value="all_batches">All University Batches</option>
                  <option value="submitting_batch">
                    Only {previewPoll.batchCode} Students
                  </option>
                </Select>
              </FormField>
            </div>
          </div>
        )}
      </Modal>

      {/* REQUEST CORRECTIONS MODAL */}
      <Modal
        open={Boolean(correctingPoll)}
        onClose={() => setCorrectingPoll(null)}
        title="Request Poll Revisions"
        subtitle={
          correctingPoll
            ? `Send revision instructions for “${correctingPoll.title}” back to the Batch Representative.`
            : undefined
        }
        size="md"
        footer={
          correctingPoll ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={busyPollId === correctingPoll.id}
                onClick={() => setCorrectingPoll(null)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                fillStyle="filled"
                disabled={!correctionNoteInput.trim()}
                loading={busyPollId === correctingPoll.id}
                loadingText="Sending..."
                onClick={() =>
                  handleQuickStatusChange(correctingPoll.id, 'Needs Correction', {
                    correctionNote: correctionNoteInput.trim()
                  })
                }
              >
                Request Corrections
              </Button>
            </>
          ) : undefined
        }
      >
        <FormField label="Correction Note" required>
          <Textarea
            rows={3}
            required
            placeholder="Specify what options, dates, or descriptions the BR should revise before approval..."
            value={correctionNoteInput}
            onChange={e => setCorrectionNoteInput(e.target.value)}
          />
        </FormField>
      </Modal>

      {/* REJECT QUESTION MODAL */}
      <Modal
        open={Boolean(rejectingPoll)}
        onClose={() => setRejectingPoll(null)}
        title="Reject Question & Send Feedback to BR"
        subtitle={
          rejectingPoll
            ? `Provide a clear reason why “${rejectingPoll.title}” cannot be published.`
            : undefined
        }
        size="md"
        footer={
          rejectingPoll ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={busyPollId === rejectingPoll.id}
                onClick={() => setRejectingPoll(null)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                fillStyle="filled"
                disabled={!rejectionReasonInput.trim()}
                loading={busyPollId === rejectingPoll.id}
                loadingText="Rejecting..."
                onClick={() =>
                  handleQuickStatusChange(rejectingPoll.id, 'Rejected', {
                    rejectionReason: rejectionReasonInput
                  })
                }
              >
                Confirm Rejection
              </Button>
            </>
          ) : undefined
        }
      >
        <FormField label="Rejection Reason" required>
          <Textarea
            rows={3}
            required
            placeholder="Explain why this question was rejected or what revisions are required..."
            value={rejectionReasonInput}
            onChange={e => setRejectionReasonInput(e.target.value)}
          />
        </FormField>
      </Modal>

      {/* CREATE BATCH MODAL */}
      <Modal
        open={showCreateBatchModal}
        onClose={() => setShowCreateBatchModal(false)}
        title="Create New University Batch"
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={isCreatingBatch}
              onClick={() => setShowCreateBatchModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-batch-modal-form"
              variant="primary"
              size="sm"
              fillStyle="filled"
              loading={isCreatingBatch}
              loadingText="Creating Batch..."
            >
              Create Batch
            </Button>
          </>
        }
      >
        <form id="create-batch-modal-form" onSubmit={handleCreateBatch} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Batch Code" required>
              <Input
                size="sm"
                type="text"
                required
                placeholder="e.g., 2K26-BESE"
                value={newBatchCode}
                onChange={e => setNewBatchCode(e.target.value)}
              />
            </FormField>
            <FormField label="Department Code" required>
              <Input
                size="sm"
                type="text"
                required
                placeholder="BESE"
                value={newBatchDept}
                onChange={e => setNewBatchDept(e.target.value)}
              />
            </FormField>
          </div>
          <FormField label="Full Batch Name" required>
            <Input
              size="sm"
              type="text"
              required
              placeholder="BE Software Engineering — Batch 2K26"
              value={newBatchName}
              onChange={e => setNewBatchName(e.target.value)}
            />
          </FormField>
          <div className="grid grid-cols-3 gap-3">
            <FormField label="Year">
              <Input
                size="sm"
                type="number"
                min={1}
                max={5}
                value={newBatchYear}
                onChange={e => setNewBatchYear(Number(e.target.value))}
              />
            </FormField>
            <FormField label="Semester">
              <Input
                size="sm"
                type="number"
                min={1}
                max={10}
                value={newBatchSemester}
                onChange={e => setNewBatchSemester(Number(e.target.value))}
              />
            </FormField>
            <FormField label="Students">
              <Input
                size="sm"
                type="number"
                min={1}
                max={500}
                value={newBatchStudents}
                onChange={e => setNewBatchStudents(Number(e.target.value))}
              />
            </FormField>
          </div>
        </form>
      </Modal>

      {/* RESET BR PASSWORD MODAL */}
      <Modal
        open={Boolean(resettingBr)}
        onClose={() => setResettingBr(null)}
        title={resettingBr ? `Reset Password for ${resettingBr.name}` : 'Reset Password'}
        size="sm"
        footer={
          resettingBr ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={busyBrActionId === resettingBr.id}
                onClick={() => setResettingBr(null)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                fillStyle="filled"
                loading={busyBrActionId === resettingBr.id}
                loadingText="Issuing..."
                onClick={() =>
                  handleBrAccountAction(resettingBr.id, 'reset_password', resetPasswordInput)
                }
              >
                {resetPasswordInput.trim() ? 'Save Password & Issue Link' : 'Issue Reset Link'}
              </Button>
            </>
          ) : undefined
        }
      >
        <FormField label="New Password (Optional)">
          <Input
            size="sm"
            type="password"
            value={resetPasswordInput}
            placeholder="Leave blank to issue a one-time reset link"
            onChange={e => setResetPasswordInput(e.target.value)}
            className="font-mono-tabular"
          />
        </FormField>
      </Modal>
    </div>
  );
};
