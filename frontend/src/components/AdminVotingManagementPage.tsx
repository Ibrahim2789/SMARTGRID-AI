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
  LogIn,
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
  fetchVotingOverview,
  createBatchAdmin,
  createBrAccountAdmin,
  updateBrAccountAdmin,
  updatePollStatusAdmin,
  updatePollOptimizerApprovalAdmin,
  fetchOptimizerVotingConfigAdmin,
  updateOptimizerVotingConfigAdmin,
  fetchActiveVotingPreferencesAdmin,
  deletePollAdmin,
  loginWithBackend
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton, TableSkeleton, InlineButtonLoader } from './loading';

interface AdminVotingManagementPageProps {
  currentUser: AuthenticatedVotingUser;
  initialSubView?: 'voting' | 'analytics' | 'br-management';
  onSwitchUser?: (user: AuthenticatedVotingUser) => void;
}

export const AdminVotingManagementPage: React.FC<AdminVotingManagementPageProps> = ({
  currentUser,
  initialSubView = 'voting',
  onSwitchUser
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
  const [switchingBrEmail, setSwitchingBrEmail] = useState<string | null>(null);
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
    'all_batches'
  );

  // Reject Modal State
  const [rejectingPoll, setRejectingPoll] = useState<PollDTO | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState<string>('');

  // Create Batch Form State
  const [showCreateBatchModal, setShowCreateBatchModal] = useState(false);
  const [newBatchCode, setNewBatchCode] = useState('');
  const [newBatchName, setNewBatchName] = useState('');
  const [newBatchDept, setNewBatchDept] = useState('BSCS');
  const [newBatchYear, setNewBatchYear] = useState(1);
  const [newBatchSemester, setNewBatchSemester] = useState(1);
  const [newBatchStudents, setNewBatchStudents] = useState(90);

  // Create BR Account & Assign to Batch Form State
  const [brFormBatchId, setBrFormBatchId] = useState<string>('');
  const [brFormGender, setBrFormGender] = useState<BrGenderRole>('male');
  const [brFormName, setBrFormName] = useState<string>('');
  const [brFormEmail, setBrFormEmail] = useState<string>('');
  const [brFormPassword, setBrFormPassword] = useState<string>('BR-Access@2026');
  const [brFormReplaceExisting, setBrFormReplaceExisting] = useState<boolean>(true);
  const [issuedCredsCard, setIssuedCredsCard] = useState<{
    name: string;
    email: string;
    password: string;
    batchCode?: string;
    genderRole?: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Password Reset Modal State
  const [resettingBr, setResettingBr] = useState<BrAccountDTO | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('BR-Reset@2026');

  // Optimizer Voting Integration Config & Active Aggregated Signals
  const [optConfig, setOptConfig] = useState<OptimizerVotingConfigDTO>({
    useVotingPreferences: true,
    votingPreferenceInfluence: 0.65,
    lowParticipationThreshold: 25
  });
  const [activePrefsReport, setActivePrefsReport] = useState<{
    batchPreferences: Record<string, Record<string, unknown>>;
    traceability: Array<Record<string, unknown>>;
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
    setPublishScope(
      poll.targetScope === 'submitting_batch' || poll.targetScope === 'selected_batches'
        ? 'submitting_batch'
        : 'all_batches'
    );
  };

  const handleQuickStatusChange = async (
    pollId: string,
    status: PollStatus,
    extra?: {
      rejectionReason?: string;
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

  const handleCreateBrAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingBr) return;
    setIsCreatingBr(true);
    try {
      const res = await createBrAccountAdmin(currentUser, {
        name: brFormName,
        email: brFormEmail,
        password: brFormPassword,
        batchId: brFormBatchId,
        genderRole: brFormGender,
        replaceExisting: brFormReplaceExisting
      });
      setIssuedCredsCard({
        name: res.issuedCredentials.name,
        email: res.issuedCredentials.email,
        password: res.issuedCredentials.password,
        batchCode: res.issuedCredentials.batchCode,
        genderRole: res.issuedCredentials.genderRole
      });
      showAdminPopup('success', res.message, 'BR Account Issued');
      setBrFormName('');
      setBrFormEmail('');
      await loadAdminOverview();
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Failed to create BR account.'
      );
    } finally {
      setIsCreatingBr(false);
    }
  };

  const handleBrAccountAction = async (
    userId: string,
    action: 'activate' | 'deactivate' | 'reset_password',
    newPassword?: string
  ) => {
    if (busyBrActionId) return;
    setBusyBrActionId(userId);
    try {
      const res = await updateBrAccountAdmin(currentUser, userId, {
        action,
        newPassword
      });
      if (res.issuedCredentials) {
        setIssuedCredsCard(res.issuedCredentials);
      }
      setResettingBr(null);
      showAdminPopup('success', res.message, 'BR Account Updated');
      await loadAdminOverview();
    } catch (err) {
      showAdminPopup('error', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyBrActionId(null);
    }
  };

  const handleTestLoginAsBr = async (email: string, password?: string | null) => {
    if (switchingBrEmail) return;
    if (!password) {
      showAdminPopup(
        'error',
        'No temporary password hint is stored for this BR account. Use Reset Password to issue a new credential before testing login.'
      );
      return;
    }
    setSwitchingBrEmail(email);
    try {
      const loggedInBr = await loginWithBackend(email, password, 'br');
      onSwitchUser?.(loggedInBr);
    } catch (err) {
      showAdminPopup(
        'error',
        err instanceof Error ? err.message : 'Could not switch to BR account.'
      );
    } finally {
      setSwitchingBrEmail(null);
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
    { name: 'Male BR Submissions', value: maleBrQuestionsCount, color: '#171717' },
    { name: 'Female BR Submissions', value: femaleBrQuestionsCount, color: '#84CC16' }
  ];

  const pollStatusChartData = [
    { status: 'Published', count: activeQuestionsCount },
    { status: 'Closed', count: closedQuestionsCount },
    { status: 'Pending', count: pendingApprovalCount },
    { status: 'Approved', count: polls.filter(p => p.status === 'Approved').length },
    { status: 'Rejected', count: polls.filter(p => p.status === 'Rejected').length }
  ];

  // Filtered Polls
  const filteredPolls = polls.filter(p => {
    if (filterBatch !== 'ALL' && p.batchId !== filterBatch) return false;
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

  const statusTextStyle = (status: PollDTO['status']) => {
    switch (status) {
      case 'Pending':
        return { text: 'text-[#8B5E00]', dot: 'bg-[#8B5E00]' };
      case 'Approved':
        return { text: 'text-[#0D47A1]', dot: 'bg-[#0D47A1]' };
      case 'Published':
        return { text: 'text-[#1B5E20]', dot: 'bg-[#1B5E20]' };
      case 'Rejected':
        return { text: 'text-[#8B1E1E]', dot: 'bg-[#8B1E1E]' };
      case 'Closed':
        return { text: 'text-[#57564F]', dot: 'bg-[#77766F]' };
    }
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Top Admin Header & 3-Tab Sub-View Switcher */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E4E2DA]">
        <div className="space-y-1">
          <h1 className="font-serif-editorial text-3xl sm:text-4xl text-[#171717] tracking-tight">
            {subView === 'voting'
              ? 'Voting Moderation Queue'
              : subView === 'analytics'
              ? 'Voting Analytics'
              : 'Batch & BR Management'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#EDEAE0]/70 border border-[#E4E2DA]"
            role="tablist"
            aria-label="Voting administration tabs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'voting'}
              onClick={() => setSubView('voting')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                subView === 'voting'
                  ? 'bg-[#171717] text-white'
                  : 'text-[#57564F] hover:text-[#171717]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Moderation</span>
              {pendingApprovalCount > 0 && (
                <span
                  className={`text-[11px] font-mono-tabular ${
                    subView === 'voting' ? 'text-[#B7F77C]' : 'text-[#8B5E00]'
                  }`}
                >
                  ({pendingApprovalCount})
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subView === 'analytics'}
              onClick={() => setSubView('analytics')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                subView === 'analytics'
                  ? 'bg-[#171717] text-white'
                  : 'text-[#57564F] hover:text-[#171717]'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Analytics</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subView === 'br-management'}
              onClick={() => setSubView('br-management')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                subView === 'br-management'
                  ? 'bg-[#171717] text-white'
                  : 'text-[#57564F] hover:text-[#171717]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>BR Directory</span>
            </button>
          </div>

          <button
            type="button"
            disabled={loading || refreshing}
            onClick={loadAdminOverview}
            className="btn-secondary h-9 px-3 text-xs disabled:opacity-60 disabled:cursor-not-allowed"
            title="Refresh data"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {loading && polls.length === 0 && batches.length === 0 ? (
        subView === 'analytics' ? (
          <DashboardSkeleton showHero={false} metricCount={3} cardCount={2} />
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
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Chart 1 (8 cols): Participation Rate & Votes Cast Across Batches */}
            <div className="lg:col-span-8 bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E4E2DA] pb-3.5">
                <TrendingUp className="w-4 h-4 text-[#171717]" />
                <h2 className="font-serif-editorial text-xl text-[#171717]">
                  Student Participation &amp; Engagement Across Batches
                </h2>
              </div>

              <div className="h-[320px] w-full pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={batchParticipationChartData}
                    margin={{ top: 12, right: 20, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E2DA" vertical={false} />
                    <XAxis
                      dataKey="batchCode"
                      tick={{ fill: '#171717', fontSize: 12, fontWeight: 600 }}
                      axisLine={{ stroke: '#E4E2DA' }}
                    />
                    <YAxis
                      tick={{ fill: '#57564F', fontSize: 11 }}
                      axisLine={{ stroke: '#E4E2DA' }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#171717',
                        borderColor: '#383838',
                        borderRadius: '12px',
                        color: '#FFFFFF',
                        fontSize: '12px'
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="participationRate"
                      name="Engagement Index (%)"
                      fill="#171717"
                      radius={[6, 6, 0, 0]}
                    />
                    <Bar
                      dataKey="votesCast"
                      name="Total Votes Cast"
                      fill="#84CC16"
                      radius={[6, 6, 0, 0]}
                    />
                    <Bar
                      dataKey="totalQuestions"
                      name="BR Questions Submitted"
                      fill="#38BDF8"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Chart 2 (4 cols): Male vs Female BR Submissions & Status Breakdown */}
            <div className="lg:col-span-4 bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E4E2DA] pb-3.5">
                <PieChartIcon className="w-4 h-4 text-[#171717]" />
                <h2 className="font-serif-editorial text-xl text-[#171717]">
                  Representative Parity
                </h2>
              </div>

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
                        backgroundColor: '#171717',
                        borderColor: '#383838',
                        borderRadius: '12px',
                        color: '#FFFFFF',
                        fontSize: '12px'
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="border-t border-[#E4E2DA] divide-y divide-[#E4E2DA] text-xs">
                <div className="flex items-center justify-between py-2.5">
                  <span className="font-medium text-[#57564F]">Male BR Questions</span>
                  <span className="font-mono-tabular font-bold text-[#171717]">
                    {maleBrQuestionsCount} (
                    {polls.length > 0
                      ? Math.round((maleBrQuestionsCount / polls.length) * 100)
                      : 0}
                    %)
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2.5">
                  <span className="font-medium text-[#57564F]">Female BR Questions</span>
                  <span className="font-mono-tabular font-bold text-[#171717]">
                    {femaleBrQuestionsCount} (
                    {polls.length > 0
                      ? Math.round((femaleBrQuestionsCount / polls.length) * 100)
                      : 0}
                    %)
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Detailed Batch Engagement Table & Question Status Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 space-y-4">
              <h3 className="font-serif-editorial text-xl text-[#171717]">
                Cohort-by-Cohort Participation
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E4E2DA] text-[#77766F]">
                      <th className="py-2.5 pr-4 font-semibold">Batch Cohort</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Enrolled</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Unique Voters</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Total Ballots</th>
                      <th className="py-2.5 px-3 font-semibold text-right">BR Submissions (M / F)</th>
                      <th className="py-2.5 pl-3 font-semibold text-right">Engagement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E2DA]">
                    {batchParticipationChartData.map(row => (
                      <tr key={row.batchCode} className="hover:bg-[#F7F6EF]/70">
                        <td className="py-3 pr-4">
                          <div className="font-bold text-[#171717]">{row.batchCode}</div>
                          <div className="text-[11px] text-[#77766F]">{row.batchName}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular">
                          {row.studentCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular font-semibold">
                          {row.uniqueVoters}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular font-bold text-[#171717]">
                          {row.votesCast}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular">
                          {row.maleBrQuestions}M · {row.femaleBrQuestions}F
                        </td>
                        <td className="py-3 pl-3 text-right font-mono-tabular font-bold text-[#171717]">
                          {row.participationRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-4 bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 space-y-4">
              <h3 className="font-serif-editorial text-xl text-[#171717]">
                Poll Lifecycle Pipeline
              </h3>
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={pollStatusChartData}
                    layout="vertical"
                    margin={{ top: 5, right: 20, left: 20, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E2DA" horizontal={false} />
                    <XAxis type="number" tick={{ fill: '#57564F', fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="status"
                      tick={{ fill: '#171717', fontSize: 11, fontWeight: 600 }}
                      width={75}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#171717',
                        borderColor: '#383838',
                        borderRadius: '12px',
                        color: '#FFFFFF',
                        fontSize: '12px'
                      }}
                    />
                    <Bar dataKey="count" name="Questions" fill="#171717" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Optimizer Preference Signals, Conflicts & Turnout Alerts */}
          <div className="bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E2DA] pb-3.5">
              <div>
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  Optimizer Preference Signals &amp; Conflict Inspector
                </h3>
                <p className="text-xs text-[#77766F] mt-0.5">
                  Only approved closed polls with structured scheduling categories influence optimization ({Math.round(optConfig.votingPreferenceInfluence * 100)}% max influence · {optConfig.lowParticipationThreshold}% low-turnout threshold).
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                  optConfig.useVotingPreferences
                    ? 'bg-[#E8F8E0] text-[#1B5E20]'
                    : 'bg-[#EDEAE0] text-[#57564F]'
                }`}
              >
                {optConfig.useVotingPreferences ? 'Optimizer Integration Enabled' : 'Paused'}
              </span>
            </div>

            {activePrefsReport.conflicts.length > 0 && (
              <div className="p-4 rounded-xl bg-[#FDE8E8]/60 border border-[#F5B5B5] space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#8B1E1E]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Conflicting or Tied Poll Signals ({activePrefsReport.conflicts.length})</span>
                </div>
                <div className="space-y-1 text-xs text-[#8B1E1E]">
                  {activePrefsReport.conflicts.map((c, idx) => (
                    <div key={idx}>
                      · <strong>{String(c.batchCode || c.batchId || 'Batch')}</strong>: {String(c.message || c.type || 'Preference conflict')}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activePrefsReport.lowParticipationAlerts.length > 0 && (
              <div className="p-4 rounded-xl bg-[#FFF8E1] border border-[#FFE082] space-y-1.5 text-xs text-[#6E5100]">
                <div className="font-bold">Low-Participation Polls Scaled Down ({activePrefsReport.lowParticipationAlerts.length})</div>
                {activePrefsReport.lowParticipationAlerts.map((a, idx) => (
                  <div key={idx}>
                    · <strong>{String(a.batchCode || '')}</strong> — {String(a.pollTitle || '')} ({String(a.participationRate ?? 0)}% turnout vs {optConfig.lowParticipationThreshold}% threshold)
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                  Active Traceable Decisions ({activePrefsReport.traceability.length})
                </div>
                {activePrefsReport.traceability.length === 0 ? (
                  <div className="p-4 rounded-xl border border-[#E4E2DA] text-xs text-[#77766F]">
                    No closed &amp; optimizer-approved scheduling polls are currently active.
                  </div>
                ) : (
                  <div className="border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA] text-xs">
                    {activePrefsReport.traceability.map((item, idx) => (
                      <div key={idx} className="p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#171717]">
                            {String(item.batchCode || '')} · {String(item.pollTitle || '')}
                          </span>
                          <span className="font-mono-tabular text-[11px] text-[#1B5E20] font-semibold">
                            {String(item.participationRate ?? 0)}% turnout
                          </span>
                        </div>
                        <div className="text-[#57564F]">
                          Winner: <strong className="text-[#171717]">{String(item.winningOption || '')}</strong> · Weight {String(item.effectiveWeight ?? '')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                  Excluded &amp; Advisory Polls ({activePrefsReport.excluded.length + activePrefsReport.advisorySuggestions.length})
                </div>
                {activePrefsReport.excluded.length === 0 && activePrefsReport.advisorySuggestions.length === 0 ? (
                  <div className="p-4 rounded-xl border border-[#E4E2DA] text-xs text-[#77766F]">
                    No excluded or advisory-only polls recorded.
                  </div>
                ) : (
                  <div className="border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA] text-xs max-h-64 overflow-y-auto">
                    {activePrefsReport.advisorySuggestions.map((adv, idx) => (
                      <div key={`adv-${idx}`} className="p-3 flex items-center justify-between gap-2">
                        <span className="font-medium text-[#171717]">{String(adv.pollTitle || adv.title || '')}</span>
                        <span className="text-[11px] text-[#57564F] shrink-0">Advisory Only</span>
                      </div>
                    ))}
                    {activePrefsReport.excluded.map((ex, idx) => (
                      <div key={`ex-${idx}`} className="p-3 flex items-center justify-between gap-2">
                        <span className="font-medium text-[#171717]">{String(ex.pollTitle || '')}</span>
                        <span className="text-[11px] text-[#77766F] shrink-0">{String(ex.reason || 'Excluded')}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          SUB-VIEW 1: VOTING MODERATION QUEUE (Section 4)
         ========================================================= */}
      {subView === 'voting' && (
        <div className="space-y-6">
          {/* Multi-Dimensional Filter Bar */}
          <div className="bg-white border border-[#E4E2DA] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#171717]">
              <Filter className="w-4 h-4 text-[#77766F]" />
              <span>Filter Questions:</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={filterBatch}
                onChange={e => setFilterBatch(e.target.value)}
                className="h-9 px-3 rounded-xl border border-[#E4E2DA] bg-[#F7F6EF] text-xs font-semibold text-[#171717]"
              >
                <option value="ALL">All Batches</option>
                {batches.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>

              <select
                value={filterGender}
                onChange={e => setFilterGender(e.target.value as 'ALL' | 'male' | 'female')}
                className="h-9 px-3 rounded-xl border border-[#E4E2DA] bg-[#F7F6EF] text-xs font-semibold text-[#171717]"
              >
                <option value="ALL">All Representatives (Male & Female BR)</option>
                <option value="male">Male Representative Only</option>
                <option value="female">Female Representative Only</option>
              </select>

              <select
                value={filterStatus}
                onChange={e => setFilterStatus(e.target.value)}
                className="h-9 px-3 rounded-xl border border-[#E4E2DA] bg-[#F7F6EF] text-xs font-semibold text-[#171717]"
              >
                <option value="ALL">All Statuses</option>
                <option value="Pending">Pending Review</option>
                <option value="Approved">Approved (Ready to Publish)</option>
                <option value="Published">Published (Live Voting)</option>
                <option value="Closed">Closed</option>
                <option value="Rejected">Rejected</option>
              </select>

              <select
                value={filterDateRange}
                onChange={e => setFilterDateRange(e.target.value as 'ALL' | '24h' | '7d')}
                className="h-9 px-3 rounded-xl border border-[#E4E2DA] bg-[#F7F6EF] text-xs font-semibold text-[#171717]"
              >
                <option value="ALL">Any Submission Date</option>
                <option value="24h">Submitted in Last 24 Hours</option>
                <option value="7d">Submitted in Last 7 Days</option>
              </select>
            </div>
          </div>

          {/* Optimizer Voting Integration Controls */}
          <div className="bg-white border border-[#E4E2DA] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#171717] cursor-pointer">
              <input
                type="checkbox"
                checked={optConfig.useVotingPreferences}
                onChange={e =>
                  setOptConfig(prev => ({ ...prev, useVotingPreferences: e.target.checked }))
                }
                className="rounded border-[#E4E2DA]"
              />
              <span>Feed Approved Closed Polls into Timetable Optimizer</span>
            </label>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 text-[#57564F]">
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
                  className="w-16 h-8 px-2 rounded-lg border border-[#E4E2DA] bg-[#F7F6EF] font-mono-tabular text-[#171717]"
                />
              </label>

              <label className="inline-flex items-center gap-1.5 text-[#57564F]">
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
                  className="w-16 h-8 px-2 rounded-lg border border-[#E4E2DA] bg-[#F7F6EF] font-mono-tabular text-[#171717]"
                />
              </label>

              <button
                type="button"
                disabled={savingOptConfig}
                onClick={handleSaveOptimizerConfig}
                className="btn-primary py-1.5 px-3.5 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <InlineButtonLoader loading={savingOptConfig} loadingText="Saving...">
                  <span>Save Changes</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>

          {/* Questions Moderation Cards */}
          <div className="space-y-5">
            {filteredPolls.map(poll => {
              const st = statusTextStyle(poll.status);
              return (
              <div
                key={poll.id}
                className="bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 shadow-xs space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#E4E2DA]">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`inline-flex items-center gap-1.5 font-bold ${st.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                      {poll.status}
                    </span>
                    <span className="text-[#E4E2DA]">·</span>
                    <span className="font-bold text-[#171717]">{poll.batchCode}</span>
                    {poll.termId && (
                      <>
                        <span className="text-[#E4E2DA]">·</span>
                        <span className="text-[#171717] font-semibold">
                          {store.terms.find(t => t.id === poll.termId)?.code || poll.termId}
                        </span>
                      </>
                    )}
                    <span className="text-[#E4E2DA]">·</span>
                    <span className="font-medium text-[#57564F]">
                      {poll.brGenderRole === 'female' ? 'Female BR' : 'Male BR'}
                    </span>
                    <span className="text-[#E4E2DA]">·</span>
                    <span className="text-[#57564F]">
                      {poll.submittedByName}
                    </span>
                    {poll.pollCategory && (
                      <>
                        <span className="text-[#E4E2DA]">·</span>
                        <span className="px-2 py-0.5 rounded bg-[#F7F6EF] border border-[#E4E2DA] text-[11px] font-semibold text-[#57564F]">
                          {poll.pollCategory.replace(/_/g, ' ')}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#77766F]">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>{new Date(poll.createdAt).toLocaleDateString()}</span>
                    </span>
                    <span className="font-mono-tabular font-bold text-[#171717]">
                      {poll.totalVotes} Votes
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <h2 className="font-serif-editorial text-2xl text-[#171717]">{poll.title}</h2>
                  <p className="text-xs sm:text-sm text-[#57564F] leading-relaxed">
                    {poll.description}
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className={`${poll.batchBreakdown.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-2`}>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                      Answer Options
                    </div>
                    <div className="border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA] overflow-hidden">
                      {poll.options.map(opt => {
                        const pct = opt.percentage ?? 0;
                        return (
                          <div
                            key={opt.id}
                            className="relative overflow-hidden bg-white px-3.5 py-2.5"
                          >
                            <div
                              className="absolute inset-y-0 left-0 bg-[#B8EEEE]/35 pointer-events-none"
                              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                            />
                            <div className="relative z-10 flex items-center justify-between gap-3 text-xs">
                              <span className="font-medium text-[#171717]">{opt.label}</span>
                              <span className="font-mono-tabular font-semibold text-[#171717] shrink-0">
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
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                        Turnout by Batch
                      </div>
                      <div className="border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA] overflow-hidden">
                        {poll.batchBreakdown.map(b => (
                          <div key={b.batchId} className="px-3.5 py-2.5 space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-[#171717]">{b.batchCode}</span>
                              <span className="font-mono-tabular text-[#57564F]">
                                {b.votesCast}/{b.studentCount} ({b.participationRate}%)
                              </span>
                            </div>
                            <div className="w-full h-1 rounded-full bg-[#EDEAE0] overflow-hidden">
                              <div
                                className="h-full bg-[#171717]"
                                style={{ width: `${Math.min(100, b.participationRate)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {poll.status === 'Rejected' && poll.rejectionReason && (
                  <div className="p-3.5 rounded-2xl bg-[#FDE8E8] border border-[#F5B5B5] text-xs text-[#8B1E1E]">
                    <strong>Rejection Feedback Sent to BR:</strong> {poll.rejectionReason}
                  </div>
                )}

                <div className="pt-4 border-t border-[#E4E2DA] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#57564F]">
                    <span>
                      Result Visibility:{' '}
                      <strong className="text-[#171717]">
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
                        <strong className="text-[#171717]">
                          {new Date(poll.endAt).toLocaleDateString()}
                        </strong>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyPollId === poll.id}
                      onClick={() => openPublishPreviewModal(poll)}
                      className="btn-secondary py-2 px-3.5 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Configure</span>
                    </button>

                    {poll.status === 'Pending' && (
                      <button
                        type="button"
                        disabled={busyPollId === poll.id}
                        onClick={() => handleQuickStatusChange(poll.id, 'Approved')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E3F2FD] hover:bg-[#BBDEFB] text-[#0D47A1] text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <InlineButtonLoader loading={busyPollId === poll.id} loadingText="Approving...">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </InlineButtonLoader>
                      </button>
                    )}

                    {(poll.status === 'Pending' || poll.status === 'Approved') && (
                      <button
                        type="button"
                        disabled={busyPollId === poll.id}
                        onClick={() => openPublishPreviewModal(poll)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#B7F77C] hover:bg-[#a6ec68] text-[#171717] text-xs font-bold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Publish</span>
                      </button>
                    )}

                    {poll.status !== 'Rejected' && poll.status !== 'Closed' && (
                      <button
                        type="button"
                        disabled={busyPollId === poll.id}
                        onClick={() => {
                          setRejectingPoll(poll);
                          setRejectionReasonInput(poll.rejectionReason || '');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FDE8E8] hover:bg-[#FAC5C5] text-[#8B1E1E] text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    )}

                    {poll.status === 'Published' && (
                      <button
                        type="button"
                        disabled={busyPollId === poll.id}
                        onClick={() => handleQuickStatusChange(poll.id, 'Closed')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EDEAE0] hover:bg-[#E4E2DA] text-[#171717] text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <InlineButtonLoader loading={busyPollId === poll.id} loadingText="Closing...">
                          <Lock className="w-3.5 h-3.5" />
                          <span>Close Voting</span>
                        </InlineButtonLoader>
                      </button>
                    )}

                    {poll.status === 'Closed' && (
                      <>
                        {poll.optimizerApprovalStatus !== 'approved_for_optimizer' ? (
                          <button
                            type="button"
                            disabled={busyPollId === poll.id}
                            onClick={() =>
                              handleOptimizerApproval(poll.id, 'approved_for_optimizer')
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#B7F77C] hover:bg-[#a6ec68] text-[#171717] text-xs font-bold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            <InlineButtonLoader loading={busyPollId === poll.id} loadingText="Updating...">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Approve for Optimizer</span>
                            </InlineButtonLoader>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyPollId === poll.id}
                            onClick={() =>
                              handleOptimizerApproval(poll.id, 'rejected_from_optimizer')
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EDEAE0] hover:bg-[#E4E2DA] text-[#171717] text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            <InlineButtonLoader loading={busyPollId === poll.id} loadingText="Updating...">
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Optimizer Approved (Exclude)</span>
                            </InlineButtonLoader>
                          </button>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      disabled={busyPollId === poll.id}
                      onClick={() => handleDeletePoll(poll.id)}
                      className="p-2 rounded-xl text-[#77766F] hover:text-[#8B1E1E] hover:bg-[#FDE8E8] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      title="Delete question permanently"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =========================================================
          SUB-VIEW 2: BATCH & BR MANAGEMENT (Section 1A & 1B)
         ========================================================= */}
      {subView === 'br-management' && (
        <div className="space-y-6">
          {issuedCredsCard && (
            <div className="bg-[#171717] text-white rounded-2xl p-5 border border-[#383838] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#B7F77C] text-[#171717] flex items-center justify-center font-bold">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[#B7F77C]">
                      Batch Representative Credentials Ready
                    </div>
                    <div className="text-sm font-semibold text-white">
                      {issuedCredsCard.name}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        `Email: ${issuedCredsCard.email}\nPassword: ${issuedCredsCard.password}`
                      );
                      setCopiedCreds(true);
                      setTimeout(() => setCopiedCreds(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                  >
                    {copiedCreds ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#B7F77C]" />
                        <span>Copied Credentials</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Login Details</span>
                      </>
                    )}
                  </button>

                  {onSwitchUser && (
                    <button
                      type="button"
                      disabled={switchingBrEmail === issuedCredsCard.email}
                      onClick={() =>
                        handleTestLoginAsBr(issuedCredsCard.email, issuedCredsCard.password)
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#B8EEEE] text-[#171717] text-xs font-bold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <InlineButtonLoader
                        loading={switchingBrEmail === issuedCredsCard.email}
                        loadingText="Switching..."
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>Sign In as This BR Now</span>
                      </InlineButtonLoader>
                    </button>
                  )}
                </div>
              </div>

              <div className="border border-white/10 rounded-xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/10 text-xs font-mono-tabular">
                <div className="p-3">
                  <div className="text-[10px] text-white/60">Login Email</div>
                  <div className="text-white font-semibold mt-0.5">{issuedCredsCard.email}</div>
                </div>
                <div className="p-3">
                  <div className="text-[10px] text-white/60">Issued Password</div>
                  <div className="text-[#B7F77C] font-semibold mt-0.5">
                    {issuedCredsCard.password}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[10px] text-white/60">Assigned Batch &amp; Role</div>
                  <div className="text-white font-semibold mt-0.5 capitalize">
                    {issuedCredsCard.batchCode || 'Assigned Batch'} ·{' '}
                    {issuedCredsCard.genderRole || 'Representative'} BR
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-serif-editorial text-2xl text-[#171717]">
                  Batches &amp; Representatives
                </h2>

                <button
                  type="button"
                  onClick={() => setShowCreateBatchModal(true)}
                  className="btn-primary py-2 px-4 text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Batch</span>
                </button>
              </div>

              <div className="bg-white border border-[#E4E2DA] rounded-2xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                        <th className="py-3 px-4">Batch &amp; Department</th>
                        <th className="py-3 px-3">Sem / Size</th>
                        <th className="py-3 px-4">Male Representative</th>
                        <th className="py-3 px-4">Female Representative</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E2DA] text-xs">
                      {batches.map(batch => (
                        <tr key={batch.id} className="hover:bg-[#F7F6EF]/60 transition-colors align-top">
                          <td className="py-3.5 px-4">
                            <div className="font-mono-tabular font-bold text-[#171717]">{batch.code}</div>
                            <div className="text-[11px] text-[#57564F] mt-0.5">{batch.name}</div>
                            <div className="text-[10.5px] text-[#77766F] mt-0.5">
                              Dept: {batch.departmentCode} · Year {batch.year}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 font-mono-tabular text-[11px] text-[#57564F] whitespace-nowrap">
                            <div>Sem {batch.semester}</div>
                            <div className="text-[#77766F]">{batch.studentCount} students</div>
                          </td>
                          <td className="py-3.5 px-4">
                            {batch.maleRepresentative ? (
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#171717]">
                                  {batch.maleRepresentative.name}
                                </div>
                                {batch.maleRepresentative.email && (
                                  <div className="text-[11px] text-[#57564F] font-mono-tabular truncate max-w-[180px]">
                                    {batch.maleRepresentative.email}
                                  </div>
                                )}
                                {onSwitchUser && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleTestLoginAsBr(
                                        batch.maleRepresentative!.email,
                                        null
                                      )
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#171717] underline cursor-pointer pt-0.5"
                                  >
                                    <LogIn className="w-3 h-3" />
                                    <span>Test Login</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <div className="text-[11px] text-[#77766F]">Vacant</div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBrFormBatchId(batch.id);
                                    setBrFormGender('male');
                                    setBrFormEmail(
                                      `br.male.${batch.code.toLowerCase().replace(/[^a-z0-9]/g, '')}@${currentUser?.email?.split('@')[1] || 'university.edu'}`
                                    );
                                  }}
                                  className="text-[11px] font-bold text-[#171717] underline cursor-pointer"
                                >
                                  + Assign Male BR
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {batch.femaleRepresentative ? (
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#171717]">
                                  {batch.femaleRepresentative.name}
                                </div>
                                <div className="text-[11px] text-[#57564F] font-mono-tabular truncate max-w-[180px]">
                                  {batch.femaleRepresentative.email}
                                </div>
                                {onSwitchUser && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleTestLoginAsBr(
                                        batch.femaleRepresentative!.email,
                                        null
                                      )
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#171717] underline cursor-pointer pt-0.5"
                                  >
                                    <LogIn className="w-3 h-3" />
                                    <span>Test Login</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <div className="text-[11px] text-[#77766F]">Vacant</div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBrFormBatchId(batch.id);
                                    setBrFormGender('female');
                                    setBrFormEmail(
                                      `br.female.${batch.code.toLowerCase().replace(/[^a-z0-9]/g, '')}@${currentUser?.email?.split('@')[1] || 'university.edu'}`
                                    );
                                  }}
                                  className="text-[11px] font-bold text-[#171717] underline cursor-pointer"
                                >
                                  + Assign Female BR
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-6">
              <div className="bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
                <div className="border-b border-[#E4E2DA] pb-3">
                  <h3 className="font-serif-editorial text-xl text-[#171717]">
                    Create BR Account &amp; Assign Slot
                  </h3>
                </div>

                <form onSubmit={handleCreateBrAccount} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">
                      Target Batch *
                    </label>
                    <select
                      value={brFormBatchId}
                      onChange={e => setBrFormBatchId(e.target.value)}
                      className="input-field h-10 text-xs"
                    >
                      {batches.map(b => (
                        <option key={b.id} value={b.id}>
                          {b.code} — {b.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">
                      Representative Gender Role *
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setBrFormGender('male')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                          brFormGender === 'male'
                            ? 'border-[#171717] bg-[#B8EEEE]/40 text-[#171717]'
                            : 'border-[#E4E2DA] bg-white text-[#57564F]'
                        }`}
                      >
                        Male Representative
                      </button>
                      <button
                        type="button"
                        onClick={() => setBrFormGender('female')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                          brFormGender === 'female'
                            ? 'border-[#171717] bg-[#F2D8FA]/50 text-[#171717]'
                            : 'border-[#E4E2DA] bg-white text-[#57564F]'
                        }`}
                      >
                        Female Representative
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">
                      Student Representative Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g., Mariam Tariq"
                      value={brFormName}
                      onChange={e => setBrFormName(e.target.value)}
                      className="input-field h-10 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">
                      Issued Institutional Login Email *
                    </label>
                    <input
                      type="email"
                      required
                      placeholder={`br.female.cohort@${currentUser?.email?.split('@')[1] || 'university.edu'}`}
                      value={brFormEmail}
                      onChange={e => setBrFormEmail(e.target.value)}
                      className="input-field h-10 text-xs font-mono-tabular"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">
                      Initial Password *
                    </label>
                    <input
                      type="text"
                      required
                      value={brFormPassword}
                      onChange={e => setBrFormPassword(e.target.value)}
                      className="input-field h-10 text-xs font-mono-tabular"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[#57564F] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={brFormReplaceExisting}
                      onChange={e => setBrFormReplaceExisting(e.target.checked)}
                      className="rounded border-[#E4E2DA]"
                    />
                    <span>
                      Replace existing active {brFormGender} representative for this batch if slot is occupied
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={isCreatingBr}
                    className="w-full btn-primary py-2.5 text-xs font-semibold justify-center disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <InlineButtonLoader loading={isCreatingBr} loadingText="Creating Account...">
                      <KeyRound className="w-4 h-4" />
                      <span>Create Account</span>
                    </InlineButtonLoader>
                  </button>
                </form>
              </div>

              <div className="bg-white border border-[#E4E2DA] rounded-2xl overflow-hidden shadow-xs">
                <div className="p-4 border-b border-[#E4E2DA] flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#171717]">
                    Issued BR Accounts Directory ({brAccounts.length})
                  </h3>
                </div>

                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[10.5px] font-semibold uppercase tracking-wider text-[#77766F]">
                        <th className="py-2.5 px-3.5">Representative</th>
                        <th className="py-2.5 px-3">Batch</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E2DA] text-xs">
                      {brAccounts.map(acc => (
                        <tr key={acc.id} className="hover:bg-[#F7F6EF]/60 transition-colors">
                          <td className="py-2.5 px-3.5">
                            <div className="font-semibold text-[#171717]">{acc.name}</div>
                            <div className="text-[10.5px] font-mono-tabular text-[#57564F] truncate max-w-[160px]">
                              {acc.email}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-[11px] text-[#57564F]">
                            {acc.batchCode || '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                                acc.isActive ? 'text-[#1B5E20]' : 'text-[#8B1E1E]'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  acc.isActive ? 'bg-[#1B5E20]' : 'bg-[#8B1E1E]'
                                }`}
                              />
                              {acc.isActive ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setResettingBr(acc);
                                  setResetPasswordInput('BR-NewPass@2026');
                                }}
                                className="px-2 py-1 rounded bg-[#F7F6EF] border border-[#E4E2DA] text-[10px] font-semibold text-[#171717] hover:bg-[#EDEAE0] cursor-pointer"
                              >
                                Reset Pass
                              </button>
                              {acc.isActive ? (
                                <button
                                  type="button"
                                  disabled={busyBrActionId === acc.id}
                                  onClick={() => handleBrAccountAction(acc.id, 'deactivate')}
                                  className="px-2 py-1 rounded bg-[#FDE8E8] text-[10px] font-semibold text-[#8B1E1E] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                                >
                                  <InlineButtonLoader loading={busyBrActionId === acc.id} loadingText="Updating...">
                                    <span>Deactivate</span>
                                  </InlineButtonLoader>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyBrActionId === acc.id}
                                  onClick={() => handleBrAccountAction(acc.id, 'activate')}
                                  className="px-2 py-1 rounded bg-[#E8F8E0] text-[10px] font-semibold text-[#1B5E20] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                                >
                                  <InlineButtonLoader loading={busyBrActionId === acc.id} loadingText="Updating...">
                                    <span>Activate</span>
                                  </InlineButtonLoader>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
        </>
      )}

      {/* PREVIEW & PUBLISH MODAL */}
      {previewPoll && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setPreviewPoll(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3">
              <h3 className="font-serif-editorial text-2xl text-[#171717]">
                Preview & Publish Question
              </h3>
              <span className="text-xs font-bold text-[#171717]">{previewPoll.batchCode}</span>
            </div>

            <div className="p-4 rounded-2xl bg-[#F7F6EF] border border-[#E4E2DA] space-y-2">
              <div className="text-[11px] font-semibold text-[#77766F]">
                Submitted by {previewPoll.submittedByName} ({previewPoll.brGenderRole} BR)
              </div>
              <div className="text-base font-bold text-[#171717]">{previewPoll.title}</div>
              <p className="text-xs text-[#57564F] leading-relaxed">{previewPoll.description}</p>
              <div className="space-y-1.5 pt-2">
                {previewPoll.options.map((opt, idx) => (
                  <div
                    key={opt.id}
                    className="px-3 py-2 rounded-xl bg-white border border-[#E4E2DA] text-xs font-medium text-[#171717]"
                  >
                    {idx + 1}. {opt.label}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Voting Start Date
                </label>
                <input
                  type="date"
                  value={publishStartAt}
                  onChange={e => setPublishStartAt(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Voting End Date / Deadline
                </label>
                <input
                  type="date"
                  value={publishEndAt}
                  onChange={e => setPublishEndAt(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Result Visibility Condition
                </label>
                <select
                  value={publishVisibility}
                  onChange={e => setPublishVisibility(e.target.value as ResultVisibility)}
                  className="input-field h-10 text-xs"
                >
                  <option value="after_vote">Show results immediately after voting</option>
                  <option value="always">Always show live results to students</option>
                  <option value="after_close">Reveal results only after voting closes</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Eligible Student Voters
                </label>
                <select
                  value={publishScope}
                  onChange={e =>
                    setPublishScope(e.target.value as 'all_batches' | 'submitting_batch')
                  }
                  className="input-field h-10 text-xs"
                >
                  <option value="all_batches">All University Batches</option>
                  <option value="submitting_batch">
                    Only {previewPoll.batchCode} Students
                  </option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E4E2DA]">
              <button
                type="button"
                disabled={busyPollId === previewPoll.id}
                onClick={() => setPreviewPoll(null)}
                className="btn-secondary py-2 px-4 text-xs disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyPollId === previewPoll.id}
                onClick={() =>
                  handleQuickStatusChange(previewPoll.id, 'Published', {
                    startAt: publishStartAt ? new Date(`${publishStartAt}T00:00:00`).toISOString() : null,
                    endAt: publishEndAt ? new Date(`${publishEndAt}T23:59:59`).toISOString() : null,
                    resultVisibility: publishVisibility,
                    targetScope: publishScope
                  })
                }
                className="btn-primary py-2.5 px-5 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <InlineButtonLoader loading={busyPollId === previewPoll.id} loadingText="Publishing...">
                  <Globe className="w-4 h-4" />
                  <span>Publish</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REJECT QUESTION MODAL */}
      {rejectingPoll && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setRejectingPoll(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl space-y-4"
          >
            <h3 className="font-serif-editorial text-2xl text-[#171717]">
              Reject Question & Send Feedback to BR
            </h3>
            <p className="text-xs text-[#57564F]">
              Provide a clear reason why <strong>“{rejectingPoll.title}”</strong> cannot be published.
            </p>
            <textarea
              rows={3}
              required
              placeholder="Explain why this question was rejected or what revisions are required..."
              value={rejectionReasonInput}
              onChange={e => setRejectionReasonInput(e.target.value)}
              className="input-field py-2.5 text-xs"
            />
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busyPollId === rejectingPoll.id}
                onClick={() => setRejectingPoll(null)}
                className="btn-secondary py-2 px-4 text-xs disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyPollId === rejectingPoll.id || !rejectionReasonInput.trim()}
                onClick={() =>
                  handleQuickStatusChange(rejectingPoll.id, 'Rejected', {
                    rejectionReason: rejectionReasonInput
                  })
                }
                className="px-4 py-2 rounded-xl bg-[#8B1E1E] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <InlineButtonLoader loading={busyPollId === rejectingPoll.id} loadingText="Rejecting...">
                  <span>Confirm Rejection</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE BATCH MODAL */}
      {showCreateBatchModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowCreateBatchModal(false)}
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleCreateBatch}
            className="bg-white border border-[#E4E2DA] rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl space-y-4"
          >
            <h3 className="font-serif-editorial text-2xl text-[#171717]">
              Create New University Batch
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Batch Code *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., 2K26-BESE"
                  value={newBatchCode}
                  onChange={e => setNewBatchCode(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Department Code *
                </label>
                <input
                  type="text"
                  required
                  placeholder="BESE"
                  value={newBatchDept}
                  onChange={e => setNewBatchDept(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">
                Full Batch Name *
              </label>
              <input
                type="text"
                required
                placeholder="BE Software Engineering — Batch 2K26"
                value={newBatchName}
                onChange={e => setNewBatchName(e.target.value)}
                className="input-field h-10 text-xs"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Year</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={newBatchYear}
                  onChange={e => setNewBatchYear(Number(e.target.value))}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Semester</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={newBatchSemester}
                  onChange={e => setNewBatchSemester(Number(e.target.value))}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Students</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={newBatchStudents}
                  onChange={e => setNewBatchStudents(Number(e.target.value))}
                  className="input-field h-10 text-xs"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-3">
              <button
                type="button"
                disabled={isCreatingBatch}
                onClick={() => setShowCreateBatchModal(false)}
                className="btn-secondary py-2 px-4 text-xs disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isCreatingBatch}
                className="btn-primary py-2 px-5 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <InlineButtonLoader loading={isCreatingBatch} loadingText="Creating Batch...">
                  <span>Create Batch</span>
                </InlineButtonLoader>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RESET BR PASSWORD MODAL */}
      {resettingBr && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setResettingBr(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <h3 className="font-serif-editorial text-xl text-[#171717]">
              Reset Password for {resettingBr.name}
            </h3>
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">
                New Password
              </label>
              <input
                type="text"
                value={resetPasswordInput}
                onChange={e => setResetPasswordInput(e.target.value)}
                className="input-field h-10 text-xs font-mono-tabular"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyBrActionId === resettingBr.id}
                onClick={() => setResettingBr(null)}
                className="btn-secondary py-2 px-4 text-xs disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyBrActionId === resettingBr.id}
                onClick={() =>
                  handleBrAccountAction(resettingBr.id, 'reset_password', resetPasswordInput)
                }
                className="btn-primary py-2 px-4 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <InlineButtonLoader loading={busyBrActionId === resettingBr.id} loadingText="Saving...">
                  <span>Save New Password</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
