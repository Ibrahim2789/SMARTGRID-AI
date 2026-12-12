import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  FileText,
  Lock,
  Plus,
  Send,
  Trash2,
  Users,
  Vote,
  MoreHorizontal
} from 'lucide-react';
import { useInstitutionalData } from '../data/store';
import {
  AuthenticatedVotingUser,
  BackendNotificationDTO,
  BackendReschedulingProposalDTO,
  BatchDTO,
  CANONICAL_POLL_CATEGORIES,
  DisruptionRecordDTO,
  PollCategory,
  PollDTO,
  ReschedulingProposalDetailDTO,
  StructuredPollCategoryDTO,
  closeBrPoll,
  editResubmitBrPoll,
  fetchNotificationsBackend,
  fetchReschedulingDisruptionsBackend,
  fetchReschedulingProposalDetailBackend,
  fetchReschedulingProposalsBackend,
  fetchVotingOverview,
  markNotificationReadBackend,
  reportDisruptionAndRescheduleBackend,
  submitBrQuestion
} from '../services/votingApi';
import { DayOfWeek, computeAcademicScheduleConfig } from '../types/institutional';
import {
  isElectiveSection,
  isElectiveSectionEnrolledForUser,
  resolveBrBatchCohorts,
  resolveUserCohort
} from '../utils/userTimetableScope';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton, TableSkeleton } from './loading';
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  EmptyState,
  FilterBar,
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
  Textarea
} from './ui';
import { PersonalSchedulePanel } from './role-workspaces/PersonalSchedulePanel';
import { RoleNotificationsCard } from './role-workspaces/RoleNotificationsCard';
import {
  extractScopedScheduleUpdates,
  formatChangeTypeBadge,
  getTodayDayOfWeek,
  normalizeRoleSections
} from './role-workspaces/roleScheduleHelpers';

export type BrWorkspaceTab = 'dashboard' | 'submit' | 'submissions' | 'results' | 'coordination';

interface BrDashboardPageProps {
  currentUser: AuthenticatedVotingUser;
  initialSubView?: BrWorkspaceTab;
  onUserSynced?: (user: AuthenticatedVotingUser) => void;
}

const POLL_CATEGORY_LABELS: Record<string, string> = {
  preferred_lecture_timing: 'Lecture Timing Preference',
  lecture_timing: 'Lecture Timing Preference',
  preferred_free_day: 'Preferred Free Day',
  lab_timing_preferences: 'Lab Timing Preference',
  lab_timing: 'Lab Timing Preference',
  daily_compactness: 'Daily Compactness',
  workload_distribution: 'Workload Distribution',
  break_schedule_preference: 'Break Preference',
  break_preferences: 'Break Preference',
  compactness: 'Daily Compactness',
  alternative_scheduling: 'Alternative Scheduling',
  general_suggestion: 'General Feedback (Advisory Only)'
};

export const BrDashboardPage: React.FC<BrDashboardPageProps> = ({
  currentUser,
  initialSubView = 'dashboard',
  onUserSynced
}) => {
  const store = useInstitutionalData();
  const computedTiming = useMemo(
    () => computeAcademicScheduleConfig(store.timeStructure),
    [store.timeStructure]
  );
  const workingDays = useMemo<DayOfWeek[]>(
    () =>
      computedTiming.workingDays.length > 0
        ? computedTiming.workingDays
        : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    [computedTiming.workingDays]
  );
  const activeTerm = store.terms.find(t => t.status === 'active') || store.terms[0];
  const latestScenario = store.scenarios[0];

  const [subView, setSubView] = useState<BrWorkspaceTab>(initialSubView);
  const [polls, setPolls] = useState<PollDTO[]>([]);
  const [batches, setBatches] = useState<BatchDTO[]>([]);
  const [pollCategories, setPollCategories] = useState<StructuredPollCategoryDTO[]>(
    CANONICAL_POLL_CATEGORIES
  );
  const [syncedUser, setSyncedUser] = useState<AuthenticatedVotingUser>(currentUser);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Batch Notifications & Rescheduling Updates
  const [notifications, setNotifications] = useState<BackendNotificationDTO[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [markingNotifId, setMarkingNotifId] = useState<string | null>(null);
  const [disruptions, setDisruptions] = useState<DisruptionRecordDTO[]>([]);
  const [proposals, setProposals] = useState<BackendReschedulingProposalDTO[]>([]);
  const [proposalDetails, setProposalDetails] = useState<Record<string, ReschedulingProposalDetailDTO>>({});

  // Batch Section Selector for Coordination Schedule Preview
  const brBatchCohorts = useMemo(
    () => resolveBrBatchCohorts(syncedUser, store.studentGroups),
    [syncedUser, store.studentGroups]
  );
  const [selectedCohortId, setSelectedCohortId] = useState<string>(
    brBatchCohorts[0]?.id || ''
  );

  useEffect(() => {
    if (brBatchCohorts.length > 0 && !brBatchCohorts.some(c => c.id === selectedCohortId)) {
      setSelectedCohortId(brBatchCohorts[0].id);
    }
  }, [brBatchCohorts, selectedCohortId]);

  // New / Edit Question Form State
  const [editingPollId, setEditingPollId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [selectedStructuredKeys, setSelectedStructuredKeys] = useState<string[]>(() =>
    CANONICAL_POLL_CATEGORIES[0].options.slice(0, 3).map(o => o.key)
  );
  const [startAtDate, setStartAtDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [endAtDate, setEndAtDate] = useState<string>(() => {
    const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    return d.toISOString().split('T')[0];
  });
  const [selectedTermId, setSelectedTermId] = useState<string>(activeTerm?.id || '');
  const [pollCategory, setPollCategory] = useState<PollCategory>('preferred_lecture_timing');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [closingPollId, setClosingPollId] = useState<string | null>(null);
  const [submitBanner, setSubmitBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Batch Disruption Modal
  const [showDisruptionModal, setShowDisruptionModal] = useState(false);
  const [disruptionDays, setDisruptionDays] = useState<DayOfWeek[]>([
    getTodayDayOfWeek() === 'Sat' || getTodayDayOfWeek() === 'Sun'
      ? 'Mon'
      : getTodayDayOfWeek()
  ]);
  const [disruptionDesc, setDisruptionDesc] = useState('');
  const [submittingDisruption, setSubmittingDisruption] = useState(false);

  useEffect(() => {
    if (!selectedTermId && activeTerm?.id) {
      setSelectedTermId(activeTerm.id);
    }
  }, [activeTerm?.id, selectedTermId]);

  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  const hasLoadedOnceRef = React.useRef(false);
  const currentUserRef = React.useRef(currentUser);
  currentUserRef.current = currentUser;
  const onUserSyncedRef = React.useRef(onUserSynced);
  onUserSyncedRef.current = onUserSynced;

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

  const loadBrData = useCallback(async () => {
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await fetchVotingOverview(currentUserRef.current);
      hasLoadedOnceRef.current = true;
      setPolls(data.polls);
      setBatches(data.batches);
      if (Array.isArray(data.pollCategories) && data.pollCategories.length > 0) {
        setPollCategories(data.pollCategories);
      }
      if (data.user) {
        setSyncedUser(data.user);
        onUserSyncedRef.current?.(data.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load BR workspace.');
    } finally {
      setLoading(false);
    }
    void loadUpdates();
  }, [currentUser.id, currentUser.email, loadUpdates]);

  useEffect(() => {
    loadBrData();
  }, [loadBrData]);

  const assignedBatch =
    batches.find(
      b =>
        (syncedUser.academicBatchId &&
          (b.id === syncedUser.academicBatchId ||
            b.academicBatchId === syncedUser.academicBatchId)) ||
        (syncedUser.batchId &&
          (b.id === syncedUser.batchId || b.sectionIds?.includes(syncedUser.batchId)))
    ) || null;
  const ownCohortObj = useMemo(
    () => resolveUserCohort(syncedUser, brBatchCohorts) || brBatchCohorts[0] || null,
    [syncedUser, brBatchCohorts]
  );
  const activeCohortObj =
    brBatchCohorts.find(c => c.id === selectedCohortId) || brBatchCohorts[0] || null;
  const isViewingOwnCohort = Boolean(
    activeCohortObj && ownCohortObj && activeCohortObj.id === ownCohortObj.id
  );

  const myPersonalElectiveGroups = useMemo(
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

  const activeCohortSections = useMemo(
    () =>
      store.sections.filter(s => {
        if (
          activeCohortObj &&
          (s.studentGroupId === activeCohortObj.id || Boolean(s.sharedGroupIds?.includes(activeCohortObj.id)))
        ) {
          return true;
        }
        return (
          isViewingOwnCohort &&
          isElectiveSection(s) &&
          isElectiveSectionEnrolledForUser(s, syncedUser.id, store.electiveGroups)
        );
      }),
    [activeCohortObj, isViewingOwnCohort, store.sections, store.electiveGroups, syncedUser.id]
  );

  const allBrSections = useMemo(() => {
    const ids = new Set(brBatchCohorts.map(c => c.id));
    return store.sections.filter(s => {
      if (ids.has(s.studentGroupId) || Boolean(s.sharedGroupIds?.some(id => ids.has(id)))) {
        return true;
      }
      return (
        isElectiveSection(s) &&
        isElectiveSectionEnrolledForUser(s, syncedUser.id, store.electiveGroups)
      );
    });
  }, [brBatchCohorts, store.sections, store.electiveGroups, syncedUser.id]);

  const scopedCourseCodes = useMemo(() => {
    const codes = new Set<string>();
    allBrSections.forEach(s => {
      const c = store.courses.find(course => course.id === s.courseId);
      if (c?.code) codes.add(c.code.toUpperCase());
    });
    return codes;
  }, [allBrSections, store.courses]);

  const scopedBatchCodes = useMemo(() => {
    const codes = new Set<string>();
    if (syncedUser.batchCode) codes.add(syncedUser.batchCode.toUpperCase());
    brBatchCohorts.forEach(c => codes.add(c.code.toUpperCase()));
    return codes;
  }, [syncedUser.batchCode, brBatchCohorts]);

  const { changeBySectionId, updates: scheduleUpdates, relevantDisruptions } = useMemo(
    () =>
      extractScopedScheduleUpdates({
        proposals,
        proposalDetails,
        disruptions,
        scopedSections: allBrSections,
        scopedCourseCodes,
        scopedBatchCodes
      }),
    [proposals, proposalDetails, disruptions, allBrSections, scopedCourseCodes, scopedBatchCodes]
  );

  const normalizedCohortSessions = useMemo(
    () =>
      normalizeRoleSections({
        sections: activeCohortSections,
        store,
        computedTiming,
        changeBySectionId
      }),
    [activeCohortSections, store, computedTiming, changeBySectionId]
  );

  const myBatchSubmissions = useMemo(() => {
    const myAbId = syncedUser.academicBatchId || assignedBatch?.id || '';
    const mySecIds = new Set<string>(
      [syncedUser.batchId || '', ...(assignedBatch?.sectionIds || [])].filter(Boolean)
    );
    return polls.filter(
      p =>
        p.submittedByUserId === syncedUser.id ||
        (myAbId && p.academicBatchId === myAbId) ||
        mySecIds.has(p.batchId)
    );
  }, [polls, syncedUser.id, syncedUser.academicBatchId, syncedUser.batchId, assignedBatch]);

  const permittedResultsPolls = useMemo(
    () =>
      myBatchSubmissions.filter(
        p => (p.status === 'Published' || p.status === 'Closed') && p.canViewResults
      ),
    [myBatchSubmissions]
  );

  // Aggregated authorized student preference summary derived strictly from revealed batch poll results
  const authorizedPreferenceConsensus = useMemo(() => {
    return permittedResultsPolls
      .filter(p => p.options.some(o => o.votes !== null))
      .map(poll => {
        const sorted = [...poll.options].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
        const leader = sorted[0];
        return {
          pollId: poll.id,
          categoryLabel: POLL_CATEGORY_LABELS[poll.pollCategory || ''] || 'Batch Preference',
          title: poll.title,
          leadingOption: leader?.label || 'No votes cast',
          leadingPct: leader?.percentage ?? 0,
          totalVotes: poll.totalVotes
        };
      });
  }, [permittedResultsPolls]);

  const filteredSubmissions = useMemo(
    () =>
      myBatchSubmissions.filter(p => {
        if (statusFilter === 'ALL') return true;
        return p.status === statusFilter;
      }),
    [myBatchSubmissions, statusFilter]
  );

  const pendingCount = myBatchSubmissions.filter(p => p.status === 'Pending').length;
  const needsCorrectionCount = myBatchSubmissions.filter(
    p => p.status === 'Needs Correction'
  ).length;
  const liveOrApprovedCount = myBatchSubmissions.filter(
    p => p.status === 'Published' || p.status === 'Approved'
  ).length;
  const totalBatchVotesCast = myBatchSubmissions.reduce((acc, p) => acc + (p.totalVotes || 0), 0);
  const unreadNotifsCount = notifications.filter(n => !n.is_read).length;

  const activeCategoryDef = useMemo(
    () =>
      pollCategories.find(c => c.key === pollCategory) ||
      CANONICAL_POLL_CATEGORIES.find(c => c.key === pollCategory) ||
      CANONICAL_POLL_CATEGORIES[0],
    [pollCategories, pollCategory]
  );

  const handleOpenBatchMatrix = () => {
    window.location.hash = 'timetables';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCategoryChange = (nextCat: PollCategory) => {
    setPollCategory(nextCat);
    const def =
      pollCategories.find(c => c.key === nextCat) ||
      CANONICAL_POLL_CATEGORIES.find(c => c.key === nextCat);
    if (def && !def.allowCustomOptions) {
      setSelectedStructuredKeys(def.options.slice(0, 3).map(o => o.key));
    } else {
      setOptions(['', '']);
    }
  };

  const handleToggleStructuredKey = (optKey: string) => {
    setSelectedStructuredKeys(prev =>
      prev.includes(optKey)
        ? prev.filter(k => k !== optKey)
        : prev.length < 6
        ? [...prev, optKey]
        : prev
    );
  };

  const handleAddOption = () => {
    if (options.length >= 6) return;
    setOptions(prev => [...prev, '']);
  };

  const handleRemoveOption = (idx: number) => {
    if (options.length <= 2) return;
    setOptions(prev => prev.filter((_, i) => i !== idx));
  };

  const handleOptionChange = (idx: number, val: string) => {
    setOptions(prev => prev.map((opt, i) => (i === idx ? val : opt)));
  };

  const handleStartEditPoll = (poll: PollDTO) => {
    setEditingPollId(poll.id);
    setTitle(poll.title);
    setDescription(poll.description);
    const cat = (poll.pollCategory || 'general_suggestion') as PollCategory;
    setPollCategory(cat);
    const catDef =
      pollCategories.find(c => c.key === cat) ||
      CANONICAL_POLL_CATEGORIES.find(c => c.key === cat);
    if (catDef && !catDef.allowCustomOptions) {
      const matchedKeys = poll.options
        .map(
          o =>
            o.optionKey ||
            catDef.options.find(co => co.label.toLowerCase() === o.label.trim().toLowerCase())?.key
        )
        .filter((k): k is string => Boolean(k));
      setSelectedStructuredKeys(
        matchedKeys.length >= 2 ? matchedKeys : catDef.options.slice(0, 3).map(o => o.key)
      );
    } else {
      setOptions(poll.options.length >= 2 ? poll.options.map(o => o.label) : ['', '']);
    }
    setStartAtDate(poll.startAt ? poll.startAt.split('T')[0] : new Date().toISOString().split('T')[0]);
    setEndAtDate(
      poll.endAt
        ? poll.endAt.split('T')[0]
        : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    );
    if (poll.termId) setSelectedTermId(poll.termId);
    setSubmitBanner(null);
    setSubView('submit');
  };

  const handleCancelEdit = () => {
    setEditingPollId(null);
    setTitle('');
    setDescription('');
    setPollCategory('preferred_lecture_timing');
    setSelectedStructuredKeys(CANONICAL_POLL_CATEGORIES[0].options.slice(0, 3).map(o => o.key));
    setOptions(['', '']);
    setSubmitBanner(null);
  };

  const handleSubmitQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setSubmitBanner(null);

    let payloadOptions: Array<string | { optionKey?: string; label: string }> = [];
    if (!activeCategoryDef.allowCustomOptions) {
      const selectedDefs = activeCategoryDef.options.filter(o =>
        selectedStructuredKeys.includes(o.key)
      );
      if (selectedDefs.length < 2) {
        const msg = 'Please select at least two structured answer options for this category.';
        setSubmitBanner({ type: 'error', text: msg });
        showAppPopup({ title: 'Incomplete Poll', message: msg, variant: 'error' });
        return;
      }
      payloadOptions = selectedDefs.map(o => ({ optionKey: o.key, label: o.label }));
    } else {
      const trimmedOptions = options.map(o => o.trim()).filter(Boolean);
      if (trimmedOptions.length < 2) {
        const msg = 'Please provide at least two non-empty answer options.';
        setSubmitBanner({ type: 'error', text: msg });
        showAppPopup({ title: 'Incomplete Poll', message: msg, variant: 'error' });
        return;
      }
      if (new Set(trimmedOptions.map(o => o.toLowerCase())).size !== trimmedOptions.length) {
        const msg = 'Answer options must be distinct from one another.';
        setSubmitBanner({ type: 'error', text: msg });
        showAppPopup({ title: 'Duplicate Options', message: msg, variant: 'error' });
        return;
      }
      payloadOptions = trimmedOptions;
    }

    if (startAtDate && endAtDate && startAtDate > endAtDate) {
      const msg = 'Start date must be on or before the closing deadline.';
      setSubmitBanner({ type: 'error', text: msg });
      showAppPopup({ title: 'Invalid Schedule Window', message: msg, variant: 'error' });
      return;
    }

    setIsSubmitting(true);
    try {
      const startIso = startAtDate ? new Date(`${startAtDate}T00:00:00`).toISOString() : null;
      const endIso = endAtDate ? new Date(`${endAtDate}T23:59:59`).toISOString() : null;
      if (editingPollId) {
        const result = await editResubmitBrPoll(syncedUser, editingPollId, {
          title,
          description,
          options: payloadOptions,
          startAt: startIso,
          endAt: endIso,
          expiresAt: endIso,
          termId: selectedTermId || null,
          pollCategory
        });
        setPolls(prev => prev.map(p => (p.id === editingPollId ? result.poll : p)));
        setEditingPollId(null);
        setTitle('');
        setDescription('');
        setSubmitBanner({ type: 'success', text: result.message });
        showAppPopup({ title: 'Poll Resubmitted', message: result.message, variant: 'success' });
      } else {
        const result = await submitBrQuestion(syncedUser, {
          title,
          description,
          options: payloadOptions,
          startAt: startIso,
          endAt: endIso,
          expiresAt: endIso,
          termId: selectedTermId || null,
          targetScope: 'submitting_batch',
          pollCategory
        });
        setPolls(prev => [result.poll, ...prev]);
        setTitle('');
        setDescription('');
        setSubmitBanner({ type: 'success', text: result.message });
        showAppPopup({ title: 'Question Submitted', message: result.message, variant: 'success' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to submit question.';
      setSubmitBanner({ type: 'error', text: msg });
      showAppPopup({ title: 'Submission Failed', message: msg, variant: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClosePoll = async (pollId: string) => {
    if (closingPollId) return;
    setClosingPollId(pollId);
    try {
      const res = await closeBrPoll(syncedUser, pollId);
      setPolls(prev => prev.map(p => (p.id === pollId ? res.poll : p)));
      showAppPopup({ title: 'Poll Closed', message: res.message, variant: 'success' });
    } catch (err) {
      showAppPopup({
        title: 'Close Failed',
        message: err instanceof Error ? err.message : 'Unable to close this poll.',
        variant: 'error'
      });
    } finally {
      setClosingPollId(null);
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

  const handleSubmitDisruption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingDisruption || !syncedUser?.token) return;
    if (!disruptionDesc.trim()) {
      showAppPopup({
        title: 'Details Required',
        message: 'Describe the batch scheduling issue or lab clash for Registrar review.',
        variant: 'error'
      });
      return;
    }

    setSubmittingDisruption(true);
    try {
      await reportDisruptionAndRescheduleBackend(syncedUser, {
        institutionId: syncedUser.institutionId,
        disruptionType: 'cohort_adjustment',
        affectedResourceId: activeCohortObj?.id || syncedUser.batchId || syncedUser.batchCode || '',
        affectedDays: disruptionDays,
        affectedStartTimes: [],
        description: disruptionDesc.trim(),
        title: `${syncedUser.batchCode || 'Batch'} Scheduling Adjustment Request`,
        autoGenerateProposal: false
      });
      setShowDisruptionModal(false);
      setDisruptionDesc('');
      await loadUpdates();
      showAppPopup({
        title: 'Coordination Request Sent',
        message: 'Your batch scheduling disruption has been logged for Timetable Manager review.',
        variant: 'success'
      });
    } catch (err) {
      showAppPopup({
        title: 'Submission Failed',
        message: err instanceof Error ? err.message : 'Unable to submit batch disruption notice.',
        variant: 'error'
      });
    } finally {
      setSubmittingDisruption(false);
    }
  };

  const statusBadgeTone = (
    status: PollDTO['status']
  ): 'warning' | 'cyan' | 'success' | 'error' | 'neutral' => {
    switch (status) {
      case 'Pending':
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
    <div className="space-y-6 pb-14">
      <PageHeader
        title="Batch Representative Workspace"
        subtitle={syncedUser.batchCode ? `Cohort ${syncedUser.batchCode}` : undefined}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSubView('submit')}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
            >
              New Poll
            </Button>
            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={handleOpenBatchMatrix}
              leftIcon={<Calendar className="w-3.5 h-3.5" />}
            >
              Batch Timetable
            </Button>
            <DropdownMenu
              align="right"
              trigger={
                <IconButton
                  variant="outline"
                  size="sm"
                  aria-label="More BR actions"
                  icon={<MoreHorizontal className="w-4 h-4" />}
                />
              }
              items={[
                {
                  id: 'report-issue',
                  label: 'Report Batch Issue',
                  icon: <AlertTriangle className="w-3.5 h-3.5 text-[#ff4a22]" />,
                  onSelect: () => setShowDisruptionModal(true)
                }
              ]}
            />
          </>
        }
      />

      {/* Batch Identity & Co-Representative Hero Strip */}
      <SummaryCard
        tone="navy"
        kicker={`Batch-Scoped Governance · ${activeTerm?.name || 'Current Term'}`}
        title={
          assignedBatch
            ? `${assignedBatch.code} — ${assignedBatch.name}`
            : `${syncedUser.batchCode || 'Assigned Batch'} Coordination Hub`
        }
        description="Your permissions span all sections of your assigned parent batch. Submit structured poll questions for Registrar approval and monitor batch class timings."
        action={
          <Badge tone="cyan" dot>
            {assignedBatch?.sections && assignedBatch.sections.length > 0
              ? `Sections: ${assignedBatch.sections.map(s => s.section || s.code).join(', ')}`
              : brBatchCohorts.length > 0
              ? `${brBatchCohorts.length} Section${brBatchCohorts.length === 1 ? '' : 's'} Covered`
              : 'Batch Scoped'}
          </Badge>
        }
      >
        {assignedBatch && (
          <div className="pt-4 border-t border-white/12 flex flex-wrap items-center gap-4 text-[12px] text-[#f9f0e5]/82">
            <span className="inline-flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#c9fcff]" />
              <span>
                Enrolled Batch Size:{' '}
                <strong className="font-mono-tabular text-[#c9fcff]">
                  {assignedBatch.studentCount} Students
                </strong>
              </span>
            </span>
            <span className="text-white/30">·</span>
            <span>
              Regular BR:{' '}
              <strong className="text-[#f9f0e5]">
                {assignedBatch.maleRepresentative?.name.replace(/\s*\(.*\)$/, '') || 'Unassigned'}
              </strong>
            </span>
            <span className="text-white/30">·</span>
            <span>
              Female BR:{' '}
              <strong className="text-[#f9f0e5]">
                {assignedBatch.femaleRepresentative?.name.replace(/\s*\(.*\)$/, '') || 'Unassigned'}
              </strong>
            </span>
          </div>
        )}
      </SummaryCard>

      {/* 4 Coordination Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Live & Approved Polls"
          value={liveOrApprovedCount}
          sublabel={`${myBatchSubmissions.length} total submitted`}
          accentTone="orange"
          icon={<Vote className="w-5 h-5" />}
        />
        <MetricCard
          label="Batch Votes Cast"
          value={totalBatchVotesCast}
          sublabel="Across batch polls"
          accentTone="navy"
          icon={<BarChart3 className="w-5 h-5" />}
        />
        <MetricCard
          label="Pending Review"
          value={pendingCount}
          sublabel="Awaiting Registrar approval"
          accentTone="violet"
          icon={<Clock className="w-5 h-5" />}
        />
        <MetricCard
          label="Schedule & Alerts"
          value={unreadNotifsCount + scheduleUpdates.length}
          sublabel={`${unreadNotifsCount} unread · ${scheduleUpdates.length} timetable note${scheduleUpdates.length === 1 ? '' : 's'}`}
          accentTone="cyan"
          icon={<Calendar className="w-5 h-5" />}
        />
      </div>

      {/* Primary Workspace Tabs */}
      <SegmentedTabs<BrWorkspaceTab>
        value={subView}
        onChange={setSubView}
        layoutId="br-workspace-tabs"
        items={[
          { id: 'dashboard', label: 'Batch Overview' },
          { id: 'submit', label: 'Create Poll' },
          { id: 'submissions', label: 'Submissions', badge: myBatchSubmissions.length },
          { id: 'results', label: 'Voting Results', badge: permittedResultsPolls.length },
          {
            id: 'coordination',
            label: 'Timetable Coordination',
            badge: scheduleUpdates.length || undefined
          }
        ]}
      />

      {error && (
        <StatusCard status="error" title="Workspace Sync Warning" description={error} />
      )}

      {/* TAB 1: BATCH OVERVIEW */}
      {subView === 'dashboard' &&
        (loading && polls.length === 0 && batches.length === 0 ? (
          <DashboardSkeleton showHero={false} metricCount={3} cardCount={2} />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-6">
              {brBatchCohorts.length > 1 && (
                <div className="rounded-2xl border border-[#062b42]/12 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[12.5px] font-semibold text-[#062b42]">
                    Active Section Preview
                  </span>
                  <div className="w-full sm:w-64 min-w-0 sm:shrink-0">
                    <Select
                      size="sm"
                      aria-label="Select section in batch"
                      value={activeCohortObj?.id || ''}
                      onChange={e => setSelectedCohortId(e.target.value)}
                    >
                      {brBatchCohorts.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.code} — {c.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              )}

              <PersonalSchedulePanel
                title={`Assigned Batch Schedule${activeCohortObj ? ` · ${activeCohortObj.code}` : ''}`}
                subtitle="Today's classes, continuous lab durations, and approved schedule changes."
                items={normalizedCohortSessions}
                workingDays={workingDays}
                roleKind="br"
                isDraftTimetable={latestScenario?.status === 'draft'}
                onOpenFullMatrix={handleOpenBatchMatrix}
                fullMatrixLabel="Open Batch Matrix"
              />

              {myPersonalElectiveGroups.length > 0 && (
                <Card
                  title="My Personal Enrolled Electives"
                  subtitle="Read-only view of elective groups you are personally enrolled in."
                  action={<Badge tone="violet">{myPersonalElectiveGroups.length} enrolled</Badge>}
                >
                  <div className="space-y-2.5">
                    {myPersonalElectiveGroups.map(eg => (
                      <div
                        key={eg.id}
                        className="rounded-2xl border border-[#5300ff]/22 bg-[#dddcff]/22 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-tabular text-[12px] font-bold text-[#062b42]">
                              {eg.courseCode}
                            </span>
                            <Badge tone="violet">{eg.name}</Badge>
                          </div>
                          <div className="text-[13.5px] font-semibold text-[#062b42] truncate">
                            {eg.courseTitle}
                          </div>
                        </div>
                        <div className="text-[12px] text-[#062b42]/75 sm:text-right shrink-0">
                          <div className="font-semibold text-[#062b42]">
                            {eg.instructorName || 'Instructor TBA'}
                          </div>
                          {eg.requiresLab && (eg.labEngineerName || eg.assignedLabName) && (
                            <div className="text-[11px] font-mono-tabular">
                              {[eg.labEngineerName, eg.assignedLabName].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>

            <div className="lg:col-span-5 space-y-6">
              {/* Authorized Student Preference Consensus */}
              <Card
                title="Authorized Preference Summary"
                subtitle="Aggregated strictly from revealed batch poll results approved for visibility."
                action={
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => setSubView('results')}
                  >
                    All Results
                  </Button>
                }
              >
                {authorizedPreferenceConsensus.length === 0 ? (
                  <EmptyState
                    icon={<BarChart3 className="w-5 h-5" />}
                    title="No Revealed Preference Polls Yet"
                    description="Once Registrar-approved polls unlock results for your batch, preference consensus will appear here."
                    action={
                      <Button variant="primary" size="xs" onClick={() => setSubView('submit')}>
                        Create Batch Poll
                      </Button>
                    }
                  />
                ) : (
                  <div className="space-y-2.5">
                    {authorizedPreferenceConsensus.slice(0, 4).map(item => (
                      <div
                        key={item.pollId}
                        className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] p-3.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone="violet">{item.categoryLabel}</Badge>
                          <span className="font-mono-tabular text-[11px] text-[#062b42]/65">
                            {item.totalVotes} votes
                          </span>
                        </div>
                        <div className="text-[12.5px] font-semibold text-[#062b42] line-clamp-1">
                          {item.title}
                        </div>
                        <div className="text-[12px] text-[#062b42]/78 flex items-center justify-between gap-2">
                          <span className="truncate font-medium">Top: {item.leadingOption}</span>
                          <span className="font-mono-tabular font-bold text-[#ff4a22] shrink-0">
                            {item.leadingPct}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Recent Poll Submissions Snapshot */}
              <Card
                title="Recent Poll Submissions"
                subtitle="Registrar review status across your batch questions."
                action={
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => setSubView('submissions')}
                  >
                    Manage ({myBatchSubmissions.length})
                  </Button>
                }
              >
                {myBatchSubmissions.length === 0 ? (
                  <EmptyState
                    icon={<FileText className="w-5 h-5" />}
                    title="No Polls Submitted Yet"
                    description="Create your first question to gather structured scheduling preferences from students."
                    action={
                      <Button variant="primary" size="xs" onClick={() => setSubView('submit')}>
                        Submit Question
                      </Button>
                    }
                  />
                ) : (
                  <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl overflow-hidden bg-[#fcf7f1]">
                    {myBatchSubmissions.slice(0, 4).map(item => (
                      <div key={item.id} className="p-3.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone={statusBadgeTone(item.status)} dot>
                            {item.status}
                          </Badge>
                          <span className="text-[11px] font-mono-tabular text-[#062b42]/62">
                            {item.totalVotes} votes
                          </span>
                        </div>
                        <div className="text-[13px] font-semibold text-[#062b42] line-clamp-1">
                          {item.title}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Batch Notifications Preview */}
              <RoleNotificationsCard
                title="Batch Notices"
                subtitle="Latest timetable publications and alerts."
                notifications={notifications.slice(0, 3)}
                loading={loadingUpdates}
                markingId={markingNotifId}
                onMarkRead={handleMarkNotificationRead}
                onRefresh={loadUpdates}
              />
            </div>
          </div>
        ))}

      {/* TAB 2: CREATE POLL FORM */}
      {subView === 'submit' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7">
            <Card
              title={editingPollId ? 'Edit & Resubmit Batch Question' : 'Submit a Batch Question'}
              subtitle="Structured questions cover all sections in your assigned batch and enter Registrar review before voting opens."
              action={
                editingPollId ? (
                  <Button variant="secondary" size="xs" onClick={handleCancelEdit}>
                    Cancel Edit
                  </Button>
                ) : undefined
              }
            >
              <div className="space-y-4">
                {submitBanner && (
                  <StatusCard
                    status={submitBanner.type === 'success' ? 'success' : 'error'}
                    title={
                      submitBanner.type === 'success'
                        ? 'Poll Submitted Successfully'
                        : 'Check Poll Fields'
                    }
                    description={submitBanner.text}
                  />
                )}

                <form onSubmit={handleSubmitQuestion} className="space-y-4">
                  <FormField label="Timetable Optimization Category" htmlFor="br-poll-category" required>
                    <div className="space-y-2">
                      <Select
                        id="br-poll-category"
                        value={pollCategory}
                        onChange={e => handleCategoryChange(e.target.value as PollCategory)}
                      >
                        {(pollCategories.length > 0 ? pollCategories : CANONICAL_POLL_CATEGORIES).map(cat => (
                          <option key={cat.key} value={cat.key}>
                            {cat.label} {cat.optimizerEligible ? '(Optimizer-Eligible)' : '(Advisory Only)'}
                          </option>
                        ))}
                      </Select>
                      <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#062b42]/70">
                        <Badge tone={activeCategoryDef.optimizerEligible ? 'cyan' : 'neutral'}>
                          {activeCategoryDef.optimizerEligible
                            ? 'Structured · Optimizer-Eligible'
                            : 'Advisory Only · Excluded from Optimizer'}
                        </Badge>
                        <span>{activeCategoryDef.description}</span>
                      </div>
                    </div>
                  </FormField>

                  <FormField label="Question Title" htmlFor="br-poll-title" required>
                    <Input
                      id="br-poll-title"
                      type="text"
                      required
                      placeholder={`e.g., ${activeCategoryDef.label} for ${assignedBatch?.code || syncedUser.batchCode || 'Our Batch'}`}
                      value={title}
                      onChange={e => setTitle(e.target.value)}
                    />
                  </FormField>

                  <FormField
                    label="Detailed Description & Academic Context"
                    htmlFor="br-poll-desc"
                    required
                  >
                    <Textarea
                      id="br-poll-desc"
                      rows={3}
                      required
                      placeholder="Explain why this question is raised and how it guides your batch timetable..."
                      value={description}
                      onChange={e => setDescription(e.target.value)}
                    />
                  </FormField>

                  {!activeCategoryDef.allowCustomOptions ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[12px] font-semibold text-[#062b42]">
                          Structured Answer Options (Select 2–{activeCategoryDef.options.length} Canonical Choices) *
                        </label>
                        <span className="text-[11px] font-mono-tabular text-[#062b42]/65">
                          {selectedStructuredKeys.length} selected
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2">
                        {activeCategoryDef.options.map(opt => {
                          const checked = selectedStructuredKeys.includes(opt.key);
                          return (
                            <label
                              key={opt.key}
                              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl border text-[12.5px] font-medium cursor-pointer transition-colors ${
                                checked
                                  ? 'border-[#062b42] bg-[#c9fcff]/45 text-[#062b42]'
                                  : 'border-[#062b42]/14 bg-[#fcf7f1] text-[#062b42]/75 hover:border-[#062b42]/30'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleStructuredKey(opt.key)}
                                className="rounded border-[#062b42]/30"
                              />
                              <span className="flex-1">{opt.label}</span>
                              <span className="text-[10.5px] font-mono-tabular text-[#062b42]/55">
                                {opt.key}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[12px] font-semibold text-[#062b42]">
                          General Feedback Options (2–6 Distinct Choices) *
                        </label>
                        {options.length < 6 && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            onClick={handleAddOption}
                            leftIcon={<Plus className="w-3.5 h-3.5" />}
                          >
                            Add Option
                          </Button>
                        )}
                      </div>

                      <div className="space-y-2">
                        {options.map((opt, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <span className="w-8 h-[42px] rounded-2xl bg-[#f9f0e5] border border-[#062b42]/14 text-[12px] font-mono-tabular font-semibold text-[#062b42] flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <Input
                              type="text"
                              required
                              placeholder={`Answer option ${idx + 1}`}
                              value={opt}
                              onChange={e => handleOptionChange(idx, e.target.value)}
                              className="flex-1"
                            />
                            {options.length > 2 && (
                              <IconButton
                                aria-label={`Remove option ${idx + 1}`}
                                variant="destructive"
                                size="md"
                                icon={<Trash2 className="w-4 h-4" />}
                                onClick={() => handleRemoveOption(idx)}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                    <FormField label="Voting Start Date" htmlFor="br-start-date">
                      <Input
                        id="br-start-date"
                        type="date"
                        value={startAtDate}
                        onChange={e => setStartAtDate(e.target.value)}
                      />
                    </FormField>

                    <FormField label="Voting Closing Deadline" htmlFor="br-end-date">
                      <Input
                        id="br-end-date"
                        type="date"
                        value={endAtDate}
                        onChange={e => setEndAtDate(e.target.value)}
                      />
                    </FormField>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="px-3.5 py-2.5 rounded-2xl border border-[#062b42]/14 bg-[#fcf7f1] space-y-0.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/60">
                        Scoped Batch Audience
                      </div>
                      <div className="text-[12.5px] font-semibold text-[#062b42]">
                        {assignedBatch?.code || syncedUser.batchCode || 'Assigned Batch'}{' '}
                        {assignedBatch?.sections && assignedBatch.sections.length > 0
                          ? `(Sections ${assignedBatch.sections.map(s => s.section || s.code).join(', ')})`
                          : ''}
                      </div>
                    </div>

                    {store.terms.length > 0 && (
                      <FormField label="Academic Term Scope" htmlFor="br-term-scope">
                        <div className="w-full min-w-0">
                          <Select
                            id="br-term-scope"
                            value={selectedTermId}
                            onChange={e => setSelectedTermId(e.target.value)}
                          >
                            {store.terms.map(t => (
                              <option key={t.id} value={t.id}>
                                {t.name} ({t.code})
                              </option>
                            ))}
                          </Select>
                        </div>
                      </FormField>
                    )}
                  </div>

                  <div className="pt-2">
                    <Button
                      type="submit"
                      variant="primary"
                      fillStyle="filled"
                      fullWidth
                      loading={isSubmitting}
                      loadingText={editingPollId ? 'Resubmitting...' : 'Submitting Question...'}
                      disabled={syncedUser.systemRole !== 'br'}
                      leftIcon={<Send className="w-4 h-4" />}
                    >
                      {editingPollId ? 'Save & Resubmit for Review' : 'Submit Poll Question'}
                    </Button>
                  </div>
                </form>
              </div>
            </Card>
          </div>

          <div className="lg:col-span-5 space-y-5">
            <Card
              title="Submission Tracker"
              subtitle="Overview of your batch questions awaiting or running voting."
              action={
                <Button variant="secondary" size="xs" onClick={() => setSubView('submissions')}>
                  View All ({myBatchSubmissions.length})
                </Button>
              }
            >
              <div className="space-y-4">
                <div className="border border-[#062b42]/12 rounded-2xl grid grid-cols-3 divide-x divide-[#062b42]/12 bg-[#fcf7f1] text-center">
                  <div className="p-3">
                    <div className="text-[20px] font-bold font-mono-tabular text-[#d97706]">
                      {pendingCount}
                    </div>
                    <div className="text-[11px] font-medium text-[#062b42]/68">Pending</div>
                  </div>
                  <div className="p-3">
                    <div className="text-[20px] font-bold font-mono-tabular text-[#14532d]">
                      {liveOrApprovedCount}
                    </div>
                    <div className="text-[11px] font-medium text-[#062b42]/68">Live</div>
                  </div>
                  <div className="p-3">
                    <div className="text-[20px] font-bold font-mono-tabular text-[#991b1b]">
                      {myBatchSubmissions.filter(p => p.status === 'Rejected').length}
                    </div>
                    <div className="text-[11px] font-medium text-[#062b42]/68">Rejected</div>
                  </div>
                </div>

                {myBatchSubmissions.length === 0 ? (
                  <p className="text-[12.5px] text-[#062b42]/65">
                    Submitted questions will list here with live review and vote counts.
                  </p>
                ) : (
                  <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl overflow-hidden bg-white">
                    {myBatchSubmissions.slice(0, 4).map(item => (
                      <div key={item.id} className="p-3.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone={statusBadgeTone(item.status)} dot>
                            {item.status}
                          </Badge>
                          <span className="text-[11px] font-mono-tabular text-[#062b42]/60">
                            {item.totalVotes} votes
                          </span>
                        </div>
                        <div className="text-[13px] font-semibold text-[#062b42] leading-snug">
                          {item.title}
                        </div>
                        {item.status === 'Rejected' && item.rejectionReason && (
                          <div className="text-[11.5px] text-[#991b1b]">
                            <strong>Feedback:</strong> {item.rejectionReason}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 3: POLL SUBMISSIONS MANAGEMENT */}
      {subView === 'submissions' && (
        <div className="space-y-5">
          <FilterBar
            filters={
              <SegmentedTabs<string>
                value={statusFilter}
                onChange={setStatusFilter}
                layoutId="br-submissions-filter"
                items={[
                  { id: 'ALL', label: 'All', badge: myBatchSubmissions.length },
                  { id: 'Pending', label: 'Pending', badge: pendingCount },
                  {
                    id: 'Needs Correction',
                    label: 'Needs Correction',
                    badge: needsCorrectionCount
                  },
                  { id: 'Published', label: 'Published', badge: liveOrApprovedCount },
                  {
                    id: 'Closed',
                    label: 'Closed',
                    badge: myBatchSubmissions.filter(p => p.status === 'Closed').length
                  },
                  {
                    id: 'Rejected',
                    label: 'Rejected',
                    badge: myBatchSubmissions.filter(p => p.status === 'Rejected').length
                  }
                ]}
              />
            }
            actions={
              <Button
                variant="primary"
                fillStyle="filled"
                size="xs"
                onClick={() => {
                  handleCancelEdit();
                  setSubView('submit');
                }}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                New Question
              </Button>
            }
          />

          {loading && polls.length === 0 ? (
            <TableSkeleton showHeader={true} rows={4} columns={4} />
          ) : filteredSubmissions.length === 0 ? (
            <EmptyState
              icon={<FileText className="w-5 h-5" />}
              title="No Submissions Match Filter"
              description="Submit a new batch question or clear your status filter."
              action={
                <Button variant="primary" size="xs" onClick={() => setSubView('submit')}>
                  Create Poll Question
                </Button>
              }
            />
          ) : (
            <div className="space-y-5">
              {filteredSubmissions.map(poll => {
                const belongsToMyBatch =
                  (syncedUser.academicBatchId && poll.academicBatchId === syncedUser.academicBatchId) ||
                  syncedUser.batchId === poll.batchId ||
                  Boolean(assignedBatch?.sectionIds?.includes(poll.batchId));
                const canEditResubmit =
                  belongsToMyBatch &&
                  (poll.status === 'Pending' ||
                    poll.status === 'Needs Correction' ||
                    poll.status === 'Rejected');

                return (
                  <Card key={poll.id}>
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#062b42]/10">
                        <div className="flex flex-wrap items-center gap-2 text-[12px]">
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
                          <span className="text-[#062b42]/45">·</span>
                          <span className="text-[#062b42]/72">
                            {poll.brGenderRole === 'female' ? 'Female BR' : 'Regular BR'} ({poll.submittedByName})
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#062b42]/70 font-mono-tabular">
                          <span>{poll.totalVotes} Votes</span>
                          {poll.endAt && (
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5 text-[#ff4a22]" />
                              <span>Due {new Date(poll.endAt).toLocaleDateString()}</span>
                            </span>
                          )}
                          {canEditResubmit && (
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => handleStartEditPoll(poll)}
                              leftIcon={<Edit3 className="w-3.5 h-3.5" />}
                            >
                              Edit &amp; Resubmit
                            </Button>
                          )}
                          {poll.status === 'Published' && belongsToMyBatch && (
                            <Button
                              variant="secondary"
                              size="xs"
                              loading={closingPollId === poll.id}
                              loadingText="Closing..."
                              onClick={() => handleClosePoll(poll.id)}
                              leftIcon={<Lock className="w-3.5 h-3.5" />}
                            >
                              Close Poll
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <h3 className="font-serif-editorial text-[22px] text-[#062b42] leading-snug">
                          {poll.title}
                        </h3>
                        <p className="text-[13px] text-[#062b42]/74 leading-relaxed">
                          {poll.description}
                        </p>
                      </div>

                      {poll.status === 'Needs Correction' && (poll.correctionNote || poll.rejectionReason) && (
                        <StatusCard
                          status="warning"
                          title="Correction Requested by Administrator"
                          description={poll.correctionNote || poll.rejectionReason || ''}
                        />
                      )}

                      {poll.status === 'Rejected' && poll.rejectionReason && (
                        <StatusCard
                          status="error"
                          title="Registrar Rejection Feedback"
                          description={poll.rejectionReason}
                        />
                      )}

                      {poll.status === 'Pending' && (
                        <StatusCard
                          status="warning"
                          title="Awaiting Registrar Approval"
                          description="Eligible batch students across all sections will be able to vote once the Registrar approves and publishes this poll."
                        />
                      )}

                    {poll.batchBreakdown && poll.batchBreakdown.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/65">
                          Batch Participation vs Enrolled Students
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {poll.batchBreakdown.map(b => (
                            <div
                              key={b.batchId}
                              className="px-4 py-3 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 space-y-2"
                            >
                              <div className="flex items-center justify-between text-[12px]">
                                <span className="font-semibold text-[#062b42]">{b.batchCode}</span>
                                <span className="font-mono-tabular text-[#062b42]/75">
                                  {b.votesCast}/{b.studentCount} ({b.participationRate}%)
                                </span>
                              </div>
                              <ProgressBar value={b.participationRate} size="sm" tone="navy" />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 overflow-hidden bg-white">
                      {poll.options.map(opt => (
                        <div
                          key={opt.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-4 text-[12.5px]"
                        >
                          <span className="font-medium text-[#062b42]">{opt.label}</span>
                          {opt.votes !== null ? (
                            <span className="font-mono-tabular font-semibold text-[#062b42] shrink-0">
                              {opt.percentage}% ({opt.votes})
                            </span>
                          ) : (
                            <span className="text-[11px] text-[#062b42]/55">Hidden until reveal</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: VOTING RESULTS */}
      {subView === 'results' && (
        <div className="space-y-5">
          {loading && polls.length === 0 ? (
            <TableSkeleton showHeader={true} rows={4} columns={4} />
          ) : permittedResultsPolls.length === 0 ? (
            <EmptyState
              icon={<BarChart3 className="w-5 h-5" />}
              title="No Permitted Poll Results Available"
              description="Results appear here once batch polls unlock visibility or close voting."
            />
          ) : (
            permittedResultsPolls.map(poll => (
              <Card key={poll.id}>
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#062b42]/10">
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      <Badge tone={statusBadgeTone(poll.status)} dot>
                        {poll.status}
                      </Badge>
                      <span className="font-mono-tabular font-bold text-[#062b42]">
                        {poll.batchCode}
                      </span>
                      <span className="text-[#062b42]/70">
                        · {poll.submittedByName} ({poll.brGenderRole} BR)
                      </span>
                    </div>
                    <Badge tone="navy">{poll.totalVotes} Total Votes</Badge>
                  </div>

                  <div>
                    <h3 className="font-serif-editorial text-[22px] text-[#062b42]">
                      {poll.title}
                    </h3>
                    <p className="text-[13px] text-[#062b42]/74 mt-1">{poll.description}</p>
                  </div>

                  <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 overflow-hidden bg-white">
                    {poll.options.map(opt => {
                      const pct = opt.percentage ?? 0;
                      return (
                        <div key={opt.id} className="relative overflow-hidden px-4 py-3">
                          <div
                            className="absolute inset-y-0 left-0 bg-[#c9fcff]/65 pointer-events-none transition-all duration-500"
                            style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                          />
                          <div className="relative z-10 flex items-center justify-between gap-4 text-[13px]">
                            <span className="font-semibold text-[#062b42]">{opt.label}</span>
                            <span className="font-mono-tabular font-bold text-[#062b42] shrink-0">
                              {opt.percentage ?? 0}% ({opt.votes ?? 0})
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 5: TIMETABLE COORDINATION */}
      {subView === 'coordination' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-6">
            {brBatchCohorts.length > 1 && (
              <Card title="Batch Sections" subtitle="Switch between assigned sections in your batch.">
                <div className="w-full sm:w-80 min-w-0">
                  <Select
                    size="sm"
                    value={activeCohortObj?.id || ''}
                    onChange={e => setSelectedCohortId(e.target.value)}
                  >
                    {brBatchCohorts.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </Card>
            )}

            <PersonalSchedulePanel
              title={`Section Schedule${activeCohortObj ? ` · ${activeCohortObj.code}` : ''}`}
              subtitle="Coordinated lectures, continuous laboratories, and rescheduled notices."
              items={normalizedCohortSessions}
              workingDays={workingDays}
              roleKind="br"
              isDraftTimetable={latestScenario?.status === 'draft'}
              onOpenFullMatrix={handleOpenBatchMatrix}
              fullMatrixLabel="Full Batch Matrix"
            />
          </div>

          <div className="lg:col-span-5 space-y-6">
            <Card
              title="Scheduling Disruptions & Changes"
              subtitle="Approved class adjustments or reported batch issues."
              action={
                <Button
                  variant="primary"
                  size="xs"
                  onClick={() => setShowDisruptionModal(true)}
                  leftIcon={<AlertTriangle className="w-3.5 h-3.5" />}
                >
                  Report Issue
                </Button>
              }
            >
              {scheduleUpdates.length === 0 && relevantDisruptions.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 className="w-5 h-5" />}
                  title="No Batch Disruptions Reported"
                  description="Your batch timetable currently has no active disruptions or unplaced sessions."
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
                    <InfoPanel
                      key={dis.id}
                      title={`${dis.title || 'Batch Scheduling Notice'} (${dis.status})`}
                    >
                      <p>{dis.description}</p>
                      {dis.affected_days?.length > 0 && (
                        <div className="mt-1 font-mono-tabular text-[11px]">
                          Affected Days: {dis.affected_days.join(', ')}
                        </div>
                      )}
                    </InfoPanel>
                  ))}
                </div>
              )}
            </Card>

            <RoleNotificationsCard
              notifications={notifications}
              loading={loadingUpdates}
              markingId={markingNotifId}
              onMarkRead={handleMarkNotificationRead}
              onRefresh={loadUpdates}
            />
          </div>
        </div>
      )}

      {/* BR Batch Scheduling Disruption Modal */}
      <Modal
        open={showDisruptionModal}
        onClose={() => {
          if (!submittingDisruption) setShowDisruptionModal(false);
        }}
        title="Report Batch Scheduling Issue"
        subtitle="Log a cohort room conflict, back-to-back lab overload, or batch adjustment notice for Timetable Manager review."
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
              Submit Report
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
            label="Scheduling Issue & Proposed Adjustment"
            htmlFor="br-disruption-desc"
            required
          >
            <Textarea
              id="br-disruption-desc"
              rows={3}
              required
              placeholder="Describe the section clash, room capacity constraint, or timing conflict..."
              value={disruptionDesc}
              onChange={e => setDisruptionDesc(e.target.value)}
            />
          </FormField>
        </form>
      </Modal>
    </div>
  );
};
