import type {
  AssignmentValidationResultDTO,
  AssignmentWorkspaceResponseDTO,
  BulkPreviewResponseDTO,
  CopySectionResponseDTO,
  ElectiveEligibleStudentsResponseDTO,
  ElectiveGroupDTO,
  ElectiveGroupsListResponseDTO,
  OptimizationReadinessResponseDTO,
  PollTraceabilityDTO,
  StaffWorkloadDTO
} from '../types/institutional';
import {
  getCurrentSupabaseSession,
  getFreshSupabaseAccessToken,
  getSupabaseClient,
  isSupabaseAuthEnabled,
  refreshSupabaseAccessToken,
  signOutSupabase
} from '../lib/supabaseClient';

export type VotingRole = 'Registrar' | 'Admin' | 'BR' | 'Student' | 'Faculty';
export type BrGenderRole = 'male' | 'female';
export type PollStatus =
  | 'Pending'
  | 'Approved'
  | 'Rejected'
  | 'Needs Correction'
  | 'Published'
  | 'Closed';
export type ResultVisibility = 'always' | 'after_vote' | 'after_close';
export type PollCategory =
  | 'preferred_lecture_timing'
  | 'lecture_timing'
  | 'preferred_free_day'
  | 'lab_timing_preferences'
  | 'lab_timing'
  | 'daily_compactness'
  | 'workload_distribution'
  | 'break_schedule_preference'
  | 'break_and_daily_schedule_preferences'
  | 'break_preferences'
  | 'compactness'
  | 'alternative_scheduling'
  | 'general_suggestion';
export type OptimizerApprovalStatus =
  | 'pending_review'
  | 'approved_for_optimizer'
  | 'rejected_from_optimizer';

export interface StructuredPollCategoryOptionDTO {
  key: string;
  label: string;
  signal?: Record<string, unknown>;
}

export interface StructuredPollCategoryDTO {
  key: PollCategory;
  label: string;
  description: string;
  optimizerEligible: boolean;
  allowCustomOptions: boolean;
  options: StructuredPollCategoryOptionDTO[];
}

export const CANONICAL_POLL_CATEGORIES: StructuredPollCategoryDTO[] = [
  {
    key: 'preferred_lecture_timing',
    label: 'Lecture Timing Preference',
    description: 'Preferred daily time window for theory lecture classes across all batch sections.',
    optimizerEligible: true,
    allowCustomOptions: false,
    options: [
      { key: 'morning_window', label: 'Morning Window (9:00 AM – 12:30 PM)' },
      { key: 'midday_window', label: 'Midday Window (11:00 AM – 2:30 PM)' },
      { key: 'afternoon_window', label: 'Afternoon Window (12:30 PM – 5:00 PM)' },
      { key: 'avoid_early_8am', label: 'Avoid Early Morning Starts (9:00 AM or Later)' },
      { key: 'avoid_late_afternoon', label: 'Avoid Late Afternoon Slots (Finish by 4:00 PM)' },
      { key: 'balanced_timing', label: 'Balanced / No Time Window Preference' }
    ]
  },
  {
    key: 'preferred_free_day',
    label: 'Preferred Free Day',
    description: 'Preferred weekday to keep free of scheduled classes where hard constraints permit.',
    optimizerEligible: true,
    allowCustomOptions: false,
    options: [
      { key: 'free_mon', label: 'Monday Free' },
      { key: 'free_tue', label: 'Tuesday Free' },
      { key: 'free_wed', label: 'Wednesday Free' },
      { key: 'free_thu', label: 'Thursday Free' },
      { key: 'free_fri', label: 'Friday Free' },
      { key: 'no_free_day_preference', label: 'No Free Day Preference' }
    ]
  },
  {
    key: 'lab_timing_preferences',
    label: 'Lab Timing Preference',
    description: 'Preferred time of day or session continuity for laboratory sessions.',
    optimizerEligible: true,
    allowCustomOptions: false,
    options: [
      { key: 'lab_morning', label: 'Morning Labs (Before 12:30 PM)' },
      { key: 'lab_afternoon', label: 'Afternoon Labs (After 12:30 PM)' },
      { key: 'lab_continuous', label: 'Continuous 3-Hour Lab Block' },
      { key: 'lab_no_preference', label: 'No Lab Timing Preference' }
    ]
  },
  {
    key: 'daily_compactness',
    label: 'Daily Compactness',
    description: 'Controls how tightly classes are packed together on each teaching day.',
    optimizerEligible: true,
    allowCustomOptions: false,
    options: [
      { key: 'compact_back_to_back', label: 'Compact Back-to-Back Classes (Minimal Daily Span)' },
      { key: 'moderate_pacing', label: 'Moderate Gaps Permitted Between Classes' },
      { key: 'spread_out_day', label: 'Spread Out Across Teaching Hours' }
    ]
  },
  {
    key: 'workload_distribution',
    label: 'Workload Distribution',
    description: 'Distributes weekly lectures evenly or concentrates them onto fewer heavy days.',
    optimizerEligible: true,
    allowCustomOptions: false,
    options: [
      { key: 'balanced_daily_load', label: 'Balanced Daily Load (Max 3–4 Classes Per Day)' },
      { key: 'concentrated_days', label: 'Concentrated Into Fewer Heavier Days' },
      { key: 'workload_no_preference', label: 'No Workload Distribution Preference' }
    ]
  },
  {
    key: 'break_schedule_preference',
    label: 'Break Preference',
    description: 'Preference for lunch/recovery breaks vs. minimizing idle gaps between sessions.',
    optimizerEligible: true,
    allowCustomOptions: false,
    options: [
      { key: 'preserve_lunch_break', label: 'Preserve Clear Midday / Lunch Break' },
      { key: 'short_recovery_breaks', label: 'Include Short Recovery Breaks Between Classes' },
      { key: 'minimal_idle_gaps', label: 'Minimize Idle Gaps Between Scheduled Classes' }
    ]
  },
  {
    key: 'general_suggestion',
    label: 'General Feedback',
    description: 'Advisory student feedback for administrators only. Never used by the timetable optimizer.',
    optimizerEligible: false,
    allowCustomOptions: true,
    options: []
  }
];

export interface AuthenticatedVotingUser {
  id?: string;
  name: string;
  email: string;
  role: string;
  systemRole?:
    | 'admin'
    | 'university_admin'
    | 'super_admin'
    | 'timetable_manager'
    | 'department_admin'
    | 'br'
    | 'student'
    | 'faculty';
  institution?: string;
  institutionId?: string;
  departmentId?: string | null;
  departmentIds?: string[];
  departmentName?: string | null;
  institutionActive?: boolean;
  onboardingCompleted?: boolean;
  mustResetPassword?: boolean;
  batchId?: string | null;
  academicBatchId?: string | null;
  batchCode?: string | null;
  batchName?: string | null;
  batchSections?: string[];
  brGenderRole?: BrGenderRole | null;
  gender?: BrGenderRole | string | null;
  registrationNumber?: string | null;
  section?: string | null;
  isActive?: boolean;
  token?: string;
}

export interface PasswordTokenSetupDTO {
  token: string;
  expiresAt: string;
  purpose: string;
}

export interface AuthRegistrationOutcome<T = AuthenticatedVotingUser> {
  requiresEmailConfirmation: boolean;
  email?: string;
  message?: string;
  user?: T;
  institutionId?: string;
  institutionName?: string;
  institutionCode?: string;
}

export interface PublicBatchOption {
  id: string;
  code: string;
  name: string;
  departmentCode: string;
  year: number;
  semester: number;
}

export interface PollOptionDTO {
  id: string;
  label: string;
  optionKey?: string | null;
  sortOrder: number;
  votes: number | null;
  percentage: number | null;
}

export interface BatchParticipationDTO {
  batchId: string;
  academicBatchId?: string | null;
  batchCode: string;
  batchName: string;
  section?: string | null;
  studentCount: number;
  votesCast: number;
  participationRate: number;
}

export interface PollDTO {
  id: string;
  title: string;
  description: string;
  batchId: string;
  academicBatchId?: string | null;
  batchCode: string;
  batchName: string;
  departmentCode: string;
  targetScope: 'all_batches' | 'submitting_batch' | 'selected_batches';
  targetBatchIds?: string[];
  sectionsIncluded?: string[];
  eligibleStudentCount?: number;
  participationRate?: number;
  termId?: string | null;
  sectionCode?: string | null;
  expiresAt?: string | null;
  pollCategory?: PollCategory;
  optimizerEligible?: boolean;
  optimizerApprovalStatus?: OptimizerApprovalStatus;
  optimizerRejectionReason?: string | null;
  submittedByUserId: string;
  submittedByName: string;
  brGenderRole: BrGenderRole;
  status: PollStatus;
  rejectionReason: string | null;
  correctionNote?: string | null;
  resultVisibility: ResultVisibility;
  startAt: string | null;
  endAt: string | null;
  publishedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isUpcoming: boolean;
  isExpired: boolean;
  isActiveVotingWindow: boolean;
  hasVoted: boolean;
  myVotedOptionId: string | null;
  myVotedAt: string | null;
  canViewResults: boolean;
  totalVotes: number;
  options: PollOptionDTO[];
  batchBreakdown: BatchParticipationDTO[];
}

export interface BatchRepresentativeAssignmentDTO {
  assignmentId: string;
  userId: string;
  name: string;
  email: string;
  genderRole?: BrGenderRole;
  section?: string | null;
  registrationNumber?: string | null;
  isActive: boolean;
  credentialHint?: string | null;
  assignedAt: string;
}

export interface BatchSectionDetailDTO {
  id: string;
  code: string;
  section?: string;
  studentCount?: number;
}

export interface BatchEligibleStudentDTO {
  id: string;
  name: string;
  email: string;
  role: string;
  gender?: string | null;
  section?: string;
  registrationNumber?: string | null;
  batchId?: string | null;
  academicBatchId?: string | null;
}

export interface BatchDTO {
  id: string;
  academicBatchId?: string;
  primaryBatchRowId?: string;
  code: string;
  batchCode?: string;
  name: string;
  departmentId?: string | null;
  departmentCode: string;
  programId?: string | null;
  programCode?: string | null;
  programName?: string | null;
  year: number;
  semester: number;
  studentCount: number;
  sections?: BatchSectionDetailDTO[];
  sectionIds?: string[];
  totalVotesCast?: number;
  uniqueVoters?: number;
  questionsSubmitted?: number;
  maleBrQuestions?: number;
  femaleBrQuestions?: number;
  eligibleStudents?: BatchEligibleStudentDTO[];
  maleRepresentative: BatchRepresentativeAssignmentDTO | null;
  femaleRepresentative: BatchRepresentativeAssignmentDTO | null;
}

export interface BrAccountDTO {
  id: string;
  name: string;
  email: string;
  gender: BrGenderRole | null;
  batchId: string | null;
  academicBatchId?: string | null;
  batchCode: string | null;
  batchName: string | null;
  sections?: string[];
  section?: string | null;
  registrationNumber?: string | null;
  isActive: boolean;
  hasActiveAssignment: boolean;
  credentialHint: string | null;
  questionsSubmittedCount: number;
  createdAt: string;
}

export interface VotingOverviewResponse {
  user: AuthenticatedVotingUser;
  polls: PollDTO[];
  batches: BatchDTO[];
  brAccounts: BrAccountDTO[];
  pollCategories?: StructuredPollCategoryDTO[];
}

let activeSessionEpoch = 0;
let isSessionSignedOut = false;
let apiMutationSeq = 0;

const WORKSPACE_CACHE_PREFIX = 'smartgrid_ws_v1::';
const WORKSPACE_SNAPSHOT_MAX_AGE_MS = 10 * 60 * 1000;
const memoryWorkspaceCache = new Map<string, { savedAt: number; workspace: Record<string, unknown> }>();
const inFlightGetRequests = new Map<string, Promise<unknown>>();
const apiGetCache = new Map<string, { expiresAt: number; data: unknown }>();
let cachedInstitutionsList: { key: string; expiresAt: number; data: RegisteredInstitutionDTO[] } | null = null;
const inFlightInstitutionsRequests = new Map<string, Promise<RegisteredInstitutionDTO[]>>();

function getGetCacheTtlMs(url: string): number {
  const path = url.split('?')[0];
  if (path.endsWith('/workspace')) return 8000;
  if (path === '/api/institutions') return 15000;
  if (path === '/api/notifications') return 15000;
  if (path === '/api/voting/overview') return 8000;
  if (path.startsWith('/api/voting/admin/')) return 10000;
  if (path.startsWith('/api/assignments/')) return 8000;
  if (path === '/api/analytics/overview') return 12000;
  if (path === '/api/timetables' || path.startsWith('/api/timetables/')) return 10000;
  if (path === '/api/optimization/runs') return 10000;
  if (path.startsWith('/api/rescheduling/')) return 8000;
  if (path.startsWith('/api/preferences/')) return 10000;
  if (path.startsWith('/api/super-admin/')) return 12000;
  if (path === '/api/users' || path === '/api/audit-logs') return 10000;
  if (
    path === '/api/departments' ||
    path === '/api/programs' ||
    path === '/api/academic-batches' ||
    path === '/api/courses' ||
    path === '/api/instructors' ||
    path === '/api/classrooms' ||
    path === '/api/students'
  ) {
    return 10000;
  }
  return 0;
}

export function invalidateApiReadCache(prefixes?: string[]): void {
  if (!prefixes || prefixes.length === 0) {
    apiGetCache.clear();
    inFlightGetRequests.clear();
    cachedInstitutionsList = null;
    return;
  }
  for (const key of Array.from(apiGetCache.keys())) {
    const sepIdx = key.indexOf('::');
    const url = sepIdx >= 0 ? key.slice(sepIdx + 2) : key;
    if (prefixes.some(prefix => url.startsWith(prefix))) {
      apiGetCache.delete(key);
    }
  }
  for (const key of Array.from(inFlightGetRequests.keys())) {
    const sepIdx = key.indexOf('::');
    const url = sepIdx >= 0 ? key.slice(sepIdx + 2) : key;
    if (prefixes.some(prefix => url.startsWith(prefix))) {
      inFlightGetRequests.delete(key);
    }
  }
  if (prefixes.some(p => p.startsWith('/api/institutions') || p.startsWith('/api/super-admin'))) {
    cachedInstitutionsList = null;
  }
}

export function clearWorkspaceSnapshotCache(institutionId?: string): void {
  if (!institutionId) {
    memoryWorkspaceCache.clear();
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(WORKSPACE_CACHE_PREFIX)) {
          sessionStorage.removeItem(k);
        }
      }
    } catch {
      // Ignore storage errors
    }
    return;
  }
  const suffix = `::${institutionId}`;
  for (const key of Array.from(memoryWorkspaceCache.keys())) {
    if (key.endsWith(suffix)) {
      memoryWorkspaceCache.delete(key);
    }
  }
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(WORKSPACE_CACHE_PREFIX) && k.endsWith(suffix)) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function getCachedWorkspaceSnapshot(
  userId: string | undefined,
  institutionId: string | undefined
): Record<string, unknown> | null {
  if (isSessionSignedOut || !userId || !institutionId) return null;
  const key = `${WORKSPACE_CACHE_PREFIX}${userId}::${institutionId}`;
  const mem = memoryWorkspaceCache.get(key);
  if (mem && Date.now() - mem.savedAt <= WORKSPACE_SNAPSHOT_MAX_AGE_MS) {
    return mem.workspace;
  }
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; workspace?: Record<string, unknown> };
    if (
      parsed &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt <= WORKSPACE_SNAPSHOT_MAX_AGE_MS &&
      parsed.workspace &&
      typeof parsed.workspace === 'object'
    ) {
      memoryWorkspaceCache.set(key, { savedAt: parsed.savedAt, workspace: parsed.workspace });
      return parsed.workspace;
    }
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function setCachedWorkspaceSnapshot(
  userId: string | undefined,
  institutionId: string | undefined,
  workspace: Record<string, unknown>
): void {
  if (isSessionSignedOut || !userId || !institutionId || !workspace || typeof workspace !== 'object') return;
  const key = `${WORKSPACE_CACHE_PREFIX}${userId}::${institutionId}`;
  const entry = { savedAt: Date.now(), workspace };
  memoryWorkspaceCache.set(key, entry);
  try {
    const serialized = JSON.stringify(entry);
    // Keep sessionStorage responsive (~2.5MB cap)
    if (serialized.length <= 2_500_000) {
      sessionStorage.setItem(key, serialized);
    }
  } catch {
    // Clear older cached snapshots if sessionStorage quota is tight
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(WORKSPACE_CACHE_PREFIX) && k !== key) {
          sessionStorage.removeItem(k);
        }
      }
      sessionStorage.setItem(key, JSON.stringify(entry));
    } catch {
      // Ignore storage quota failures; memory cache still holds snapshot
    }
  }
}

export function getActiveSessionEpoch(): number {
  return activeSessionEpoch;
}

export function isCurrentlySignedOut(): boolean {
  return isSessionSignedOut;
}

export function getStoredUser(): AuthenticatedVotingUser | null {
  if (isSessionSignedOut) return null;
  try {
    const raw = sessionStorage.getItem('smartgrid_user');
    return raw ? (JSON.parse(raw) as AuthenticatedVotingUser) : null;
  } catch {
    return null;
  }
}

function saveStoredUser(user: AuthenticatedVotingUser, expectedEpoch?: number): void {
  if (isSessionSignedOut) return;
  if (expectedEpoch !== undefined && expectedEpoch !== activeSessionEpoch) return;
  try {
    sessionStorage.setItem('smartgrid_user', JSON.stringify(user));
  } catch {
    // Ignore storage errors
  }
}

export function clearStoredUser(): void {
  activeSessionEpoch += 1;
  isSessionSignedOut = true;
  apiGetCache.clear();
  inFlightGetRequests.clear();
  cachedInstitutionsList = null;
  inFlightInstitutionsRequests.clear();
  clearWorkspaceSnapshotCache();
  try {
    sessionStorage.removeItem('smartgrid_user');
  } catch {
    // Ignore storage errors
  }
}

export function markSessionActive(user: AuthenticatedVotingUser): void {
  activeSessionEpoch += 1;
  isSessionSignedOut = false;
  apiGetCache.clear();
  inFlightGetRequests.clear();
  cachedInstitutionsList = null;
  inFlightInstitutionsRequests.clear();
  try {
    sessionStorage.setItem('smartgrid_user', JSON.stringify(user));
  } catch {
    // Ignore storage errors
  }
}

export interface RegisteredInstitutionDTO {
  id: string;
  name: string;
  code: string;
  campusName?: string;
  accreditation?: string;
  academicYear?: string;
  currentTerm?: string;
  workingDays?: string[];
  dayStartTime?: string;
  dayEndTime?: string;
  periodLengthMinutes?: number;
  shortBreakMinutes?: number;
  middayBreakEnabled?: boolean;
  middayBreakStart?: string;
  middayBreakDuration?: number;
  labDurationMinutes?: number;
  labSplitAllowed?: boolean;
  extendedLectureSplitAllowed?: boolean;
  extendedLectureSessionDurations?: number[];
  isDemoTemplate?: boolean;
  isSample?: boolean;
  studentCount?: number;
}

function normalizeInstitutionRow(raw: Record<string, unknown>): RegisteredInstitutionDTO {
  const wdRaw = raw.workingDays ?? raw.working_days;
  const workingDays = Array.isArray(wdRaw)
    ? wdRaw.map(String)
    : typeof wdRaw === 'string'
    ? wdRaw.split(',').map(s => s.trim()).filter(Boolean)
    : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const isSample = Boolean(raw.isSample ?? raw.is_sample ?? raw.isDemoTemplate);
  const extSplitAllowed = Boolean(raw.extendedLectureSplitAllowed ?? raw.extended_lecture_split_allowed ?? false);
  const rawExtDurs = raw.extendedLectureSessionDurations ?? raw.extended_lecture_session_durations;
  const extDurations = Array.isArray(rawExtDurs)
    ? rawExtDurs.map(v => Math.round(Number(v))).filter(v => Number.isFinite(v) && v > 0)
    : [180];
  return {
    id: String(raw.id || ''),
    name: String(raw.name || ''),
    code: String(raw.code || ''),
    campusName: String(raw.campusName ?? raw.campus_name ?? 'Main Campus'),
    accreditation: raw.accreditation ? String(raw.accreditation) : undefined,
    academicYear: raw.academicYear ? String(raw.academicYear) : raw.academic_year ? String(raw.academic_year) : undefined,
    currentTerm: raw.currentTerm ? String(raw.currentTerm) : raw.current_term ? String(raw.current_term) : undefined,
    workingDays,
    dayStartTime: String(raw.dayStartTime ?? raw.day_start_time ?? '09:00'),
    dayEndTime: String(raw.dayEndTime ?? raw.day_end_time ?? '17:00'),
    periodLengthMinutes: Number(raw.periodLengthMinutes ?? raw.period_length_minutes ?? 50),
    shortBreakMinutes: Number(raw.shortBreakMinutes ?? raw.short_break_minutes ?? 10),
    middayBreakEnabled: Boolean(raw.middayBreakEnabled ?? raw.midday_break_enabled ?? true),
    middayBreakStart: String(raw.middayBreakStart ?? raw.midday_break_start ?? '13:00'),
    middayBreakDuration: Number(raw.middayBreakDuration ?? raw.midday_break_duration ?? 60),
    labDurationMinutes: Number(raw.labDurationMinutes ?? raw.lab_duration_minutes ?? 180),
    labSplitAllowed: Boolean(raw.labSplitAllowed ?? raw.lab_split_allowed ?? false),
    extendedLectureSplitAllowed: extSplitAllowed,
    extendedLectureSessionDurations: extSplitAllowed && extDurations.length > 0 ? extDurations : [180],
    isDemoTemplate: isSample,
    isSample,
    studentCount: raw.studentCount !== undefined ? Number(raw.studentCount) : undefined
  };
}

function sleepMs(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isServerStartingResponse(res: Response, rawText: string, contentType: string): boolean {
  const lowType = contentType.toLowerCase();
  const lowBody = rawText.trimStart().toLowerCase();
  const looksLikeHtml =
    lowType.includes('text/html') ||
    lowBody.startsWith('<!doctype') ||
    lowBody.startsWith('<html');
  if (!looksLikeHtml) {
    // Also treat express proxy boot-wait JSON (502/503) as waking up
    if ((res.status === 502 || res.status === 503) && lowBody.includes('temporarily unreachable')) {
      return true;
    }
    if (res.status === 503 && lowBody.includes('still starting up')) {
      return true;
    }
    return false;
  }
  const titleMatch = rawText.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = (titleMatch ? titleMatch[1] : '').trim().toLowerCase();
  return (
    title.includes('starting server') ||
    lowBody.includes('starting server...') ||
    lowBody.includes('starting server')
  );
}

async function waitForBackendServerReady(
  maxWaitMs = 20000,
  signal?: AbortSignal | null
): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) return false;
    try {
      const healthRes = await fetch('/api/health', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        signal
      });
      const ct = (healthRes.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json') && healthRes.ok) {
        return true;
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return false;
      }
    }
    await sleepMs(1000, signal).catch(() => {});
  }
  return false;
}

export async function resilientApiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  maxWakeupWaitMs = 20000
): Promise<Response> {
  const requestInit: RequestInit = {
    credentials: 'same-origin',
    ...init
  };
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fetch(input, requestInit);
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const isPossibleBootJson = res.status === 502 || res.status === 503;
    if (contentType.includes('application/json') && !isPossibleBootJson) {
      return res;
    }
    // Clone before reading so callers can still read res.text()/res.json() normally
    const sampleText = await res
      .clone()
      .text()
      .catch(() => '');
    const isWakingUp = isServerStartingResponse(res, sampleText, contentType);
    if (!isWakingUp || attempt === maxAttempts - 1) {
      return res;
    }
    const canReplay = !(requestInit.body instanceof ReadableStream);
    if (!canReplay) {
      return res;
    }
    const ready = await waitForBackendServerReady(maxWakeupWaitMs, requestInit.signal);
    if (!ready) {
      return res;
    }
  }
  return fetch(input, requestInit);
}

export async function fetchInstitutionsApi(
  token?: string,
  options?: { skipCache?: boolean }
): Promise<RegisteredInstitutionDTO[]> {
  try {
    const authToken = token ?? getStoredUser()?.token;
    const cacheKey = `${activeSessionEpoch}:${authToken ? authToken.slice(-16) : 'anon'}`;
    if (
      !options?.skipCache &&
      cachedInstitutionsList &&
      cachedInstitutionsList.key === cacheKey &&
      Date.now() < cachedInstitutionsList.expiresAt
    ) {
      return cachedInstitutionsList.data;
    }
    const existingFlight = inFlightInstitutionsRequests.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }

    const reqPromise = (async () => {
      const headers: Record<string, string> = {};
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }
      const res = await resilientApiFetch('/api/institutions', { headers }, 8000);
      const data = await res.json().catch(() => ({ institutions: [] }));
      const list = Array.isArray(data.institutions) ? data.institutions : [];
      const normalized = list.map((row: Record<string, unknown>) => normalizeInstitutionRow(row));
      if (res.ok) {
        cachedInstitutionsList = {
          key: cacheKey,
          expiresAt: Date.now() + 15000,
          data: normalized
        };
      }
      return normalized;
    })();

    inFlightInstitutionsRequests.set(cacheKey, reqPromise);
    try {
      return await reqPromise;
    } finally {
      inFlightInstitutionsRequests.delete(cacheKey);
    }
  } catch {
    return [];
  }
}

export async function fetchPublicBatches(institutionId?: string): Promise<PublicBatchOption[]> {
  const query = institutionId ? `?institutionId=${encodeURIComponent(institutionId)}` : '';
  const res = await resilientApiFetch(`/api/auth/batches-public${query}`, undefined, 8000);
  const data = await res.json().catch(() => ({ batches: [] }));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load batches.');
  }
  return (data.batches || []) as PublicBatchOption[];
}

function describeHtmlApiResponse(res: Response, rawText: string, contentType: string): string {
  const titleMatch = rawText.match(/<title[^>]*>([^<]+)<\/title>/i);
  const pageTitle = titleMatch ? titleMatch[1].trim() : '';
  let responsePath = '';
  try {
    responsePath = res.url ? new URL(res.url).pathname : '';
  } catch {
    responsePath = res.url || '';
  }

  if (pageTitle.toLowerCase().includes('starting server') || rawText.toLowerCase().includes('starting server...')) {
    return 'The SmartGrid preview server was waking up from idle ("Starting Server..."). Wait a few seconds and click submit again.';
  }

  const isCookieCheck =
    responsePath.includes('__cookie_check') ||
    pageTitle.toLowerCase() === 'cookie check' ||
    rawText.includes('__SECURE-aistudio_auth_flow_may_set_cookies');

  if (isCookieCheck) {
    return 'Preview session cookie check intercepted the /api request (/__cookie_check.html). Open the Development App URL in a new standalone browser tab (or enable third-party cookies for this preview and refresh), then submit again.';
  }

  const isStaticSpaHtml =
    pageTitle.toLowerCase().includes('smartgrid ai') ||
    rawText.includes('/src/main.tsx') ||
    rawText.includes('<div id="root"></div>');

  if (isStaticSpaHtml) {
    return `Received the SmartGrid frontend HTML page instead of API JSON (HTTP ${res.status}${responsePath ? ` at ${responsePath}` : ''}). This host is serving static files without the Express + FastAPI backend proxy—open the Development App URL or run npm run dev.`;
  }

  return `Backend API returned an HTML page${pageTitle ? ` ("${pageTitle}")` : ''} instead of JSON (HTTP ${res.status}, content-type: ${contentType || 'unknown'}${responsePath ? `, path: ${responsePath}` : ''}). Refresh the preview and verify the backend server is running.`;
}

export async function parseJsonPayloadOrThrow(
  res: Response,
  fallbackError: string
): Promise<Record<string, any>> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text().catch(() => '');
  let data: Record<string, any> = {};
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        data = parsed as Record<string, any>;
      }
    } catch {
      const trimmed = rawText.trimStart().toLowerCase();
      const looksLikeHtml =
        contentType.includes('text/html') ||
        trimmed.startsWith('<!doctype') ||
        trimmed.startsWith('<html');
      if (looksLikeHtml) {
        throw new Error(describeHtmlApiResponse(res, rawText, contentType));
      }
      if (res.ok) {
        throw new Error(
          `Backend API returned an invalid non-JSON response (HTTP ${res.status}, content-type: ${contentType || 'unknown'}). Ensure the SmartGrid backend server is running and /api requests are proxied.`
        );
      }
      throw new Error(fallbackError);
    }
  }
  return data;
}

async function parseAuthJsonResponse(
  res: Response,
  fallbackError: string
): Promise<Record<string, any>> {
  const data = await parseJsonPayloadOrThrow(res, fallbackError);
  if (!res.ok) {
    const detailStr =
      typeof data.detail === 'string'
        ? data.detail
        : typeof data.detail?.error === 'string'
        ? data.detail.error
        : '';
    throw new Error(String(data.error || detailStr || fallbackError));
  }
  return data;
}

async function validateRegistrationPreflight(
  payload: Record<string, unknown>
): Promise<void> {
  const res = await resilientApiFetch('/api/auth/validate-registration', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  await parseAuthJsonResponse(res, 'Registration validation failed.');
}

function isDuplicateSupabaseSignup(
  data: { user?: { identities?: unknown[] | null } | null; session?: unknown },
  error: { message?: string } | null
): boolean {
  const msg = (error?.message || '').toLowerCase();
  if (
    msg.includes('already registered') ||
    msg.includes('user already exists') ||
    msg.includes('already been registered')
  ) {
    return true;
  }
  // When Supabase Email Confirmation is ON, duplicate signUp returns user with empty identities[]
  if (!error && data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return true;
  }
  return false;
}

export async function registerStudentAccount(payload: {
  name: string;
  email: string;
  registrationNumber: string;
  batchId: string;
  customBatchCode?: string;
  section: string;
  password: string;
  confirmPassword: string;
  institutionId?: string;
}): Promise<AuthRegistrationOutcome> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const supaClient = await getSupabaseClient();

  if (supaClient) {
    if (payload.password.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }
    if (payload.password !== payload.confirmPassword) {
      throw new Error('Password and Confirm Password do not match.');
    }

    await validateRegistrationPreflight({
      type: 'student',
      name: payload.name,
      email: cleanEmail,
      registrationNumber: payload.registrationNumber,
      batchId: payload.batchId,
      customBatchCode: payload.customBatchCode,
      section: payload.section,
      institutionId: payload.institutionId
    });

    const { data: signUpData, error: signUpError } = await supaClient.auth.signUp({
      email: cleanEmail,
      password: payload.password,
      options: {
        emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
        data: {
          name: payload.name.trim(),
          registration_type: 'student',
          institution_id: payload.institutionId || '',
          registration_number: payload.registrationNumber.trim().toUpperCase(),
          batch_id: payload.batchId,
          custom_batch_code: payload.customBatchCode?.trim().toUpperCase() || '',
          section: payload.section
        }
      }
    });

    if (isDuplicateSupabaseSignup(signUpData, signUpError)) {
      throw new Error(
        `An account with email "${cleanEmail}" is already registered in Supabase Authentication. Please sign in or reset your password.`
      );
    }
    if (signUpError) {
      throw new Error(signUpError.message || 'Unable to register account with Supabase Auth.');
    }

    const accessToken = signUpData.session?.access_token;
    if (!accessToken) {
      return {
        requiresEmailConfirmation: true,
        email: cleanEmail,
        message: `Account created in Supabase Authentication for ${cleanEmail}. Please open the confirmation email in your inbox, verify your address, and then sign in to finish activating your student profile.`
      };
    }

    try {
      const res = await resilientApiFetch('/api/auth/register-student', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          name: payload.name,
          email: cleanEmail,
          registrationNumber: payload.registrationNumber,
          batchId: payload.batchId,
          customBatchCode: payload.customBatchCode,
          section: payload.section,
          institutionId: payload.institutionId
        })
      });
      const data = await parseAuthJsonResponse(res, 'Student registration failed.');
      if (!data.user || typeof data.user !== 'object') {
        throw new Error('Student account response did not include a valid user session.');
      }
      const user = { ...(data.user as AuthenticatedVotingUser), token: accessToken };
      markSessionActive(user);
      return { requiresEmailConfirmation: false, user };
    } catch (err) {
      await signOutSupabase();
      throw err;
    }
  }

  const res = await resilientApiFetch('/api/auth/register-student', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await parseAuthJsonResponse(res, 'Student registration failed.');
  if (!data.user || typeof data.user !== 'object') {
    throw new Error('Student account response did not include a valid user session.');
  }
  const user = data.user as AuthenticatedVotingUser;
  markSessionActive(user);
  return { requiresEmailConfirmation: false, user };
}

export async function activateFacultyAccount(payload: {
  name: string;
  email: string;
  department: string;
  institutionId: string;
  password: string;
  confirmPassword: string;
}): Promise<AuthRegistrationOutcome> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const supaClient = await getSupabaseClient();

  if (supaClient) {
    if (payload.password.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }
    if (payload.password !== payload.confirmPassword) {
      throw new Error('Password and Confirm Password do not match.');
    }

    await validateRegistrationPreflight({
      type: 'faculty',
      name: payload.name,
      email: cleanEmail,
      department: payload.department,
      institutionId: payload.institutionId
    });

    const { data: signUpData, error: signUpError } = await supaClient.auth.signUp({
      email: cleanEmail,
      password: payload.password,
      options: {
        emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
        data: {
          name: payload.name.trim(),
          registration_type: 'faculty',
          institution_id: payload.institutionId,
          department: payload.department.trim()
        }
      }
    });

    if (isDuplicateSupabaseSignup(signUpData, signUpError)) {
      throw new Error(
        `An account with email "${cleanEmail}" is already registered in Supabase Authentication. Please sign in or reset your password.`
      );
    }
    if (signUpError) {
      throw new Error(signUpError.message || 'Unable to register faculty account with Supabase Auth.');
    }

    const accessToken = signUpData.session?.access_token;
    if (!accessToken) {
      return {
        requiresEmailConfirmation: true,
        email: cleanEmail,
        message: `Faculty account created in Supabase Authentication for ${cleanEmail}. Please confirm your email address from your inbox, then sign in to open your Faculty portal.`
      };
    }

    try {
      const res = await resilientApiFetch('/api/auth/activate-faculty', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          name: payload.name,
          email: cleanEmail,
          department: payload.department,
          institutionId: payload.institutionId
        })
      });
      const data = await parseAuthJsonResponse(res, 'Faculty account activation failed.');
      if (!data.user || typeof data.user !== 'object') {
        throw new Error('Faculty activation response did not include a valid user session.');
      }
      const user = { ...(data.user as AuthenticatedVotingUser), token: accessToken };
      markSessionActive(user);
      return { requiresEmailConfirmation: false, user };
    } catch (err) {
      await signOutSupabase();
      throw err;
    }
  }

  const res = await resilientApiFetch('/api/auth/activate-faculty', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await parseAuthJsonResponse(res, 'Faculty account activation failed.');
  if (!data.user || typeof data.user !== 'object') {
    throw new Error('Faculty activation response did not include a valid user session.');
  }
  const user = data.user as AuthenticatedVotingUser;
  markSessionActive(user);
  return { requiresEmailConfirmation: false, user };
}

export async function registerUniversityAccount(payload: {
  name: string;
  code: string;
  campusName: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
  workingDays?: string;
  dayStartTime?: string;
  dayEndTime?: string;
  periodLengthMinutes?: number;
  shortBreakMinutes?: number;
  middayBreakEnabled?: boolean;
  middayBreakStart?: string;
  middayBreakDuration?: number;
  labDurationMinutes?: number;
  extendedLectureSplitAllowed?: boolean;
  extendedLectureSessionDurations?: number[];
}): Promise<AuthRegistrationOutcome> {
  const cleanEmail = payload.adminEmail.trim().toLowerCase();
  const supaClient = await getSupabaseClient();

  if (supaClient) {
    if (payload.adminPassword.length < 6) {
      throw new Error('Administrator password must be at least 6 characters long.');
    }

    await validateRegistrationPreflight({
      type: 'university',
      name: payload.name,
      code: payload.code,
      adminName: payload.adminName,
      adminEmail: cleanEmail
    });

    const { data: signUpData, error: signUpError } = await supaClient.auth.signUp({
      email: cleanEmail,
      password: payload.adminPassword,
      options: {
        emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
        data: {
          name: payload.adminName.trim() || 'University Administrator',
          registration_type: 'university_onboarding',
          university_name: payload.name.trim(),
          university_code: payload.code.trim().toUpperCase(),
          campus_name: payload.campusName.trim() || 'Main Campus'
        }
      }
    });

    if (isDuplicateSupabaseSignup(signUpData, signUpError)) {
      throw new Error(
        `An account with email "${cleanEmail}" is already registered in Supabase Authentication. Please sign in or use a different official email.`
      );
    }
    if (signUpError) {
      throw new Error(signUpError.message || 'Unable to create Supabase Auth administrator account.');
    }

    const accessToken = signUpData.session?.access_token;
    if (!accessToken) {
      return {
        requiresEmailConfirmation: true,
        email: cleanEmail,
        message: `Administrator account created in Supabase Authentication for ${cleanEmail}. Confirm your email address from your inbox and sign in as Admin to finish provisioning ${payload.name}.`
      };
    }

    try {
      const res = await resilientApiFetch('/api/institutions/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          ...payload,
          adminEmail: cleanEmail
        })
      });
      const data = await parseAuthJsonResponse(res, 'Failed to register university.');
      const user = data.user as AuthenticatedVotingUser | undefined;
      const institutionId = String(data.institutionId || user?.institutionId || '').trim();
      if (!institutionId || !user || typeof user !== 'object') {
        throw new Error(
          'University registration did not receive a valid workspace and administrator session from the backend API.'
        );
      }
      const normalizedUser: AuthenticatedVotingUser = {
        ...user,
        institutionId: user.institutionId || institutionId,
        token: accessToken
      };
      markSessionActive(normalizedUser);
      return {
        requiresEmailConfirmation: false,
        institutionId,
        institutionName: String(data.institutionName || payload.name),
        institutionCode: String(data.institutionCode || payload.code.toUpperCase()),
        user: normalizedUser
      };
    } catch (err) {
      await signOutSupabase();
      throw err;
    }
  }

  const res = await resilientApiFetch('/api/institutions/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await parseAuthJsonResponse(res, 'Failed to register university.');
  const user = data.user as AuthenticatedVotingUser | undefined;
  const institutionId = String(data.institutionId || user?.institutionId || '').trim();
  if (!institutionId || !user || typeof user !== 'object') {
    throw new Error(
      'University registration did not receive a valid workspace and administrator session from the backend API.'
    );
  }
  const normalizedUser: AuthenticatedVotingUser = {
    ...user,
    institutionId: user.institutionId || institutionId
  };
  markSessionActive(normalizedUser);
  return {
    requiresEmailConfirmation: false,
    institutionId,
    institutionName: String(data.institutionName || payload.name),
    institutionCode: String(data.institutionCode || payload.code.toUpperCase()),
    user: normalizedUser
  };
}

export async function resendConfirmationEmailApi(email: string): Promise<string> {
  const cleanEmail = email.trim().toLowerCase();
  const supaClient = await getSupabaseClient();
  if (!supaClient) {
    throw new Error('Supabase Auth client is not configured for confirmation emails.');
  }
  const { error } = await supaClient.auth.resend({
    type: 'signup',
    email: cleanEmail,
    options: {
      emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined
    }
  });
  if (error) {
    throw new Error(error.message || 'Unable to resend confirmation email.');
  }
  return `A fresh confirmation email has been sent to ${cleanEmail}.`;
}

export async function syncSupabaseProfileWithBackend(
  accessToken: string,
  expectedPortalRole?: 'student' | 'br' | 'admin' | 'faculty'
): Promise<AuthenticatedVotingUser | null> {
  const epochAtStart = activeSessionEpoch;
  if (isSessionSignedOut) return null;
  const res = await resilientApiFetch('/api/auth/sync-profile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify(expectedPortalRole ? { expectedPortalRole } : {})
  });
  if (isSessionSignedOut || epochAtStart !== activeSessionEpoch) {
    return null;
  }
  const data = await parseAuthJsonResponse(res, 'Unable to synchronize authenticated profile.');
  if (data?.user && typeof data.user === 'object') {
    const user = { ...(data.user as AuthenticatedVotingUser), token: accessToken };
    saveStoredUser(user, epochAtStart);
    return user;
  }
  return null;
}

export async function loginWithBackend(
  email: string,
  password?: string,
  expectedPortalRole?: 'student' | 'br' | 'admin' | 'faculty'
): Promise<AuthenticatedVotingUser> {
  const cleanEmail = email.trim().toLowerCase();
  const supaClient = await getSupabaseClient();

  if (supaClient) {
    if (!password) {
      throw new Error('Please enter your account password.');
    }
    const { data: signInData, error: signInError } = await supaClient.auth.signInWithPassword({
      email: cleanEmail,
      password
    });

    if (signInError || !signInData.session?.access_token) {
      const lowMsg = (signInError?.message || '').toLowerCase();
      if (lowMsg.includes('not confirmed')) {
        throw new Error(
          'Please confirm your email address using the link sent to your inbox before signing in.'
        );
      }
      // Let backend inspect whether an unlinked legacy profile exists to provide migration guidance
      const fallbackRes = await resilientApiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password, expectedPortalRole })
      });
      await parseAuthJsonResponse(
        fallbackRes,
        signInError?.message || 'Invalid email or password. Please check your credentials.'
      );
      throw new Error(signInError?.message || 'Authentication failed.');
    }

    const accessToken = signInData.session.access_token;
    try {
      const res = await resilientApiFetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({ expectedPortalRole })
      });
      const data = await parseAuthJsonResponse(res, 'Authentication failed.');
      if (!data.user || typeof data.user !== 'object') {
        throw new Error('Authentication response did not include a valid user session.');
      }
      const user = { ...(data.user as AuthenticatedVotingUser), token: accessToken };
      markSessionActive(user);
      return user;
    } catch (err) {
      await signOutSupabase();
      throw err;
    }
  }

  const res = await resilientApiFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: cleanEmail, password, expectedPortalRole })
  });
  const data = await parseAuthJsonResponse(res, 'Authentication failed.');
  if (!data.user || typeof data.user !== 'object') {
    throw new Error('Authentication response did not include a valid user session.');
  }
  const user = data.user as AuthenticatedVotingUser;
  markSessionActive(user);
  return user;
}

export async function verifyBackendSession(
  token?: string
): Promise<AuthenticatedVotingUser | null> {
  const epochAtStart = activeSessionEpoch;
  if (isSessionSignedOut) return null;
  try {
    const supaEnabled = await isSupabaseAuthEnabled();
    let effectiveToken = token || '';
    if (supaEnabled) {
      const freshToken = await getFreshSupabaseAccessToken();
      effectiveToken = freshToken || effectiveToken;
    }
    if (!effectiveToken) return null;

    let res = await resilientApiFetch(
      '/api/auth/me',
      {
        headers: {
          Authorization: `Bearer ${effectiveToken}`
        }
      },
      10000
    );

    if (res.status === 401 && supaEnabled) {
      const refreshed = await refreshSupabaseAccessToken();
      if (refreshed) {
        effectiveToken = refreshed;
        res = await resilientApiFetch(
          '/api/auth/me',
          {
            headers: {
              Authorization: `Bearer ${effectiveToken}`
            }
          },
          10000
        );
      }
    }

    if (isSessionSignedOut || epochAtStart !== activeSessionEpoch) {
      return null;
    }

    if (res.status === 404 && supaEnabled) {
      const recovered = await syncSupabaseProfileWithBackend(effectiveToken).catch(() => null);
      return recovered;
    }

    if (!res.ok) return null;
    const data = await res.json();
    if (isSessionSignedOut || epochAtStart !== activeSessionEpoch) {
      return null;
    }
    if (data?.user) {
      const user = { ...(data.user as AuthenticatedVotingUser), token: effectiveToken };
      saveStoredUser(user, epochAtStart);
      return user;
    }
    return null;
  } catch {
    return null;
  }
}

export async function ensureBackendToken(
  currentUser: AuthenticatedVotingUser
): Promise<string> {
  if (isSessionSignedOut) {
    throw new Error('Session signed out.');
  }
  if (await isSupabaseAuthEnabled()) {
    const freshToken = await getFreshSupabaseAccessToken();
    if (freshToken) {
      return freshToken;
    }
    throw new Error('Your session has expired. Please sign in again.');
  }
  if (currentUser.token) {
    return currentUser.token;
  }
  const stored = getStoredUser();
  if (stored?.token && stored.email.toLowerCase() === currentUser.email.toLowerCase()) {
    return stored.token;
  }
  throw new Error('Authentication token missing. Please sign in again.');
}

export class AssignmentApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown>) {
    super(message);
    this.name = 'AssignmentApiError';
    this.status = status;
    this.data = data;
  }
}

function invalidateCachesAfterMutation(url: string): void {
  const path = url.split('?')[0];
  if (
    path === '/api/assignments/validate' ||
    path === '/api/assignments/bulk/preview' ||
    path === '/api/optimization/validate'
  ) {
    return;
  }
  apiMutationSeq += 1;
  if (path.startsWith('/api/notifications/')) {
    invalidateApiReadCache(['/api/notifications']);
    return;
  }
  if (path.startsWith('/api/preferences/')) {
    invalidateApiReadCache(['/api/preferences/', '/api/voting/', '/api/institutions/']);
    clearWorkspaceSnapshotCache();
    return;
  }
  if (path.startsWith('/api/voting/')) {
    invalidateApiReadCache(['/api/voting/', '/api/notifications', '/api/analytics/', '/api/institutions/']);
    clearWorkspaceSnapshotCache();
    return;
  }
  invalidateApiReadCache();
  clearWorkspaceSnapshotCache();
}

async function authorizedFetch<T>(
  url: string,
  currentUser: AuthenticatedVotingUser,
  init?: RequestInit & { timeoutMs?: number; skipCache?: boolean }
): Promise<T> {
  const epochAtStart = activeSessionEpoch;
  const mutationSeqAtStart = apiMutationSeq;
  if (isSessionSignedOut) {
    throw new Error('Session signed out.');
  }
  const { timeoutMs, signal: externalSignal, skipCache, ...restInit } = init || {};
  const method = String(restInit.method || 'GET').toUpperCase();
  const userScopeKey = String(currentUser.id || currentUser.email || 'user');
  const cacheKey = `${epochAtStart}:${userScopeKey}::${url}`;
  const cacheTtlMs = method === 'GET' ? getGetCacheTtlMs(url) : 0;

  if (method === 'GET' && !externalSignal) {
    if (!skipCache && cacheTtlMs > 0) {
      const cached = apiGetCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return cached.data as T;
      }
    }
    if (!skipCache) {
      const inFlight = inFlightGetRequests.get(cacheKey);
      if (inFlight) {
        return inFlight as Promise<T>;
      }
    }
  }

  const execute = async (): Promise<T> => {
    const token = await ensureBackendToken(currentUser);

    const sendRequest = async (bearerToken: string): Promise<Response> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
        ...((restInit.headers as Record<string, string>) || {})
      };
      const controller = new AbortController();
      let timedOut = false;
      let timerId: number | undefined;

      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort();
        } else {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      if (timeoutMs && timeoutMs > 0) {
        timerId = window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
      }

      try {
        return await resilientApiFetch(url, {
          ...restInit,
          headers,
          signal: controller.signal
        });
      } catch (err: any) {
        if (timedOut) {
          throw new Error('Request timed out. The server took too long to respond.');
        }
        throw err;
      } finally {
        if (timerId !== undefined) window.clearTimeout(timerId);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      }
    };

    let res = await sendRequest(token);

    if (res.status === 401 && (await isSupabaseAuthEnabled())) {
      const refreshed = await refreshSupabaseAccessToken();
      if (refreshed) {
        res = await sendRequest(refreshed);
      }
    }

    const data = await parseJsonPayloadOrThrow(res, `Request failed (${res.status})`).catch(err => {
      if (!res.ok) {
        throw new AssignmentApiError(
          err instanceof Error ? err.message : `Request failed (${res.status})`,
          res.status,
          {}
        );
      }
      throw err;
    });
    if (isSessionSignedOut || epochAtStart !== activeSessionEpoch) {
      throw new Error('Session changed or signed out.');
    }
    if (!res.ok) {
      const rawDetail =
        data && typeof data === 'object' && 'detail' in data && typeof data.detail === 'object' && data.detail !== null
          ? (data.detail as Record<string, unknown>)
          : (data as Record<string, unknown>);
      const message =
        (typeof rawDetail?.error === 'string' && rawDetail.error) ||
        (typeof data?.error === 'string' && data.error) ||
        (typeof data?.detail === 'string' && data.detail) ||
        `Request failed (${res.status})`;
      throw new AssignmentApiError(message, res.status, rawDetail || {});
    }

    if (method === 'GET' && cacheTtlMs > 0 && mutationSeqAtStart === apiMutationSeq) {
      apiGetCache.set(cacheKey, { expiresAt: Date.now() + cacheTtlMs, data });
    } else if (method !== 'GET') {
      invalidateCachesAfterMutation(url);
    }

    return data as T;
  };

  if (method === 'GET' && !externalSignal && !skipCache) {
    const reqPromise = execute();
    inFlightGetRequests.set(cacheKey, reqPromise);
    try {
      return await reqPromise;
    } finally {
      if (inFlightGetRequests.get(cacheKey) === reqPromise) {
        inFlightGetRequests.delete(cacheKey);
      }
    }
  }

  return execute();
}

export async function updateOwnProfile(
  currentUser: AuthenticatedVotingUser,
  payload: { name: string; section?: string; newPassword?: string }
): Promise<{ message: string; user: AuthenticatedVotingUser }> {
  const epochAtStart = activeSessionEpoch;
  if (payload.newPassword) {
    const supaClient = await getSupabaseClient();
    if (supaClient) {
      const { error } = await supaClient.auth.updateUser({
        password: payload.newPassword
      });
      if (error) {
        throw new Error(error.message || 'Unable to update password in Supabase Auth.');
      }
    }
  }
  const res = await authorizedFetch<{ message: string; user: AuthenticatedVotingUser }>(
    '/api/auth/profile',
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
  if (res.user && !isSessionSignedOut && epochAtStart === activeSessionEpoch) {
    const latestToken = (await getFreshSupabaseAccessToken()) || res.user.token || currentUser.token;
    const syncedUser = latestToken ? { ...res.user, token: latestToken } : res.user;
    saveStoredUser(syncedUser, epochAtStart);
    return { ...res, user: syncedUser };
  }
  return res;
}

export async function fetchVotingOverview(
  currentUser: AuthenticatedVotingUser
): Promise<VotingOverviewResponse> {
  return authorizedFetch<VotingOverviewResponse>('/api/voting/overview', currentUser);
}

export async function castStudentVote(
  currentUser: AuthenticatedVotingUser,
  pollId: string,
  optionId: string
): Promise<{ message: string; poll: PollDTO }> {
  return authorizedFetch<{ message: string; poll: PollDTO }>(
    `/api/voting/polls/${encodeURIComponent(pollId)}/vote`,
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify({ optionId })
    }
  );
}

export async function submitBrQuestion(
  currentUser: AuthenticatedVotingUser,
  payload: {
    title: string;
    description: string;
    options: Array<string | { optionKey?: string; label: string }>;
    startAt?: string | null;
    endAt?: string | null;
    expiresAt?: string | null;
    termId?: string | null;
    sectionCode?: string | null;
    targetBatchIds?: string[];
    targetScope?: 'all_batches' | 'submitting_batch' | 'selected_batches';
    pollCategory?: PollCategory;
  }
): Promise<{ message: string; poll: PollDTO }> {
  return authorizedFetch<{ message: string; poll: PollDTO }>(
    '/api/voting/br/polls',
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
}

export async function editResubmitBrPoll(
  currentUser: AuthenticatedVotingUser,
  pollId: string,
  payload: {
    title?: string;
    description?: string;
    options?: Array<string | { optionKey?: string; label: string }>;
    startAt?: string | null;
    endAt?: string | null;
    expiresAt?: string | null;
    termId?: string | null;
    pollCategory?: PollCategory;
  }
): Promise<{ message: string; poll: PollDTO }> {
  return authorizedFetch<{ message: string; poll: PollDTO }>(
    `/api/voting/br/polls/${encodeURIComponent(pollId)}`,
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
}

export async function closeBrPoll(
  currentUser: AuthenticatedVotingUser,
  pollId: string
): Promise<{ message: string; poll: PollDTO }> {
  return authorizedFetch<{ message: string; poll: PollDTO }>(
    `/api/voting/br/polls/${encodeURIComponent(pollId)}/close`,
    currentUser,
    {
      method: 'PATCH'
    }
  );
}

export async function createBatchAdmin(
  currentUser: AuthenticatedVotingUser,
  payload: {
    code: string;
    name: string;
    departmentCode: string;
    year: number;
    semester: number;
    studentCount: number;
  }
): Promise<{ message: string; batchId: string }> {
  return authorizedFetch<{ message: string; batchId: string }>(
    '/api/voting/admin/batches',
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
}

export async function createBrAccountAdmin(
  currentUser: AuthenticatedVotingUser,
  payload: {
    existingUserId?: string;
    name?: string;
    email?: string;
    password?: string;
    batchId: string;
    academicBatchId?: string;
    genderRole: BrGenderRole;
    gender?: BrGenderRole;
    replaceExisting?: boolean;
  }
): Promise<{
  message: string;
  appointedUserId?: string;
  issuedCredentials?: {
    userId: string;
    name: string;
    email: string;
    batchCode: string;
    batchName: string;
    genderRole: BrGenderRole;
    mustResetPassword?: boolean;
  };
  resetSetup?: PasswordTokenSetupDTO | null;
}> {
  return authorizedFetch('/api/voting/admin/br-accounts', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateBrAccountAdmin(
  currentUser: AuthenticatedVotingUser,
  userId: string,
  payload: {
    action: 'activate' | 'deactivate' | 'reset_password' | 'assign_slot' | 'remove_slot';
    newPassword?: string;
    batchId?: string;
    academicBatchId?: string;
    genderRole?: BrGenderRole;
  }
): Promise<{
  message: string;
  issuedCredentials?: {
    userId?: string;
    name: string;
    email: string;
    mustResetPassword?: boolean;
  };
  resetSetup?: PasswordTokenSetupDTO | null;
}> {
  return authorizedFetch(
    `/api/voting/admin/br-accounts/${encodeURIComponent(userId)}`,
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
}

export async function updatePollStatusAdmin(
  currentUser: AuthenticatedVotingUser,
  pollId: string,
  payload: {
    status?: PollStatus;
    rejectionReason?: string;
    correctionNote?: string;
    resultVisibility?: ResultVisibility;
    startAt?: string | null;
    endAt?: string | null;
    targetScope?: 'all_batches' | 'submitting_batch';
  }
): Promise<{ message: string; poll: PollDTO }> {
  return authorizedFetch(
    `/api/voting/admin/polls/${encodeURIComponent(pollId)}/status`,
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
}

export async function deletePollAdmin(
  currentUser: AuthenticatedVotingUser,
  pollId: string
): Promise<{ message: string }> {
  return authorizedFetch(
    `/api/voting/admin/polls/${encodeURIComponent(pollId)}`,
    currentUser,
    {
      method: 'DELETE'
    }
  );
}

export interface OptimizerVotingConfigDTO {
  useVotingPreferences: boolean;
  votingPreferenceInfluence: number;
  lowParticipationThreshold: number;
}

export async function updatePollOptimizerApprovalAdmin(
  currentUser: AuthenticatedVotingUser,
  pollId: string,
  payload: {
    approvalStatus: OptimizerApprovalStatus;
    rejectionReason?: string;
  }
): Promise<{ message: string; poll: PollDTO }> {
  return authorizedFetch(
    `/api/voting/admin/polls/${encodeURIComponent(pollId)}/optimizer-approval`,
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
}

export async function fetchOptimizerVotingConfigAdmin(
  currentUser: AuthenticatedVotingUser
): Promise<OptimizerVotingConfigDTO> {
  return authorizedFetch<OptimizerVotingConfigDTO>(
    '/api/voting/admin/optimizer-config',
    currentUser
  );
}

export async function updateOptimizerVotingConfigAdmin(
  currentUser: AuthenticatedVotingUser,
  payload: Partial<OptimizerVotingConfigDTO>
): Promise<{ message: string }> {
  return authorizedFetch<{ message: string }>(
    '/api/voting/admin/optimizer-config',
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
}

export async function fetchActiveVotingPreferencesAdmin(
  currentUser: AuthenticatedVotingUser,
  termIds?: string | string[],
  batchIds?: string[]
): Promise<{
  useVotingPreferences: boolean;
  votingPreferenceInfluence: number;
  lowParticipationThreshold: number;
  batchPreferences: Record<string, Record<string, unknown>>;
  parentBatchPreferences?: Record<string, Record<string, unknown>>;
  traceability: PollTraceabilityDTO[];
  excluded?: Array<Record<string, unknown>>;
  conflicts?: Array<Record<string, unknown>>;
  lowParticipationAlerts?: Array<Record<string, unknown>>;
  advisorySuggestions?: Array<Record<string, unknown>>;
}> {
  const params = new URLSearchParams();
  if (Array.isArray(termIds)) {
    const cleanTerms = termIds.map(t => t.trim()).filter(Boolean);
    if (cleanTerms.length > 0) params.set('termIds', cleanTerms.join(','));
  } else if (termIds && String(termIds).trim()) {
    params.set('termId', String(termIds).trim());
  }
  if (Array.isArray(batchIds) && batchIds.length > 0) {
    params.set('batchIds', batchIds.map(b => b.trim()).filter(Boolean).join(','));
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  return authorizedFetch(`/api/voting/admin/active-preferences${qs}`, currentUser);
}

// =========================================================
// PYTHON FASTAPI HYBRID AI OPTIMIZATION & RESCHEDULING CLIENT
// =========================================================

export async function runHybridOptimizationBackend(
  currentUser: AuthenticatedVotingUser,
  payload?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return authorizedFetch<Record<string, unknown>>(
    '/api/optimization/run',
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload || {})
    }
  );
}

export async function compareOptimizationAlgorithmsBackend(
  currentUser: AuthenticatedVotingUser,
  payload?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return authorizedFetch<Record<string, unknown>>(
    '/api/optimization/compare',
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload || {})
    }
  );
}

export async function reportDisruptionAndRescheduleBackend(
  currentUser: AuthenticatedVotingUser,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return authorizedFetch<Record<string, unknown>>(
    '/api/rescheduling/disruptions',
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
}

export async function approveReschedulingProposalBackend(
  currentUser: AuthenticatedVotingUser,
  proposalId: string,
  reviewNotes?: string
): Promise<Record<string, unknown>> {
  const q = reviewNotes ? `?reviewNotes=${encodeURIComponent(reviewNotes)}` : '';
  return authorizedFetch<Record<string, unknown>>(
    `/api/rescheduling/proposals/${encodeURIComponent(proposalId)}/approve${q}`,
    currentUser,
    {
      method: 'POST'
    }
  );
}

export async function saveStudentPreferenceBackend(
  currentUser: AuthenticatedVotingUser,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return authorizedFetch<Record<string, unknown>>(
    '/api/preferences/student',
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
}

export async function saveInstructorPreferenceBackend(
  currentUser: AuthenticatedVotingUser,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return authorizedFetch<Record<string, unknown>>(
    '/api/preferences/instructor',
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
}

export interface UniversityDetectionResult {
  status: 'idle' | 'detecting' | 'detected' | 'unrecognized' | 'unsupported';
  domain?: string;
  institutionId?: string;
  institutionName?: string;
  institutionCode?: string;
  campusName?: string;
  message?: string;
}

export async function detectUniversityByEmailApi(
  email: string
): Promise<UniversityDetectionResult> {
  const res = await resilientApiFetch(
    `/api/auth/detect-university?email=${encodeURIComponent(email.trim())}`,
    undefined,
    6000
  );
  const data = await res.json().catch(() => ({ status: 'idle' }));
  return data as UniversityDetectionResult;
}

export async function requestPasswordRecoveryApi(payload: {
  email: string;
  role: string;
}): Promise<{
  status: string;
  accountFound: boolean;
  role: string;
  institutionName?: string;
  message: string;
}> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const supaClient = await getSupabaseClient();
  let supabaseEmailSent = false;

  if (supaClient) {
    const { error } = await supaClient.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined
    });
    if (!error) {
      supabaseEmailSent = true;
    }
  }

  const res = await resilientApiFetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: cleanEmail, role: payload.role })
  });
  const data = await parseAuthJsonResponse(res, 'Unable to process password recovery request.');
  const backendMessage = String(data.message || '');
  return {
    status: String(data.status || 'sent'),
    accountFound: Boolean(data.accountFound),
    role: String(data.role || payload.role),
    institutionName: data.institutionName ? String(data.institutionName) : undefined,
    message: supabaseEmailSent
      ? `${backendMessage} A Supabase Auth recovery email has also been requested for ${cleanEmail} if an Auth account exists.`
      : backendMessage
  };
}

export interface BackendFitnessBreakdown {
  totalScore: number;
  studentSatisfaction: number;
  instructorSatisfaction: number;
  roomUtilization: number;
  compactnessScore: number;
  workloadBalanceScore: number;
  fairnessScore: number;
  studentGapMinutesAvg?: number;
  worstBatchSatisfaction?: number;
  leastSatisfiedBatchScore?: number;
  batchSatisfactionByBatch?: Record<string, number>;
}

export interface BackendOptimizationAssignment {
  roomId: string;
  day: string;
  startTime: string;
  endTime?: string;
  startMinutes?: number;
  endMinutes?: number;
  durationMinutes?: number;
  instructorId?: string;
  labEngineerId?: string;
  secondDay?: string;
  secondStartTime?: string;
  thirdDay?: string;
  thirdStartTime?: string;
}

export interface BackendOptimizationEntry {
  sectionId?: string;
  sessionId?: string;
  courseId?: string;
  courseCode?: string;
  courseTitle?: string;
  batchId?: string;
  batchCode?: string;
  sectionCode?: string;
  instructorId?: string;
  labEngineerId?: string;
  roomId?: string;
  day?: string;
  startTime?: string;
  endTime?: string;
  startMinutes?: number;
  endMinutes?: number;
  durationMinutes?: number;
  sessionType?: string;
  componentType?: string;
  meetingIndex?: number;
  meetingCode?: string;
  slotSource?: string;
  spanSlots?: number;
  isSplitLab?: boolean;
  isExtendedLecture?: boolean;
  isSplitExtendedLecture?: boolean;
  isLocked?: boolean;
}

export interface BackendPreValidationReport {
  valid?: boolean;
  errors?: string[];
  warnings?: string[];
}

export type GenerationScopeMode = 'whole_university' | 'department_wise' | 'custom_cohorts';

export interface GenerationScopePayload {
  mode: GenerationScopeMode;
  termIds?: string[];
  primaryTermId?: string;
  departmentId?: string;
  programIds?: string[];
  batchIds?: string[];
}

export interface SolveOptimizationPayload {
  universityId?: string;
  institutionId?: string;
  versionName?: string;
  algorithm?: string;
  strategy?: string;
  forceRescheduleAll?: boolean;
  scope?: GenerationScopePayload;
  timeStructure?: Record<string, unknown>;
  weights?: Record<string, unknown>;
  useVotingPreferences?: boolean;
  votingPreferenceInfluence?: number;
  lowParticipationThreshold?: number;
  includedPollIds?: string[];
  excludedPollIds?: string[];
  hyperparameters?: {
    populationSize?: number;
    generations?: number;
    crossoverRate?: number;
    mutationRate?: number;
    elitismCount?: number;
    saIterations?: number;
    initialTemp?: number;
    coolingRate?: number;
    tabuIterations?: number;
    tabuTenure?: number;
  };
  // Optional stateless simulation arrays (used only by /compare or /validate simulation mode)
  courses?: Array<Record<string, unknown>>;
  sections?: Array<Record<string, unknown>>;
  classrooms?: Array<Record<string, unknown>>;
  studentGroups?: Array<Record<string, unknown>>;
  instructors?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface UnplacedDiagnosticItem {
  sessionId?: string;
  sectionId?: string;
  courseCode?: string;
  batchCode?: string;
  sectionCode?: string;
  isLab?: boolean;
  isExtendedLecture?: boolean;
  reasonCode?: string;
  message?: string;
}

export interface AlgorithmExecutionSummary {
  algorithm?: string;
  seed?: number;
  hyperparameters?: Record<string, unknown>;
  stages?: Array<{
    stage: string;
    score: number;
    hardViolations: number;
    elapsedMs: number;
  }>;
  totalElapsedMs?: number;
}

export interface BackendOptimizationRunResult {
  runId: string;
  timetableVersionId: string;
  status?: string;
  algorithm: string;
  feasible: boolean;
  hardConstraintViolations: number;
  totalSessions: number;
  placedSessions: number;
  placedCount: number;
  unplacedCount: number;
  fullyPlacedSections?: number;
  partialSections?: Array<{ sectionId: string; placedMeetings: number; requiredMeetings: number }>;
  unplacedSessions?: string[];
  unplacedDiagnostics?: UnplacedDiagnosticItem[];
  softPenaltyTotal?: number;
  softPenaltyBreakdown?: Record<string, number>;
  algorithmExecution?: AlgorithmExecutionSummary;
  executionTimeMs: number;
  fitness: BackendFitnessBreakdown;
  fitnessHistory: number[];
  scope?: Record<string, unknown>;
  crossScopeLocks?: Record<string, unknown>;
  votingConfig?: Record<string, unknown>;
  votingTraceability?: PollTraceabilityDTO[];
  validationReport?: Record<string, unknown>;
  preValidation?: BackendPreValidationReport;
  timeConfig?: Record<string, unknown>;
  entries?: BackendOptimizationEntry[];
  assignments: Record<string, BackendOptimizationAssignment>;
}

export interface BackendAlgorithmBenchmarkItem {
  algorithm: string;
  label?: string;
  feasible: boolean;
  hardConstraintViolations: number;
  executionTimeMs: number;
  placedSessions?: number;
  totalSessions?: number;
  fitness: BackendFitnessBreakdown;
}

export interface BackendOptimizationCompareResponse {
  comparison: BackendAlgorithmBenchmarkItem[];
  recommendedAlgorithm?: string;
  summary?: Record<string, unknown>;
}

export interface BackendOptimizationRunHistoryDTO {
  id: string;
  institution_id: string;
  timetable_version_id: string | null;
  algorithm: string;
  algorithm_pipeline: string;
  status: string;
  total_sessions: number;
  placed_sessions: number;
  hard_constraint_violations: number;
  execution_time_ms: number;
  convergence_history: number[];
  summary_metrics: Partial<BackendFitnessBreakdown>;
  dsatur_initial_fitness?: number;
  ga_best_fitness?: number;
  sa_final_fitness?: number;
  parameters?: Record<string, unknown>;
  assignments_snapshot?: Record<string, BackendOptimizationAssignment>;
  created_at: string;
}

export interface BackendTimetableVersionDTO {
  id: string;
  institution_id: string;
  name: string;
  version_name: string;
  version_number: string;
  status: 'draft' | 'published' | 'archived';
  algorithm_used: string;
  hard_violations_count: number;
  hard_conflicts_count: number;
  overall_fitness_score: number;
  fitness_score: number;
  student_satisfaction_score: number;
  instructor_satisfaction_score: number;
  room_utilization_score: number;
  fairness_score: number;
  published_at: string | null;
  created_at: string;
  entries: Record<string, BackendOptimizationAssignment> | Array<Record<string, unknown>>;
  timetableEntries?: Array<Record<string, unknown>>;
  metrics: {
    totalScore: number;
    studentSatisfaction: number;
    instructorSatisfaction: number;
    roomUtilization: number;
    fairnessScore: number;
  };
}

export interface DisruptionRecordDTO {
  id: string;
  institution_id?: string;
  disruption_type: string;
  affected_resource_id?: string;
  affected_days: string[];
  affected_start_times: string[];
  description: string;
  status: string;
  created_at: string;
  resourceLabel?: string;
  title?: string;
  dismissedReason?: string | null;
  affectedPublishedSessionsCount?: number | null;
}

export interface ReschedulingComparisonRowDTO {
  sessionId?: string;
  sectionId: string;
  courseCode?: string;
  courseTitle?: string;
  batchCode?: string;
  sectionCode?: string;
  sessionType?: string;
  instructorName?: string;
  changeType: 'moved' | 'room_changed' | 'moved_and_room_changed' | 'unplaced' | 'invalid' | 'unchanged' | string;
  isAffected?: boolean;
  before?: {
    day: string;
    startTime: string;
    endTime?: string;
    roomId?: string;
    roomCode?: string;
  } | null;
  after?: {
    day: string;
    startTime: string;
    endTime?: string;
    roomId?: string;
    roomCode?: string;
  } | null;
  reason?: string;
}

export interface ReschedulingProposalDetailDTO {
  id: string;
  institution_id?: string;
  disruption_id?: string | null;
  base_timetable_version_id?: string | null;
  baseVersionName?: string | null;
  status: string;
  review_notes?: string | null;
  remaining_hard_violations: number;
  stability_percentage?: number;
  changed_sessions_count?: number;
  feasible?: boolean;
  infeasibleReason?: string | null;
  blockingConstraints?: string[];
  isStale?: boolean;
  staleReason?: string | null;
  summary?: {
    stabilityPercentage?: number;
    changedSessions?: number;
    movedSlots?: number;
    roomChanges?: number;
    unplacedSessions?: number;
    originalQualityScore?: number;
    proposedQualityScore?: number;
  };
  comparisonRows: ReschedulingComparisonRowDTO[];
}

export interface BackendReschedulingProposalDTO {
  id: string;
  institution_id: string;
  disruption_id: string;
  base_timetable_version_id: string | null;
  base_version_name?: string | null;
  status: 'pending_approval' | 'approved' | 'rejected' | 'published' | string;
  algorithm_used: string;
  disruption_type?: string;
  disruption_title?: string;
  disruption_description?: string;
  resource_label?: string;
  affected_sessions_count: number;
  changed_sessions_count: number;
  unchanged_sessions_count: number;
  stability_percentage: number;
  stability_score: number;
  remaining_hard_violations: number;
  original_quality_score: number;
  proposed_quality_score: number;
  new_fitness_score: number;
  repair_execution_time_ms: number;
  feasible?: boolean;
  isStale?: boolean;
  review_notes?: string | null;
  changes: Array<{
    sectionId: string;
    courseCode?: string;
    courseTitle?: string;
    oldDay?: string;
    oldStartTime?: string;
    oldRoomId?: string;
    newDay?: string;
    newStartTime?: string;
    newRoomId?: string;
    reason?: string;
  }>;
  proposed_assignments?: Record<string, BackendOptimizationAssignment>;
  updatedEntries?: Record<string, BackendOptimizationAssignment>;
  created_at: string;
  updated_at: string;
}

export interface BackendNotificationDTO {
  id: string;
  institution_id: string;
  recipient_user_id: string | null;
  recipient_role: string | null;
  title: string;
  message: string;
  notification_type: string;
  is_read: boolean;
  created_at: string;
}

export interface BackendAnalyticsOverviewDTO {
  universityId: string;
  departmentId?: string | null;
  catalogSummary: {
    batches: number;
    courses: number;
    classrooms: number;
    instructors: number;
    studentVotesCast: number;
  };
  assignmentReadiness?: {
    totalOfferings?: number;
    completeCount?: number;
    generationReadyCount?: number;
    missingInstructorCount?: number;
    missingLabEngineerCount?: number;
    missingLaboratoryCount?: number;
    invalidCount?: number;
    partialCount?: number;
    unassignedCount?: number;
    unsyncedOfferingsCount?: number;
  };
  staffWorkloadSummary?: Array<{
    id: string;
    name: string;
    staffRole: 'faculty' | 'lab_engineer';
    departmentCode: string;
    currentWeeklyHours: number;
    maxWeeklyHours: number;
    utilizationPct: number;
    assignedCoursesCount: number;
  }>;
  latestOptimizationRun: {
    id: string | null;
    algorithmPipeline: string;
    dsaturInitialFitness: number | null;
    gaBestFitness: number | null;
    saFinalFitness: number | null;
    hardConstraintViolations: number;
    executionTimeMs: number;
    metrics: Partial<BackendFitnessBreakdown>;
  };
}

export interface StudentPreferenceHistoryItemDTO {
  termId?: string | null;
  savedAt: string;
  cleared?: boolean;
  summary: string;
}

export interface BackendStudentPreferenceDTO {
  id?: string;
  institution_id?: string;
  user_id?: string;
  batch_id?: string | null;
  termId?: string | null;
  sectionCode?: string | null;
  hasPreferences?: boolean;
  preferred_time_window: 'morning' | 'midday' | 'afternoon' | 'balanced' | null;
  avoid_early_8am: boolean | null;
  avoid_late_after_4pm: boolean | null;
  prefer_compact_schedule?: boolean | null;
  max_acceptable_gap_minutes: number | null;
  max_daily_lectures: number | null;
  preferred_lab_window?: 'morning' | 'afternoon' | 'continuous_block' | null;
  preferred_days?: string[] | null;
  preferred_free_day: string | null;
  break_schedule_preference?: 'compact' | 'balanced' | null;
  generalSuggestion?: string;
  preferenceHistory?: StudentPreferenceHistoryItemDTO[];
  uiPreferences?: Record<string, unknown>;
  updated_at?: string;
}

export interface BackendInstructorPreferenceDTO {
  id?: string;
  institution_id?: string;
  instructor_id: string;
  hasSavedPreferences?: boolean;
  preferred_days: string[];
  preferred_start_time: string;
  preferred_end_time: string;
  avoid_back_to_back_more_than: number;
  max_consecutive_hours?: number;
  max_weekly_hours?: number;
  max_daily_classes?: number;
  prefer_compact_schedule: boolean;
  notes?: string;
  unavailable_slots?: string[];
  unavailableSlotItems?: Array<{
    day: string;
    startTime: string;
    endTime: string;
    timeSlot: string;
    reason?: string;
    token?: string;
  }>;
  updated_at?: string;
}

export interface BackendStudentDirectoryDTO {
  id: string;
  name: string;
  email: string;
  role: string;
  batch_id: string | null;
  registration_number: string | null;
  section: string | null;
  is_active: boolean;
  created_at: string;
}

export async function fetchDatabaseStatusApi(): Promise<{
  status: string;
  provider?: string;
  activePersistenceEngine?: string;
  serviceRoleConnected?: boolean;
  supabaseConfigured?: boolean;
  supabaseServiceRoleKeyValid?: boolean;
  error?: string;
}> {
  try {
    const res = await resilientApiFetch('/api/database/status', undefined, 8000);
    return (await res.json().catch(() => ({ status: 'unavailable' }))) as {
      status: string;
      provider?: string;
      activePersistenceEngine?: string;
      serviceRoleConnected?: boolean;
      supabaseConfigured?: boolean;
      supabaseServiceRoleKeyValid?: boolean;
      error?: string;
    };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function fetchInstitutionDataApi(
  institutionId: string
): Promise<Record<string, unknown> | null> {
  try {
    const stored = getStoredUser();
    const headers: Record<string, string> = {};
    if (stored?.token) {
      headers.Authorization = `Bearer ${stored.token}`;
    }
    const res = await resilientApiFetch(`/api/institutions/${encodeURIComponent(institutionId)}/data`, {
      headers
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => ({ data: null }));
    return json && typeof json.data === 'object' && json.data !== null
      ? (json.data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function saveInstitutionDataApi(
  currentUser: AuthenticatedVotingUser,
  institutionId: string,
  data: unknown
): Promise<{ success: boolean; message?: string }> {
  return authorizedFetch<{ success: boolean; message?: string }>(
    `/api/institutions/${encodeURIComponent(institutionId)}/data`,
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify({ data })
    }
  );
}

export async function fetchInstitutionWorkspace(
  currentUser: AuthenticatedVotingUser,
  institutionId: string,
  options?: { skipCache?: boolean }
): Promise<Record<string, unknown>> {
  const mutationSeqAtStart = apiMutationSeq;
  const res = await authorizedFetch<{ workspace: Record<string, unknown> }>(
    `/api/institutions/${encodeURIComponent(institutionId)}/workspace`,
    currentUser,
    options?.skipCache ? { skipCache: true } : undefined
  );
  if (!res || typeof res.workspace !== 'object' || res.workspace === null) {
    throw new Error('Supabase workspace payload was empty.');
  }
  if (mutationSeqAtStart === apiMutationSeq) {
    setCachedWorkspaceSnapshot(currentUser.id || currentUser.email, institutionId, res.workspace);
  }
  return res.workspace;
}

export async function resetInstitutionWorkspaceBackend(
  currentUser: AuthenticatedVotingUser,
  institutionId: string
): Promise<{ message: string; workspace: Record<string, unknown> }> {
  return authorizedFetch<{ message: string; workspace: Record<string, unknown> }>(
    `/api/institutions/${encodeURIComponent(institutionId)}/reset`,
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify({ confirmReset: true })
    }
  );
}

export async function updateUniversitySettingsBackend(
  currentUser: AuthenticatedVotingUser,
  universityId: string,
  settings: {
    universityName?: string;
    campusCode?: string;
    campusName?: string;
    accreditation?: string;
    registrarName?: string;
    registrarEmail?: string;
    autoConflictSweep?: boolean;
    defaultSessionMinutes?: number;
    timetableManagementPolicy?: 'whole_university' | 'department_wise';
    activeTermIds?: string[];
    breaks?: unknown[];
    workingDays?: string[] | string;
    dayStartTime?: string;
    dayEndTime?: string;
    periodLengthMinutes?: number;
    shortBreakEnabled?: boolean;
    shortBreakMinutes?: number;
    includeBreakAfterLastSlot?: boolean;
    middayBreakEnabled?: boolean;
    middayBreakMode?: string;
    middayBreakStart?: string;
    middayBreakStartTime?: string;
    middayBreakDuration?: number;
    middayBreakDurationMinutes?: number;
    labDurationMinutes?: number;
    labSplitAllowed?: boolean;
    extendedLectureSplitAllowed?: boolean;
    extendedLectureSessionDurations?: number[];
    fridayEnabled?: boolean;
    fridayMode?: string;
    fridayStartTime?: string;
    fridayEndTime?: string;
    fridayBreakStartTime?: string;
    fridayBreakEndTime?: string;
    fridayClosingTime?: string;
    fridayCompressionScope?: string;
    fridayPeriodLengthMinutes?: number;
    fridayShortBreakMinutes?: number;
    fridayAllowedBatches?: string[];
    fridayAllowedDepartments?: string[];
    fridayAfternoonShiftEnabled?: boolean;
    fridayAfternoonStartTime?: string;
  }
): Promise<{ message: string; university: Record<string, unknown>; timeStructure?: Record<string, unknown> }> {
  return authorizedFetch<{ message: string; university: Record<string, unknown>; timeStructure?: Record<string, unknown> }>(
    `/api/universities/${encodeURIComponent(universityId)}/settings`,
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(settings)
    }
  );
}

export async function createSemesterBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    id?: string;
    universityId?: string;
    name: string;
    code: string;
    academicYear?: string;
    semesterNumber?: number;
    startDate?: string;
    endDate?: string;
    status?: 'draft' | 'active' | 'archived';
    isActive?: boolean;
    weeksCount?: number;
    departmentIds?: string[];
  }
): Promise<{ message: string; semester: Record<string, unknown> | null }> {
  return authorizedFetch('/api/semesters', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateSemesterBackend(
  currentUser: AuthenticatedVotingUser,
  semesterId: string,
  payload: Record<string, unknown>
): Promise<{ message: string; semester: Record<string, unknown> }> {
  return authorizedFetch(`/api/semesters/${encodeURIComponent(semesterId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
}

export async function deleteSemesterBackend(
  currentUser: AuthenticatedVotingUser,
  semesterId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/semesters/${encodeURIComponent(semesterId)}`, currentUser, {
    method: 'DELETE'
  });
}

export async function fetchDepartmentsBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<Array<Record<string, unknown>>> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  const res = await authorizedFetch<{ departments: Array<Record<string, unknown>> }>(
    `/api/departments${q}`,
    currentUser
  );
  return res.departments || [];
}

export async function createDepartmentBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    id?: string;
    universityId?: string;
    code: string;
    name: string;
    school?: string;
    facultyGroup?: string;
    headOfDepartment?: string;
    colorHex?: string;
    subDepartments?: string[];
  }
): Promise<{ message: string; department: Record<string, unknown> | null }> {
  return authorizedFetch('/api/departments', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateDepartmentBackend(
  currentUser: AuthenticatedVotingUser,
  deptId: string,
  payload: {
    code?: string;
    name?: string;
    school?: string;
    colorHex?: string;
    subDepartments?: string[];
    headOfDepartment?: string;
  }
): Promise<{ message: string; department: Record<string, unknown> }> {
  return authorizedFetch(`/api/departments/${encodeURIComponent(deptId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
}

export async function deleteDepartmentBackend(
  currentUser: AuthenticatedVotingUser,
  deptId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/departments/${encodeURIComponent(deptId)}`, currentUser, {
    method: 'DELETE'
  });
}

export async function createProgramBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    id?: string;
    universityId?: string;
    departmentId: string;
    code: string;
    name: string;
    degreeLevel?: string;
    totalSemesters?: number;
  }
): Promise<{ message: string; program: Record<string, unknown> | null }> {
  return authorizedFetch('/api/programs', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateProgramBackend(
  currentUser: AuthenticatedVotingUser,
  programId: string,
  payload: {
    departmentId?: string;
    code?: string;
    name?: string;
    degreeLevel?: string;
    totalSemesters?: number;
  }
): Promise<{ message: string; program: Record<string, unknown> }> {
  return authorizedFetch(`/api/programs/${encodeURIComponent(programId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
}

export async function deleteProgramBackend(
  currentUser: AuthenticatedVotingUser,
  programId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/programs/${encodeURIComponent(programId)}`, currentUser, {
    method: 'DELETE'
  });
}

export async function fetchAcademicBatchesBackend(
  currentUser: AuthenticatedVotingUser,
  filters?: { universityId?: string; departmentId?: string; programId?: string }
): Promise<Array<Record<string, unknown>>> {
  const params = new URLSearchParams();
  if (filters?.universityId) params.set('universityId', filters.universityId);
  if (filters?.departmentId) params.set('departmentId', filters.departmentId);
  if (filters?.programId) params.set('programId', filters.programId);
  const q = params.toString() ? `?${params.toString()}` : '';
  const res = await authorizedFetch<{ academicBatches: Array<Record<string, unknown>> }>(
    `/api/academic-batches${q}`,
    currentUser
  );
  return res.academicBatches || [];
}

export async function createAcademicBatchBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    id?: string;
    universityId?: string;
    departmentId: string;
    programId: string;
    termId?: string;
    batchCode: string;
    name?: string;
    year?: number;
    semester?: number;
    academicYear?: number;
  }
): Promise<{ message: string; academicBatch: Record<string, unknown> | null }> {
  return authorizedFetch('/api/academic-batches', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateAcademicBatchBackend(
  currentUser: AuthenticatedVotingUser,
  academicBatchId: string,
  payload: {
    departmentId?: string;
    programId?: string;
    termId?: string;
    batchCode?: string;
    name?: string;
    year?: number;
    semester?: number;
    academicYear?: number;
  }
): Promise<{ message: string; academicBatch: Record<string, unknown> }> {
  return authorizedFetch(`/api/academic-batches/${encodeURIComponent(academicBatchId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
}

export async function deleteAcademicBatchBackend(
  currentUser: AuthenticatedVotingUser,
  academicBatchId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/academic-batches/${encodeURIComponent(academicBatchId)}`, currentUser, {
    method: 'DELETE'
  });
}

const sanitizeOptionalFkId = (value?: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim();
  if (!cleaned) return undefined;
  const low = cleaned.toLowerCase();
  if (
    low === 'term-default' ||
    low === 'term-default-1' ||
    low === 'term-spring-2026' ||
    low === 'bld-main' ||
    low === 'room-lh-101'
  ) {
    return undefined;
  }
  return cleaned;
};

export async function createBatchCatalogBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    id?: string;
    universityId?: string;
    code: string;
    name?: string;
    departmentId?: string;
    departmentCode?: string;
    programId?: string;
    academicBatchId?: string;
    termId?: string;
    batchCode?: string;
    section?: string;
    homeRoom?: string;
    year?: number;
    semester?: number;
    academicYear?: number;
    size?: number;
    studentCount?: number;
    sharedCourseIds?: string[];
  }
): Promise<{ message: string; batch: Record<string, unknown> | null }> {
  return authorizedFetch('/api/batches', currentUser, {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      termId: sanitizeOptionalFkId(payload.termId)
    })
  });
}

export async function updateBatchBackend(
  currentUser: AuthenticatedVotingUser,
  batchId: string,
  payload: Record<string, unknown>
): Promise<{ message: string; batch: Record<string, unknown> }> {
  const sanitized = { ...payload };
  if ('termId' in sanitized) {
    sanitized.termId = sanitizeOptionalFkId(sanitized.termId) ?? null;
  }
  return authorizedFetch(`/api/batches/${encodeURIComponent(batchId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(sanitized)
  });
}

export async function deleteBatchBackend(
  currentUser: AuthenticatedVotingUser,
  batchId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/batches/${encodeURIComponent(batchId)}`, currentUser, {
    method: 'DELETE'
  });
}

export async function fetchCoursesBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<Array<Record<string, unknown>>> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  const res = await authorizedFetch<{ courses: Array<Record<string, unknown>> }>(
    `/api/courses${q}`,
    currentUser
  );
  return res.courses || [];
}

export async function createCourseBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    id?: string;
    universityId?: string;
    termId?: string;
    code: string;
    title: string;
    departmentId?: string;
    departmentCode?: string;
    programId?: string;
    subDepartment?: string;
    batchId?: string;
    assignedBatchId?: string;
    semester?: number;
    instructorId?: string;
    assignedInstructorId?: string;
    assignedLabEngineerId?: string;
    type?: string;
    courseType?: string;
    creditHours?: number;
    lectureCredits?: number;
    labCredits?: number;
    lectureHours?: number;
    labHours?: number;
    hoursPerWeek?: number;
    studentCount?: number;
    requiredRoomType?: string;
    requiredEquipment?: string[];
    sectionCode?: string;
    labSessionMode?: string;
    isElective?: boolean;
    electivePoolName?: string;
    autoCreateSessions?: boolean;
  }
): Promise<{
  message: string;
  course: Record<string, unknown> | null;
  createdOfferingsCount?: number;
  offeringResolution?: Record<string, unknown> | null;
}> {
  return authorizedFetch('/api/courses', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateCourseBackend(
  currentUser: AuthenticatedVotingUser,
  courseId: string,
  payload: Record<string, unknown>
): Promise<{
  message: string;
  course: Record<string, unknown>;
  createdOfferingsCount?: number;
  offeringResolution?: Record<string, unknown> | null;
}> {
  return authorizedFetch(`/api/courses/${encodeURIComponent(courseId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
}

export async function deleteCourseBackend(
  currentUser: AuthenticatedVotingUser,
  courseId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/courses/${encodeURIComponent(courseId)}`, currentUser, {
    method: 'DELETE'
  });
}

export async function fetchInstructorsBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<Array<Record<string, unknown>>> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  const res = await authorizedFetch<{ instructors: Array<Record<string, unknown>> }>(
    `/api/instructors${q}`,
    currentUser
  );
  return res.instructors || [];
}

export async function createInstructorBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    id?: string;
    universityId?: string;
    name: string;
    email?: string;
    departmentId?: string;
    departmentCode?: string;
    subDepartment?: string;
    title?: string;
    designation?: string;
    specialization?: string;
    staffRole?: string;
    maxWeeklyHours?: number;
    maxDailyClasses?: number;
    maxConsecutiveHours?: number;
    qualifiedCourseIds?: string[];
    preferredDays?: string[];
    unavailableSlots?: Array<{ day: string; timeSlot: string; reason?: string }>;
  }
): Promise<{ message: string; instructor: Record<string, unknown> | null }> {
  return authorizedFetch('/api/instructors', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateInstructorBackend(
  currentUser: AuthenticatedVotingUser,
  instId: string,
  payload: Record<string, unknown>
): Promise<{ message: string; instructor: Record<string, unknown> }> {
  return authorizedFetch(`/api/instructors/${encodeURIComponent(instId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
}

export async function updateInstructorAvailabilityBackend(
  currentUser: AuthenticatedVotingUser,
  instId: string,
  unavailableSlots: Array<{ day: string; timeSlot: string; reason?: string }>
): Promise<{ message: string; unavailableCount: number }> {
  return authorizedFetch(`/api/instructors/${encodeURIComponent(instId)}/availability`, currentUser, {
    method: 'PUT',
    body: JSON.stringify({ unavailableSlots })
  });
}

export async function deleteInstructorBackend(
  currentUser: AuthenticatedVotingUser,
  instId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/instructors/${encodeURIComponent(instId)}`, currentUser, {
    method: 'DELETE'
  });
}

export async function fetchClassroomsBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<Array<Record<string, unknown>>> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  const res = await authorizedFetch<{ classrooms: Array<Record<string, unknown>> }>(
    `/api/classrooms${q}`,
    currentUser
  );
  return res.classrooms || [];
}

export async function createClassroomBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    id?: string;
    universityId?: string;
    buildingId?: string;
    code?: string;
    name: string;
    building?: string;
    floor?: number;
    capacity?: number;
    type?: string;
    equipment?: string[];
    isAccessible?: boolean;
    isAvailable?: boolean;
    assignedLabEngineerId?: string;
    labCategory?: string;
  }
): Promise<{ message: string; classroom: Record<string, unknown> | null }> {
  return authorizedFetch('/api/classrooms', currentUser, {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      buildingId: sanitizeOptionalFkId(payload.buildingId)
    })
  });
}

export async function updateClassroomBackend(
  currentUser: AuthenticatedVotingUser,
  roomId: string,
  payload: Record<string, unknown>
): Promise<{ message: string; classroom: Record<string, unknown> }> {
  const sanitized = { ...payload };
  if ('buildingId' in sanitized) {
    sanitized.buildingId = sanitizeOptionalFkId(sanitized.buildingId) ?? null;
  }
  return authorizedFetch(`/api/classrooms/${encodeURIComponent(roomId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(sanitized)
  });
}

export async function deleteClassroomBackend(
  currentUser: AuthenticatedVotingUser,
  roomId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/classrooms/${encodeURIComponent(roomId)}`, currentUser, {
    method: 'DELETE'
  });
}

export async function createSectionBackend(
  currentUser: AuthenticatedVotingUser,
  payload: Record<string, unknown>
): Promise<{ message: string; section: Record<string, unknown> | null }> {
  const sanitized = { ...payload };
  if ('termId' in sanitized) {
    sanitized.termId = sanitizeOptionalFkId(sanitized.termId) ?? null;
  }
  return authorizedFetch('/api/sections', currentUser, {
    method: 'POST',
    body: JSON.stringify(sanitized)
  });
}

export async function deleteSectionBackend(
  currentUser: AuthenticatedVotingUser,
  sectionId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/sections/${encodeURIComponent(sectionId)}`, currentUser, {
    method: 'DELETE'
  });
}

export type BulkCatalogEntity =
  | 'departments'
  | 'classrooms'
  | 'courses'
  | 'instructors'
  | 'programs'
  | 'academicBatches'
  | 'batches'
  | 'sections';

export async function bulkDeleteCatalogBackend(
  currentUser: AuthenticatedVotingUser,
  payload: { universityId?: string; entity: BulkCatalogEntity; ids: string[] }
): Promise<{ message: string; entity: BulkCatalogEntity; deletedIds: string[]; deletedCount: number }> {
  return authorizedFetch('/api/catalog/bulk-delete', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function autoGenerateSectionsBackend(
  currentUser: AuthenticatedVotingUser,
  payload?: { universityId?: string; termId?: string }
): Promise<{ message: string; createdCount: number; sections: Array<Record<string, unknown>> }> {
  return authorizedFetch('/api/sections/auto-generate', currentUser, {
    method: 'POST',
    body: JSON.stringify({
      universityId: payload?.universityId,
      termId: sanitizeOptionalFkId(payload?.termId)
    })
  });
}

export async function updateSectionSlotBackend(
  currentUser: AuthenticatedVotingUser,
  sectionId: string,
  assignedSlot: Record<string, unknown>
): Promise<{ message: string; section: Record<string, unknown> }> {
  return authorizedFetch(`/api/sections/${encodeURIComponent(sectionId)}/slot`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify({ assignedSlot })
  });
}

export async function toggleSectionLockBackend(
  currentUser: AuthenticatedVotingUser,
  sectionId: string,
  isLocked?: boolean
): Promise<{ message: string; isLocked: boolean; section: Record<string, unknown> }> {
  return authorizedFetch(`/api/sections/${encodeURIComponent(sectionId)}/lock`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(isLocked === undefined ? {} : { isLocked })
  });
}

export async function swapSectionsBackend(
  currentUser: AuthenticatedVotingUser,
  sectionAId: string,
  sectionBId: string
): Promise<{ message: string }> {
  return authorizedFetch('/api/sections/swap', currentUser, {
    method: 'POST',
    body: JSON.stringify({ sectionAId, sectionBId })
  });
}

export async function createConstraintBackend(
  currentUser: AuthenticatedVotingUser,
  payload: Record<string, unknown>
): Promise<{ message: string; constraint: Record<string, unknown> | null }> {
  return authorizedFetch('/api/constraints', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateConstraintBackend(
  currentUser: AuthenticatedVotingUser,
  constraintId: string,
  payload: { enabled?: boolean; isEnabled?: boolean; weight?: number; name?: string; description?: string }
): Promise<{ message: string; constraint: Record<string, unknown> }> {
  return authorizedFetch(`/api/constraints/${encodeURIComponent(constraintId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
}

export async function deleteConstraintBackend(
  currentUser: AuthenticatedVotingUser,
  constraintId: string
): Promise<{ message: string }> {
  return authorizedFetch(`/api/constraints/${encodeURIComponent(constraintId)}`, currentUser, {
    method: 'DELETE'
  });
}

export async function fetchStudentsBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string,
  batchId?: string
): Promise<BackendStudentDirectoryDTO[]> {
  const params = new URLSearchParams();
  if (universityId) params.set('universityId', universityId);
  if (batchId) params.set('batchId', batchId);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await authorizedFetch<{ students: BackendStudentDirectoryDTO[] }>(
    `/api/students${qs}`,
    currentUser
  );
  return res.students || [];
}

export async function fetchStudentPreferencesBackend(
  currentUser: AuthenticatedVotingUser,
  termId?: string
): Promise<BackendStudentPreferenceDTO[]> {
  const qs = termId ? `?termId=${encodeURIComponent(termId)}` : '';
  const res = await authorizedFetch<{ preferences: BackendStudentPreferenceDTO[] }>(
    `/api/preferences/student${qs}`,
    currentUser
  );
  return res.preferences || [];
}

export async function fetchInstructorPreferencesBackend(
  currentUser: AuthenticatedVotingUser
): Promise<BackendInstructorPreferenceDTO[]> {
  const res = await authorizedFetch<{ preferences: BackendInstructorPreferenceDTO[] }>(
    '/api/preferences/instructor',
    currentUser
  );
  return res.preferences || [];
}

export async function fetchOptimizationRunsBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<{
  runs: BackendOptimizationRunHistoryDTO[];
  scores: Array<Record<string, unknown>>;
}> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  return authorizedFetch(`/api/optimization/runs${q}`, currentUser);
}

export async function fetchTimetablesBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<BackendTimetableVersionDTO[]> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  const res = await authorizedFetch<{ timetables: BackendTimetableVersionDTO[] }>(
    `/api/timetables${q}`,
    currentUser
  );
  return res.timetables || [];
}

export async function publishTimetableBackend(
  currentUser: AuthenticatedVotingUser,
  versionId: string
): Promise<{ message: string }> {
  return authorizedFetch<{ message: string }>(
    `/api/timetables/${encodeURIComponent(versionId)}/publish`,
    currentUser,
    { method: 'POST' }
  );
}

export async function restoreTimetableBackend(
  currentUser: AuthenticatedVotingUser,
  versionId: string
): Promise<{ message: string; version: Record<string, unknown> }> {
  return authorizedFetch<{ message: string; version: Record<string, unknown> }>(
    `/api/timetables/${encodeURIComponent(versionId)}/restore`,
    currentUser,
    { method: 'POST' }
  );
}

export async function deleteTimetableBackend(
  currentUser: AuthenticatedVotingUser,
  versionId: string
): Promise<{ message: string }> {
  return authorizedFetch<{ message: string }>(
    `/api/timetables/${encodeURIComponent(versionId)}`,
    currentUser,
    { method: 'DELETE' }
  );
}

export async function patchTimetableEntriesBackend(
  currentUser: AuthenticatedVotingUser,
  versionId: string,
  payload: Record<string, unknown>
): Promise<{ message: string; timetableEntries: Array<Record<string, unknown>> }> {
  return authorizedFetch<{ message: string; timetableEntries: Array<Record<string, unknown>> }>(
    `/api/timetables/${encodeURIComponent(versionId)}/entries`,
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
}

export async function fetchReschedulingProposalsBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<BackendReschedulingProposalDTO[]> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  const res = await authorizedFetch<{ proposals: BackendReschedulingProposalDTO[] }>(
    `/api/rescheduling/proposals${q}`,
    currentUser
  );
  return res.proposals || [];
}

export async function fetchReschedulingDisruptionsBackend(
  currentUser: AuthenticatedVotingUser,
  options?:
    | string
    | {
        universityId?: string;
        termId?: string;
        departmentId?: string;
        status?: string;
      }
): Promise<DisruptionRecordDTO[]> {
  const params = new URLSearchParams();
  if (typeof options === 'string') {
    if (options) params.set('universityId', options);
  } else if (options) {
    if (options.universityId) params.set('universityId', options.universityId);
    if (options.status && options.status !== 'ALL') params.set('status', options.status);
  }
  const qs = params.toString();
  const res = await authorizedFetch<{ disruptions: DisruptionRecordDTO[] }>(
    `/api/rescheduling/disruptions${qs ? `?${qs}` : ''}`,
    currentUser
  );
  return res.disruptions || [];
}

export async function fetchReschedulingProposalDetailBackend(
  currentUser: AuthenticatedVotingUser,
  proposalId: string
): Promise<ReschedulingProposalDetailDTO> {
  return authorizedFetch<ReschedulingProposalDetailDTO>(
    `/api/rescheduling/proposals/${encodeURIComponent(proposalId)}`,
    currentUser
  );
}

export async function rescheduleDisruptionBackend(
  currentUser: AuthenticatedVotingUser,
  disruptionId: string,
  payload?: { preserveRooms?: boolean }
): Promise<Record<string, unknown>> {
  return authorizedFetch<Record<string, unknown>>(
    `/api/rescheduling/disruptions/${encodeURIComponent(disruptionId)}/reschedule`,
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload || {})
    }
  );
}

export async function dismissDisruptionBackend(
  currentUser: AuthenticatedVotingUser,
  disruptionId: string,
  reason?: string
): Promise<{ message: string; disruptionId: string }> {
  return authorizedFetch<{ message: string; disruptionId: string }>(
    `/api/rescheduling/disruptions/${encodeURIComponent(disruptionId)}/dismiss`,
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {})
    }
  );
}

export async function fetchReschedulingHistoryBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<Array<Record<string, unknown>>> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  const res = await authorizedFetch<{ history: Array<Record<string, unknown>> }>(
    `/api/rescheduling/history${q}`,
    currentUser
  );
  return res.history || [];
}

export async function rejectReschedulingProposalBackend(
  currentUser: AuthenticatedVotingUser,
  proposalId: string,
  reviewNotes?: string
): Promise<{ message: string; proposalId: string }> {
  const q = reviewNotes ? `?reviewNotes=${encodeURIComponent(reviewNotes)}` : '';
  return authorizedFetch<{ message: string; proposalId: string }>(
    `/api/rescheduling/proposals/${encodeURIComponent(proposalId)}/reject${q}`,
    currentUser,
    { method: 'POST' }
  );
}

export async function fetchFeedbackProposalsBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string
): Promise<Array<Record<string, unknown>>> {
  const q = universityId ? `?universityId=${encodeURIComponent(universityId)}` : '';
  const res = await authorizedFetch<{ proposals: Array<Record<string, unknown>> }>(
    `/api/feedback/proposals${q}`,
    currentUser
  );
  return res.proposals || [];
}

export async function createFeedbackProposalBackend(
  currentUser: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    title: string;
    category: string;
    description: string;
    targetSlot?: string;
  }
): Promise<{ message: string; proposal: Record<string, unknown> | null }> {
  return authorizedFetch('/api/feedback/proposals', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function voteFeedbackProposalBackend(
  currentUser: AuthenticatedVotingUser,
  proposalId: string,
  vote: 'approve' | 'revise'
): Promise<{ message: string; proposal: Record<string, unknown> }> {
  return authorizedFetch(
    `/api/feedback/proposals/${encodeURIComponent(proposalId)}/vote`,
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify({ vote })
    }
  );
}

export async function fetchAnalyticsOverviewBackend(
  currentUser: AuthenticatedVotingUser,
  universityId?: string,
  departmentId?: string
): Promise<BackendAnalyticsOverviewDTO> {
  const params = new URLSearchParams();
  if (universityId) params.set('universityId', universityId);
  if (departmentId) params.set('departmentId', departmentId);
  const q = params.toString() ? `?${params.toString()}` : '';
  return authorizedFetch<BackendAnalyticsOverviewDTO>(
    `/api/analytics/overview${q}`,
    currentUser
  );
}

export async function fetchNotificationsBackend(
  currentUser: AuthenticatedVotingUser
): Promise<BackendNotificationDTO[]> {
  const res = await authorizedFetch<{ notifications: BackendNotificationDTO[] }>(
    '/api/notifications',
    currentUser
  );
  return res.notifications || [];
}

export async function markNotificationReadBackend(
  currentUser: AuthenticatedVotingUser,
  notificationId: string
): Promise<{ message: string }> {
  return authorizedFetch<{ message: string }>(
    `/api/notifications/${encodeURIComponent(notificationId)}/read`,
    currentUser,
    { method: 'PATCH' }
  );
}

export interface SolveOptimizationApiResponse {
  status: string;
  runId?: string;
  timetableVersionId?: string;
  scope?: Record<string, unknown>;
  crossScopeLocks?: Record<string, unknown>;
  votingConfig?: Record<string, unknown>;
  votingTraceability?: PollTraceabilityDTO[];
  metrics: {
    placedCount: number;
    unplacedCount: number;
    conflictCount: number;
    roomUtilization: number;
    solverEngine: string;
    totalScore?: number;
    studentSatisfaction?: number;
    instructorSatisfaction?: number;
    compactnessScore?: number;
    studentGapMinutesAvg?: number;
    fairnessScore?: number;
    worstBatchSatisfaction?: number;
    executionTimeMs?: number;
  };
  fitnessHistory?: number[];
  preValidation?: BackendPreValidationReport;
  validationReport?: Record<string, unknown>;
  unplacedSessions?: string[];
  unplacedDiagnostics?: UnplacedDiagnosticItem[];
  softPenaltyTotal?: number;
  softPenaltyBreakdown?: Record<string, number>;
  algorithmExecution?: AlgorithmExecutionSummary;
  timeConfig?: Record<string, unknown>;
  entries?: BackendOptimizationEntry[];
  assignments?: Record<string, BackendOptimizationAssignment>;
}

export async function validateTimetableBackend(
  currentUser: AuthenticatedVotingUser,
  payload: Record<string, unknown>
): Promise<{ valid: boolean; validationReport?: Record<string, unknown> }> {
  return authorizedFetch<{ valid: boolean; validationReport?: Record<string, unknown> }>(
    '/api/optimization/validate',
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
}

export async function solveOptimizationApi(
  payload: SolveOptimizationPayload,
  currentUser?: AuthenticatedVotingUser | null,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<SolveOptimizationApiResponse> {
  const user = currentUser || getStoredUser();
  if (!user?.token) {
    throw new Error('Authentication required for backend optimization.');
  }

  const strategyRaw = String(payload.algorithm || payload.strategy || 'hybrid_dsatur_ga_sa').toLowerCase();
  const algorithm =
    strategyRaw === 'dsatur' || strategyRaw === 'dsatur_only'
      ? 'dsatur_only'
      : strategyRaw === 'genetic' || strategyRaw === 'ga_only'
      ? 'ga_only'
      : strategyRaw === 'ga_sa' || strategyRaw === 'sa'
      ? 'ga_sa'
      : 'hybrid_dsatur_ga_sa';

  const result = await authorizedFetch<BackendOptimizationRunResult>(
    '/api/optimization/run',
    user,
    {
      method: 'POST',
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? 120000,
      body: JSON.stringify({
        ...payload,
        universityId: payload.universityId || payload.institutionId || user.institutionId,
        algorithm
      })
    }
  );

  return {
    status: result.feasible ? 'feasible' : 'partial',
    runId: result.runId,
    timetableVersionId: result.timetableVersionId,
    scope: result.scope,
    crossScopeLocks: result.crossScopeLocks,
    votingConfig: result.votingConfig,
    votingTraceability: result.votingTraceability,
    metrics: {
      placedCount: result.placedCount ?? Object.keys(result.assignments || {}).length,
      unplacedCount: result.unplacedCount ?? 0,
      conflictCount: result.hardConstraintViolations ?? 0,
      roomUtilization: result.fitness?.roomUtilization ?? 0,
      solverEngine: `Python FastAPI (${result.algorithm})`,
      totalScore: result.fitness?.totalScore,
      studentSatisfaction: result.fitness?.studentSatisfaction,
      instructorSatisfaction: result.fitness?.instructorSatisfaction,
      compactnessScore: result.fitness?.compactnessScore,
      studentGapMinutesAvg: result.fitness?.studentGapMinutesAvg,
      fairnessScore: result.fitness?.fairnessScore,
      worstBatchSatisfaction:
        result.fitness?.worstBatchSatisfaction ?? result.fitness?.leastSatisfiedBatchScore,
      executionTimeMs: result.executionTimeMs
    },
    fitnessHistory: result.fitnessHistory,
    preValidation: result.preValidation,
    validationReport: result.validationReport,
    unplacedSessions: result.unplacedSessions,
    unplacedDiagnostics: result.unplacedDiagnostics,
    softPenaltyTotal: result.softPenaltyTotal,
    softPenaltyBreakdown: result.softPenaltyBreakdown,
    algorithmExecution: result.algorithmExecution,
    timeConfig: result.timeConfig,
    entries: result.entries,
    assignments: result.assignments
  };
}

// =========================================================================
// Course, Instructor, Lab Engineer & Laboratory Assignment Workspace APIs
// =========================================================================

export async function fetchAssignmentWorkspaceApi(
  user: AuthenticatedVotingUser,
  filters?: {
    universityId?: string;
    termId?: string;
    departmentId?: string;
    cohortCode?: string;
    programId?: string;
    sectionId?: string;
    status?: string;
    componentType?: string;
    search?: string;
  }
): Promise<AssignmentWorkspaceResponseDTO> {
  const params = new URLSearchParams();
  if (filters?.universityId || user.institutionId) {
    params.set('universityId', String(filters?.universityId || user.institutionId));
  }
  if (filters?.termId) params.set('termId', filters.termId);
  if (filters?.departmentId) params.set('departmentId', filters.departmentId);
  if (filters?.cohortCode) params.set('cohortCode', filters.cohortCode);
  if (filters?.programId) params.set('programId', filters.programId);
  if (filters?.sectionId) params.set('sectionId', filters.sectionId);
  if (filters?.status) params.set('status', filters.status);
  if (filters?.componentType) params.set('componentType', filters.componentType);
  if (filters?.search) params.set('search', filters.search);
  return authorizedFetch<AssignmentWorkspaceResponseDTO>(
    `/api/assignments/workspace?${params.toString()}`,
    user
  );
}

export async function fetchOptimizationReadinessApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    scope?: {
      mode?: 'whole_university' | 'department_wise' | 'custom_cohorts';
      termIds?: string[];
      primaryTermId?: string;
      departmentId?: string;
      batchIds?: string[];
    };
  }
): Promise<OptimizationReadinessResponseDTO> {
  return authorizedFetch<OptimizationReadinessResponseDTO>(
    '/api/optimization/readiness',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        scope: payload.scope || {}
      })
    }
  );
}

export async function syncAssignmentOfferingsApi(
  user: AuthenticatedVotingUser,
  payload?: {
    universityId?: string;
    termId?: string;
    departmentId?: string;
    courseIds?: string[];
  }
): Promise<{ message: string; createdCount: number }> {
  return authorizedFetch<{ message: string; createdCount: number }>(
    '/api/assignments/sync-offerings',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload?.universityId || user.institutionId,
        termId: payload?.termId,
        departmentId: payload?.departmentId,
        courseIds: payload?.courseIds
      })
    }
  );
}

export async function assignSectionsToCourseApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    termId?: string;
    courseId: string;
    batchIds: string[];
    instructorId?: string | null;
    labEngineerId?: string | null;
    assignedLabId?: string | null;
    allowWorkloadOverride?: boolean;
    confirmTimetableImpact?: boolean;
  }
): Promise<{
  message: string;
  updatedCount: number;
  offeringIds: string[];
  warnings?: Array<{ code: string; field?: string; message: string }>;
}> {
  const body: Record<string, unknown> = {
    universityId: payload.universityId || user.institutionId,
    courseId: payload.courseId,
    batchIds: payload.batchIds,
    allowWorkloadOverride: Boolean(payload.allowWorkloadOverride),
    confirmTimetableImpact: Boolean(payload.confirmTimetableImpact)
  };
  if (payload.termId) body.termId = payload.termId;
  if ('instructorId' in payload) body.instructorId = payload.instructorId ?? null;
  if ('labEngineerId' in payload) body.labEngineerId = payload.labEngineerId ?? null;
  if ('assignedLabId' in payload) body.assignedLabId = payload.assignedLabId ?? null;

  return authorizedFetch('/api/assignments/sections/assign', user, {
    method: 'POST',
    body: JSON.stringify(body)
  });
}

export async function validateOfferingAssignmentApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    offeringId: string;
    instructorId?: string | null;
    labEngineerId?: string | null;
    assignedLabId?: string | null;
    allowWorkloadOverride?: boolean;
  }
): Promise<
  AssignmentValidationResultDTO & {
    offeringId: string;
    updatedWorkloadPreview?: {
      instructor?: StaffWorkloadDTO | null;
      labEngineer?: StaffWorkloadDTO | null;
    };
  }
> {
  return authorizedFetch(
    '/api/assignments/validate',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        offeringId: payload.offeringId,
        instructorId: payload.instructorId ?? null,
        labEngineerId: payload.labEngineerId ?? null,
        assignedLabId: payload.assignedLabId ?? null,
        allowWorkloadOverride: Boolean(payload.allowWorkloadOverride)
      })
    }
  );
}

export async function saveOfferingAssignmentApi(
  user: AuthenticatedVotingUser,
  offeringId: string,
  payload: {
    universityId?: string;
    instructorId?: string | null;
    labEngineerId?: string | null;
    assignedLabId?: string | null;
    allowWorkloadOverride?: boolean;
    confirmTimetableImpact?: boolean;
  }
): Promise<{
  message: string;
  offeringId: string;
  validation: AssignmentValidationResultDTO;
}> {
  return authorizedFetch(
    `/api/assignments/offerings/${encodeURIComponent(offeringId)}`,
    user,
    {
      method: 'PUT',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        ...payload
      })
    }
  );
}

export async function previewBulkAssignmentApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    offeringIds: string[];
    instructorId?: string | null;
    labEngineerId?: string | null;
    assignedLabId?: string | null;
    overwriteExisting?: boolean;
    allowWorkloadOverride?: boolean;
  }
): Promise<BulkPreviewResponseDTO> {
  return authorizedFetch<BulkPreviewResponseDTO>(
    '/api/assignments/bulk/preview',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        offeringIds: payload.offeringIds,
        instructorId: payload.instructorId || null,
        labEngineerId: payload.labEngineerId || null,
        assignedLabId: payload.assignedLabId || null,
        overwriteExisting: Boolean(payload.overwriteExisting),
        allowWorkloadOverride: Boolean(payload.allowWorkloadOverride)
      })
    }
  );
}

export async function applyBulkAssignmentApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    offeringIds: string[];
    instructorId?: string | null;
    labEngineerId?: string | null;
    assignedLabId?: string | null;
    overwriteExisting?: boolean;
    allowWorkloadOverride?: boolean;
    confirmTimetableImpact?: boolean;
  }
): Promise<{
  message: string;
  appliedCount: number;
  skippedOverwriteCount: number;
}> {
  return authorizedFetch(
    '/api/assignments/bulk/apply',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        offeringIds: payload.offeringIds,
        instructorId: payload.instructorId || null,
        labEngineerId: payload.labEngineerId || null,
        assignedLabId: payload.assignedLabId || null,
        overwriteExisting: Boolean(payload.overwriteExisting),
        allowWorkloadOverride: Boolean(payload.allowWorkloadOverride),
        confirmTimetableImpact: Boolean(payload.confirmTimetableImpact)
      })
    }
  );
}

export async function copySectionAssignmentsApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    sourceSectionId: string;
    targetSectionIds: string[];
    previewOnly?: boolean;
    overwriteExisting?: boolean;
    allowWorkloadOverride?: boolean;
    confirmTimetableImpact?: boolean;
  }
): Promise<CopySectionResponseDTO> {
  return authorizedFetch<CopySectionResponseDTO>(
    '/api/assignments/copy-section',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        sourceSectionId: payload.sourceSectionId,
        targetSectionIds: payload.targetSectionIds,
        previewOnly: Boolean(payload.previewOnly),
        overwriteExisting: Boolean(payload.overwriteExisting),
        allowWorkloadOverride: Boolean(payload.allowWorkloadOverride),
        confirmTimetableImpact: Boolean(payload.confirmTimetableImpact)
      })
    }
  );
}

export async function clearOfferingAssignmentApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    offeringIds: string[];
    fields?: Array<'instructorId' | 'labEngineerId' | 'assignedLabId'>;
    confirmTimetableImpact?: boolean;
  }
): Promise<{ message: string; clearedCount: number }> {
  return authorizedFetch(
    '/api/assignments/clear',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        offeringIds: payload.offeringIds,
        fields: payload.fields,
        confirmTimetableImpact: Boolean(payload.confirmTimetableImpact)
      })
    }
  );
}

export async function deleteOfferingAssignmentsApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    offeringIds: string[];
    confirmTimetableImpact?: boolean;
  }
): Promise<{
  message: string;
  deletedCount: number;
  deletedSessionIds?: string[];
  deletedElectiveGroupIds?: string[];
}> {
  return authorizedFetch(
    '/api/assignments/delete',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        offeringIds: payload.offeringIds,
        confirmTimetableImpact: Boolean(payload.confirmTimetableImpact)
      })
    }
  );
}

export async function fetchStaffWorkloadOverviewApi(
  user: AuthenticatedVotingUser,
  filters?: {
    universityId?: string;
    departmentId?: string;
    staffRole?: string;
    search?: string;
  }
): Promise<{
  universityId: string;
  staff: StaffWorkloadDTO[];
  totals: {
    totalStaff: number;
    activeStaff: number;
    overloadedCount: number;
    unassignedStaffCount: number;
  };
}> {
  const params = new URLSearchParams();
  if (filters?.universityId || user.institutionId) {
    params.set('universityId', String(filters?.universityId || user.institutionId));
  }
  if (filters?.departmentId) params.set('departmentId', filters.departmentId);
  if (filters?.staffRole) params.set('staffRole', filters.staffRole);
  if (filters?.search) params.set('search', filters.search);
  return authorizedFetch(`/api/assignments/workload?${params.toString()}`, user);
}

export async function fetchAssignmentHistoryApi(
  user: AuthenticatedVotingUser,
  universityId?: string
): Promise<{
  universityId: string;
  history: Array<{
    id: string;
    actor_name?: string;
    actor_role?: string;
    action: string;
    entity_type: string;
    entity_id: string;
    summary: string;
    previous_value?: string;
    new_value?: string;
    created_at: string;
  }>;
}> {
  const uni = universityId || user.institutionId;
  const q = uni ? `?universityId=${encodeURIComponent(uni)}` : '';
  return authorizedFetch(`/api/assignments/history${q}`, user);
}

export async function fetchMyStaffAssignmentsApi(
  user: AuthenticatedVotingUser,
  universityId?: string
): Promise<{
  universityId: string;
  instructor: StaffWorkloadDTO | null;
  offerings: import('../types/institutional').AssignmentOfferingDTO[];
}> {
  const uni = universityId || user.institutionId;
  const q = uni ? `?universityId=${encodeURIComponent(uni)}` : '';
  return authorizedFetch(`/api/assignments/my-load${q}`, user);
}

export interface ValidationReportDTO {
  id: string;
  institution_id: string;
  timetable_version_id: string;
  validation_status: 'VALID' | 'VALID WITH WARNINGS' | 'INVALID' | 'INCOMPLETE' | 'VALIDATION FAILED';
  total_required_sessions: number;
  total_scheduled_sessions: number;
  total_unscheduled_sessions: number;
  section_conflict_count: number;
  instructor_conflict_count: number;
  lab_engineer_conflict_count: number;
  room_conflict_count: number;
  invalid_duration_count: number;
  credit_hour_fulfillment: Record<string, any>;
  staff_assignment_integrity: Record<string, any>;
  total_hard_violations: number;
  total_warnings: number;
  validation_timestamp: string;
  report_data: {
    isValid: boolean;
    hardViolationCount: number;
    violations: Array<{
      type: string;
      severity: string;
      sessionIds: string[];
      message: string;
    }>;
    creditSummary: Record<string, any>;
    unplacedDiagnostics?: UnplacedDiagnosticItem[];
  };
  versionName?: string;
  versionStatus?: string;
  fitnessScore?: number;
}

export interface ValidationOverviewDTO {
  totalGenerated: number;
  fullyValid: number;
  withIssues: number;
  incomplete: number;
  latestTimestamp: string;
}

export async function fetchValidationReportsApi(
  user: AuthenticatedVotingUser,
  universityId?: string
): Promise<{ reports: ValidationReportDTO[]; summary: ValidationOverviewDTO }> {
  const uni = universityId || user.institutionId;
  const q = uni ? `?universityId=${encodeURIComponent(uni)}` : '';
  return authorizedFetch(`/api/timetables/validation-reports${q}`, user);
}

export async function fetchTimetableValidationReportApi(
  user: AuthenticatedVotingUser,
  versionId: string,
  universityId?: string
): Promise<{ report: ValidationReportDTO }> {
  const uni = universityId || user.institutionId;
  const q = uni ? `?universityId=${encodeURIComponent(uni)}` : '';
  return authorizedFetch(`/api/timetables/${encodeURIComponent(versionId)}/validation${q}`, user);
}

export async function runTimetableValidationApi(
  user: AuthenticatedVotingUser,
  versionId: string
): Promise<{ message: string; report: ValidationReportDTO }> {
  return authorizedFetch(`/api/timetables/${encodeURIComponent(versionId)}/validate`, user, {
    method: 'POST'
  });
}

export interface AuditLogDTO {
  id: string;
  institution_id: string;
  actor_user_id?: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  summary: string;
  previous_value?: unknown;
  new_value?: unknown;
  created_at?: string | null;
}

export async function fetchAuditLogsApi(
  user: AuthenticatedVotingUser,
  universityId?: string
): Promise<{ auditLogs: AuditLogDTO[] }> {
  const uni = universityId || user.institutionId;
  const q = uni ? `?universityId=${encodeURIComponent(uni)}` : '';
  return authorizedFetch(`/api/audit-logs${q}`, user);
}

// =========================================================================
// Phase 5: Super Admin, 10-Stage Onboarding, User Roles & Password Tokens
// =========================================================================

export interface SuperAdminPlatformStatsDTO {
  totalUniversities: number;
  activeUniversities: number;
  inactiveUniversities: number;
  onboardedUniversities: number;
  pendingOnboardingUniversities: number;
  totalUsers: number;
  totalDepartments: number;
  totalCourses: number;
  totalPublishedTimetables: number;
}

export interface SuperAdminUniversitySummaryDTO {
  id: string;
  name: string;
  code: string;
  campusCode: string;
  campusName: string;
  accreditation: string;
  academicYear: string;
  currentTerm: string;
  registrarName: string;
  registrarEmail: string;
  isActive: boolean;
  isSample: boolean;
  createdAt?: string | null;
  onboardingCompleted: boolean;
  onboardingProgress: {
    completed: boolean;
    readyToComplete: boolean;
    currentStep: number;
    completedStepsCount: number;
    totalSteps: number;
    missingRequirements: string[];
  };
  counts: {
    admins: number;
    departments: number;
    programs: number;
    batches: number;
    rooms: number;
    labs: number;
    terms: number;
    instructors: number;
    courses: number;
    totalUsers: number;
    activeUsers: number;
    students: number;
    brs: number;
    departmentAdmins: number;
    timetableVersions: number;
    publishedTimetables: number;
  };
  administrators: Array<{
    id: string;
    name: string;
    email: string;
    systemRole: string;
    isActive: boolean;
    mustResetPassword?: boolean;
    createdAt?: string | null;
  }>;
}

export interface OnboardingStageStepDTO {
  index: number;
  key: string;
  label: string;
  complete: boolean;
  missing: string[];
}

export interface InstitutionOnboardingStatusDTO {
  institutionId: string;
  completed: boolean;
  readyToComplete: boolean;
  currentStep: number;
  completedStepsCount: number;
  totalSteps: number;
  steps: OnboardingStageStepDTO[];
  missingRequirements: string[];
  counts: {
    admins: number;
    departments: number;
    programs: number;
    batches: number;
    rooms: number;
    labs: number;
    terms: number;
    instructors: number;
    courses: number;
  };
  updatedAt?: string | null;
  completedAt?: string | null;
}

export interface InstitutionOnboardingPayloadDTO {
  onboarding: InstitutionOnboardingStatusDTO;
  institution: {
    id: string;
    name: string;
    code: string;
    campusName: string;
    accreditation: string;
    academicYear: string;
    registrarName: string;
    registrarEmail: string;
    timetableManagementPolicy: 'whole_university' | 'department_wise';
  };
  timeStructure: Record<string, unknown>;
  administrators: Array<{
    id: string;
    name: string;
    email: string;
    systemRole: string;
    isActive: boolean;
  }>;
}

export interface ManagedUserDTO {
  id: string;
  name: string;
  email: string;
  role: string;
  systemRole:
    | 'super_admin'
    | 'university_admin'
    | 'department_admin'
    | 'timetable_manager'
    | 'admin'
    | 'faculty'
    | 'br'
    | 'student';
  institutionId: string;
  institution: string;
  departmentId?: string | null;
  departmentIds?: string[];
  departmentName?: string | null;
  batchId?: string | null;
  batchCode?: string | null;
  batchName?: string | null;
  section?: string | null;
  registrationNumber?: string | null;
  gender?: string | null;
  isActive: boolean;
  mustResetPassword?: boolean;
  createdAt?: string | null;
}

export async function fetchSuperAdminOverviewApi(
  currentUser: AuthenticatedVotingUser
): Promise<{
  stats: SuperAdminPlatformStatsDTO;
  universities: SuperAdminUniversitySummaryDTO[];
}> {
  return authorizedFetch('/api/super-admin/overview', currentUser);
}

export async function createUniversitySuperAdminApi(
  currentUser: AuthenticatedVotingUser,
  payload: {
    name: string;
    code: string;
    campusName?: string;
    accreditation?: string;
    academicYear?: string;
    registrarName?: string;
    registrarEmail?: string;
    adminPassword?: string;
  }
): Promise<{
  message: string;
  university: SuperAdminUniversitySummaryDTO;
  assignedAdmin?: Record<string, unknown> | null;
  inviteSetup?: PasswordTokenSetupDTO | null;
}> {
  return authorizedFetch('/api/super-admin/universities', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateUniversitySuperAdminApi(
  currentUser: AuthenticatedVotingUser,
  institutionId: string,
  payload: {
    name?: string;
    code?: string;
    campusName?: string;
    campusCode?: string;
    accreditation?: string;
    academicYear?: string;
    registrarName?: string;
    registrarEmail?: string;
  }
): Promise<{ message: string; university: SuperAdminUniversitySummaryDTO }> {
  return authorizedFetch(
    `/api/super-admin/universities/${encodeURIComponent(institutionId)}`,
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
}

export async function toggleUniversityStatusSuperAdminApi(
  currentUser: AuthenticatedVotingUser,
  institutionId: string,
  isActive: boolean,
  reason?: string
): Promise<{ message: string; university: SuperAdminUniversitySummaryDTO }> {
  return authorizedFetch(
    `/api/super-admin/universities/${encodeURIComponent(institutionId)}/status`,
    currentUser,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive, reason })
    }
  );
}

export async function fetchUniversityAdminsSuperAdminApi(
  currentUser: AuthenticatedVotingUser,
  institutionId: string
): Promise<{
  institutionId: string;
  administrators: Array<{
    id: string;
    name: string;
    email: string;
    systemRole: string;
    isActive: boolean;
    mustResetPassword?: boolean;
    createdAt?: string | null;
  }>;
}> {
  return authorizedFetch(
    `/api/super-admin/universities/${encodeURIComponent(institutionId)}/admins`,
    currentUser
  );
}

export async function assignUniversityAdminSuperAdminApi(
  currentUser: AuthenticatedVotingUser,
  institutionId: string,
  payload: {
    name: string;
    email: string;
    role?: 'university_admin' | 'admin' | 'timetable_manager';
    password?: string;
  }
): Promise<{
  message: string;
  administrator: Record<string, unknown>;
  inviteSetup?: PasswordTokenSetupDTO | null;
}> {
  return authorizedFetch(
    `/api/super-admin/universities/${encodeURIComponent(institutionId)}/admins`,
    currentUser,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
}

export async function fetchInstitutionOnboardingApi(
  currentUser: AuthenticatedVotingUser,
  institutionId: string
): Promise<InstitutionOnboardingPayloadDTO> {
  return authorizedFetch(
    `/api/institutions/${encodeURIComponent(institutionId)}/onboarding`,
    currentUser
  );
}

export async function saveOnboardingStepApi(
  currentUser: AuthenticatedVotingUser,
  institutionId: string,
  payload: {
    stepKey: string;
    stepIndex?: number;
    nextStep?: number;
    data: Record<string, unknown>;
  }
): Promise<{ message: string; onboarding: InstitutionOnboardingStatusDTO }> {
  return authorizedFetch(
    `/api/institutions/${encodeURIComponent(institutionId)}/onboarding/step`,
    currentUser,
    {
      method: 'PUT',
      body: JSON.stringify(payload)
    }
  );
}

export async function completeInstitutionOnboardingApi(
  currentUser: AuthenticatedVotingUser,
  institutionId: string
): Promise<{
  message: string;
  onboarding: InstitutionOnboardingStatusDTO;
  user?: AuthenticatedVotingUser | null;
}> {
  return authorizedFetch(
    `/api/institutions/${encodeURIComponent(institutionId)}/onboarding/complete`,
    currentUser,
    {
      method: 'POST'
    }
  );
}

export async function fetchInstitutionUsersApi(
  currentUser: AuthenticatedVotingUser,
  filters?: {
    institutionId?: string;
    role?: string;
    departmentId?: string;
    search?: string;
  }
): Promise<{ institutionId: string; users: ManagedUserDTO[] }> {
  const params = new URLSearchParams();
  if (filters?.institutionId) params.set('institutionId', filters.institutionId);
  if (filters?.role && filters.role !== 'all') params.set('role', filters.role);
  if (filters?.departmentId && filters.departmentId !== 'all') {
    params.set('departmentId', filters.departmentId);
  }
  if (filters?.search) params.set('search', filters.search);
  const qs = params.toString() ? `?${params.toString()}` : '';
  return authorizedFetch(`/api/users${qs}`, currentUser);
}

export async function createInstitutionUserApi(
  currentUser: AuthenticatedVotingUser,
  payload: {
    institutionId?: string;
    name: string;
    email: string;
    systemRole: string;
    password?: string;
    departmentId?: string;
    departmentIds?: string[];
    batchId?: string;
    academicBatchId?: string;
    section?: string;
    registrationNumber?: string;
    gender?: 'male' | 'female';
    replaceExisting?: boolean;
  }
): Promise<{
  message: string;
  user: ManagedUserDTO;
  inviteSetup?: PasswordTokenSetupDTO | null;
}> {
  return authorizedFetch('/api/users', currentUser, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function updateInstitutionUserApi(
  currentUser: AuthenticatedVotingUser,
  userId: string,
  payload: {
    name?: string;
    systemRole?: string;
    isActive?: boolean;
    departmentId?: string | null;
    departmentIds?: string[];
    batchId?: string | null;
    academicBatchId?: string | null;
    section?: string | null;
    gender?: 'male' | 'female' | null;
    replaceExisting?: boolean;
    issueResetToken?: boolean;
    newPassword?: string;
  }
): Promise<{
  message: string;
  user: ManagedUserDTO;
  resetSetup?: PasswordTokenSetupDTO | null;
}> {
  return authorizedFetch(`/api/users/${encodeURIComponent(userId)}`, currentUser, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
}

export async function resetPasswordWithTokenApi(payload: {
  token: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ message: string; user: AuthenticatedVotingUser }> {
  const res = await resilientApiFetch('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await parseAuthJsonResponse(res, 'Failed to update password.');
  if (!data.user || typeof data.user !== 'object') {
    throw new Error('Password reset response did not return an authenticated session.');
  }

  let finalUser = data.user as AuthenticatedVotingUser;
  const supaSession = data.supabaseSession as
    | { access_token?: string; refresh_token?: string }
    | null
    | undefined;
  const supaClient = await getSupabaseClient();
  if (supaClient && supaSession?.access_token && supaSession?.refresh_token) {
    const { data: sessionRes } = await supaClient.auth
      .setSession({
        access_token: supaSession.access_token,
        refresh_token: supaSession.refresh_token
      })
      .catch(() => ({ data: { session: null } }));
    const activeToken = sessionRes?.session?.access_token || supaSession.access_token;
    finalUser = { ...finalUser, token: activeToken };
  }

  markSessionActive(finalUser);
  return {
    message: String(data.message || 'Password updated successfully.'),
    user: finalUser
  };
}

export async function completeSupabaseRecoveryPasswordUpdate(
  newPassword: string
): Promise<AuthenticatedVotingUser> {
  const supaClient = await getSupabaseClient();
  if (!supaClient) {
    throw new Error('Supabase Auth client is not configured.');
  }
  const { error } = await supaClient.auth.updateUser({ password: newPassword });
  if (error) {
    throw new Error(error.message || 'Unable to update password.');
  }
  const session = await getCurrentSupabaseSession();
  const accessToken = session?.access_token;
  if (!accessToken) {
    throw new Error('Recovery session expired. Please request a new password reset link.');
  }
  const synced = await syncSupabaseProfileWithBackend(accessToken);
  if (!synced) {
    throw new Error('Password updated, but no SmartGrid AI profile was found for this account.');
  }
  markSessionActive(synced);
  return synced;
}

// =========================================================================
// Administrator-Managed Elective Groups APIs
// =========================================================================

export async function fetchElectiveGroupsApi(
  user: AuthenticatedVotingUser,
  filters?: {
    universityId?: string;
    courseId?: string;
    termId?: string;
    departmentId?: string;
    search?: string;
  }
): Promise<ElectiveGroupsListResponseDTO> {
  const params = new URLSearchParams();
  if (filters?.universityId || user.institutionId) {
    params.set('universityId', String(filters?.universityId || user.institutionId));
  }
  if (filters?.courseId && filters.courseId !== 'all') params.set('courseId', filters.courseId);
  if (filters?.termId && filters.termId !== 'all') params.set('termId', filters.termId);
  if (filters?.departmentId && filters.departmentId !== 'all') {
    params.set('departmentId', filters.departmentId);
  }
  if (filters?.search?.trim()) params.set('search', filters.search.trim());
  const qs = params.toString() ? `?${params.toString()}` : '';
  return authorizedFetch<ElectiveGroupsListResponseDTO>(`/api/elective-groups${qs}`, user);
}

export async function fetchMyElectiveGroupsApi(
  user: AuthenticatedVotingUser,
  universityId?: string
): Promise<{ universityId: string; role: string; groups: ElectiveGroupDTO[] }> {
  const params = new URLSearchParams();
  if (universityId || user.institutionId) {
    params.set('universityId', String(universityId || user.institutionId));
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  return authorizedFetch<{ universityId: string; role: string; groups: ElectiveGroupDTO[] }>(
    `/api/elective-groups/my${qs}`,
    user
  );
}

export async function fetchElectiveEligibleStudentsApi(
  user: AuthenticatedVotingUser,
  filters: {
    universityId?: string;
    groupId?: string;
    courseId?: string;
    termId?: string;
    departmentId?: string;
    programId?: string;
    academicBatchId?: string;
    batchCode?: string;
    sectionId?: string;
    search?: string;
  }
): Promise<ElectiveEligibleStudentsResponseDTO> {
  const params = new URLSearchParams();
  if (filters.universityId || user.institutionId) {
    params.set('universityId', String(filters.universityId || user.institutionId));
  }
  if (filters.groupId) params.set('groupId', filters.groupId);
  if (filters.courseId) params.set('courseId', filters.courseId);
  if (filters.termId && filters.termId !== 'all') params.set('termId', filters.termId);
  if (filters.departmentId && filters.departmentId !== 'all') {
    params.set('departmentId', filters.departmentId);
  }
  if (filters.programId && filters.programId !== 'all') {
    params.set('programId', filters.programId);
  }
  if (filters.academicBatchId && filters.academicBatchId !== 'all') {
    params.set('academicBatchId', filters.academicBatchId);
  }
  if (filters.batchCode && filters.batchCode !== 'all') {
    params.set('batchCode', filters.batchCode);
  }
  if (filters.sectionId && filters.sectionId !== 'all') {
    params.set('sectionId', filters.sectionId);
  }
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  const qs = params.toString() ? `?${params.toString()}` : '';
  return authorizedFetch<ElectiveEligibleStudentsResponseDTO>(
    `/api/elective-groups/eligible-students${qs}`,
    user
  );
}

export async function createElectiveGroupApi(
  user: AuthenticatedVotingUser,
  payload: {
    universityId?: string;
    courseId: string;
    name: string;
    groupCode?: string;
    termId?: string;
    departmentId?: string;
    capacity: number;
    instructorId?: string | null;
    labEngineerId?: string | null;
    assignedLabId?: string | null;
    eligibleDepartmentIds?: string[];
    eligibleProgramIds?: string[];
    eligibleSemesters?: number[];
    notes?: string;
    isActive?: boolean;
  }
): Promise<{ message: string; group: ElectiveGroupDTO }> {
  return authorizedFetch<{ message: string; group: ElectiveGroupDTO }>(
    '/api/elective-groups',
    user,
    {
      method: 'POST',
      body: JSON.stringify({
        universityId: payload.universityId || user.institutionId,
        ...payload
      })
    }
  );
}

export async function updateElectiveGroupApi(
  user: AuthenticatedVotingUser,
  groupId: string,
  payload: {
    name?: string;
    groupCode?: string;
    termId?: string;
    departmentId?: string;
    capacity?: number;
    instructorId?: string | null;
    labEngineerId?: string | null;
    assignedLabId?: string | null;
    eligibleDepartmentIds?: string[];
    eligibleProgramIds?: string[];
    eligibleSemesters?: number[];
    notes?: string;
    isActive?: boolean;
  }
): Promise<{ message: string; group: ElectiveGroupDTO }> {
  return authorizedFetch<{ message: string; group: ElectiveGroupDTO }>(
    `/api/elective-groups/${encodeURIComponent(groupId)}`,
    user,
    {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }
  );
}

export async function deleteElectiveGroupApi(
  user: AuthenticatedVotingUser,
  groupId: string
): Promise<{ message: string; deletedGroupId: string; deletedName: string }> {
  return authorizedFetch<{ message: string; deletedGroupId: string; deletedName: string }>(
    `/api/elective-groups/${encodeURIComponent(groupId)}`,
    user,
    {
      method: 'DELETE'
    }
  );
}

export async function addElectiveGroupMembersApi(
  user: AuthenticatedVotingUser,
  groupId: string,
  payload: {
    studentIds?: string[];
    sectionBatchId?: string;
    sectionBatchIds?: string[];
    skipIneligible?: boolean;
  }
): Promise<{
  message: string;
  addedCount: number;
  skipped: Array<{ studentId: string; name?: string; reasonCode: string; reason: string }>;
  group: ElectiveGroupDTO;
}> {
  return authorizedFetch(
    `/api/elective-groups/${encodeURIComponent(groupId)}/members`,
    user,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
}

export async function removeElectiveGroupMemberApi(
  user: AuthenticatedVotingUser,
  groupId: string,
  studentId: string
): Promise<{ message: string; group: ElectiveGroupDTO }> {
  return authorizedFetch<{ message: string; group: ElectiveGroupDTO }>(
    `/api/elective-groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(studentId)}`,
    user,
    {
      method: 'DELETE'
    }
  );
}

