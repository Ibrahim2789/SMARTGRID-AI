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
      className="sf-card-white p-6 sm:p-8 max-w-3xl mx-auto space-y-6"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-[#E4E2DA]">
        <div className="space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
            Timetable Generation
          </div>
          <h2 className="font-serif-editorial text-2xl sm:text-3xl text-[#171717]">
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
          <p className="text-xs sm:text-sm text-[#57564F]">{scopeTitle}</p>
        </div>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-xs font-mono-tabular text-[#171717] shrink-0 self-start">
          <Clock className="w-3.5 h-3.5 text-[#77766F]" />
          <span>{formatElapsed(elapsedSeconds)}</span>
        </div>
      </div>

      {/* Honest Indeterminate Execution Track while running */}
      {isRunning && (
        <div className="space-y-2">
          <div className="w-full h-1.5 rounded-full bg-[#EDEAE0] overflow-hidden">
            <div className="h-full rounded-full bg-[#171717] sg-indeterminate-bar" />
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#77766F]">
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
      <div className="border border-[#E4E2DA] rounded-xl divide-y divide-[#E4E2DA] bg-white overflow-hidden">
        {stages.map((stage, idx) => {
          const isCompleted = stage.status === 'completed';
          const isActive = stage.status === 'active';
          const isStageFailed = stage.status === 'failed';

          return (
            <div
              key={stage.id}
              className={`px-4 py-3 flex items-center justify-between gap-4 transition-colors ${
                isActive
                  ? 'bg-[#F7F6EF]'
                  : isStageFailed
                  ? 'bg-[#FDE8E8]/50'
                  : 'bg-white'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="shrink-0">
                  {isCompleted ? (
                    <CheckCircle2 className="w-4 h-4 text-[#1B5E20]" />
                  ) : isActive ? (
                    <Loader2 className="w-4 h-4 text-[#171717] animate-spin" />
                  ) : isStageFailed ? (
                    <XCircle className="w-4 h-4 text-[#8B1E1E]" />
                  ) : (
                    <Circle className="w-4 h-4 text-[#D6D3C9]" />
                  )}
                </div>

                <div className="min-w-0">
                  <div
                    className={`text-xs sm:text-sm font-medium truncate ${
                      isCompleted || isActive
                        ? 'text-[#171717]'
                        : isStageFailed
                        ? 'text-[#8B1E1E]'
                        : 'text-[#77766F]'
                    }`}
                  >
                    <span className="font-mono-tabular text-[11px] text-[#77766F] mr-2">
                      0{idx + 1}
                    </span>
                    {stage.label}
                  </div>
                  {stage.detail && (
                    <div className="text-[11px] text-[#57564F] truncate mt-0.5 pl-6">
                      {stage.detail}
                    </div>
                  )}
                </div>
              </div>

              <span
                className={`text-[11px] font-mono-tabular font-semibold shrink-0 ${
                  isCompleted
                    ? 'text-[#1B5E20]'
                    : isActive
                    ? 'text-[#171717]'
                    : isStageFailed
                    ? 'text-[#8B1E1E]'
                    : 'text-[#9E9D96]'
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
        <div className="p-4 rounded-xl bg-[#FDE8E8] border border-[#F5B5B5] space-y-2 text-xs text-[#8B1E1E]">
          <div className="font-semibold">
            {errorMessage || 'Timetable generation could not complete.'}
          </div>
          {blockers.length > 0 && (
            <ul className="list-disc list-inside space-y-1 text-[11px] text-[#6D1717]">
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
              ? 'bg-[#FFF6D6]/60 border-[#F0D98C]'
              : 'bg-[#F7F6EF] border-[#E4E2DA]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#171717]">
              {resultSummary.version} · {resultSummary.scenarioName}
            </span>
            <div className="flex items-center gap-2 font-mono-tabular text-[#57564F]">
              {resultSummary.timetableVersionId && (
                <span className="text-[11px] text-[#77766F]">
                  {resultSummary.timetableVersionId}
                </span>
              )}
              <span>Saved as Draft</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs pt-1">
            <div className="bg-white border border-[#E4E2DA] rounded-lg px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#77766F]">Scheduled</div>
              <div className="font-mono-tabular font-bold text-sm text-[#171717]">
                {resultSummary.placedCount}
              </div>
            </div>
            <div className="bg-white border border-[#E4E2DA] rounded-lg px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#77766F]">Unplaced</div>
              <div
                className={`font-mono-tabular font-bold text-sm ${
                  resultSummary.unplacedCount === 0 ? 'text-[#1B5E20]' : 'text-[#8B5E00]'
                }`}
              >
                {resultSummary.unplacedCount}
              </div>
            </div>
            <div className="bg-white border border-[#E4E2DA] rounded-lg px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#77766F]">Hard Violations</div>
              <div
                className={`font-mono-tabular font-bold text-sm ${
                  resultSummary.clashCount === 0 ? 'text-[#1B5E20]' : 'text-[#8B1E1E]'
                }`}
              >
                {resultSummary.clashCount}
              </div>
            </div>
            <div className="bg-white border border-[#E4E2DA] rounded-lg px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#77766F]">Execution Time</div>
              <div className="font-mono-tabular font-bold text-sm text-[#171717]">
                {resultSummary.executionTimeMs !== undefined
                  ? resultSummary.executionTimeMs >= 1000
                    ? `${(resultSummary.executionTimeMs / 1000).toFixed(2)}s`
                    : `${Math.round(resultSummary.executionTimeMs)}ms`
                  : formatElapsed(elapsedSeconds)}
              </div>
            </div>

            <div className="bg-white border border-[#E4E2DA] rounded-lg px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#77766F]">Fitness Score</div>
              <div className="font-mono-tabular font-bold text-sm text-[#171717]">
                {resultSummary.fitnessScore !== undefined
                  ? `${Number(resultSummary.fitnessScore).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
            <div className="bg-white border border-[#E4E2DA] rounded-lg px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#77766F]">Satisfaction</div>
              <div className="font-mono-tabular font-bold text-sm text-[#171717]">
                {resultSummary.studentSatisfaction !== undefined
                  ? `${Number(resultSummary.studentSatisfaction).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
            <div className="bg-white border border-[#E4E2DA] rounded-lg px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#77766F]">Fairness</div>
              <div className="font-mono-tabular font-bold text-sm text-[#171717]">
                {resultSummary.fairnessScore !== undefined
                  ? `${Number(resultSummary.fairnessScore).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
            <div className="bg-white border border-[#E4E2DA] rounded-lg px-3 py-2">
              <div className="text-[10.5px] uppercase text-[#77766F]">Room Utilization</div>
              <div className="font-mono-tabular font-bold text-sm text-[#171717]">
                {resultSummary.roomUtilization !== undefined
                  ? `${Number(resultSummary.roomUtilization).toFixed(1)}%`
                  : '—'}
              </div>
            </div>
          </div>

          {resultSummary.algorithmSummary && (
            <p className="text-[11px] font-mono-tabular text-[#57564F]">
              {resultSummary.algorithmSummary}
            </p>
          )}

          {resultSummary.statusNote && (
            <p className="text-[11px] text-[#57564F]">{resultSummary.statusNote}</p>
          )}

          {resultSummary.unplacedDiagnostics && resultSummary.unplacedDiagnostics.length > 0 && (
            <div className="p-3 rounded-lg bg-white border border-[#E4E2DA] space-y-1.5">
              <div className="text-[11px] font-semibold text-[#8B1E1E]">
                Unplaced Session Diagnostics ({resultSummary.unplacedDiagnostics.length})
              </div>
              <ul className="list-disc list-inside space-y-1 text-[11px] text-[#57564F]">
                {resultSummary.unplacedDiagnostics.slice(0, 6).map((d, idx) => (
                  <li key={idx}>
                    <span className="font-mono-tabular font-semibold text-[#171717]">
                      {d.courseCode || 'Course'} ({d.batchCode || d.sectionCode || 'Batch'})
                    </span>
                    : {d.message || d.reasonCode || 'Unable to place session'}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Action Footer */}
      <div className="pt-2 border-t border-[#E4E2DA] flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          disabled={isRunning}
          onClick={onBackToScope}
          className="btn-secondary h-9 px-4 text-xs"
        >
          <span>{isSuccess ? 'New Scope' : 'Back'}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          {isFailed && (
            <button
              type="button"
              onClick={onRetry}
              className="btn-primary h-9 px-4 text-xs"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry Generation</span>
            </button>
          )}

          {isSuccess && (
            <>
              {onViewHistory && (
                <button
                  type="button"
                  onClick={onViewHistory}
                  className="btn-secondary h-9 px-4 text-xs"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Inspect in History</span>
                </button>
              )}
              <button
                type="button"
                onClick={onViewReport}
                className="btn-secondary h-9 px-4 text-xs"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>View Report</span>
              </button>
              <button
                type="button"
                onClick={onViewTimetable}
                className="btn-primary h-9 px-4 text-xs"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>View Draft Timetable</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>
    </motion.section>
  );
};
