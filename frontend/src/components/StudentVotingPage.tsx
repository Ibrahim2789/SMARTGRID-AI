import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  EyeOff,
  Filter,
  Lock,
  RefreshCw,
  Vote
} from 'lucide-react';
import { useInstitutionalData } from '../data/store';
import {
  AuthenticatedVotingUser,
  BatchDTO,
  PollDTO,
  castStudentVote,
  fetchVotingOverview
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import { SkeletonBlock } from './loading';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FilterBar,
  PageHeader,
  SegmentedTabs,
  Select,
  StatusCard
} from './ui';

function formatPollCategoryLabel(cat?: string): string {
  switch (cat) {
    case 'preferred_lecture_timing':
    case 'lecture_timing':
      return 'Lecture Timing';
    case 'preferred_free_day':
      return 'Preferred Free Day';
    case 'lab_timing_preferences':
    case 'lab_timing':
      return 'Lab Timing';
    case 'daily_compactness':
      return 'Daily Compactness';
    case 'workload_distribution':
      return 'Workload Distribution';
    case 'break_schedule_preference':
    case 'break_and_daily_schedule_preferences':
    case 'break_preferences':
    case 'compactness':
      return 'Break Preference';
    case 'alternative_scheduling':
      return 'Alternative Scheduling';
    default:
      return 'General Feedback (Advisory)';
  }
}

interface StudentVotingPageProps {
  currentUser: AuthenticatedVotingUser;
  onUserSynced?: (user: AuthenticatedVotingUser) => void;
}

type PollFilterTab = 'active' | 'upcoming' | 'closed' | 'participated';

export const StudentVotingPage: React.FC<StudentVotingPageProps> = ({
  currentUser,
  onUserSynced
}) => {
  const store = useInstitutionalData();
  const [polls, setPolls] = useState<PollDTO[]>([]);
  const [batches, setBatches] = useState<BatchDTO[]>([]);
  const [syncedUser, setSyncedUser] = useState<AuthenticatedVotingUser>(currentUser);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<PollFilterTab>('active');
  const [selectedBatchFilter, setSelectedBatchFilter] = useState<string>('ALL');
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const [submittingPollId, setSubmittingPollId] = useState<string | null>(null);
  const [voteFeedback, setVoteFeedback] = useState<
    Record<string, { type: 'success' | 'error'; text: string }>
  >({});

  const hasLoadedOnceRef = React.useRef(false);
  const currentUserRef = React.useRef(currentUser);
  currentUserRef.current = currentUser;
  const onUserSyncedRef = React.useRef(onUserSynced);
  onUserSyncedRef.current = onUserSynced;

  const loadVotingData = useCallback(async () => {
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setError(null);
    try {
      const data = await fetchVotingOverview(currentUserRef.current);
      hasLoadedOnceRef.current = true;
      setPolls(data.polls);
      setBatches(data.batches);
      if (data.user) {
        setSyncedUser(data.user);
        onUserSyncedRef.current?.(data.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student polls.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentUser.id, currentUser.email]);

  useEffect(() => {
    loadVotingData();
  }, [loadVotingData]);

  const handleSelectOption = (pollId: string, optionId: string) => {
    setSelectedOptions(prev => ({ ...prev, [pollId]: optionId }));
    if (voteFeedback[pollId]) {
      setVoteFeedback(prev => {
        const next = { ...prev };
        delete next[pollId];
        return next;
      });
    }
  };

  const handleCastVote = async (poll: PollDTO) => {
    if (submittingPollId) return;
    const chosenOptionId = selectedOptions[poll.id];
    if (!chosenOptionId) {
      const msg = 'Please select one of the answer options before casting your vote.';
      setVoteFeedback(prev => ({
        ...prev,
        [poll.id]: { type: 'error', text: msg }
      }));
      showAppPopup({ title: 'Select an Option', message: msg, variant: 'error' });
      return;
    }

    setSubmittingPollId(poll.id);
    setVoteFeedback(prev => {
      const next = { ...prev };
      delete next[poll.id];
      return next;
    });

    try {
      const result = await castStudentVote(syncedUser, poll.id, chosenOptionId);
      setPolls(prev => prev.map(p => (p.id === poll.id ? result.poll : p)));
      setVoteFeedback(prev => ({
        ...prev,
        [poll.id]: { type: 'success', text: result.message }
      }));
      showAppPopup({ title: 'Vote Recorded', message: result.message, variant: 'success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not submit your vote.';
      setVoteFeedback(prev => ({
        ...prev,
        [poll.id]: { type: 'error', text: msg }
      }));
      showAppPopup({ title: 'Vote Failed', message: msg, variant: 'error' });
    } finally {
      setSubmittingPollId(null);
    }
  };

  const activePollsCount = polls.filter(p => p.isActiveVotingWindow).length;
  const upcomingPollsCount = polls.filter(p => p.isUpcoming).length;
  const closedPollsCount = polls.filter(p => p.isExpired || p.status === 'Closed').length;
  const participatedPollsCount = polls.filter(p => p.hasVoted).length;

  const studentParentBatch =
    batches.find(
      b =>
        (syncedUser.academicBatchId &&
          (b.id === syncedUser.academicBatchId ||
            b.academicBatchId === syncedUser.academicBatchId)) ||
        (syncedUser.batchId &&
          (b.id === syncedUser.batchId || b.sectionIds?.includes(syncedUser.batchId)))
    ) || null;

  const filteredPolls = polls.filter(poll => {
    if (selectedBatchFilter !== 'ALL') {
      const targetFilterBatch = batches.find(b => b.id === selectedBatchFilter);
      const matchesFilter =
        poll.batchId === selectedBatchFilter ||
        poll.academicBatchId === selectedBatchFilter ||
        Boolean(targetFilterBatch?.sectionIds?.includes(poll.batchId));
      if (!matchesFilter) return false;
    }
    if (activeTab === 'active') return poll.isActiveVotingWindow;
    if (activeTab === 'upcoming') return poll.isUpcoming;
    if (activeTab === 'closed') return poll.isExpired || poll.status === 'Closed';
    if (activeTab === 'participated') return poll.hasVoted;
    return true;
  });

  const isStudentRole =
    syncedUser.systemRole === 'student' || syncedUser.role.toLowerCase() === 'student';

  return (
    <div className="space-y-6 pb-14">
      <PageHeader
        title="Student Voting"
        subtitle={
          syncedUser.batchCode
            ? `${syncedUser.batchCode}${syncedUser.batchName ? ` · ${syncedUser.batchName}` : ''}`
            : undefined
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={loading || refreshing}
            onClick={loadVotingData}
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />}
          >
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </Button>
        }
      />

      {/* Tabs + Batch Filter */}
      <FilterBar
        filters={
          <SegmentedTabs<PollFilterTab>
            value={activeTab}
            onChange={setActiveTab}
            layoutId="student-voting-tabs"
            items={[
              { id: 'active', label: 'Active Polls', badge: activePollsCount },
              { id: 'upcoming', label: 'Upcoming', badge: upcomingPollsCount },
              { id: 'closed', label: 'Closed', badge: closedPollsCount },
              { id: 'participated', label: 'Voted', badge: participatedPollsCount }
            ]}
          />
        }
        actions={
          <div className="w-full sm:w-64 min-w-0 sm:shrink-0 flex items-center gap-2">
            <Filter className="w-4 h-4 text-[#062b42]/55 shrink-0 hidden sm:block" />
            <div className="flex-1 min-w-0">
              <Select
                id="student-batch-filter"
                size="sm"
                aria-label="Filter by submitting batch"
                value={selectedBatchFilter}
                onChange={e => setSelectedBatchFilter(e.target.value)}
              >
                <option value="ALL">All Eligible Batches</option>
                {batches.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        }
      />

      {error && (
        <StatusCard status="error" title="Unable to Load Polls" description={error} />
      )}

      {!isStudentRole && (
        <StatusCard
          status="info"
          title="Read-Only Non-Student Preview"
          description={`Viewing as ${syncedUser.role}. Only authenticated Student accounts can cast ballots.`}
        />
      )}

      {/* Polls Grid */}
      {loading ? (
        <div className="space-y-5">
          {[1, 2].map(n => (
            <div
              key={n}
              className="bg-white border border-[#062b42]/12 rounded-[22px] p-6 space-y-5"
            >
              <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[#062b42]/10">
                <SkeletonBlock className="h-3.5 w-48 rounded-md" />
                <SkeletonBlock className="h-3.5 w-24 rounded-md" />
              </div>
              <div className="space-y-2">
                <SkeletonBlock className="h-7 w-3/4 rounded-lg" />
                <SkeletonBlock className="h-4 w-full rounded-md" />
              </div>
              <div className="space-y-2.5">
                <SkeletonBlock className="h-12 w-full rounded-2xl" />
                <SkeletonBlock className="h-12 w-full rounded-2xl" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredPolls.length === 0 ? (
        <EmptyState
          icon={<Vote className="w-5 h-5" />}
          title="No Polls Match This View"
          description="Switch poll tabs or adjust the batch filter to inspect other questions."
        />
      ) : (
        <div className="space-y-6">
          {filteredPolls.map(poll => {
            const feedback = voteFeedback[poll.id];
            const isSubmittingThis = submittingPollId === poll.id;
            const currentSelectedOption = selectedOptions[poll.id] || poll.myVotedOptionId || '';

            const myParentBatchId =
              syncedUser.academicBatchId || studentParentBatch?.id || syncedUser.batchId || '';
            const mySiblingSectionIds = new Set<string>(
              [syncedUser.batchId || '', ...(studentParentBatch?.sectionIds || [])].filter(Boolean)
            );
            const matchesParentOrSection =
              (myParentBatchId && poll.academicBatchId === myParentBatchId) ||
              (syncedUser.batchId && poll.batchId === syncedUser.batchId) ||
              mySiblingSectionIds.has(poll.batchId);

            const isEligibleBatch =
              poll.targetScope === 'all_batches' ||
              (poll.targetScope === 'submitting_batch' && matchesParentOrSection) ||
              (poll.targetScope === 'selected_batches' &&
                (!poll.targetBatchIds?.length ||
                  Boolean(myParentBatchId && poll.targetBatchIds.includes(myParentBatchId)) ||
                  Array.from(mySiblingSectionIds).some(sid => poll.targetBatchIds?.includes(sid))));
            const isEligibleVoter = isEligibleBatch;

            const canCastVoteNow =
              isStudentRole && isEligibleVoter && poll.isActiveVotingWindow && !poll.hasVoted;

            const pollTerm = poll.termId ? store.terms.find(t => t.id === poll.termId) : null;
            const isAdvisory = poll.pollCategory === 'general_suggestion';
            const coveredSections = poll.sectionsIncluded && poll.sectionsIncluded.length > 0
              ? poll.sectionsIncluded.join(', ')
              : poll.sectionCode || '';

            return (
              <Card key={poll.id}>
                <div className="space-y-5">
                  {/* Top Metadata Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#062b42]/10">
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#062b42]/70">
                      <span className="font-mono-tabular font-bold text-[#062b42]">
                        {poll.batchCode}
                      </span>
                      {pollTerm && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-[#062b42]">
                            {pollTerm.code || pollTerm.name}
                          </span>
                        </>
                      )}
                      {coveredSections && (
                        <>
                          <span>·</span>
                          <span className="font-mono-tabular text-[#062b42]">
                            Sections {coveredSections}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span>
                        {poll.brGenderRole === 'female' ? 'Female BR' : 'Regular BR'} ({poll.submittedByName})
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral">{formatPollCategoryLabel(poll.pollCategory)}</Badge>

                      {isAdvisory ? (
                        <Badge tone="neutral">Advisory Only</Badge>
                      ) : poll.optimizerApprovalStatus === 'approved_for_optimizer' ? (
                        <Badge tone="success">Optimizer Linked</Badge>
                      ) : poll.optimizerApprovalStatus === 'rejected_from_optimizer' ? (
                        <Badge tone="error">Excluded from Optimizer</Badge>
                      ) : null}

                      {poll.hasVoted && (
                        <Badge tone="success" dot>
                          Voted
                        </Badge>
                      )}

                      {poll.isActiveVotingWindow ? (
                        <Badge tone="cyan" dot>
                          Active Poll
                        </Badge>
                      ) : poll.isUpcoming ? (
                        <Badge tone="warning" dot>
                          Upcoming
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Closed</Badge>
                      )}
                    </div>
                  </div>

                  {/* Question Title & Description */}
                  <div className="space-y-1.5">
                    <h2 className="font-serif-editorial text-[24px] sm:text-[28px] font-light text-[#062b42] leading-[1.18]">
                      {poll.title}
                    </h2>
                    <p className="text-[13.5px] text-[#062b42]/74 leading-relaxed">
                      {poll.description}
                    </p>
                  </div>

                  {/* Ballot Options */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-[11.5px] text-[#062b42]/65">
                      <span className="font-semibold uppercase tracking-[0.07em]">
                        {poll.hasVoted
                          ? 'Your Recorded Response & Options'
                          : poll.isActiveVotingWindow
                          ? 'Select One Option Below'
                          : 'Poll Options'}
                      </span>
                      <span className="font-mono-tabular">
                        Total Votes: <strong className="text-[#062b42]">{poll.totalVotes}</strong>
                      </span>
                    </div>

                    <div className="space-y-2.5" role={canCastVoteNow ? 'radiogroup' : undefined}>
                      {poll.options.map(option => {
                        const isMyVotedOption = poll.myVotedOptionId === option.id;
                        const isCurrentlySelected = currentSelectedOption === option.id;
                        const percentage =
                          poll.canViewResults && option.percentage !== null ? option.percentage : 0;

                        return (
                          <div
                            key={option.id}
                            onClick={() => {
                              if (canCastVoteNow) {
                                handleSelectOption(poll.id, option.id);
                              }
                            }}
                            role={canCastVoteNow ? 'radio' : undefined}
                            aria-checked={canCastVoteNow ? isCurrentlySelected : undefined}
                            tabIndex={canCastVoteNow ? 0 : -1}
                            onKeyDown={e => {
                              if (canCastVoteNow && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault();
                                handleSelectOption(poll.id, option.id);
                              }
                            }}
                            className={`relative overflow-hidden rounded-2xl border p-4 transition-all ${
                              canCastVoteNow ? 'cursor-pointer' : 'cursor-default'
                            } ${
                              isMyVotedOption
                                ? 'border-[#062b42] bg-[#f9f0e5]/75 ring-2 ring-[#062b42]/12'
                                : isCurrentlySelected && canCastVoteNow
                                ? 'border-[#ff4a22] bg-[#f9f0e5] shadow-[0_6px_16px_-10px_rgba(255,74,34,0.4)]'
                                : 'border-[#062b42]/14 bg-white hover:border-[#062b42]/32'
                            }`}
                          >
                            {poll.canViewResults && (
                              <div
                                className={`absolute inset-y-0 left-0 transition-all duration-500 pointer-events-none ${
                                  isMyVotedOption ? 'bg-[#c9fcff]/60' : 'bg-[#f3e6d6]/85'
                                }`}
                                style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }}
                              />
                            )}

                            <div className="relative z-10 flex items-center justify-between gap-4">
                              <div className="flex items-center gap-3 min-w-0">
                                <div
                                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                                    isMyVotedOption || (isCurrentlySelected && canCastVoteNow)
                                      ? 'border-[#ff4a22] bg-[#ff4a22] text-[#f9f0e5]'
                                      : 'border-[#062b42]/30 bg-white'
                                  }`}
                                >
                                  {(isMyVotedOption || (isCurrentlySelected && canCastVoteNow)) && (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  )}
                                </div>

                                <span className="text-[13.5px] font-semibold text-[#062b42] leading-snug">
                                  {option.label}
                                </span>

                                {isMyVotedOption && (
                                  <Badge tone="success">Your Vote</Badge>
                                )}
                              </div>

                              {poll.canViewResults && option.votes !== null && (
                                <div className="flex items-center gap-2 shrink-0 text-right font-mono-tabular">
                                  <span className="text-[13px] font-bold text-[#062b42]">
                                    {option.percentage}%
                                  </span>
                                  <span className="text-[11.5px] text-[#062b42]/65">
                                    ({option.votes})
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Confirmation or Error Status */}
                  {feedback && (
                    <StatusCard
                      status={feedback.type === 'success' ? 'success' : 'error'}
                      title={feedback.type === 'success' ? 'Vote Recorded' : 'Vote Not Submitted'}
                      description={feedback.text}
                    />
                  )}

                  {/* Footer */}
                  <div className="pt-4 border-t border-[#062b42]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-4 text-[12px] text-[#062b42]/70">
                      {poll.endAt && (
                        <span className="inline-flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-[#ff4a22]" />
                          <span>
                            Deadline:{' '}
                            <strong className="text-[#062b42]">
                              {new Date(poll.endAt).toLocaleDateString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric'
                              })}
                            </strong>
                          </span>
                        </span>
                      )}

                      {poll.startAt && poll.isUpcoming && (
                        <span className="inline-flex items-center gap-1.5 text-[#92400e]">
                          <Clock className="w-3.5 h-3.5" />
                          <span>
                            Opens{' '}
                            <strong>
                              {new Date(poll.startAt).toLocaleDateString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric'
                              })}
                            </strong>
                          </span>
                        </span>
                      )}

                      {!poll.canViewResults ? (
                        <span className="inline-flex items-center gap-1.5 text-[#062b42]/62">
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>
                            {poll.resultVisibility === 'after_vote'
                              ? 'Anonymous ballot · results unlock immediately after voting'
                              : 'Anonymous ballot · results unlock once voting closes'}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[#062b42]">
                          <BarChart3 className="w-3.5 h-3.5 text-[#5300ff]" />
                          <span>Anonymous ballot · aggregated batch results visible</span>
                        </span>
                      )}
                    </div>

                    <div className="shrink-0">
                      {poll.hasVoted ? (
                        <Button variant="secondary" size="sm" disabled leftIcon={<CheckCircle2 className="w-4 h-4" />}>
                          Already Voted
                        </Button>
                      ) : poll.isUpcoming ? (
                        <Button variant="secondary" size="sm" disabled leftIcon={<Clock className="w-4 h-4" />}>
                          Opens Soon
                        </Button>
                      ) : poll.isExpired || poll.status === 'Closed' ? (
                        <Button variant="secondary" size="sm" disabled leftIcon={<Lock className="w-4 h-4" />}>
                          Voting Closed
                        </Button>
                      ) : isStudentRole && !isEligibleVoter ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled
                          leftIcon={<Lock className="w-4 h-4" />}
                        >
                          {!isEligibleBatch
                            ? `Restricted to ${poll.batchCode}`
                            : `Section ${poll.sectionCode} Only`}
                        </Button>
                      ) : isStudentRole ? (
                        <Button
                          variant="primary"
                          fillStyle="filled"
                          size="sm"
                          loading={isSubmittingThis}
                          loadingText="Recording..."
                          disabled={!selectedOptions[poll.id]}
                          onClick={() => handleCastVote(poll)}
                          leftIcon={<Vote className="w-4 h-4" />}
                        >
                          Submit Vote
                        </Button>
                      ) : (
                        <span className="text-[12px] text-[#062b42]/60 italic">
                          Student account required to vote
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
