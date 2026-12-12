import React from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Circle,
  ArrowRight,
  ShieldCheck,
  RotateCcw,
  Calendar,
  Clock,
  History
} from 'lucide-react';
import { PollTraceabilityDTO } from '../../types/institutional';
import { Button } from '../ui';

export type GenerationStageStatus =
  | 'pending'
  | 'active'
  | 'completed'
  | 'failed';

export interface GenerationStageItem {
  id:
    | 'prepare'
    | 'constraints'
    | 'generate'
    | 'optimize'
    | 'validate'
    | 'save';
  label: string;
  status: GenerationStageStatus;
  detail?: string;
}

export interface GenerationResultSummary {
  version: string;
  scenarioName: string;
  runId?: string;
  timetableVersionId?: string;
  clashCount: number;
  unplacedCount: number;
  placedCount: number;
  validationStatus: string;
  fitnessScore?: number;
  studentSatisfaction?: number;
  fairnessScore?: number;
  worstBatchSatisfaction?: number;
  roomUtilization?: number;
  executionTimeMs?: number;
  reportId?: string;
  statusNote?: string;
  algorithmSummary?: string;
  unplacedDiagnostics?: Array<{
    courseCode?: string;
    batchCode?: string;
    sectionCode?: string;
    reasonCode?: string;
    message?: string;
  }>;
  votingTraceability?: PollTraceabilityDTO[];
}

interface GenerationProgressScreenProps {
  scopeTitle: string;
  stages: GenerationStageItem[];
  isRunning: boolean;
  elapsedSeconds: number;
  errorMessage: string | null;
  blockers?: string[];
  resultSummary: GenerationResultSummary | null;
  onViewTimetable: () => void;
  onViewReport: () => void;
  onViewHistory?: () => void;
  onRetry: () => void;
  onBackToScope: () => void;
}

export const GENERATION_STAGE_LABELS: Array<{
  id: GenerationStageItem['id'];
  label: string;
}> = [
  { id: 'prepare', label: 'Preparing academic data' },
  { id: 'constraints', label: 'Checking scheduling constraints' },
  { id: 'generate', label: 'Generating timetable' },
  { id: 'optimize', label: 'Optimizing schedule' },
  { id: 'validate', label: 'Validating conflicts' },
  { id: 'save', label: 'Saving timetable draft' }
];

const formatElapsed = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const GenerationProgressScreen: React.FC<GenerationProgressScreenProps> = ({
  scopeTitle,
  stages,
  isRunning,
  elapsedSeconds,
  errorMessage,
  blockers = [],
  resultSummary,
  onViewTimetable,
  onViewReport,
  onViewHistory,
  onRetry,
  onBackToScope
}) => {
  const isFailed = Boolean(errorMessage) || stages.some(s => s.status === 'failed');
  const isSuccess = !isRunning && !isFailed && Boolean(resultSummary);
  const activeStage = stages.find(s => s.status === 'active');

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      role="status"
      aria-live="polite"
      className="bg-white border border-[#062b42]/12 rounded-[22px] shadow-[0_6px_22px_-12px_rgba(6,43,66,0.10)] p-6 sm:p-8 max-w-3xl mx-auto space-y-6"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-[#062b42]/12">
        <div className="space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#062b42]/55">
            Timetable Generation
          </div>
          <h2 className="font-serif-editorial text-2xl sm:text-3xl text-[#062b42]">
            {isFailed
              ? 'Generation Stopped'
              : isSuccess
              ? resultSummary && (resultSummary.clashCount > 0 || resultSummary.unplacedCount > 0)
                ? 'Draft Saved With Issues'
                : 'Timetable Draft Ready'
              : activeStage
              ? `${activeStage.label}...`
              : 'Preparing Generation'}
          </h2>
          <p className="text-xs sm:text-sm text-[#062b42]/70">{scopeTitle}</p>
        </div>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#f9f0e5] border border-[#062b42]/14 text-xs font-mono-tabular text-[#062b42] shrink-0 self-start">
          <Clock className="w-3.5 h-3.5 text-[#062b42]/55" />
          <span>{formatElapsed(elapsedSeconds)}</span>
        </div>
      </div>

      {/* Honest Indeterminate Execution Track while running */}
      {isRunning && (
        <div className="space-y-2">
          <div className="w-full h-1.5 rounded-full bg-[#062b42]/10 overflow-hidden">
            <div className="h-full rounded-full bg-[#ff4a22] sg-indeterminate-bar" />
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#062b42]/60">
            <span>
              {activeStage?.id === 'generate'
                ? 'Running solver, conflict validation, and draft persistence on server...'
                : activeStage?.detail || 'Executing step...'}
            </span>
            <span className="font-mono-tabular">In Progress</span>
          </div>
        </div>
      )}

      {/* 6 Honest Stage Checklist */}
      <div className="border border-[#062b42]/12 rounded-xl divide-y divide-[#062b42]/10 bg-white overflow-hidden">
        {stages.map((stage, idx) => {
          const isCompleted = stage.status === 'completed';
          const isActive = stage.status === 'active';
          const isStageFailed = stage.status === 'failed';

          return (
            <div
              key={stage.id}
              className={`px-4 py-3 flex items-center justify-between gap-4 transition-colors ${
                isActive
                  ? 'bg-[#f9f0e5]/85'
                  : isStageFailed
                  ? 'bg-[#fee2e2]/55'
                  : 'bg-white'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="shrink-0">
                  {isCompleted ? (
                    <CheckCircle2 className="w-4 h-4 text-[#15803d]" />
                  ) : isActive ? (
                    <Loader2 className="w-4 h-4 text-[#ff4a22] animate-spin" />
                  ) : isStageFailed ? (
                    <XCircle className="w-4 h-4 text-[#dc2626]" />
                  ) : (
                    <Circle className="w-4 h-4 text-[#062b42]/20" />
                  )}
                </div>

                <div className="min-w-0">
                  <div
                    className={`text-xs sm:text-sm font-medium truncate ${
                      isCompleted || isActive
                        ? 'text-[#062b42]'
                        : isStageFailed
                        ? 'text-[#dc2626]'
                        : 'text-[#062b42]/55'
                    }`}
                  >
                    <span className="font-mono-tabular text-[11px] text-[#062b42]/45 mr-2">
                      0{idx + 1}
                    </span>
                    {stage.label}
                  </div>
                  {stage.detail && (
                    <div className="text-[11px] text-[#062b42]/65 truncate mt-0.5 pl-6">
                      {stage.detail}
                    </div>
                  )}
                </div>
              </div>

              <span
                className={`text-[11px] font-mono-tabular font-semibold shrink-0 ${
                  isCompleted
                    ? 'text-[#15803d]'
                    : isActive
                    ? 'text-[#ff4a22]'
                    : isStageFailed
                    ? 'text-[#dc2626]'
                    : 'text-[#062b42]/40'
                }`}
              >
                {isCompleted
                  ? 'Done'
                  : isActive
                  ? 'Running'
                  : isStageFailed
                  ? 'Failed'
                  : 'Pending'}
              </span>
            </div>
          );
        })}
      </div>

      {/* Error State / Blockers */}
      {isFailed && (
        <div className="p-4 rounded-xl bg-[#fee2e2] border border-[#dc2626]/25 space-y-2 text-xs text-[#991b1b]">
          <div className="font-semibold">
            {errorMessage || 'Timetable generation could not complete.'}
          </div>
          {blockers.length > 0 && (
            <ul className="list-disc list-inside space-y-1 text-[11px] text-[#7f1d1d]">
              {blockers.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Real Completion Summary */}
      {isSuccess && resultSummary && (
        <div
          className={`p-4 rounded-xl border space-y-3 ${
            resultSummary.clashCount > 0 || resultSummary.unplacedCount > 0
              ? 'bg-[#fef3c7]/65 border-[#d97706]/30'
              : 'bg-[#f9f0e5]/75 border-[#062b42]/12'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#062b42]">
              {resultSummary.version} · {resultSummary.scenarioName}
            </span>
            <div className="flex items-center gap-2 font-mono-tabular text-[#062b42]/70">
              {resultSummary.timetableVersionId && (
                <span className="text-[11px] text-[#062b42]/50">
                  {resultSummary.timetableVersionId}
                </span>
              )}
              <span>Saved as Draft</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs pt-1">
            <div className="bg-white border border-[#062b42]/12 rounded-xl px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#062b42]/55">Scheduled</div>
              <div className="font-mono-tabular font-bold text-sm text-[#062b42]">
                {resultSummary.placedCount}
              </div>
            </div>
            <div className="bg-white border border-[#062b42]/12 rounded-xl px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#062b42]/55">Unplaced</div>
              <div
                className={`font-mono-tabular font-bold text-sm ${
                  resultSummary.unplacedCount === 0 ? 'text-[#15803d]' : 'text-[#b45309]'
                }`}
              >
                {resultSummary.unplacedCount}
              </div>
            </div>
            <div className="bg-white border border-[#062b42]/12 rounded-xl px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#062b42]/55">Hard Violations</div>
              <div
                className={`font-mono-tabular font-bold text-sm ${
                  resultSummary.clashCount === 0 ? 'text-[#15803d]' : 'text-[#dc2626]'
                }`}
              >
                {resultSummary.clashCount}
              </div>
            </div>
            <div className="bg-white border border-[#062b42]/12 rounded-xl px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#062b42]/55">Execution Time</div>
              <div className="font-mono-tabular font-bold text-sm text-[#062b42]">
                {resultSummary.executionTimeMs !== undefined
                  ? resultSummary.executionTimeMs >= 1000
                    ? `${(resultSummary.executionTimeMs / 1000).toFixed(2)}s`
                    : `${Math.round(resultSummary.executionTimeMs)}ms`
                  : formatElapsed(elapsedSeconds)}
              </div>
            </div>

            <div className="bg-white border border-[#062b42]/12 rounded-xl px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#062b42]/55">Fitness Score</div>
              <div className="font-mono-tabular font-bold text-sm text-[#062b42]">
                {resultSummary.fitnessScore !== undefined
                  ? `${Number(resultSummary.fitnessScore).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
            <div className="bg-white border border-[#062b42]/12 rounded-xl px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#062b42]/55">Satisfaction</div>
              <div className="font-mono-tabular font-bold text-sm text-[#062b42]">
                {resultSummary.studentSatisfaction !== undefined
                  ? `${Number(resultSummary.studentSatisfaction).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
            <div className="bg-white border border-[#062b42]/12 rounded-xl px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#062b42]/55">Fairness</div>
              <div className="font-mono-tabular font-bold text-sm text-[#062b42]">
                {resultSummary.fairnessScore !== undefined
                  ? `${Number(resultSummary.fairnessScore).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
            <div className="bg-white border border-[#062b42]/12 rounded-xl px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#062b42]/55">Room Utilization</div>
              <div className="font-mono-tabular font-bold text-sm text-[#062b42]">
                {resultSummary.roomUtilization !== undefined
                  ? `${Number(resultSummary.roomUtilization).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
          </div>

          {resultSummary.algorithmSummary && (
            <p className="text-[11px] font-mono-tabular text-[#062b42]/70">
              {resultSummary.algorithmSummary}
            </p>
          )}

          {resultSummary.statusNote && (
            <p className="text-[11px] text-[#062b42]/70">{resultSummary.statusNote}</p>
          )}

          {resultSummary.unplacedDiagnostics && resultSummary.unplacedDiagnostics.length > 0 && (
            <div className="p-3 rounded-xl bg-white border border-[#062b42]/12 space-y-1.5">
              <div className="text-[11px] font-semibold text-[#dc2626]">
                Unplaced Session Diagnostics ({resultSummary.unplacedDiagnostics.length})
              </div>
              <ul className="list-disc list-inside space-y-1 text-[11px] text-[#062b42]/70">
                {resultSummary.unplacedDiagnostics.slice(0, 6).map((d, idx) => (
                  <li key={idx}>
                    <span className="font-mono-tabular font-semibold text-[#062b42]">
                      {d.courseCode || 'Course'} ({d.batchCode || d.sectionCode || 'Batch'})
                    </span>
                    : {d.message || d.reasonCode || 'Unable to place session'}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {resultSummary.votingTraceability && resultSummary.votingTraceability.length > 0 && (
            <div className="p-3 rounded-xl bg-white border border-[#062b42]/12 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-[#062b42]">
                  Approved Student Voting Fulfillment ({resultSummary.votingTraceability.length})
                </div>
                <div className="text-[10.5px] font-mono-tabular text-[#062b42]/60">
                  {
                    resultSummary.votingTraceability.filter(
                      t => t.fulfillmentStatus === 'satisfied'
                    ).length
                  }{' '}
                  satisfied
                </div>
              </div>
              <div className="space-y-1.5">
                {resultSummary.votingTraceability.map(item => {
                  const status = item.fulfillmentStatus || 'not_satisfied';
                  const badgeCls =
                    status === 'satisfied'
                      ? 'bg-[#dcfce7] text-[#15803d] border-[#15803d]/20'
                      : status === 'partially_satisfied'
                      ? 'bg-[#fef3c7] text-[#b45309] border-[#d97706]/25'
                      : 'bg-[#fee2e2] text-[#b91c1c] border-[#dc2626]/20';
                  const statusLabel =
                    status === 'satisfied'
                      ? 'Satisfied'
                      : status === 'partially_satisfied'
                      ? 'Partially Satisfied'
                      : 'Not Satisfied';
                  return (
                    <div
                      key={`${item.pollId}-${item.batchId || item.batchCode || 'batch'}`}
                      className="rounded-lg bg-[#fcf7f1]/70 border border-[#062b42]/10 px-2.5 py-2 text-[11px] space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="font-semibold text-[#062b42]">
                          {item.batchCode || item.batchName || 'Batch'}
                          {item.sectionsIncluded && item.sectionsIncluded.length > 0
                            ? ` (${item.sectionsIncluded.join(', ')})`
                            : ''}
                          {' · '}
                          <span className="font-normal text-[#062b42]/80">{item.pollTitle}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {item.hardConstraintBlocked && (
                            <span className="px-1.5 py-0.5 rounded bg-[#fee2e2] text-[#991b1b] text-[10px] font-semibold">
                              Hard Constraint Blocked
                            </span>
                          )}
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badgeCls}`}>
                            {statusLabel}
                            {item.fulfillmentScore !== undefined
                              ? ` (${Math.round(Number(item.fulfillmentScore))}%)`
                              : ''}
                          </span>
                        </div>
                      </div>
                      <div className="text-[10.5px] text-[#062b42]/70">
                        Winning choice: <strong className="text-[#062b42]">{item.winningOption}</strong>
                        {item.fulfillmentReason ? ` — ${item.fulfillmentReason}` : ''}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Action Footer */}
      <div className="pt-3 border-t border-[#062b42]/12 flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={isRunning}
          onClick={onBackToScope}
        >
          {isSuccess ? 'New Scope' : 'Back'}
        </Button>

        <div className="flex flex-wrap items-center gap-2.5">
          {isFailed && (
            <Button
              type="button"
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={onRetry}
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
            >
              Retry Generation
            </Button>
          )}

          {isSuccess && (
            <>
              {onViewHistory && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onViewHistory}
                  leftIcon={<History className="w-3.5 h-3.5" />}
                >
                  Inspect in History
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onViewReport}
                leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
              >
                View Report
              </Button>
              <Button
                type="button"
                variant="primary"
                fillStyle="filled"
                size="sm"
                onClick={onViewTimetable}
                leftIcon={<Calendar className="w-3.5 h-3.5" />}
                rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              >
                View Draft Timetable
              </Button>
            </>
          )}
        </div>
      </div>
    </motion.section>
  );
};
