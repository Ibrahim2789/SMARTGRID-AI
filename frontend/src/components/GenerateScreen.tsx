import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RouteType } from './SmartGridNav';
import {
  useInstitutionalData,
  useWorkspaceLoadState,
  institutionalStore,
  doesGroupMatchDepartment,
  doesCourseMatchDepartment
} from '../data/store';
import { buildMatrixSchedule } from '../data/solverAdapter';
import {
  computeAcademicScheduleConfig,
  OptimizationReadinessBlockerDTO,
  OptimizationReadinessResponseDTO,
  PollTraceabilityDTO,
  TimetableManagementPolicy,
  validateAcademicTimingConfig,
  isExtendedLectureSession,
  isLabSession
} from '../types/institutional';
import {
  extractElectiveGroupId,
  getAuthorizedDepartmentId,
  isDepartmentAdminRole,
  isUniversityAdminRole
} from '../utils/userTimetableScope';
import { exportTimetableToGoogleSheetsWorkbook } from '../utils/googleSheetsExport';
import {
  AuthenticatedVotingUser,
  AssignmentApiError,
  CANONICAL_POLL_CATEGORIES,
  fetchActiveVotingPreferencesAdmin,
  fetchOptimizationReadinessApi,
  solveOptimizationApi,
  fetchInstitutionWorkspace,
  updateConstraintBackend
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import {
  Play,
  Sliders,
  Check,
  Sparkles,
  ArrowRight,
  Lock,
  Building2,
  Clock,
  Coffee,
  FlaskConical,
  FileSpreadsheet,
  FileCheck2,
  ChevronDown,
  ChevronUp,
  Layers,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  UserCheck,
  History,
  Vote
} from 'lucide-react';
import {
  DashboardSkeleton,
  GenerationProgressScreen,
  GENERATION_STAGE_LABELS,
  type GenerationStageItem,
  type GenerationResultSummary
} from './loading';
import {
  Badge,
  Button,
  Card,
  MetricCard,
  PageHeader,
  StatusCard,
  FlowerMark
} from './ui';

interface GenerateScreenProps {
  onNavigate: (route: RouteType) => void;
  onOpenAuth?: (mode?: 'signin' | 'signup') => void;
  onSignOut?: () => void;
  currentUser?: AuthenticatedVotingUser | null;
  hideNav?: boolean;
}

type SchedulingScopeMode = 'whole_university' | 'department_wise' | 'custom_cohorts';

export const GenerateScreen: React.FC<GenerateScreenProps> = ({
  onNavigate,
  onOpenAuth,
  onSignOut,
  currentUser,
  hideNav = false
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const computedTiming = computeAcademicScheduleConfig(store.timeStructure);
  const configuredPolicy: TimetableManagementPolicy =
    store.institutionProfile?.timetableManagementPolicy || 'whole_university';

  // 1. Multi-Semester Selection (defaults to all active semesters configured by the university)
  const [selectedTermIds, setSelectedTermIds] = useState<string[]>(() => {
    const activeIds = store.terms.filter(t => t.status === 'active').map(t => t.id);
    return activeIds.length > 0 ? activeIds : store.terms[0] ? [store.terms[0].id] : [];
  });

  useEffect(() => {
    const validIds = new Set(store.terms.map(t => t.id));
    setSelectedTermIds(prev => {
      const filtered = prev.filter(id => validIds.has(id));
      if (filtered.length > 0) return filtered;
      const activeIds = store.terms.filter(t => t.status === 'active').map(t => t.id);
      return activeIds.length > 0 ? activeIds : store.terms[0] ? [store.terms[0].id] : [];
    });
  }, [store.terms]);

  const isDeptAdmin = isDepartmentAdminRole(currentUser);
  const isUniAdmin = isUniversityAdminRole(currentUser);
  const authorizedDeptId = getAuthorizedDepartmentId(currentUser);

  // 2. Scheduling Policy & Scope State (initialized from university's configured policy or department admin role)
  const [scopeMode, setScopeMode] = useState<SchedulingScopeMode>(() =>
    isDeptAdmin || configuredPolicy === 'department_wise' ? 'department_wise' : 'whole_university'
  );
  const [selectedDeptId, setSelectedDeptId] = useState<string>(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : (store.departments[0]?.id || 'all')
  );
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>(() =>
    store.studentGroups.map(g => g.id)
  );

  useEffect(() => {
    setScopeMode(
      isDeptAdmin || configuredPolicy === 'department_wise'
        ? 'department_wise'
        : 'whole_university'
    );
  }, [configuredPolicy, isDeptAdmin]);

  const userPickedDeptRef = useRef(false);
  useEffect(() => {
    if (isDeptAdmin && authorizedDeptId) {
      if (selectedDeptId !== authorizedDeptId) {
        setSelectedDeptId(authorizedDeptId);
      }
      return;
    }
    if (store.departments.length === 0) return;
    const isValid = selectedDeptId !== 'all' && store.departments.some(d => d.id === selectedDeptId);
    if (!isValid || !userPickedDeptRef.current) {
      const currentHasGroups =
        isValid &&
        store.studentGroups.some(g =>
          doesGroupMatchDepartment(g, selectedDeptId, store.programs, store.departments)
        );
      if (!isValid || !currentHasGroups) {
        const firstPopulatedDept = store.departments.find(d =>
          store.studentGroups.some(g =>
            doesGroupMatchDepartment(g, d, store.programs, store.departments)
          )
        );
        const fallbackId = firstPopulatedDept?.id || store.departments[0].id;
        if (fallbackId && fallbackId !== selectedDeptId) {
          setSelectedDeptId(fallbackId);
        }
      }
    }
  }, [store.departments, store.studentGroups, store.programs, selectedDeptId, isDeptAdmin, authorizedDeptId]);

  const knownGroupIdsRef = useRef<Set<string>>(new Set(store.studentGroups.map(g => g.id)));
  useEffect(() => {
    const validIds = new Set(store.studentGroups.map(g => g.id));
    const newlyAddedIds = store.studentGroups
      .filter(g => !knownGroupIdsRef.current.has(g.id))
      .map(g => g.id);
    knownGroupIdsRef.current = validIds;

    setSelectedGroupIds(prev => {
      const preserved = prev.filter(id => validIds.has(id));
      const merged = Array.from(new Set([...preserved, ...newlyAddedIds]));
      return merged.length > 0 ? merged : store.studentGroups.map(g => g.id);
    });
  }, [store.studentGroups]);

  // 3. Progressive Disclosure Toggles
  const [showHierarchyDrawer, setShowHierarchyDrawer] = useState<boolean>(false);
  const [showAdvancedDrawer, setShowAdvancedDrawer] = useState<boolean>(false);

  // 4. Solver Engine & Execution State
  const backendStrategy = 'hybrid_dsatur_ga_sa' as const;
  const [scenarioName, setScenarioName] = useState<string>('');
  const [forceRescheduleAll, setForceRescheduleAll] = useState<boolean>(true);
  const [populationSize, setPopulationSize] = useState<number>(12);
  const [gaGenerations, setGaGenerations] = useState<number>(12);
  const [crossoverRate, setCrossoverRate] = useState<number>(0.70);
  const [mutationRate, setMutationRate] = useState<number>(0.22);
  const [elitismCount, setElitismCount] = useState<number>(2);
  const [saIterations, setSaIterations] = useState<number>(70);
  const [coolingRate, setCoolingRate] = useState<number>(0.94);

  const [isGenerating, setIsGenerating] = useState(false);
  const [generationViewActive, setGenerationViewActive] = useState(false);
  const [generationStages, setGenerationStages] = useState<GenerationStageItem[]>(() =>
    GENERATION_STAGE_LABELS.map(item => ({ id: item.id, label: item.label, status: 'pending' }))
  );
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [generationScopeTitle, setGenerationScopeTitle] = useState('');
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generationBlockers, setGenerationBlockers] = useState<string[]>([]);
  const [generationResult, setGenerationResult] = useState<GenerationResultSummary | null>(null);
  const [solverCompleted, setSolverCompleted] = useState(false);
  const [isExportingSheets, setIsExportingSheets] = useState(false);
  const [loadingReadiness, setLoadingReadiness] = useState(false);
  const isGenerationInFlightRef = useRef(false);
  const generationAbortRef = useRef<AbortController | null>(null);
  const elapsedTimerRef = useRef<number | null>(null);
  const [backendReadinessBlockers, setBackendReadinessBlockers] = useState<
    OptimizationReadinessBlockerDTO[]
  >([]);
  const [serverReadiness, setServerReadiness] = useState<OptimizationReadinessResponseDTO | null>(null);
  const [readinessFetchFailed, setReadinessFetchFailed] = useState(false);
  const [lastSolverStats, setLastSolverStats] = useState<{
    runId?: string;
    timetableVersionId?: string;
    placedCount: number;
    unplacedCount: number;
    conflictCount: number;
    roomUtilization: number;
    fitnessScore?: number;
    studentSatisfaction?: number;
    fairnessScore?: number;
    executionTimeMs?: number;
    scenarioName: string;
    engineLabel?: string;
    scheduledSemestersLabel?: string;
    policyLabel?: string;
    status?: 'published' | 'draft' | 'archived';
    studentGapMinutesAvg?: number;
    compactnessScore?: number;
    worstBatchSatisfaction?: number;
    warnings?: string[];
    unplacedDiagnostics?: Array<{
      courseCode?: string;
      batchCode?: string;
      sectionCode?: string;
      reasonCode?: string;
      message?: string;
    }>;
    algorithmSummary?: string;
    votingTraceability?: PollTraceabilityDTO[];
  } | null>(null);

  const [useVotingPreferences, setUseVotingPreferences] = useState<boolean>(true);
  const [selectedVotingPollMap, setSelectedVotingPollMap] = useState<Record<string, boolean>>({});
  const [activeVotingPreview, setActiveVotingPreview] = useState<{
    loading: boolean;
    error: string | null;
    traceability: PollTraceabilityDTO[];
    advisorySuggestions: Array<Record<string, unknown>>;
    conflicts: Array<Record<string, unknown>>;
    lowParticipationAlerts: Array<Record<string, unknown>>;
    votingPreferenceInfluence: number;
    lowParticipationThreshold: number;
  }>({
    loading: false,
    error: null,
    traceability: [],
    advisorySuggestions: [],
    conflicts: [],
    lowParticipationAlerts: [],
    votingPreferenceInfluence: 1,
    lowParticipationThreshold: 25
  });

  // Derive scoped academic hierarchy (Departments -> Semesters -> Batches -> Sections)
  const scopedDepartments = useMemo(() => {
    if (scopeMode === 'department_wise' && selectedDeptId && selectedDeptId !== 'all') {
      return store.departments.filter(d => d.id === selectedDeptId);
    }
    return store.departments;
  }, [store.departments, scopeMode, selectedDeptId]);

  const scopedGroups = useMemo(() => {
    const selectedTermSet = new Set(selectedTermIds);
    const matchesTerm = (g: (typeof store.studentGroups)[number]) =>
      selectedTermSet.size === 0 || !g.termId || selectedTermSet.has(g.termId);

    if (scopeMode === 'whole_university') {
      return store.studentGroups.filter(matchesTerm);
    }
    if (scopeMode === 'department_wise') {
      return store.studentGroups.filter(
        g =>
          matchesTerm(g) &&
          doesGroupMatchDepartment(g, selectedDeptId, store.programs, store.departments)
      );
    }
    return store.studentGroups.filter(g => matchesTerm(g) && selectedGroupIds.includes(g.id));
  }, [
    store.studentGroups,
    store.programs,
    store.departments,
    scopeMode,
    selectedDeptId,
    selectedGroupIds,
    selectedTermIds
  ]);

  const scopedCourses = useMemo(() => {
    if (scopeMode === 'department_wise' && selectedDeptId && selectedDeptId !== 'all') {
      return store.courses.filter(c =>
        doesCourseMatchDepartment(c, selectedDeptId, store.departments)
      );
    }
    return store.courses;
  }, [store.courses, store.departments, scopeMode, selectedDeptId]);

  const scopedInstructors = useMemo(() => {
    if (scopeMode === 'department_wise' && selectedDeptId && selectedDeptId !== 'all') {
      return store.instructors.filter(i => i.departmentId === selectedDeptId);
    }
    return store.instructors;
  }, [store.instructors, scopeMode, selectedDeptId]);

  const scopedElectiveGroups = useMemo(() => {
    const groupSet = new Set(scopedGroups.map(g => g.id));
    const selectedTermSet = new Set(selectedTermIds);
    const courseById = new Map(store.courses.map(c => [c.id, c]));
    return (store.electiveGroups || []).filter(eg => {
      if (eg.isActive === false) return false;
      if (selectedTermSet.size > 0 && eg.termId && !selectedTermSet.has(eg.termId)) return false;
      if (scopeMode === 'whole_university') return true;
      if (scopeMode === 'department_wise' && selectedDeptId && selectedDeptId !== 'all') {
        if (eg.departmentId === selectedDeptId) return true;
        const crs = courseById.get(eg.courseId);
        return crs ? doesCourseMatchDepartment(crs, selectedDeptId, store.departments) : false;
      }
      return (eg.enrolledHomeBatchIds || []).some(bid => groupSet.has(bid));
    });
  }, [
    store.electiveGroups,
    store.courses,
    store.departments,
    scopedGroups,
    selectedTermIds,
    scopeMode,
    selectedDeptId
  ]);

  const scopedSections = useMemo(() => {
    const groupSet = new Set(scopedGroups.map(g => g.id));
    const electiveGroupSet = new Set(scopedElectiveGroups.map(eg => eg.id));
    const selectedTermSet = new Set(selectedTermIds);
    return store.sections.filter(s => {
      if (selectedTermSet.size > 0 && s.termId && !selectedTermSet.has(s.termId)) return false;
      const egId = extractElectiveGroupId(s);
      if (egId) return electiveGroupSet.has(egId);
      return groupSet.has(s.studentGroupId) || (s.sharedGroupIds || []).some(gid => groupSet.has(gid));
    });
  }, [store.sections, scopedGroups, scopedElectiveGroups, selectedTermIds]);

  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  const scopedGroupsKey = useMemo(
    () => (scopeMode === 'custom_cohorts' ? [...selectedGroupIds].sort().join(',') : ''),
    [scopeMode, selectedGroupIds]
  );

  const selectedTermsKey = useMemo(
    () => [...selectedTermIds].sort().join(','),
    [selectedTermIds]
  );

  const scopedCohortIdsKey = useMemo(
    () =>
      scopeMode === 'whole_university'
        ? ''
        : scopedGroups
            .map(g => g.id)
            .filter(Boolean)
            .sort()
            .join(','),
    [scopeMode, scopedGroups]
  );

  useEffect(() => {
    const activeUser = currentUserRef.current;
    if (!activeUser?.token) return;
    let cancelled = false;
    const scopeBatchIds =
      scopeMode === 'whole_university'
        ? undefined
        : scopedCohortIdsKey
        ? scopedCohortIdsKey.split(',').filter(Boolean)
        : [];
    const termIdsArg = selectedTermsKey ? selectedTermsKey.split(',').filter(Boolean) : [];

    setActiveVotingPreview(prev => ({ ...prev, loading: true, error: null }));
    fetchActiveVotingPreferencesAdmin(activeUser, termIdsArg, scopeBatchIds)
      .then(res => {
        if (cancelled) return;
        const rows = Array.isArray(res.traceability) ? res.traceability : [];
        setActiveVotingPreview({
          loading: false,
          error: null,
          traceability: rows,
          advisorySuggestions: Array.isArray(res.advisorySuggestions) ? res.advisorySuggestions : [],
          conflicts: Array.isArray(res.conflicts) ? res.conflicts : [],
          lowParticipationAlerts: Array.isArray(res.lowParticipationAlerts)
            ? res.lowParticipationAlerts
            : [],
          votingPreferenceInfluence: Number(res.votingPreferenceInfluence ?? 1),
          lowParticipationThreshold: Number(res.lowParticipationThreshold ?? 25)
        });
        setSelectedVotingPollMap(prev => {
          const next = { ...prev };
          for (const row of rows) {
            if (row.pollId && next[row.pollId] === undefined) {
              next[row.pollId] = true;
            }
          }
          return next;
        });
      })
      .catch(err => {
        if (cancelled) return;
        setActiveVotingPreview(prev => ({
          ...prev,
          loading: false,
          error: err instanceof Error ? err.message : 'Unable to load approved student voting polls.'
        }));
      });

    return () => {
      cancelled = true;
    };
  }, [currentUser?.token, currentUser?.id, selectedTermsKey, scopeMode, scopedCohortIdsKey]);

  useEffect(() => {
    return () => {
      if (elapsedTimerRef.current !== null) {
        window.clearInterval(elapsedTimerRef.current);
        elapsedTimerRef.current = null;
      }
      if (generationAbortRef.current) {
        generationAbortRef.current.abort();
        generationAbortRef.current = null;
      }
    };
  }, []);

  // Fetch authoritative server-side readiness stats + blockers for exact active scope
  useEffect(() => {
    if (!currentUser?.token) return;
    let cancelled = false;
    setLoadingReadiness(true);
    setReadinessFetchFailed(false);
    const targetInstId =
      store.institutionProfile?.id ||
      currentUser.institutionId ||
      institutionalStore.getCurrentInstitutionId();

    const resolvedDeptId =
      scopeMode === 'department_wise'
        ? selectedDeptId !== 'all'
          ? selectedDeptId
          : store.departments[0]?.id
        : undefined;

    fetchOptimizationReadinessApi(currentUser, {
      universityId: targetInstId,
      scope: {
        mode: scopeMode,
        termIds: selectedTermIds,
        primaryTermId: selectedTermIds[0] || undefined,
        ...(resolvedDeptId ? { departmentId: resolvedDeptId } : {}),
        ...(scopeMode === 'custom_cohorts' ? { batchIds: selectedGroupIds } : {})
      }
    })
      .then(res => {
        if (cancelled) return;
        setServerReadiness(res);
        setBackendReadinessBlockers([]);
        setReadinessFetchFailed(false);
      })
      .catch(() => {
        if (cancelled) return;
        setServerReadiness(null);
        setReadinessFetchFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingReadiness(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    currentUser,
    store.institutionProfile?.id,
    scopeMode,
    selectedDeptId,
    selectedTermsKey,
    scopedGroupsKey,
    store.sections.length
  ]);

  const localReadinessBlockers = useMemo(() => {
    const blockers: OptimizationReadinessBlockerDTO[] = [];
    const seenKeys = new Set<string>();
    const courseById = new Map(store.courses.map(c => [c.id, c]));
    const instById = new Map(store.instructors.map(i => [i.id, i]));
    const roomById = new Map(store.rooms.map(r => [r.id, r]));
    const egById = new Map((store.electiveGroups || []).map(eg => [eg.id, eg]));
    const groupById = new Map(store.studentGroups.map(g => [g.id, g]));

    const hasAuthoritativeSections = scopedSections.some(
      s => !s.id.includes('__syn_') && !s.id.startsWith('sec-syn-')
    );

    const recordBlocker = (
      offeringKey: string,
      compType: string,
      codeKey: string,
      item: OptimizationReadinessBlockerDTO
    ) => {
      const dedupKey = `${offeringKey}::${compType}::${codeKey}`;
      if (seenKeys.has(dedupKey)) return;
      seenKeys.add(dedupKey);
      blockers.push(item);
    };

    scopedSections.forEach(s => {
      if (hasAuthoritativeSections && (s.id.includes('__syn_') || s.id.startsWith('sec-syn-'))) {
        return;
      }
      const crs = courseById.get(s.courseId);
      const code = crs?.code || s.courseId;
      const egId = extractElectiveGroupId(s);
      const matchedEg = egId ? egById.get(egId) : undefined;
      const grp = !egId ? groupById.get(s.studentGroupId) : undefined;
      const rawSec = String(s.sectionNumber || grp?.section || 'A')
        .replace(/-m\d+$/i, '')
        .replace(/-lab$/i, '')
        .trim() || 'A';
      const secLabel = egId
        ? s.electiveGroupName || matchedEg?.name || rawSec
        : grp?.code
        ? grp.code
        : rawSec;
      const offeringKey = `${s.termId || ''}::${s.courseId}::${s.studentGroupId || ''}::${rawSec}`;
      const isExt = isExtendedLectureSession({
        sessionType: s.sessionType,
        componentType: s.componentType,
        courseType: crs?.courseType
      });
      const isLab = !isExt && isLabSession({
        sessionType: s.sessionType,
        componentType: s.componentType,
        courseType: crs?.courseType,
        spanSlots: s.spanSlots,
        sectionNumber: rawSec
      });
      const compType = isExt ? 'extended_lecture' : isLab ? 'lab' : 'lecture';

      if (isLab) {
        const staffId = s.labEngineerId || s.instructorId;
        if (!staffId) {
          recordBlocker(offeringKey, compType, 'missing_lab_engineer', {
            courseId: s.courseId,
            courseCode: code,
            sectionCode: rawSec,
            sectionLabel: secLabel,
            componentType: compType,
            code: 'missing_lab_engineer',
            reason: 'Missing assigned Lab Engineer for laboratory session.'
          });
        } else {
          const st = instById.get(staffId);
          if (st && st.isActive === false) {
            recordBlocker(offeringKey, compType, 'inactive_staff', {
              courseId: s.courseId,
              courseCode: code,
              sectionCode: rawSec,
              sectionLabel: secLabel,
              componentType: compType,
              code: 'inactive_staff',
              reason: `Assigned Lab Engineer (${st.name}) is inactive.`
            });
          }
        }
        if (s.assignedLabId) {
          const lab = roomById.get(s.assignedLabId);
          if (lab && !lab.isAvailable) {
            recordBlocker(offeringKey, compType, 'laboratory_unavailable', {
              courseId: s.courseId,
              courseCode: code,
              sectionCode: rawSec,
              sectionLabel: secLabel,
              componentType: compType,
              code: 'laboratory_unavailable',
              reason: `Assigned laboratory ${lab.code} is unavailable.`
            });
          }
        }
      } else {
        if (!s.instructorId) {
          recordBlocker(offeringKey, compType, 'missing_instructor', {
            courseId: s.courseId,
            courseCode: code,
            sectionCode: rawSec,
            sectionLabel: secLabel,
            componentType: compType,
            code: 'missing_instructor',
            reason: isExt
              ? 'Missing assigned Faculty Instructor for Extended Lecture.'
              : 'Missing assigned Lecture Instructor.'
          });
        } else {
          const st = instById.get(s.instructorId);
          if (st && st.isActive === false) {
            recordBlocker(offeringKey, compType, 'inactive_staff', {
              courseId: s.courseId,
              courseCode: code,
              sectionCode: rawSec,
              sectionLabel: secLabel,
              componentType: compType,
              code: 'inactive_staff',
              reason: `Assigned instructor (${st.name}) is inactive.`
            });
          }
        }
      }
      if (s.assignmentStatus === 'invalid' && s.validationErrors?.length) {
        recordBlocker(offeringKey, compType, 'invalid', {
          courseId: s.courseId,
          courseCode: code,
          sectionCode: rawSec,
          sectionLabel: secLabel,
          componentType: compType,
          code: 'invalid',
          reason: s.validationErrors[0].message
        });
      }
    });
    return blockers;
  }, [scopedSections, store.courses, store.instructors, store.rooms, store.electiveGroups, store.studentGroups]);

  const useOfflineFallbackReadiness = !currentUser?.token || readinessFetchFailed;

  const effectiveBlockers = useMemo(() => {
    if (backendReadinessBlockers.length > 0) return backendReadinessBlockers;
    if (serverReadiness) return serverReadiness.blockers || [];
    if (useOfflineFallbackReadiness) return localReadinessBlockers;
    return [];
  }, [backendReadinessBlockers, serverReadiness, useOfflineFallbackReadiness, localReadinessBlockers]);

  const readinessCounts = useMemo(() => {
    if (serverReadiness) {
      const total = Number(serverReadiness.totalOfferings || 0);
      const readyCount = Number(serverReadiness.readyCount ?? total);
      const blockerCount = effectiveBlockers.length;
      return {
        totalOfferings: total,
        readyCount: blockerCount === 0 ? total : Math.min(readyCount, Math.max(0, total - 1)),
        blockerCount
      };
    }
    return null;
  }, [serverReadiness, effectiveBlockers.length]);

  // Extract distinct academic semester numbers (1st, 2nd, 3rd...) and batch cohorts (2K22, 2K23...) from scoped groups
  const distinctAcademicSemesters = useMemo(() => {
    const sems = new Set<string>();
    scopedGroups.forEach(g => {
      if (g.semester) sems.add(`Semester ${g.semester}`);
      else if (g.year) sems.add(`Year ${g.year}`);
    });
    return Array.from(semmsSort(sems));
  }, [scopedGroups]);

  const distinctBatches = useMemo(() => {
    const batches = new Set<string>();
    scopedGroups.forEach(g => {
      if (g.batchCode) batches.add(g.batchCode);
      else if (g.academicYear) batches.add(String(g.academicYear));
      else {
        const prefix = g.code.split('-')[0];
        if (prefix) batches.add(prefix);
      }
    });
    return Array.from(batches);
  }, [scopedGroups]);

  const selectedTermsList = useMemo(
    () => store.terms.filter(t => selectedTermIds.includes(t.id)),
    [store.terms, selectedTermIds]
  );

  const selectedSemestersLabel =
    selectedTermsList.length > 0
      ? selectedTermsList.map(t => t.name).join(' + ')
      : store.terms[0]?.name || 'Configured Academic Period';

  const toggleTermSelection = (termId: string) => {
    setSelectedTermIds(prev => {
      if (prev.includes(termId)) {
        if (prev.length <= 1) return prev; // Keep at least one semester selected for generation
        return prev.filter(id => id !== termId);
      }
      return [...prev, termId];
    });
  };

  const toggleGroupSelection = (id: string) => {
    if (selectedGroupIds.includes(id)) {
      if (selectedGroupIds.length > 1) {
        setSelectedGroupIds(selectedGroupIds.filter(g => g !== id));
      }
    } else {
      setSelectedGroupIds([...selectedGroupIds, id]);
    }
  };

  const handleSelectDepartmentQuick = (deptId: string) => {
    if (isDeptAdmin && authorizedDeptId && deptId !== authorizedDeptId) return;
    userPickedDeptRef.current = true;
    setSelectedDeptId(deptId);
    const groupsInDept = store.studentGroups
      .filter(g => doesGroupMatchDepartment(g, deptId, store.programs, store.departments))
      .map(g => g.id);
    if (groupsInDept.length > 0) {
      setSelectedGroupIds(groupsInDept);
    }
  };

  const buildAuthoritativeGenerationPayload = (
    universityId: string,
    timeStructure: typeof store.timeStructure,
    targetGroupIds: string[],
    versionTitle: string,
    algo: string
  ) => {
    const resolvedDeptId =
      scopeMode === 'department_wise'
        ? selectedDeptId !== 'all'
          ? selectedDeptId
          : store.departments[0]?.id
        : undefined;

    const uniquePollIds = Array.from(
      new Set(activeVotingPreview.traceability.map(item => item.pollId).filter(Boolean))
    );
    const includedPollIds = useVotingPreferences
      ? uniquePollIds.filter(pid => selectedVotingPollMap[pid] ?? true)
      : [];
    const excludedPollIds = useVotingPreferences
      ? uniquePollIds.filter(pid => !(selectedVotingPollMap[pid] ?? true))
      : uniquePollIds;

    return {
      universityId,
      versionName: versionTitle,
      algorithm: algo,
      forceRescheduleAll,
      useVotingPreferences,
      includedPollIds,
      excludedPollIds,
      scope: {
        mode: scopeMode,
        termIds: selectedTermIds,
        primaryTermId: selectedTermIds[0] || undefined,
        ...(resolvedDeptId ? { departmentId: resolvedDeptId } : {}),
        ...(scopeMode === 'custom_cohorts' ? { batchIds: targetGroupIds } : {})
      },
      hyperparameters: {
        populationSize,
        generations: gaGenerations,
        crossoverRate,
        mutationRate,
        elitismCount,
        saIterations,
        coolingRate
      },
      timeStructure: timeStructure as unknown as Record<string, unknown>
    };
  };

  const stopGenerationTimer = () => {
    if (elapsedTimerRef.current !== null) {
      window.clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  };

  const updateStageState = (
    stageId: GenerationStageItem['id'],
    status: GenerationStageItem['status'],
    detail?: string
  ) => {
    setGenerationStages(prev =>
      prev.map(s => (s.id === stageId ? { ...s, status, detail: detail ?? s.detail } : s))
    );
  };

  const handleStartGeneration = async () => {
    if (isGenerationInFlightRef.current) return;

    if (!currentUser?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in with an institutional administrator session to generate and persist timetables in Supabase.',
        variant: 'error'
      });
      return;
    }

    isGenerationInFlightRef.current = true;
    setIsGenerating(true);
    setSolverCompleted(false);
    setGenerationViewActive(true);
    setGenerationError(null);
    setGenerationBlockers([]);
    setGenerationResult(null);
    setBackendReadinessBlockers([]);
    setElapsedSeconds(0);

    const scopeDesc =
      scopeMode === 'whole_university'
        ? `${selectedSemestersLabel} · Whole-University`
        : scopeMode === 'department_wise'
        ? `${selectedSemestersLabel} · ${
            store.departments.find(d => d.id === selectedDeptId)?.name || 'Department'
          }`
        : `${selectedSemestersLabel} · Selected Sections`;
    setGenerationScopeTitle(scopeDesc);

    setGenerationStages(
      GENERATION_STAGE_LABELS.map((item, idx) => ({
        id: item.id,
        label: item.label,
        status: idx === 0 ? 'active' : 'pending'
      }))
    );

    stopGenerationTimer();
    elapsedTimerRef.current = window.setInterval(() => {
      setElapsedSeconds(prev => prev + 1);
    }, 1000);

    const controller = new AbortController();
    generationAbortRef.current = controller;

    try {
      // Stage 1: Preparing academic data (do not fabricate client-only sections when backed by Supabase)
      if (!currentUser?.token) {
        institutionalStore.autoGenerateMissingSections();
      }
      const freshStore = institutionalStore.get();
      const freshTiming = computeAcademicScheduleConfig(freshStore.timeStructure);

      const selectedTermSet = new Set(selectedTermIds);
      const matchesFreshTerm = (item: { termId?: string }) =>
        selectedTermSet.size === 0 || !item.termId || selectedTermSet.has(item.termId);

      const freshGroups =
        scopeMode === 'whole_university'
          ? freshStore.studentGroups.filter(matchesFreshTerm)
          : scopeMode === 'department_wise'
          ? freshStore.studentGroups.filter(
              g =>
                matchesFreshTerm(g) &&
                doesGroupMatchDepartment(g, selectedDeptId, freshStore.programs, freshStore.departments)
            )
          : freshStore.studentGroups.filter(
              g => matchesFreshTerm(g) && selectedGroupIds.includes(g.id)
            );

      const freshCourses =
        scopeMode === 'department_wise' && selectedDeptId && selectedDeptId !== 'all'
          ? freshStore.courses.filter(c =>
              doesCourseMatchDepartment(c, selectedDeptId, freshStore.departments)
            )
          : freshStore.courses;

      const freshGroupSet = new Set(freshGroups.map(g => g.id));
      const freshCourseById = new Map(freshStore.courses.map(c => [c.id, c]));
      const freshElectiveSet = new Set(
        (freshStore.electiveGroups || [])
          .filter(eg => {
            if (eg.isActive === false) return false;
            if (!matchesFreshTerm(eg)) return false;
            if (scopeMode === 'whole_university') return true;
            if (scopeMode === 'department_wise' && selectedDeptId && selectedDeptId !== 'all') {
              if (eg.departmentId === selectedDeptId) return true;
              const crs = freshCourseById.get(eg.courseId);
              return crs ? doesCourseMatchDepartment(crs, selectedDeptId, freshStore.departments) : false;
            }
            return (eg.enrolledHomeBatchIds || []).some(bid => freshGroupSet.has(bid));
          })
          .map(eg => eg.id)
      );
      const freshSections = freshStore.sections.filter(s => {
        if (!matchesFreshTerm(s)) return false;
        const egId = extractElectiveGroupId(s);
        if (egId) return freshElectiveSet.has(egId);
        return (
          freshGroupSet.has(s.studentGroupId) ||
          (s.sharedGroupIds || []).some(gid => freshGroupSet.has(gid))
        );
      });

      if (freshGroups.length === 0) {
        const activeDeptCode = freshStore.departments.find(d => d.id === selectedDeptId)?.code || 'selected department';
        const msg =
          freshStore.studentGroups.length > 0 && scopeMode === 'department_wise'
            ? `No batches/sections matched ${activeDeptCode}. Switch to Whole-University scope or assign batches to ${activeDeptCode} in Setup.`
            : 'Add at least one student batch/section in Setup before generating a timetable.';
        throw new Error(msg);
      }

      if (freshCourses.length === 0 || freshStore.instructors.length === 0 || freshStore.rooms.length === 0) {
        const missing: string[] = [];
        if (freshCourses.length === 0) missing.push('courses');
        if (freshStore.instructors.length === 0) missing.push('faculty/instructors');
        if (freshStore.rooms.length === 0) missing.push('classrooms/labs');
        throw new Error(
          `Cannot generate timetable because ${missing.join(', ')} are missing in this scope. Add them in Setup & Import first.`
        );
      }

      if (freshSections.length === 0) {
        throw new Error(
          'Courses exist, but no course-section links matched the selected batches/sections.'
        );
      }

      updateStageState(
        'prepare',
        'completed',
        `${freshGroups.length} sections · ${freshSections.length} sessions · ${freshTiming.operatingHoursLabel}`
      );
      updateStageState('constraints', 'active', 'Checking academic timing and assignments...');

      // Stage 2: Checking scheduling constraints
      const timingValidation = validateAcademicTimingConfig(freshStore.timeStructure);
      if (!timingValidation.valid) {
        setGenerationBlockers(timingValidation.errors);
        throw new Error('Academic timing configuration contains errors.');
      }

      if (effectiveBlockers.length > 0) {
        setGenerationBlockers(
          effectiveBlockers
            .slice(0, 8)
            .map(b => `${b.courseCode} (${b.sectionLabel || b.sectionCode}): ${b.reason}`)
        );
        throw new Error(
          `${effectiveBlockers.length} assignment blocker(s) must be resolved before generating.`
        );
      }

      updateStageState('constraints', 'completed', 'Timing and staff constraints verified');
      updateStageState(
        'generate',
        'active',
        `Solving ${freshSections.length} sessions across ${scopedDepartments.length} department(s)...`
      );

      // Stage 3-5 execute synchronously on the optimization backend
      const targetGroupIds = freshGroups.map(g => g.id);
      const defaultRunTitle =
        scenarioName.trim() ||
        (scopeMode === 'whole_university'
          ? `${selectedSemestersLabel} — Whole-University Schedule`
          : scopeMode === 'department_wise'
          ? `${selectedSemestersLabel} — ${
              freshStore.departments.find(d => d.id === selectedDeptId)?.code || 'Department'
            } Schedule`
          : `${selectedSemestersLabel} — Custom Cohort Schedule`);

      const targetInstId =
        freshStore.institutionProfile?.id ||
        currentUser.institutionId ||
        institutionalStore.getCurrentInstitutionId();

      const apiRes = await solveOptimizationApi(
        buildAuthoritativeGenerationPayload(
          targetInstId,
          freshStore.timeStructure,
          targetGroupIds,
          defaultRunTitle,
          backendStrategy
        ),
        currentUser,
        { signal: controller.signal, timeoutMs: 120000 }
      );

      const hasEntriesOrAssignments =
        (apiRes.entries && apiRes.entries.length > 0) ||
        (apiRes.assignments && Object.keys(apiRes.assignments).length > 0);
      if (!hasEntriesOrAssignments) {
        throw new Error('Optimization engine returned zero session assignments.');
      }

      updateStageState(
        'generate',
        'completed',
        `${apiRes.metrics.placedCount} sessions scheduled`
      );
      updateStageState(
        'optimize',
        'completed',
        `${apiRes.metrics.solverEngine} · ${apiRes.metrics.roomUtilization}% utilization`
      );

      updateStageState('save', 'active', 'Syncing draft and validation report from server...');

      const resolvedTermId =
        typeof apiRes.scope?.primaryTermId === 'string' && apiRes.scope.primaryTermId
          ? apiRes.scope.primaryTermId
          : selectedTermsList[0]?.id;

      const res = institutionalStore.applyBackendOptimizationResult({
        assignments: apiRes.assignments || {},
        entries: apiRes.entries,
        strategyName: `${defaultRunTitle} (${backendStrategy})`,
        algorithm: backendStrategy,
        versionId: apiRes.timetableVersionId,
        termId: resolvedTermId,
        fitness: {
          totalScore: apiRes.metrics.totalScore,
          studentSatisfaction: apiRes.metrics.studentSatisfaction,
          instructorSatisfaction: apiRes.metrics.instructorSatisfaction,
          roomUtilization: apiRes.metrics.roomUtilization,
          compactnessScore: apiRes.metrics.compactnessScore,
          fairnessScore: apiRes.metrics.fairnessScore
        },
        conflictCount: apiRes.metrics.conflictCount,
        selectedGroupIds: targetGroupIds
      });

      updateStageState(
        'validate',
        'completed',
        `${res.conflictCount} conflicts · ${res.unplacedCount} unassigned`
      );

      void fetchInstitutionWorkspace(currentUser, targetInstId, { skipCache: true })
        .then(freshWorkspace => {
          institutionalStore.hydrateFromWorkspacePayload(targetInstId, freshWorkspace, currentUser.id);
        })
        .catch(() => {});

      updateStageState('save', 'completed', 'Timetable saved as draft');

      const isFullyValid = res.conflictCount === 0 && res.unplacedCount === 0;
      const warningsList = [
        ...(apiRes.preValidation?.errors || []),
        ...(apiRes.preValidation?.warnings || [])
      ];
      const stageSummary =
        apiRes.algorithmExecution?.stages && apiRes.algorithmExecution.stages.length > 0
          ? apiRes.algorithmExecution.stages
              .map(st => `${st.stage}: ${st.score} (${st.hardViolations} clashes)`)
              .join(' → ')
          : undefined;
      const unplacedDiags = apiRes.unplacedDiagnostics || [];

      setSolverCompleted(true);
      setLastSolverStats({
        runId: apiRes.runId,
        timetableVersionId: apiRes.timetableVersionId || res.scenario.id,
        placedCount: res.placedCount,
        unplacedCount: res.unplacedCount,
        conflictCount: res.conflictCount,
        roomUtilization: res.roomUtilization,
        fitnessScore: apiRes.metrics.totalScore ?? res.scenario.metrics.satisfactionScore,
        studentSatisfaction: apiRes.metrics.studentSatisfaction ?? res.scenario.metrics.satisfactionScore,
        fairnessScore: apiRes.metrics.fairnessScore,
        executionTimeMs: apiRes.metrics.executionTimeMs,
        scenarioName: res.scenario.name,
        engineLabel: apiRes.metrics.solverEngine,
        scheduledSemestersLabel: selectedSemestersLabel,
        status: res.scenario.status,
        studentGapMinutesAvg: apiRes.metrics.studentGapMinutesAvg,
        compactnessScore:
          apiRes.metrics.compactnessScore ?? res.scenario.metrics.studentTransitScore,
        worstBatchSatisfaction: apiRes.metrics.worstBatchSatisfaction,
        warnings: warningsList,
        unplacedDiagnostics: unplacedDiags,
        algorithmSummary: stageSummary,
        votingTraceability: apiRes.votingTraceability || [],
        policyLabel:
          scopeMode === 'whole_university'
            ? 'Whole-University Integrated Policy'
            : scopeMode === 'department_wise'
            ? `Department-Wise Policy (${
                freshStore.departments.find(d => d.id === selectedDeptId)?.name || 'Department'
              })`
            : `Custom Scope (${freshGroups.length} Sections)`
      });

      setGenerationResult({
        version: 'Draft',
        scenarioName: res.scenario.name,
        runId: apiRes.runId,
        timetableVersionId: apiRes.timetableVersionId || res.scenario.id,
        clashCount: res.conflictCount,
        unplacedCount: res.unplacedCount,
        placedCount: res.placedCount,
        fitnessScore: apiRes.metrics.totalScore ?? res.scenario.metrics.satisfactionScore,
        studentSatisfaction: apiRes.metrics.studentSatisfaction ?? res.scenario.metrics.satisfactionScore,
        fairnessScore: apiRes.metrics.fairnessScore,
        worstBatchSatisfaction: apiRes.metrics.worstBatchSatisfaction,
        roomUtilization: res.roomUtilization,
        executionTimeMs: apiRes.metrics.executionTimeMs,
        validationStatus: isFullyValid ? 'passed' : 'issues',
        algorithmSummary: stageSummary,
        unplacedDiagnostics: unplacedDiags,
        votingTraceability: apiRes.votingTraceability || [],
        statusNote: isFullyValid
          ? 'Zero hard conflicts detected. Review draft in Timetables and publish when ready.'
          : `${res.conflictCount} hard conflicts and ${res.unplacedCount} unassigned sessions require review before publishing.`
      });

      showAppPopup({
        title:
          res.conflictCount === 0 && res.unplacedCount === 0
            ? 'Timetable Draft Generated'
            : 'Timetable Draft Saved (Review Required)',
        message: `Placed ${res.placedCount} sessions across ${selectedSemestersLabel} (${res.conflictCount} hard conflicts).`,
        variant: res.conflictCount === 0 && res.unplacedCount === 0 ? 'success' : 'info',
        actions: [
          {
            label: 'View Timetable',
            onClick: () => onNavigate('timetables'),
            variant: 'primary'
          }
        ]
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to run or persist timetable optimization in Supabase.';

      setGenerationStages(prev =>
        prev.map(s => (s.status === 'active' ? { ...s, status: 'failed', detail: message } : s))
      );
      setGenerationError(message);

      if (err instanceof AssignmentApiError && err.status === 422) {
        if (err.data?.readiness) {
          const readiness = err.data.readiness as OptimizationReadinessResponseDTO;
          setServerReadiness(readiness);
          if (Array.isArray(readiness.blockers)) {
            setBackendReadinessBlockers(readiness.blockers);
            setGenerationBlockers(
              readiness.blockers.map(
                b => `${b.courseCode || 'Course'} (${b.sectionLabel || b.sectionCode || 'A'}): ${b.reason || 'Incomplete assignment'}`
              )
            );
          }
        } else if (err.data?.onboarding) {
          const onb = err.data.onboarding as {
            missingRequirements?: string[];
          };
          if (Array.isArray(onb.missingRequirements) && onb.missingRequirements.length > 0) {
            setGenerationBlockers(onb.missingRequirements);
          }
        } else {
          const extraBlockers: string[] = [];
          const valRep = err.data?.validationReport as
            | { violations?: Array<{ message?: string; severity?: string }> }
            | undefined;
          if (valRep && Array.isArray(valRep.violations)) {
            valRep.violations
              .filter(v => !v.severity || v.severity === 'hard')
              .slice(0, 20)
              .forEach(v => {
                if (v.message) extraBlockers.push(v.message);
              });
          }
          const unpDiags = err.data?.unplacedDiagnostics as
            | Array<{ courseCode?: string; sectionCode?: string; summary?: string }>
            | undefined;
          if (Array.isArray(unpDiags)) {
            unpDiags.slice(0, 20).forEach(d => {
              extraBlockers.push(
                `${d.courseCode || 'Course'} (${d.sectionCode || 'A'}): ${
                  d.summary || 'Unable to place without hard conflicts'
                }`
              );
            });
          }
          if (extraBlockers.length > 0) {
            setGenerationBlockers(extraBlockers);
          }
        }
      }

      showAppPopup({
        title: 'Optimization Run Failed',
        message,
        variant: 'error'
      });
    } finally {
      stopGenerationTimer();
      generationAbortRef.current = null;
      isGenerationInFlightRef.current = false;
      setIsGenerating(false);
    }
  };

  const handleQuickExportGoogleSheets = async () => {
    try {
      setIsExportingSheets(true);
      const { scheduleData } = buildMatrixSchedule(store);
      const result = await exportTimetableToGoogleSheetsWorkbook({
        store,
        scheduleData,
        filterClass: () => true,
        scope: 'all',
        scopeLabel: 'All_University_Classes',
        studentOrUserName: currentUser?.name || 'Academic Schedule'
      });
      showAppPopup({
        title: 'Workbook Exported',
        message: `Downloaded "${result.fileName}" with ${result.classSheetCount} class/section sheets.`,
        variant: 'success'
      });
    } finally {
      setIsExportingSheets(false);
    }
  };

  const handleOpenScheduleHistory = (versionId?: string) => {
    try {
      sessionStorage.setItem('smartgrid_insight_tab', 'history');
      if (versionId) {
        sessionStorage.setItem('smartgrid_history_selected_version', versionId);
      }
      window.dispatchEvent(new CustomEvent('smartgrid:insight-tab', { detail: 'history' }));
      if (versionId) {
        window.dispatchEvent(new CustomEvent('smartgrid:history-open-version', { detail: versionId }));
      }
    } catch {}
    onNavigate('feedback');
  };

  const totalScheduled = store.sections.filter(s => s.assignedSlot).length;
  const softConstraints = store.constraints.filter(c => c.kind === 'soft');

  if (!generationViewActive && workspaceLoad.isLoading && store.courses.length === 0 && store.departments.length === 0) {
    return <DashboardSkeleton />;
  }

  if (generationViewActive) {
    return (
      <GenerationProgressScreen
        scopeTitle={generationScopeTitle || selectedSemestersLabel}
        stages={generationStages}
        isRunning={isGenerating}
        elapsedSeconds={elapsedSeconds}
        errorMessage={generationError}
        blockers={generationBlockers}
        resultSummary={generationResult}
        onViewTimetable={() => onNavigate('timetables')}
        onViewReport={() => onNavigate('validation-reports')}
        onViewHistory={() => handleOpenScheduleHistory(generationResult?.timetableVersionId)}
        onRetry={() => void handleStartGeneration()}
        onBackToScope={() => {
          if (!isGenerating) setGenerationViewActive(false);
        }}
      />
    );
  }

  const activeDeptObj = store.departments.find(d => d.id === selectedDeptId);
  const targetRunLabel =
    scopeMode === 'whole_university'
      ? `Generate Whole-University (${scopedGroups.length} Sections)`
      : scopeMode === 'department_wise'
      ? `Generate ${activeDeptObj?.code || 'Department'} (${scopedGroups.length} Sections)`
      : `Generate Selected (${scopedGroups.length} Sections)`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Generate Timetable"
        subtitle={`${scopedDepartments.length} departments · ${scopedGroups.length} sections`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isUniAdmin && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Clock className="w-3.5 h-3.5" />}
                onClick={() => onNavigate('academic-config')}
              >
                Academic Config
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Calendar className="w-3.5 h-3.5" />}
              onClick={() => onNavigate('timetables')}
            >
              Timetable ({totalScheduled}/{store.sections.length})
            </Button>
          </div>
        }
      />

      {/* STAGE 01: ACADEMIC SEMESTERS */}
      <Card
        title={
          <span className="inline-flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#f9f0e5] border border-[#062b42]/14 font-mono-tabular text-[11px] font-semibold text-[#ff4a22]">
              01
            </span>
            <span>Academic Semesters</span>
          </span>
        }
        subtitle={`${selectedTermIds.length} of ${store.terms.length} configured semesters included in optimization scope`}
        action={
          <Button
            variant="tertiary"
            size="xs"
            onClick={() => setSelectedTermIds(store.terms.map(t => t.id))}
          >
            Select All Configured
          </Button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 items-stretch">
          {store.terms.map(term => {
            const isSelected = selectedTermIds.includes(term.id);
            const isActiveStatus = term.status === 'active';
            return (
              <button
                key={term.id}
                type="button"
                onClick={() => toggleTermSelection(term.id)}
                className={`p-4 rounded-[18px] border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between ${
                  isSelected
                    ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] shadow-[0_14px_32px_-16px_rgba(6,43,66,0.42)]'
                    : 'bg-[#fcf7f1] text-[#062b42] border-[#062b42]/14 hover:bg-white hover:border-[#062b42]/30'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5 w-full">
                  <div className="space-y-1 min-w-0">
                    <div
                      className={`text-[11px] font-mono-tabular ${
                        isSelected ? 'text-[#c9fcff]' : 'text-[#062b42]/60'
                      }`}
                    >
                      {term.code}
                      {isActiveStatus ? ' · Active' : ''}
                    </div>
                    <h3
                      className={`font-serif-editorial text-lg leading-snug truncate ${
                        isSelected ? 'text-[#f9f0e5]' : 'text-[#062b42]'
                      }`}
                    >
                      {term.name}
                    </h3>
                  </div>

                  <div
                    className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 mt-0.5 transition-colors ${
                      isSelected
                        ? 'bg-[#ff4a22] border-[#ff4a22] text-[#f9f0e5]'
                        : 'bg-white border-[#062b42]/24'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 stroke-[2.75]" />}
                  </div>
                </div>

                <div
                  className={`pt-2.5 mt-3 border-t text-[11px] font-mono-tabular w-full ${
                    isSelected
                      ? 'border-white/14 text-[#f9f0e5]/78'
                      : 'border-[#062b42]/10 text-[#062b42]/62'
                  }`}
                >
                  {term.startDate} → {term.endDate}
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {/* STAGE 02: SCHEDULING SCOPE */}
      <Card
        title={
          <span className="inline-flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#f9f0e5] border border-[#062b42]/14 font-mono-tabular text-[11px] font-semibold text-[#ff4a22]">
              02
            </span>
            <span>Scheduling Scope</span>
          </span>
        }
        subtitle={
          isDeptAdmin
            ? `Department-scoped solver locked to ${activeDeptObj?.name || 'your department'}`
            : 'Choose whole-campus unified optimization, department isolation, or custom cohort subsets'
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                id: 'whole_university' as const,
                title: 'Whole-University',
                detail: 'All departments & shared rooms unified'
              },
              {
                id: 'department_wise' as const,
                title: 'Department-Wise',
                detail: 'Single academic unit cohorts & courses'
              },
              {
                id: 'custom_cohorts' as const,
                title: 'Custom Cohort Scope',
                detail: 'Cherry-pick specific batch sections'
              }
            ]
              .filter(opt => !isDeptAdmin || opt.id === 'department_wise')
              .map(opt => {
                const active = scopeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      if (!isDeptAdmin) setScopeMode(opt.id);
                    }}
                    className={`p-4 rounded-[18px] border text-left transition-all duration-200 cursor-pointer flex items-start justify-between gap-3 ${
                      active
                        ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] shadow-[0_12px_28px_-14px_rgba(6,43,66,0.42)]'
                        : 'bg-[#fcf7f1] text-[#062b42] border-[#062b42]/14 hover:bg-white hover:border-[#062b42]/28'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <span className="font-serif-editorial text-base font-normal block">
                        {opt.title}
                      </span>
                      <span
                        className={`text-[11.5px] block ${
                          active ? 'text-[#c9fcff]/85' : 'text-[#062b42]/65'
                        }`}
                      >
                        {opt.detail}
                      </span>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                        active
                          ? 'bg-[#ff4a22] text-[#f9f0e5]'
                          : 'border border-[#062b42]/22 bg-white'
                      }`}
                    >
                      {active && <Check className="w-3 h-3 stroke-[2.75]" />}
                    </span>
                  </button>
                );
              })}
          </div>

          <div className="pt-3.5 border-t border-[#062b42]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {scopeMode === 'whole_university' && (
              <>
                <div className="flex items-center gap-2 text-xs text-[#062b42]/75 min-w-0">
                  <Building2 className="w-4 h-4 text-[#ff4a22] shrink-0" />
                  <span className="truncate">
                    <strong className="text-[#062b42]">{store.departments.length} Departments:</strong>{' '}
                    {store.departments.map(d => d.code).join(', ')}
                  </span>
                </div>
                <Badge tone="navy" className="font-mono-tabular shrink-0">
                  {store.studentGroups.length} Sections
                  {scopedElectiveGroups.length > 0 ? ` + ${scopedElectiveGroups.length} Electives` : ''} ·{' '}
                  {scopedSections.length} Sessions
                </Badge>
              </>
            )}

            {scopeMode === 'department_wise' && (
              <>
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-[#062b42] shrink-0">
                    {isDeptAdmin ? 'Authorized Department:' : 'Department:'}
                  </span>
                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    {store.departments
                      .filter(dept => !isDeptAdmin || !authorizedDeptId || dept.id === authorizedDeptId)
                      .map(dept => {
                        const isDeptSelected = selectedDeptId === dept.id;
                        const count = store.studentGroups.filter(g =>
                          doesGroupMatchDepartment(g, dept, store.programs, store.departments)
                        ).length;
                        return (
                          <button
                            key={dept.id}
                            type="button"
                            onClick={() => handleSelectDepartmentQuick(dept.id)}
                            className={`h-8 px-3 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                              isDeptSelected
                                ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                : 'bg-white text-[#062b42]/75 border-[#062b42]/16 hover:border-[#062b42]/38 hover:text-[#062b42]'
                            }`}
                          >
                            {dept.code} ({count})
                          </button>
                        );
                      })}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <Badge tone="cyan" className="font-mono-tabular">
                    {scopedGroups.length} Sections
                    {scopedElectiveGroups.length > 0 ? ` + ${scopedElectiveGroups.length} Electives` : ''} ·{' '}
                    {scopedSections.length} Sessions
                  </Badge>
                  {!isDeptAdmin && scopedGroups.length === 0 && store.studentGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setScopeMode('whole_university')}
                      className="text-xs font-semibold text-[#ff4a22] hover:underline cursor-pointer"
                    >
                      Switch to All ({store.studentGroups.length})
                    </button>
                  )}
                </div>
              </>
            )}

            {scopeMode === 'custom_cohorts' && (
              <div className="w-full space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#062b42]">
                    Sections ({selectedGroupIds.length} of {store.studentGroups.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedGroupIds(store.studentGroups.map(g => g.id))}
                    className="text-xs font-semibold text-[#ff4a22] hover:underline cursor-pointer"
                  >
                    Select All
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                  {store.studentGroups.map(group => {
                    const selected = selectedGroupIds.includes(group.id);
                    return (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => toggleGroupSelection(group.id)}
                        className={`h-7 px-3 rounded-full text-xs font-mono-tabular border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                          selected
                            ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] font-semibold'
                            : 'bg-[#fcf7f1] text-[#062b42]/72 border-[#062b42]/14 hover:text-[#062b42]'
                        }`}
                      >
                        <span>{group.code}</span>
                        {selected && <Check className="w-3 h-3 text-[#c9fcff]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* STAGE 03: RESOURCE INVENTORY METRICS & HIERARCHY */}
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricCard
            label="Departments"
            value={scopedDepartments.length}
            sublabel={scopedDepartments.map(d => d.code).join(', ') || 'All units'}
            accentTone="navy"
          />
          <MetricCard
            label="Active Batches"
            value={distinctBatches.length}
            sublabel={
              distinctAcademicSemesters.length > 0
                ? distinctAcademicSemesters.join(', ')
                : distinctBatches.join(', ') || 'Configured cohorts'
            }
            accentTone="violet"
          />
          <MetricCard
            label="Sections & Electives"
            value={scopedGroups.length + scopedElectiveGroups.length}
            sublabel={`${scopedCourses.length} Courses · ${scopedSections.length} Sessions${
              scopedElectiveGroups.length > 0 ? ` (${scopedElectiveGroups.length} Elective)` : ''
            }`}
            accentTone="orange"
          />
          <MetricCard
            label="Faculty & Rooms"
            value={`${scopedInstructors.length} · ${store.rooms.length}`}
            sublabel={`${store.rooms.filter(r => r.type === 'lecture').length} Lecture · ${
              store.rooms.filter(r => r.type === 'lab').length
            } Labs`}
            accentTone="cyan"
          />
        </div>

        <Card padding="sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#062b42]/75">
              <Layers className="w-4 h-4 text-[#ff4a22]" />
              <span className="font-semibold text-[#062b42]">Scoped Department Breakdown</span>
              <span>· {scopedDepartments.length} unit(s) included in this solver run</span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="tertiary"
                size="xs"
                onClick={() => onNavigate('setup')}
              >
                Edit Entities
              </Button>
              <Button
                variant="secondary"
                size="xs"
                rightIcon={
                  showHierarchyDrawer ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )
                }
                onClick={() => setShowHierarchyDrawer(prev => !prev)}
              >
                {showHierarchyDrawer ? 'Hide Breakdown' : 'Inspect Breakdown'}
              </Button>
            </div>
          </div>

          <AnimatePresence initial={false}>
            {showHierarchyDrawer && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="mt-4 overflow-x-auto rounded-2xl border border-[#062b42]/12">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/70">
                        <th className="py-2.5 px-4">Department</th>
                        <th className="py-2.5 px-4">Programs</th>
                        <th className="py-2.5 px-4">Courses</th>
                        <th className="py-2.5 px-4">Faculty</th>
                        <th className="py-2.5 px-4">Batches &amp; Sections</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8 bg-white text-xs">
                      {scopedDepartments.map(dept => {
                        const deptPrograms = store.programs.filter(p => p.departmentId === dept.id);
                        const deptGroups = scopedGroups.filter(g =>
                          doesGroupMatchDepartment(g, dept, store.programs, store.departments)
                        );
                        const deptCourses = store.courses.filter(c =>
                          doesCourseMatchDepartment(c, dept.id, store.departments)
                        );
                        const deptFaculty = store.instructors.filter(i => i.departmentId === dept.id);

                        return (
                          <tr key={dept.id} className="hover:bg-[#fcf7f1] transition-colors">
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className="font-mono-tabular font-bold text-[#062b42] mr-2">
                                {dept.code}
                              </span>
                              <span className="font-medium text-[#062b42]/75">{dept.name}</span>
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                              {deptPrograms.length}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                              {deptCourses.length}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                              {deptFaculty.length}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-[11px] text-[#062b42]/72">
                              {deptGroups.map(g => g.code).join(' · ') || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </Card>
      </div>

      {/* STAGE 04: CONSTRAINTS & EXECUTION PIPELINE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card
          className="lg:col-span-7"
          title={
            <span className="inline-flex items-center gap-2.5">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#f9f0e5] border border-[#062b42]/14 font-mono-tabular text-[11px] font-semibold text-[#ff4a22]">
                03
              </span>
              <span>Constraints &amp; Preferences</span>
            </span>
          }
          subtitle="Hard university invariants enforced strictly alongside tunable soft quality preferences"
          action={
            <Button
              variant="secondary"
              size="xs"
              leftIcon={<Sliders className="w-3.5 h-3.5" />}
              rightIcon={
                showAdvancedDrawer ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )
              }
              onClick={() => setShowAdvancedDrawer(prev => !prev)}
            >
              {showAdvancedDrawer ? 'Hide Advanced' : 'Advanced Weights'}
            </Button>
          }
        >
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
                <span className="font-semibold text-[#062b42]">Zero Entity Overlaps</span>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 flex items-center gap-2.5">
                <FlaskConical className="w-4 h-4 text-[#5300ff] shrink-0" />
                <span className="font-semibold text-[#062b42]">
                  Continuous {computedTiming.labDurationHoursLabel} Labs
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 flex items-center gap-2.5">
                <Coffee className="w-4 h-4 text-[#ff4a22] shrink-0" />
                <span className="font-semibold text-[#062b42]">
                  Midday Break ({computedTiming.middayBreak.timeRangeLabel})
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-[#062b42] shrink-0" />
                <span className="font-semibold text-[#062b42]">
                  {computedTiming.periodLengthMinutes}m Lecture Blocks
                </span>
              </div>
            </div>

            {/* Approved Student Voting Preferences (Soft Constraints Only) */}
            <div className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1]/75 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-[#062b42] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useVotingPreferences}
                    onChange={e => setUseVotingPreferences(e.target.checked)}
                    className="rounded border-[#062b42]/30 accent-[#ff4a22]"
                  />
                  <Vote className="w-4 h-4 text-[#ff4a22] shrink-0" />
                  <span>Include Approved Student Voting Preferences</span>
                </label>
                <Badge tone={useVotingPreferences ? 'cyan' : 'neutral'} className="font-mono-tabular">
                  {activeVotingPreview.loading
                    ? 'Loading polls...'
                    : useVotingPreferences
                    ? `${
                        activeVotingPreview.traceability.filter(
                          t => selectedVotingPollMap[t.pollId] ?? true
                        ).length
                      }/${activeVotingPreview.traceability.length} Active`
                    : 'Ignored'}
                </Badge>
              </div>

              <p className="text-[11px] text-[#062b42]/68 leading-snug">
                Closed structured polls approved for optimization act as soft constraints across all sections of their batch while preserving clashes, labs, room capacities, and Friday break rules.
              </p>

              {activeVotingPreview.error && (
                <div className="text-[11px] text-[#b45309] bg-[#fef3c7] border border-[#d97706]/25 rounded-xl px-3 py-2">
                  {activeVotingPreview.error}
                </div>
              )}

              {useVotingPreferences && !activeVotingPreview.loading && (
                <>
                  {activeVotingPreview.traceability.length === 0 ? (
                    <div className="text-[11px] text-[#062b42]/60 bg-white border border-[#062b42]/10 rounded-xl px-3 py-2.5">
                      No closed &amp; optimizer-approved structured student polls found for this scope yet.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                      {activeVotingPreview.traceability.map(item => {
                        const isChecked = selectedVotingPollMap[item.pollId] ?? true;
                        const categoryLabel =
                          CANONICAL_POLL_CATEGORIES.find(c => c.key === item.pollCategory)?.label ||
                          item.pollCategory;
                        const lowTurnout = Boolean(item.isLowParticipation || item.lowParticipationFlag);
                        return (
                          <label
                            key={`${item.pollId}-${item.batchId || item.batchCode || 'batch'}`}
                            className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs cursor-pointer transition-colors ${
                              isChecked
                                ? 'bg-white border-[#062b42]/15'
                                : 'bg-white/50 border-[#062b42]/10 opacity-65'
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={e =>
                                  setSelectedVotingPollMap(prev => ({
                                    ...prev,
                                    [item.pollId]: e.target.checked
                                  }))
                                }
                                className="mt-0.5 rounded border-[#062b42]/30 accent-[#ff4a22]"
                              />
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-semibold text-[#062b42] truncate">
                                  {item.batchCode || item.batchName || 'Batch'}
                                  {item.sectionsIncluded && item.sectionsIncluded.length > 0
                                    ? ` (${item.sectionsIncluded.join(', ')})`
                                    : ''}
                                  {' · '}
                                  {categoryLabel}
                                </div>
                                <div className="text-[11px] text-[#062b42]/75 truncate">
                                  {item.pollTitle} → <strong className="text-[#062b42]">{item.winningOption}</strong>
                                </div>
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono-tabular text-[10.5px] space-y-0.5">
                              <div className={lowTurnout ? 'text-[#b45309] font-semibold' : 'text-[#15803d] font-semibold'}>
                                {Math.round(Number(item.participationPercentage ?? 0))}% turnout
                              </div>
                              <div className="text-[#062b42]/55">
                                wt {Number(item.effectiveWeight ?? item.normalizedWeight ?? 0).toFixed(2)}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {activeVotingPreview.advisorySuggestions.length > 0 && (
                    <div className="text-[11px] text-[#062b42]/70 bg-white border border-[#062b42]/10 rounded-xl px-3 py-2">
                      <strong>{activeVotingPreview.advisorySuggestions.length}</strong> General Feedback poll(s) in this scope are advisory-only and automatically excluded from optimizer weights.
                    </div>
                  )}
                </>
              )}
            </div>

            <AnimatePresence initial={false}>
              {showAdvancedDrawer && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="pt-4 border-t border-[#062b42]/12 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                          Scenario Label (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder={`${selectedSemestersLabel} Run`}
                          value={scenarioName}
                          onChange={e => setScenarioName(e.target.value)}
                          className="input-field h-9 text-xs"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                          Existing Slot Locks
                        </label>
                        <button
                          type="button"
                          onClick={() => setForceRescheduleAll(!forceRescheduleAll)}
                          className="w-full h-9 px-3 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/18 flex items-center justify-between text-xs font-medium text-[#062b42] cursor-pointer hover:bg-white transition-colors"
                        >
                          <span className="truncate">
                            {forceRescheduleAll
                              ? 'Re-optimize all sections'
                              : 'Preserve manually locked slots'}
                          </span>
                          <Lock className="w-3.5 h-3.5 text-[#062b42]/60 shrink-0" />
                        </button>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[#062b42]/10 space-y-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/60">
                        Hybrid Solver Hyperparameters (GA &amp; SA)
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                        <div>
                          <label className="block text-[11px] text-[#062b42]/70 mb-1">GA Population</label>
                          <input
                            type="number"
                            min={2}
                            max={40}
                            value={populationSize}
                            onChange={e =>
                              setPopulationSize(Math.max(2, Math.min(40, Number(e.target.value) || 12)))
                            }
                            className="input-field h-8 text-xs font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#062b42]/70 mb-1">GA Generations</label>
                          <input
                            type="number"
                            min={1}
                            max={40}
                            value={gaGenerations}
                            onChange={e =>
                              setGaGenerations(Math.max(1, Math.min(40, Number(e.target.value) || 12)))
                            }
                            className="input-field h-8 text-xs font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#062b42]/70 mb-1">GA Elitism</label>
                          <input
                            type="number"
                            min={1}
                            max={10}
                            value={elitismCount}
                            onChange={e =>
                              setElitismCount(Math.max(1, Math.min(10, Number(e.target.value) || 2)))
                            }
                            className="input-field h-8 text-xs font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#062b42]/70 mb-1">Crossover Rate</label>
                          <input
                            type="number"
                            min={0}
                            max={1}
                            step={0.05}
                            value={crossoverRate}
                            onChange={e =>
                              setCrossoverRate(Math.max(0, Math.min(1, Number(e.target.value) || 0.7)))
                            }
                            className="input-field h-8 text-xs font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#062b42]/70 mb-1">Mutation Rate</label>
                          <input
                            type="number"
                            min={0}
                            max={1}
                            step={0.05}
                            value={mutationRate}
                            onChange={e =>
                              setMutationRate(Math.max(0, Math.min(1, Number(e.target.value) || 0.22)))
                            }
                            className="input-field h-8 text-xs font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#062b42]/70 mb-1">SA Iterations</label>
                          <input
                            type="number"
                            min={5}
                            max={300}
                            step={5}
                            value={saIterations}
                            onChange={e =>
                              setSaIterations(Math.max(5, Math.min(300, Number(e.target.value) || 70)))
                            }
                            className="input-field h-8 text-xs font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#062b42]/70 mb-1">SA Cooling Rate</label>
                          <input
                            type="number"
                            min={0.8}
                            max={0.995}
                            step={0.01}
                            value={coolingRate}
                            onChange={e =>
                              setCoolingRate(Math.max(0.8, Math.min(0.995, Number(e.target.value) || 0.94)))
                            }
                            className="input-field h-8 text-xs font-mono-tabular"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="divide-y divide-[#062b42]/10 border-t border-[#062b42]/10">
                      {softConstraints.map(rule => (
                        <div key={rule.id} className="py-3 space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-medium text-[#062b42] flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                onChange={async e => {
                                  const nextEnabled = e.target.checked;
                                  institutionalStore.toggleConstraint(rule.id, nextEnabled);
                                  if (currentUser?.token) {
                                    try {
                                      await updateConstraintBackend(currentUser, rule.id, {
                                        enabled: nextEnabled,
                                        isEnabled: nextEnabled
                                      });
                                    } catch (err) {
                                      institutionalStore.toggleConstraint(rule.id, !nextEnabled);
                                      showAppPopup({
                                        title: 'Constraint Save Failed',
                                        message:
                                          err instanceof Error
                                            ? err.message
                                            : 'Could not save constraint state to Supabase.',
                                        variant: 'error'
                                      });
                                    }
                                  }
                                }}
                                className="rounded border-[#062b42]/30 accent-[#ff4a22]"
                              />
                              <span>{rule.name}</span>
                            </label>
                            <span className="font-mono-tabular font-semibold text-[#062b42]">
                              {rule.weight}%
                            </span>
                          </div>
                          {rule.enabled && (
                            <input
                              type="range"
                              min={10}
                              max={100}
                              step={5}
                              value={rule.weight}
                              onChange={async e => {
                                const nextWeight = parseInt(e.target.value, 10);
                                institutionalStore.updateConstraintWeight(rule.id, nextWeight);
                                if (currentUser?.token) {
                                  try {
                                    await updateConstraintBackend(currentUser, rule.id, {
                                      weight: nextWeight
                                    });
                                  } catch (err) {
                                    showAppPopup({
                                      title: 'Constraint Save Failed',
                                      message:
                                        err instanceof Error
                                          ? err.message
                                          : 'Could not save constraint weight to Supabase.',
                                      variant: 'error'
                                    });
                                  }
                                }
                              }}
                              className="w-full accent-[#ff4a22] cursor-pointer"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </Card>

        {/* Right 5 Cols: Execution Command & Readiness */}
        <Card className="lg:col-span-5" padding="none" elevated>
          {/* Dark Navy Editorial Execution Readout Header */}
          <div className="bg-[#062b42] text-[#f9f0e5] px-5 sm:px-6 pt-5 pb-5 rounded-t-[22px] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.09em] text-[#c9fcff]">
                <FlowerMark className="w-3 h-3" color="#ff4a22" />
                <span>Execution Readiness</span>
              </div>
              <span className="font-mono-tabular text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-[#c9fcff]">
                DSatur · GA · SA
              </span>
            </div>

            <div className="font-serif-editorial text-[22px] font-light tracking-[-0.02em]">
              Run Solver Pipeline
            </div>

            <div className="divide-y divide-white/12 border-t border-white/12 text-xs">
              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-[#f9f0e5]/65">Semesters</span>
                <span className="font-semibold text-[#f9f0e5] text-right truncate max-w-[210px]">
                  {selectedSemestersLabel}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-[#f9f0e5]/65">Scope</span>
                <span className="font-semibold text-[#c9fcff]">
                  {scopeMode === 'whole_university'
                    ? `Whole University (${store.departments.length} Depts)`
                    : scopeMode === 'department_wise'
                    ? `Dept: ${activeDeptObj?.code || 'Selected'}`
                    : `Custom (${scopedGroups.length} Sections)`}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-[#f9f0e5]/65">Workload</span>
                <span className="font-mono-tabular font-semibold text-[#f9f0e5]">
                  {scopedGroups.length} Sections · {scopedSections.length} Sessions
                </span>
              </div>
              <div className="pt-2 flex items-center justify-between gap-2">
                <span className="text-[#f9f0e5]/65">Hours</span>
                <span className="font-mono-tabular text-[#f9f0e5]/90">
                  {computedTiming.operatingHoursLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 space-y-4">
            {/* Staff & Lab Readiness Check */}
            {effectiveBlockers.length > 0 ? (
              <div className="rounded-[18px] bg-[#fef3c7]/75 border border-[#d97706]/35 p-4 space-y-2.5 text-xs text-[#92400e]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold inline-flex items-center gap-1.5 text-[#92400e]">
                    <AlertTriangle className="w-4 h-4 text-[#d97706] shrink-0" />
                    <span>Staff &amp; Lab Assignment Readiness</span>
                  </span>
                  {readinessCounts && (
                    <Badge tone="warning" className="font-mono-tabular">
                      {readinessCounts.readyCount}/{readinessCounts.totalOfferings} Ready
                    </Badge>
                  )}
                </div>
                <p className="text-[12px] leading-snug">
                  <strong>{effectiveBlockers.length}</strong> offering blocker(s) must be resolved before generating:
                </p>
                <ul className="space-y-1 max-h-28 overflow-y-auto text-[11px] font-mono-tabular text-[#062b42]">
                  {effectiveBlockers.slice(0, 6).map((b, i) => (
                    <li key={`${b.offeringKey || b.courseCode}-${b.componentType || i}-${i}`} className="truncate">
                      • {b.courseCode} ({b.sectionLabel || b.sectionCode}):{' '}
                      <span className="font-sans text-[#92400e]">{b.reason}</span>
                    </li>
                  ))}
                  {effectiveBlockers.length > 6 && (
                    <li className="font-sans text-[#92400e]">
                      + {effectiveBlockers.length - 6} more offering blocker(s)
                    </li>
                  )}
                </ul>
                <Button
                  variant="secondary"
                  size="xs"
                  fullWidth
                  leftIcon={<UserCheck className="w-3.5 h-3.5" />}
                  onClick={() => onNavigate('assignments')}
                >
                  Resolve Course Assignments
                </Button>
              </div>
            ) : (
              <StatusCard
                status="success"
                title="Staff & Lab Assignments Ready"
                description={
                  loadingReadiness
                    ? 'Verifying offering assignments...'
                    : readinessCounts
                    ? `${readinessCounts.readyCount}/${readinessCounts.totalOfferings} offerings ready for solver`
                    : 'All scoped offerings have valid instructors & labs'
                }
                action={
                  <Button variant="tertiary" size="xs" onClick={() => onNavigate('assignments')}>
                    Review
                  </Button>
                }
              />
            )}

            <Button
              variant="primary"
              size="lg"
              fullWidth
              loading={isGenerating}
              loadingText="Generating timetable..."
              disabled={isGenerating || loadingReadiness || effectiveBlockers.length > 0}
              leftIcon={<Play className="w-4 h-4 fill-current" />}
              onClick={() => void handleStartGeneration()}
            >
              {targetRunLabel}
            </Button>

            {/* Post-Run Conflict & Solver Telemetry */}
            <AnimatePresence>
              {solverCompleted && lastSolverStats && (
                <motion.div
                  initial={{ opacity: 0, y: 10, scale: 0.985 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.985 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className={`p-4 rounded-[18px] space-y-3.5 border ${
                    lastSolverStats.conflictCount > 0 || lastSolverStats.unplacedCount > 0
                      ? 'bg-[#fef3c7]/65 border-[#d97706]/35'
                      : 'bg-[#f9f0e5] border-[#062b42]/14'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                        lastSolverStats.conflictCount > 0 || lastSolverStats.unplacedCount > 0
                          ? 'bg-[#d97706] text-white'
                          : 'bg-[#062b42] text-[#c9fcff]'
                      }`}
                    >
                      {lastSolverStats.conflictCount > 0 || lastSolverStats.unplacedCount > 0 ? (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#062b42]">
                        {lastSolverStats.conflictCount > 0 || lastSolverStats.unplacedCount > 0
                          ? 'Draft Saved (Needs Review)'
                          : 'Draft Saved (Ready to Publish)'}
                      </div>
                      <div className="text-[11px] text-[#062b42]/68 truncate">
                        {lastSolverStats.scheduledSemestersLabel} ·{' '}
                        {lastSolverStats.engineLabel || 'SmartGrid Solver'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 divide-x divide-[#062b42]/12 border border-[#062b42]/12 rounded-xl bg-white text-center">
                    <div className="py-2 px-1">
                      <div className="text-[10px] uppercase font-semibold text-[#062b42]/58">
                        Placed
                      </div>
                      <div className="font-serif-editorial text-lg font-normal text-[#062b42] font-mono-tabular">
                        {lastSolverStats.placedCount}
                        {lastSolverStats.unplacedCount > 0
                          ? ` (${lastSolverStats.unplacedCount} unplaced)`
                          : ''}
                      </div>
                    </div>
                    <div className="py-2 px-1">
                      <div className="text-[10px] uppercase font-semibold text-[#062b42]/58">
                        Clashes
                      </div>
                      <div
                        className={`font-serif-editorial text-lg font-normal font-mono-tabular ${
                          lastSolverStats.conflictCount > 0 ? 'text-[#dc2626]' : 'text-[#16a34a]'
                        }`}
                      >
                        {lastSolverStats.conflictCount}
                      </div>
                    </div>
                    <div className="py-2 px-1">
                      <div className="text-[10px] uppercase font-semibold text-[#062b42]/58">
                        Utilization
                      </div>
                      <div className="font-serif-editorial text-lg font-normal text-[#062b42] font-mono-tabular">
                        {lastSolverStats.roomUtilization}%
                      </div>
                    </div>
                  </div>

                  {(lastSolverStats.fitnessScore !== undefined ||
                    lastSolverStats.studentSatisfaction !== undefined ||
                    lastSolverStats.fairnessScore !== undefined ||
                    lastSolverStats.executionTimeMs !== undefined) && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-[#062b42]/12 border border-[#062b42]/12 rounded-xl bg-white text-center text-[11px] font-mono-tabular">
                      <div className="py-1.5 px-1">
                        <span className="text-[#062b42]/58 block text-[9.5px] uppercase font-sans font-semibold">
                          Fitness
                        </span>
                        <strong className="text-[#062b42]">
                          {lastSolverStats.fitnessScore !== undefined
                            ? `${Number(lastSolverStats.fitnessScore).toFixed(1)}%`
                            : '—'}
                        </strong>
                      </div>
                      <div className="py-1.5 px-1">
                        <span className="text-[#062b42]/58 block text-[9.5px] uppercase font-sans font-semibold">
                          Satisfaction
                        </span>
                        <strong className="text-[#062b42]">
                          {lastSolverStats.studentSatisfaction !== undefined
                            ? `${Number(lastSolverStats.studentSatisfaction).toFixed(1)}%`
                            : '—'}
                        </strong>
                      </div>
                      <div className="py-1.5 px-1">
                        <span className="text-[#062b42]/58 block text-[9.5px] uppercase font-sans font-semibold">
                          Fairness
                        </span>
                        <strong className="text-[#062b42]">
                          {lastSolverStats.fairnessScore !== undefined
                            ? `${Number(lastSolverStats.fairnessScore).toFixed(1)}%`
                            : '—'}
                        </strong>
                      </div>
                      <div className="py-1.5 px-1">
                        <span className="text-[#062b42]/58 block text-[9.5px] uppercase font-sans font-semibold">
                          Runtime
                        </span>
                        <strong className="text-[#062b42]">
                          {lastSolverStats.executionTimeMs !== undefined
                            ? lastSolverStats.executionTimeMs >= 1000
                              ? `${(lastSolverStats.executionTimeMs / 1000).toFixed(2)}s`
                              : `${Math.round(lastSolverStats.executionTimeMs)}ms`
                            : '—'}
                        </strong>
                      </div>
                    </div>
                  )}

                  {(lastSolverStats.compactnessScore !== undefined ||
                    lastSolverStats.studentGapMinutesAvg !== undefined ||
                    lastSolverStats.worstBatchSatisfaction !== undefined) && (
                    <div className="grid grid-cols-3 divide-x divide-[#062b42]/12 border border-[#062b42]/12 rounded-xl bg-white text-center text-[11px] font-mono-tabular">
                      <div className="py-1.5 px-1">
                        <span className="text-[#062b42]/58 block text-[9.5px] uppercase font-sans font-semibold">
                          Compactness
                        </span>
                        <strong className="text-[#062b42]">
                          {lastSolverStats.compactnessScore !== undefined
                            ? `${Number(lastSolverStats.compactnessScore).toFixed(1)}%`
                            : '—'}
                        </strong>
                      </div>
                      <div className="py-1.5 px-1">
                        <span className="text-[#062b42]/58 block text-[9.5px] uppercase font-sans font-semibold">
                          Avg Gap
                        </span>
                        <strong className="text-[#062b42]">
                          {lastSolverStats.studentGapMinutesAvg !== undefined
                            ? `${Number(lastSolverStats.studentGapMinutesAvg).toFixed(1)}m`
                            : '—'}
                        </strong>
                      </div>
                      <div className="py-1.5 px-1">
                        <span className="text-[#062b42]/58 block text-[9.5px] uppercase font-sans font-semibold">
                          Worst Batch
                        </span>
                        <strong className="text-[#062b42]">
                          {lastSolverStats.worstBatchSatisfaction !== undefined
                            ? `${Number(lastSolverStats.worstBatchSatisfaction).toFixed(1)}%`
                            : '—'}
                        </strong>
                      </div>
                    </div>
                  )}

                  {lastSolverStats.algorithmSummary && (
                    <div className="text-[11px] font-mono-tabular text-[#062b42]/80 bg-white rounded-xl px-3 py-2 border border-[#062b42]/12">
                      {lastSolverStats.algorithmSummary}
                    </div>
                  )}

                  {lastSolverStats.unplacedDiagnostics &&
                    lastSolverStats.unplacedDiagnostics.length > 0 && (
                      <div className="text-[11px] text-[#991b1b] bg-[#fee2e2] rounded-xl p-2.5 border border-[#dc2626]/25 space-y-1">
                        <div className="font-semibold">Unplaced Session Diagnostics:</div>
                        {lastSolverStats.unplacedDiagnostics.slice(0, 4).map((d, idx) => (
                          <div key={idx}>
                            • {d.courseCode || 'Course'} ({d.batchCode || d.sectionCode || 'Batch'}):{' '}
                            {d.message || d.reasonCode}
                          </div>
                        ))}
                      </div>
                    )}

                  {lastSolverStats.warnings && lastSolverStats.warnings.length > 0 && (
                    <div className="text-[11px] text-[#062b42]/75 bg-white rounded-xl p-2.5 border border-[#062b42]/12 space-y-1">
                      {lastSolverStats.warnings.slice(0, 3).map((w, wIdx) => (
                        <div key={wIdx}>• {w}</div>
                      ))}
                    </div>
                  )}

                  {lastSolverStats.votingTraceability &&
                    lastSolverStats.votingTraceability.length > 0 && (
                      <div className="text-[11px] bg-white rounded-xl p-2.5 border border-[#062b42]/12 space-y-1.5">
                        <div className="flex items-center justify-between font-semibold text-[#062b42]">
                          <span>Voting Poll Fulfillment</span>
                          <span className="font-mono-tabular text-[10px] text-[#062b42]/65">
                            {
                              lastSolverStats.votingTraceability.filter(
                                t => t.fulfillmentStatus === 'satisfied'
                              ).length
                            }
                            /{lastSolverStats.votingTraceability.length} Satisfied
                          </span>
                        </div>
                        <div className="space-y-1 max-h-40 overflow-y-auto">
                          {lastSolverStats.votingTraceability.map(item => {
                            const status = item.fulfillmentStatus || 'not_satisfied';
                            const tone =
                              status === 'satisfied'
                                ? 'text-[#15803d]'
                                : status === 'partially_satisfied'
                                ? 'text-[#b45309]'
                                : 'text-[#b91c1c]';
                            const label =
                              status === 'satisfied'
                                ? 'Satisfied'
                                : status === 'partially_satisfied'
                                ? 'Partial'
                                : 'Not Satisfied';
                            return (
                              <div
                                key={`${item.pollId}-${item.batchId || item.batchCode || 'batch'}`}
                                className="rounded-lg bg-[#fcf7f1]/80 px-2 py-1.5 border border-[#062b42]/10 space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-[#062b42] truncate">
                                    {item.batchCode || item.batchName || 'Batch'} · {item.winningOption}
                                  </span>
                                  <span className={`font-mono-tabular font-semibold shrink-0 ${tone}`}>
                                    {label}
                                    {item.fulfillmentScore !== undefined
                                      ? ` ${Math.round(Number(item.fulfillmentScore))}%`
                                      : ''}
                                  </span>
                                </div>
                                {(item.hardConstraintBlocked || item.fulfillmentReason) && (
                                  <div className="text-[10px] text-[#062b42]/70 leading-tight">
                                    {item.hardConstraintBlocked ? 'Hard constraint blocked · ' : ''}
                                    {item.fulfillmentReason}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  <div className="space-y-2 pt-1">
                    <Button
                      variant="secondary"
                      fillStyle="filled"
                      size="sm"
                      fullWidth
                      rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                      onClick={() => onNavigate('timetables')}
                    >
                      View Draft Timetable
                    </Button>

                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        variant="secondary"
                        size="xs"
                        fullWidth
                        leftIcon={<FileCheck2 className="w-3.5 h-3.5" />}
                        onClick={() => onNavigate('validation-reports')}
                      >
                        View Report
                      </Button>
                      <Button
                        variant="secondary"
                        size="xs"
                        fullWidth
                        leftIcon={<History className="w-3.5 h-3.5" />}
                        onClick={() => handleOpenScheduleHistory(lastSolverStats.timetableVersionId)}
                      >
                        History
                      </Button>
                    </div>

                    <Button
                      variant="tertiary"
                      size="xs"
                      fullWidth
                      loading={isExportingSheets}
                      loadingText="Exporting (.xlsx)..."
                      leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" />}
                      onClick={handleQuickExportGoogleSheets}
                    >
                      Export (.xlsx)
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </Card>
      </div>
    </div>
  );
};

function activeTimingSummary(computedTiming: ReturnType<typeof computeAcademicScheduleConfig>) {
  return `${computedTiming.operatingHoursLabel} · ${computedTiming.periodLengthMinutes}m lectures · ${computedTiming.labDurationHoursLabel} labs`;
}

function semmsSort(sems: Set<string>): string[] {
  return Array.from(sems).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
