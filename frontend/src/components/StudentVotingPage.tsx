import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle2,
  Clock,
  Lock,
  Vote,
  Filter,
  Calendar,
  AlertCircle,
  BarChart3,
  RefreshCw,
  EyeOff
} from 'lucide-react';
import { useInstitutionalData } from '../data/store';
import {
  AuthenticatedVotingUser,
  PollDTO,
  BatchDTO,
  fetchVotingOverview,
  castStudentVote
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import { SkeletonBlock, InlineButtonLoader } from './loading';

function formatPollCategoryLabel(cat?: string): string {
  switch (cat) {
    case 'preferred_lecture_timing':
    case 'lecture_timing':
      return 'Lecture Timing';
    case 'preferred_free_day':
      return 'Free Day';
    case 'lab_timing_preferences':
    case 'lab_timing':
      return 'Lab Timing';
    case 'break_schedule_preference':
    case 'break_and_daily_schedule_preferences':
    case 'break_preferences':
    case 'compactness':
      return 'Break & Compactness';
    case 'alternative_scheduling':
      return 'Alternative Scheduling';
    default:
      return 'Advisory Suggestion';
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

  // Track selected option per poll before submitting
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
        [poll.id]: {
          type: 'error',
          text: msg
        }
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
        [poll.id]: {
          type: 'success',
          text: result.message
        }
      }));
      showAppPopup({ title: 'Vote Recorded', message: result.message, variant: 'success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not submit your vote.';
      setVoteFeedback(prev => ({
        ...prev,
        [poll.id]: {
          type: 'error',
          text: msg
        }
      }));
      showAppPopup({ title: 'Vote Failed', message: msg, variant: 'error' });
    } finally {
      setSubmittingPollId(null);
    }
  };

  // Counts per tab
  const activePollsCount = polls.filter(p => p.isActiveVotingWindow).length;
  const upcomingPollsCount = polls.filter(p => p.isUpcoming).length;
  const closedPollsCount = polls.filter(p => p.isExpired || p.status === 'Closed').length;
  const participatedPollsCount = polls.filter(p => p.hasVoted).length;

  const filteredPolls = polls.filter(poll => {
    if (selectedBatchFilter !== 'ALL' && poll.batchId !== selectedBatchFilter) {
      return false;
    }
    if (activeTab === 'active') return poll.isActiveVotingWindow;
    if (activeTab === 'upcoming') return poll.isUpcoming;
    if (activeTab === 'closed') return poll.isExpired || poll.status === 'Closed';
    if (activeTab === 'participated') return poll.hasVoted;
    return true;
  });

  const isStudentRole =
    syncedUser.systemRole === 'student' ||
    syncedUser.role.toLowerCase() === 'student';

  return (
    <div className="space-y-8 pb-14">
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#E4E2DA]">
        <div className="space-y-1">
          <div className="text-xs text-[#77766F]">
            <span className="font-semibold text-[#171717]">{syncedUser.name}</span>
            {' · '}
            <span>
              {syncedUser.batchCode
                ? `${syncedUser.batchCode} (${syncedUser.batchName})`
                : syncedUser.role}
            </span>
          </div>
          <h1 className="font-serif-editorial text-3xl text-[#171717] tracking-tight">
            Student Voting Portal
          </h1>
        </div>

        <button
          type="button"
          disabled={loading || refreshing}
          onClick={loadVotingData}
          className="btn-secondary h-9 px-3.5 text-xs font-semibold shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
          title="Refresh polls"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </header>

      {/* Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white border border-[#E4E2DA] rounded-2xl p-2.5">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Poll categories">
          {(
            [
              { id: 'active', label: 'Active Polls', count: activePollsCount },
              { id: 'upcoming', label: 'Upcoming Polls', count: upcomingPollsCount },
              { id: 'closed', label: 'Closed Polls', count: closedPollsCount },
              {
                id: 'participated',
                label: 'Previously Participated',
                count: participatedPollsCount
              }
            ] as const
          ).map(tab => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#171717] text-white'
                    : 'text-[#57564F] hover:text-[#171717] hover:bg-[#F7F6EF]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono-tabular text-[11px] ${
                    active ? 'text-white/75' : 'text-[#77766F]'
                  }`}
                >
                  ({tab.count})
                </span>
              </button>
            );
          })}
        </div>

        {/* Batch Filter */}
        <div className="flex items-center gap-2 shrink-0 px-1">
          <Filter className="w-3.5 h-3.5 text-[#77766F] shrink-0" />
          <select
            id="student-batch-filter"
            aria-label="Filter by submitting batch"
            value={selectedBatchFilter}
            onChange={e => setSelectedBatchFilter(e.target.value)}
            className="h-8 px-2.5 rounded-xl border border-[#E4E2DA] bg-[#F7F6EF] text-xs font-semibold text-[#171717] focus:outline-none"
          >
            <option value="ALL">All Batches</option>
            {batches.map(b => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="p-4 rounded-2xl bg-[#FDE8E8] border border-[#F5B5B5] text-[#8B1E1E] text-xs flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Non-student preview notice */}
      {!isStudentRole && (
        <div className="p-3.5 rounded-2xl bg-[#F2D8FA]/40 border border-[#D8B4E2] text-[#171717] text-xs flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 text-[#171717] shrink-0" />
          <span>
            Viewing as <strong>{syncedUser.role}</strong>. Only Student accounts can submit ballots.
          </span>
        </div>
      )}

      {/* Polls Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-6">
          {[1, 2].map(n => (
            <div
              key={n}
              className="bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 space-y-5"
            >
              <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[#E4E2DA]">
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
              <div className="pt-4 border-t border-[#E4E2DA] flex items-center justify-between gap-4">
                <SkeletonBlock className="h-3.5 w-44 rounded-md" />
                <SkeletonBlock className="h-9 w-32 rounded-xl" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredPolls.length === 0 ? (
        <div className="bg-white border border-[#E4E2DA] rounded-3xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#F7F6EF] border border-[#E4E2DA] flex items-center justify-center mx-auto text-[#77766F]">
            <Vote className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-[#171717]">
            No polls match this view
          </h3>
        </div>
      ) : (
        <div className="space-y-6">
          {filteredPolls.map(poll => {
            const feedback = voteFeedback[poll.id];
            const isSubmittingThis = submittingPollId === poll.id;
            const currentSelectedOption =
              selectedOptions[poll.id] || poll.myVotedOptionId || '';

            const isEligibleBatch =
              poll.targetScope === 'all_batches' ||
              (poll.targetScope === 'submitting_batch' && syncedUser.batchId === poll.batchId) ||
              (poll.targetScope === 'selected_batches' &&
                (!poll.targetBatchIds?.length ||
                  (syncedUser.batchId ? poll.targetBatchIds.includes(syncedUser.batchId) : false)));
            const isEligibleSection =
              !poll.sectionCode ||
              !syncedUser.section ||
              syncedUser.section.trim().toUpperCase() === poll.sectionCode.trim().toUpperCase();
            const isEligibleVoter = isEligibleBatch && isEligibleSection;

            const canCastVoteNow =
              isStudentRole &&
              isEligibleVoter &&
              poll.isActiveVotingWindow &&
              !poll.hasVoted;

            const pollTerm = poll.termId ? store.terms.find(t => t.id === poll.termId) : null;
            const isAdvisory = poll.pollCategory === 'general_suggestion';

            return (
              <article
                key={poll.id}
                className="bg-white border border-[#E4E2DA] rounded-2xl p-5 sm:p-6 transition-all space-y-5"
              >
                {/* Top Metadata Row */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#E4E2DA]">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#57564F]">
                    <span className="font-mono-tabular font-bold text-[#171717]">
                      {poll.batchCode}
                    </span>
                    {pollTerm && (
                      <>
                        <span>·</span>
                        <span className="font-semibold text-[#171717]">{pollTerm.code || pollTerm.name}</span>
                      </>
                    )}
                    {poll.sectionCode && (
                      <>
                        <span>·</span>
                        <span className="font-mono-tabular text-[#171717]">Sec {poll.sectionCode}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>
                      {poll.brGenderRole === 'female'
                        ? 'Female Batch Representative'
                        : 'Male Batch Representative'}
                    </span>
                    <span>·</span>
                    <span>{poll.submittedByName}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 text-xs font-semibold">
                    <span className="px-2 py-0.5 rounded-md bg-[#F7F6EF] border border-[#E4E2DA] text-[#57564F] text-[11px]">
                      {formatPollCategoryLabel(poll.pollCategory)}
                    </span>
                    {isAdvisory ? (
                      <span className="px-2 py-0.5 rounded-md bg-[#EDEAE0] text-[#57564F] text-[11px]">
                        Advisory Only
                      </span>
                    ) : poll.optimizerApprovalStatus === 'approved_for_optimizer' ? (
                      <span className="px-2 py-0.5 rounded-md bg-[#E8F8E0] text-[#1B5E20] text-[11px]">
                        Approved for Optimizer
                      </span>
                    ) : poll.optimizerApprovalStatus === 'rejected_from_optimizer' ? (
                      <span className="px-2 py-0.5 rounded-md bg-[#FDE8E8] text-[#8B1E1E] text-[11px]">
                        Excluded from Optimizer
                      </span>
                    ) : null}

                    {poll.hasVoted && (
                      <span className="inline-flex items-center gap-1 text-[#1B5E20]">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Voted</span>
                      </span>
                    )}

                    {poll.isActiveVotingWindow ? (
                      <span className="inline-flex items-center gap-1.5 text-[#1B5E20]">
                        <span className="w-2 h-2 rounded-full bg-[#2E7D32]" />
                        <span>Active Poll</span>
                      </span>
                    ) : poll.isUpcoming ? (
                      <span className="inline-flex items-center gap-1.5 text-[#6E5100]">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>Upcoming</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[#77766F]">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>Closed</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Question Title & Description */}
                <div className="space-y-2">
                  <h2 className="font-serif-editorial text-2xl sm:text-3xl text-[#171717] leading-snug">
                    {poll.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#57564F] leading-relaxed">
                    {poll.description}
                  </p>
                </div>

                {/* Voting Options & Conditional Results Bars */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-[#77766F]">
                    <span className="font-semibold uppercase tracking-wider text-[11px]">
                      {poll.hasVoted
                        ? 'Your Recorded Response & Options'
                        : poll.isActiveVotingWindow
                        ? 'Select One Option Below'
                        : 'Poll Options'}
                    </span>
                    <span className="font-mono-tabular">
                      Total Votes Cast: <strong className="text-[#171717]">{poll.totalVotes}</strong>
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {poll.options.map(option => {
                      const isMyVotedOption = poll.myVotedOptionId === option.id;
                      const isCurrentlySelected = currentSelectedOption === option.id;
                      const percentage =
                        poll.canViewResults && option.percentage !== null
                          ? option.percentage
                          : 0;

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
                              ? 'border-[#171717] bg-[#F7F6EF] ring-2 ring-[#171717]/10'
                              : isCurrentlySelected && canCastVoteNow
                              ? 'border-[#171717] bg-[#B8EEEE]/20'
                              : 'border-[#E4E2DA] bg-white hover:border-[#C2C0B8]'
                          }`}
                        >
                          {/* Progress Bar Fill when results are permitted */}
                          {poll.canViewResults && (
                            <div
                              className={`absolute inset-y-0 left-0 transition-all duration-500 pointer-events-none ${
                                isMyVotedOption ? 'bg-[#B7F77C]/45' : 'bg-[#EDEAE0]/75'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }}
                            />
                          )}

                          <div className="relative z-10 flex items-center justify-between gap-4">
                            <div className="flex items-center gap-3 min-w-0">
                              {/* Radio Indicator */}
                              <div
                                className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                                  isMyVotedOption || (isCurrentlySelected && canCastVoteNow)
                                    ? 'border-[#171717] bg-[#171717] text-white'
                                    : 'border-[#9E9D96] bg-white'
                                }`}
                              >
                                {(isMyVotedOption || (isCurrentlySelected && canCastVoteNow)) && (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                )}
                              </div>

                              <span className="text-xs sm:text-sm font-semibold text-[#171717] leading-snug">
                                {option.label}
                              </span>

                              {isMyVotedOption && (
                                <span className="text-[11px] font-semibold text-[#1B5E20] shrink-0">
                                  · Your Vote
                                </span>
                              )}
                            </div>

                            {/* Vote Count & Percentage if allowed by poll visibility */}
                            {poll.canViewResults && option.votes !== null && (
                              <div className="flex items-center gap-2 shrink-0 text-right font-mono-tabular">
                                <span className="text-xs font-bold text-[#171717]">
                                  {option.percentage}%
                                </span>
                                <span className="text-[11px] text-[#57564F]">
                                  ({option.votes} {option.votes === 1 ? 'vote' : 'votes'})
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Immediate Confirmation or Error Feedback */}
                {feedback && (
                  <div
                    className={`p-3.5 rounded-2xl border text-xs font-medium flex items-center gap-2.5 ${
                      feedback.type === 'success'
                        ? 'bg-[#E8F8E0] border-[#A5E087] text-[#1B5E20]'
                        : 'bg-[#FDE8E8] border-[#F5B5B5] text-[#8B1E1E]'
                    }`}
                  >
                    {feedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{feedback.text}</span>
                  </div>
                )}

                {/* Footer Row: Deadline Info, Result Visibility Note, and Vote Action Button */}
                <div className="pt-4 border-t border-[#E4E2DA] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-[#57564F]">
                    {poll.endAt && (
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[#77766F] shrink-0" />
                        <span>
                          Voting Deadline:{' '}
                          <strong className="text-[#171717]">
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
                      <span className="inline-flex items-center gap-1.5 text-[#6E5100]">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Opens:{' '}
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
                      <span className="inline-flex items-center gap-1.5 text-[#77766F]">
                        <EyeOff className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {poll.resultVisibility === 'after_vote'
                            ? 'Results unlock immediately after you cast your vote'
                            : 'Results will be revealed when voting closes'}
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[#171717]">
                        <BarChart3 className="w-3.5 h-3.5 text-[#77766F] shrink-0" />
                        <span>Live aggregated results visible</span>
                      </span>
                    )}
                  </div>

                  {/* Action Button */}
                  <div className="shrink-0">
                    {poll.hasVoted ? (
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#EDEAE0] text-[#57564F] text-xs font-semibold cursor-not-allowed"
                      >
                        <CheckCircle2 className="w-4 h-4 text-[#171717]" />
                        <span>You Have Already Voted</span>
                      </button>
                    ) : poll.isUpcoming ? (
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#EDEAE0] text-[#57564F] text-xs font-semibold cursor-not-allowed"
                      >
                        <Clock className="w-4 h-4" />
                        <span>Voting Opens Soon</span>
                      </button>
                    ) : poll.isExpired || poll.status === 'Closed' ? (
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#EDEAE0] text-[#57564F] text-xs font-semibold cursor-not-allowed"
                      >
                        <Lock className="w-4 h-4" />
                        <span>Voting Closed</span>
                      </button>
                    ) : isStudentRole && !isEligibleVoter ? (
                      <button
                        type="button"
                        disabled
                        title={!isEligibleBatch ? `Restricted to ${poll.batchCode}` : `Restricted to Section ${poll.sectionCode}`}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#EDEAE0] text-[#57564F] text-xs font-semibold cursor-not-allowed"
                      >
                        <Lock className="w-4 h-4" />
                        <span>
                          {!isEligibleBatch
                            ? `Restricted to ${poll.batchCode}`
                            : `Restricted to Section ${poll.sectionCode}`}
                        </span>
                      </button>
                    ) : isStudentRole ? (
                      <button
                        type="button"
                        disabled={isSubmittingThis || !selectedOptions[poll.id]}
                        onClick={() => handleCastVote(poll)}
                        className="btn-primary py-2.5 px-6 text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <InlineButtonLoader loading={isSubmittingThis} loadingText="Recording Vote...">
                          <Vote className="w-4 h-4" />
                          <span>Submit Vote</span>
                        </InlineButtonLoader>
                      </button>
                    ) : (
                      <span className="text-xs text-[#77766F] italic">
                        Student role required to vote
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
