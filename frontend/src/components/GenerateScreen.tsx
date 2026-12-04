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
  TimetableManagementPolicy,
  validateAcademicTimingConfig
} from '../types/institutional';
import {
  getAuthorizedDepartmentId,
  isDepartmentAdminRole,
  isUniversityAdminRole
} from '../utils/userTimetableScope';
import { exportTimetableToGoogleSheetsWorkbook } from '../utils/googleSheetsExport';
import {
  AuthenticatedVotingUser,
  AssignmentApiError,
  fetchAssignmentWorkspaceApi,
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
  History
} from 'lucide-react';
import {
  DashboardSkeleton,
  InlineButtonLoader,
  GenerationProgressScreen,
  GENERATION_STAGE_LABELS,
  type GenerationStageItem,
  type GenerationResultSummary
} from './loading';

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
    Array<{ courseCode?: string; sectionCode?: string; reason?: string }>
  >([]);
  const [assignmentSummary, setAssignmentSummary] = useState<{
    totalOfferings: number;
    generationReadyCount: number;
    missingInstructorCount: number;
    missingLabEngineerCount: number;
    invalidCount: number;
  } | null>(null);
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
  } | null>(null);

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

  const scopedSections = useMemo(() => {
    const groupSet = new Set(scopedGroups.map(g => g.id));
    const selectedTermSet = new Set(selectedTermIds);
    return store.sections.filter(
      s =>
        (selectedTermSet.size === 0 || !s.termId || selectedTermSet.has(s.termId)) &&
        (groupSet.has(s.studentGroupId) || (s.sharedGroupIds || []).some(gid => groupSet.has(gid)))
    );
  }, [store.sections, scopedGroups, selectedTermIds]);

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

  // Fetch live server-side readiness stats for current scope
  useEffect(() => {
    if (!currentUser?.token) return;
    let cancelled = false;
    setLoadingReadiness(true);
    const targetInstId =
      store.institutionProfile?.id ||
      currentUser.institutionId ||
      institutionalStore.getCurrentInstitutionId();
    fetchAssignmentWorkspaceApi(currentUser, {
      universityId: targetInstId,
      termId: selectedTermIds.length === 1 ? selectedTermIds[0] : undefined,
      departmentId: scopeMode === 'department_wise' && selectedDeptId !== 'all' ? selectedDeptId : undefined
    })
      .then(res => {
        if (cancelled) return;
        setAssignmentSummary({
          totalOfferings: res.summary.totalOfferings,
          generationReadyCount: res.summary.generationReadyCount,
          missingInstructorCount: res.summary.missingInstructorCount,
          missingLabEngineerCount: res.summary.missingLabEngineerCount,
          invalidCount: res.summary.invalidCount
        });
      })
      .catch(() => {
        // Non-fatal; local client blockers still protect generation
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
    selectedTermIds,
    store.sections.length
  ]);

  const localReadinessBlockers = useMemo(() => {
    const blockers: Array<{ courseCode: string; sectionCode: string; reason: string }> = [];
    const courseById = new Map(store.courses.map(c => [c.id, c]));
    const instById = new Map(store.instructors.map(i => [i.id, i]));
    const roomById = new Map(store.rooms.map(r => [r.id, r]));

    scopedSections.forEach(s => {
      const crs = courseById.get(s.courseId);
      const code = crs?.code || s.courseId;
      const secCode = s.sectionNumber || 'A';
      const isLab =
        s.sessionType === 'Lab' ||
        s.componentType === 'lab' ||
        Boolean(s.spanSlots && s.spanSlots > 1);

      if (isLab) {
        const staffId = s.labEngineerId || s.instructorId;
        if (!staffId) {
          blockers.push({
            courseCode: code,
            sectionCode: secCode,
            reason: 'Missing assigned Lab Engineer for laboratory session'
          });
        } else {
          const st = instById.get(staffId);
          if (st && st.isActive === false) {
            blockers.push({
              courseCode: code,
              sectionCode: secCode,
              reason: `Assigned Lab Engineer (${st.name}) is inactive`
            });
          }
        }
        if (s.assignedLabId) {
          const lab = roomById.get(s.assignedLabId);
          if (lab && !lab.isAvailable) {
            blockers.push({
              courseCode: code,
              sectionCode: secCode,
              reason: `Assigned laboratory ${lab.code} is unavailable`
            });
          }
        }
      } else {
        if (!s.instructorId) {
          blockers.push({
            courseCode: code,
            sectionCode: secCode,
            reason: 'Missing assigned Lecture Instructor'
          });
        } else {
          const st = instById.get(s.instructorId);
          if (st && st.isActive === false) {
            blockers.push({
              courseCode: code,
              sectionCode: secCode,
              reason: `Assigned instructor (${st.name}) is inactive`
            });
          }
        }
      }
      if (s.assignmentStatus === 'invalid' && s.validationErrors?.length) {
        blockers.push({
          courseCode: code,
          sectionCode: secCode,
          reason: s.validationErrors[0].message
        });
      }
    });
    return blockers;
  }, [scopedSections, store.courses, store.instructors, store.rooms]);

  const effectiveBlockers =
    backendReadinessBlockers.length > 0 ? backendReadinessBlockers : localReadinessBlockers;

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

    return {
      universityId,
      versionName: versionTitle,
      algorithm: algo,
      forceRescheduleAll,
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
      // Stage 1: Preparing academic data
      institutionalStore.autoGenerateMissingSections();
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
      const freshSections = freshStore.sections.filter(
        s =>
          matchesFreshTerm(s) &&
          (freshGroupSet.has(s.studentGroupId) ||
            (s.sharedGroupIds || []).some(gid => freshGroupSet.has(gid)))
      );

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

      if (localReadinessBlockers.length > 0) {
        setGenerationBlockers(
          localReadinessBlockers
            .slice(0, 8)
            .map(b => `${b.courseCode} (${b.sectionCode}): ${b.reason}`)
        );
        throw new Error(
          `${localReadinessBlockers.length} assignment blocker(s) must be resolved before generating.`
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

      const freshWorkspace = await fetchInstitutionWorkspace(currentUser, targetInstId);
      institutionalStore.hydrateFromWorkspacePayload(targetInstId, freshWorkspace, currentUser.id);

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
          const readiness = err.data.readiness as {
            blockers?: Array<{ courseCode?: string; sectionCode?: string; reason?: string }>;
          };
          if (Array.isArray(readiness.blockers)) {
            setBackendReadinessBlockers(readiness.blockers);
            setGenerationBlockers(
              readiness.blockers.map(
                b => `${b.courseCode || 'Course'} (${b.sectionCode || 'A'}): ${b.reason || 'Incomplete assignment'}`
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

  return (
    <div className="space-y-6">
      {/* PAGE HEADER */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E4E2DA]">
        <div>
          <h1 className="font-serif-editorial text-3xl sm:text-4xl text-[#171717] tracking-tight">
            Generate Timetable
          </h1>
          <p className="text-xs sm:text-sm text-[#77766F] mt-1">
            {scopedDepartments.length} departments · {scopedGroups.length} sections · {activeTimingSummary(computedTiming)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isUniAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('academic-config')}
              className="btn-secondary text-xs h-9 px-3.5"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Calendar &amp; Policy</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('timetables')}
            className="btn-secondary text-xs h-9 px-3.5"
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>View Timetable ({totalScheduled}/{store.sections.length})</span>
          </button>
        </div>
      </header>

      {/* 1. ACADEMIC SEMESTERS */}
      <section className="sf-card-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E4E2DA]">
          <div className="flex items-baseline gap-3">
            <h2 className="font-serif-editorial text-xl text-[#171717]">
              Academic Semesters
            </h2>
            <span className="text-xs font-mono-tabular text-[#77766F]">
              {selectedTermIds.length} of {store.terms.length} selected
            </span>
          </div>

          <button
            type="button"
            onClick={() => setSelectedTermIds(store.terms.map(t => t.id))}
            className="text-xs font-semibold text-[#171717] hover:underline cursor-pointer shrink-0"
          >
            Select All Configured
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
          {store.terms.map(term => {
            const isSelected = selectedTermIds.includes(term.id);
            const isActiveStatus = term.status === 'active';
            return (
              <div
                key={term.id}
                onClick={() => toggleTermSelection(term.id)}
                className={`p-4 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between ${
                  isSelected
                    ? 'bg-[#171717] text-white border-[#171717]'
                    : 'bg-white text-[#171717] border-[#E4E2DA] hover:bg-[#F7F6EF]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div
                      className={`text-[11px] font-mono-tabular ${
                        isSelected ? 'text-[#B8EEEE]' : 'text-[#77766F]'
                      }`}
                    >
                      {term.code}
                      {isActiveStatus ? ' · Active' : ''}
                    </div>
                    <h3
                      className={`font-serif-editorial text-base leading-snug truncate ${
                        isSelected ? 'text-white' : 'text-[#171717]'
                      }`}
                    >
                      {term.name}
                    </h3>
                  </div>

                  <div
                    className={`w-4.5 h-4.5 rounded flex items-center justify-center border shrink-0 mt-0.5 ${
                      isSelected
                        ? 'bg-[#B7F77C] border-[#B7F77C] text-[#171717]'
                        : 'bg-white border-[#D5D3CB]'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
                  </div>
                </div>

                <div
                  className={`pt-2.5 mt-2.5 border-t text-[11px] font-mono-tabular ${
                    isSelected
                      ? 'border-white/15 text-white/75'
                      : 'border-[#E4E2DA] text-[#77766F]'
                  }`}
                >
                  {term.startDate} → {term.endDate}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. SCHEDULING SCOPE */}
      <section className="sf-card-white p-5 sm:p-6 space-y-4">
        <div className="pb-3 border-b border-[#E4E2DA]">
          <h2 className="font-serif-editorial text-xl text-[#171717]">
            Scheduling Scope
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[
            {
              id: 'whole_university' as const,
              title: 'Whole-University'
            },
            {
              id: 'department_wise' as const,
              title: 'Department-Wise'
            },
            {
              id: 'custom_cohorts' as const,
              title: 'Custom Cohort Scope'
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
                  className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between ${
                    active
                      ? 'bg-[#171717] text-white border-[#171717]'
                      : 'bg-white text-[#171717] border-[#E4E2DA] hover:bg-[#F7F6EF]'
                  }`}
                >
                  <span className="font-serif-editorial text-base font-medium block">
                    {opt.title}
                  </span>
                  {active && <Check className="w-4 h-4 text-[#B7F77C] shrink-0" />}
                </button>
              );
            })}
        </div>

        {/* Context Selector Bar */}
        <div className="pt-3 border-t border-[#E4E2DA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {scopeMode === 'whole_university' && (
            <>
              <div className="flex items-center gap-2 text-xs text-[#57564F] min-w-0">
                <Building2 className="w-4 h-4 text-[#171717] shrink-0" />
                <span className="truncate">
                  <strong className="text-[#171717]">{store.departments.length} Departments:</strong>{' '}
                  {store.departments.map(d => d.code).join(', ')}
                </span>
              </div>
              <span className="text-xs font-mono-tabular font-semibold text-[#171717] shrink-0">
                {store.studentGroups.length} Sections · {store.sections.length} Sessions
              </span>
            </>
          )}

          {scopeMode === 'department_wise' && (
            <>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-xs font-semibold text-[#171717] shrink-0">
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
                          className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                            isDeptSelected
                              ? 'bg-[#171717] text-white border-[#171717]'
                              : 'bg-white text-[#57564F] border-[#E4E2DA] hover:text-[#171717]'
                          }`}
                        >
                          {dept.code} ({count})
                        </button>
                      );
                    })}
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-mono-tabular font-semibold text-[#171717]">
                  {scopedGroups.length} Sections · {scopedSections.length} Sessions
                </span>
                {!isDeptAdmin && scopedGroups.length === 0 && store.studentGroups.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setScopeMode('whole_university')}
                    className="text-xs font-semibold text-[#171717] underline cursor-pointer"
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
                <span className="text-xs font-semibold text-[#171717]">
                  Sections ({selectedGroupIds.length} of {store.studentGroups.length})
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedGroupIds(store.studentGroups.map(g => g.id))}
                  className="text-xs font-semibold text-[#171717] underline cursor-pointer"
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
                      className={`h-7 px-2.5 rounded-lg text-xs font-mono-tabular border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                        selected
                          ? 'bg-[#171717] text-white border-[#171717] font-semibold'
                          : 'bg-white text-[#77766F] border-[#E4E2DA] hover:text-[#171717]'
                      }`}
                    >
                      <span>{group.code}</span>
                      {selected && <Check className="w-3 h-3 text-[#B7F77C]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 3. RESOURCE SUMMARY STRIP */}
      <section className="sf-card-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E4E2DA]">
          <h2 className="font-serif-editorial text-xl text-[#171717]">
            Resource Scope
          </h2>

          <button
            type="button"
            onClick={() => setShowHierarchyDrawer(prev => !prev)}
            className="btn-secondary text-xs h-8 px-3 shrink-0"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{showHierarchyDrawer ? 'Hide Breakdown' : 'Inspect Breakdown'}</span>
            {showHierarchyDrawer ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Flat Hairline-Divided Metric Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl bg-[#F7F6EF]/40">
          <div className="p-4">
            <div className="text-[11px] font-medium text-[#77766F]">Departments</div>
            <div className="font-serif-editorial text-2xl text-[#171717] mt-0.5 font-mono-tabular">
              {scopedDepartments.length}
            </div>
            <div className="text-[11px] text-[#77766F] truncate mt-0.5">
              {scopedDepartments.map(d => d.code).join(', ') || 'All'}
            </div>
          </div>

          <div className="p-4">
            <div className="text-[11px] font-medium text-[#77766F]">Batches</div>
            <div className="font-serif-editorial text-2xl text-[#171717] mt-0.5 font-mono-tabular">
              {distinctBatches.length}
            </div>
            <div className="text-[11px] text-[#77766F] truncate mt-0.5">
              {distinctAcademicSemesters.length > 0
                ? distinctAcademicSemesters.join(', ')
                : distinctBatches.join(', ')}
            </div>
          </div>

          <div className="p-4">
            <div className="text-[11px] font-medium text-[#77766F]">Sections &amp; Courses</div>
            <div className="font-serif-editorial text-2xl text-[#171717] mt-0.5 font-mono-tabular">
              {scopedGroups.length}
            </div>
            <div className="text-[11px] text-[#77766F] truncate mt-0.5">
              {scopedCourses.length} Courses · {scopedSections.length} Sessions
            </div>
          </div>

          <div className="p-4">
            <div className="text-[11px] font-medium text-[#77766F]">Faculty &amp; Rooms</div>
            <div className="font-serif-editorial text-2xl text-[#171717] mt-0.5 font-mono-tabular">
              {scopedInstructors.length} · {store.rooms.length}
            </div>
            <div className="text-[11px] text-[#77766F] truncate mt-0.5">
              {store.rooms.filter(r => r.type === 'lecture').length} Lecture · {store.rooms.filter(r => r.type === 'lab').length} Labs
            </div>
          </div>
        </div>

        {/* Progressive Disclosure: Full Department -> Semester -> Batch -> Section Tree */}
        <AnimatePresence initial={false}>
          {showHierarchyDrawer && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="overflow-hidden"
            >
              <div className="pt-2 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#171717]">
                    Department Hierarchy
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('setup')}
                    className="text-xs font-semibold text-[#171717] underline cursor-pointer"
                  >
                    Edit Entities →
                  </button>
                </div>

                <div className="overflow-x-auto rounded-xl border border-[#E4E2DA]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                        <th className="py-2.5 px-4">Department</th>
                        <th className="py-2.5 px-4">Programs</th>
                        <th className="py-2.5 px-4">Courses</th>
                        <th className="py-2.5 px-4">Faculty</th>
                        <th className="py-2.5 px-4">Batches &amp; Sections</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E2DA] bg-white text-xs">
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
                          <tr key={dept.id} className="hover:bg-[#F7F6EF]/60 transition-colors">
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className="font-mono-tabular font-bold text-[#171717] mr-2">
                                {dept.code}
                              </span>
                              <span className="font-medium text-[#57564F]">{dept.name}</span>
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                              {deptPrograms.length}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                              {deptCourses.length}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-[#57564F]">
                              {deptFaculty.length}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-[11px] text-[#57564F]">
                              {deptGroups.map(g => g.code).join(' · ') || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* 4. CONSTRAINTS & EXECUTION */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Cols: Rules & Preferences */}
        <section className="lg:col-span-7 sf-card-white p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E4E2DA]">
            <h2 className="font-serif-editorial text-xl text-[#171717]">
              Constraints &amp; Preferences
            </h2>

            <button
              type="button"
              onClick={() => setShowAdvancedDrawer(prev => !prev)}
              className="btn-secondary text-xs h-8 px-3 shrink-0"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>{showAdvancedDrawer ? 'Hide Advanced' : 'Advanced Weights'}</span>
              {showAdvancedDrawer ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Core Invariants — Clean Hairline Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border border-[#E4E2DA] rounded-xl overflow-hidden text-xs">
            <div className="p-3.5 flex items-center gap-2.5 sm:border-r sm:border-b border-[#E4E2DA]">
              <CheckCircle2 className="w-4 h-4 text-[#1B5E20] shrink-0" />
              <span className="font-medium text-[#171717]">Zero Entity Overlaps</span>
            </div>

            <div className="p-3.5 flex items-center gap-2.5 sm:border-b border-[#E4E2DA]">
              <FlaskConical className="w-4 h-4 text-[#171717] shrink-0" />
              <span className="font-medium text-[#171717]">
                Continuous {computedTiming.labDurationHoursLabel} Labs
              </span>
            </div>

            <div className="p-3.5 flex items-center gap-2.5 sm:border-r border-[#E4E2DA]">
              <Coffee className="w-4 h-4 text-[#171717] shrink-0" />
              <span className="font-medium text-[#171717]">
                Midday Break ({computedTiming.middayBreak.timeRangeLabel})
              </span>
            </div>

            <div className="p-3.5 flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-[#171717] shrink-0" />
              <span className="font-medium text-[#171717]">
                {computedTiming.periodLengthMinutes}m Lecture Blocks
              </span>
            </div>
          </div>

          {/* Progressive Disclosure: Advanced Solver Engine & Soft Constraint Weights */}
          <AnimatePresence initial={false}>
            {showAdvancedDrawer && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="pt-4 border-t border-[#E4E2DA] space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1.5">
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
                  <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                    Existing Slot Locks
                  </label>
                  <button
                    type="button"
                    onClick={() => setForceRescheduleAll(!forceRescheduleAll)}
                    className="w-full h-9 px-3 rounded-xl bg-white border border-[#E4E2DA] flex items-center justify-between text-xs font-medium text-[#171717] cursor-pointer hover:bg-[#F7F6EF]"
                  >
                    <span className="truncate">
                      {forceRescheduleAll
                        ? 'Re-optimize all sections'
                        : 'Preserve manually locked slots'}
                    </span>
                    <Lock className="w-3.5 h-3.5 text-[#77766F] shrink-0" />
                  </button>
                </div>
              </div>

              {/* Hybrid Solver Hyperparameters (GA + SA) */}
              <div className="pt-3 border-t border-[#E4E2DA] space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                  Hybrid Solver Hyperparameters (GA &amp; SA)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] text-[#57564F] mb-1">GA Population</label>
                    <input
                      type="number"
                      min={2}
                      max={40}
                      value={populationSize}
                      onChange={e => setPopulationSize(Math.max(2, Math.min(40, Number(e.target.value) || 12)))}
                      className="input-field h-8 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#57564F] mb-1">GA Generations</label>
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={gaGenerations}
                      onChange={e => setGaGenerations(Math.max(1, Math.min(40, Number(e.target.value) || 12)))}
                      className="input-field h-8 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#57564F] mb-1">GA Elitism</label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={elitismCount}
                      onChange={e => setElitismCount(Math.max(1, Math.min(10, Number(e.target.value) || 2)))}
                      className="input-field h-8 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#57564F] mb-1">Crossover Rate</label>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={crossoverRate}
                      onChange={e => setCrossoverRate(Math.max(0, Math.min(1, Number(e.target.value) || 0.7)))}
                      className="input-field h-8 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#57564F] mb-1">Mutation Rate</label>
                    <input
                      type="number"
                      min={0}
                      max={1}
                      step={0.05}
                      value={mutationRate}
                      onChange={e => setMutationRate(Math.max(0, Math.min(1, Number(e.target.value) || 0.22)))}
                      className="input-field h-8 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#57564F] mb-1">SA Iterations</label>
                    <input
                      type="number"
                      min={5}
                      max={300}
                      step={5}
                      value={saIterations}
                      onChange={e => setSaIterations(Math.max(5, Math.min(300, Number(e.target.value) || 70)))}
                      className="input-field h-8 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#57564F] mb-1">SA Cooling Rate</label>
                    <input
                      type="number"
                      min={0.80}
                      max={0.995}
                      step={0.01}
                      value={coolingRate}
                      onChange={e => setCoolingRate(Math.max(0.80, Math.min(0.995, Number(e.target.value) || 0.94)))}
                      className="input-field h-8 text-xs font-mono-tabular"
                    />
                  </div>
                </div>
              </div>



              {/* Soft Constraint Sliders */}
              <div className="divide-y divide-[#E4E2DA] border-t border-[#E4E2DA]">
                {softConstraints.map(rule => (
                  <div key={rule.id} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label className="font-medium text-[#171717] flex items-center gap-2 cursor-pointer">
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
                          className="rounded border-[#D5D3CB] text-[#171717]"
                        />
                        <span>{rule.name}</span>
                      </label>
                      <span className="font-mono-tabular font-semibold text-[#171717]">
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
                        className="w-full accent-[#171717] cursor-pointer"
                      />
                    )}
                  </div>
                ))}
              </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Right 5 Cols: Execution & Conflict Analysis */}
        <section className="lg:col-span-5 sf-card-white p-5 sm:p-6 space-y-5">
          <div className="pb-3 border-b border-[#E4E2DA]">
            <h2 className="font-serif-editorial text-xl text-[#171717]">
              Run Solver
            </h2>
          </div>

          {/* Pre-Run Summary — Hairline Key-Value List */}
          <div className="divide-y divide-[#E4E2DA] border-y border-[#E4E2DA] text-xs">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[#77766F]">Semesters</span>
              <span className="font-semibold text-[#171717] text-right truncate max-w-[220px]">
                {selectedSemestersLabel}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[#77766F]">Scope</span>
              <span className="font-semibold text-[#171717]">
                {scopeMode === 'whole_university'
                  ? `Whole University (${store.departments.length} Depts)`
                  : scopeMode === 'department_wise'
                  ? `Dept: ${
                      store.departments.find(d => d.id === selectedDeptId)?.code || 'Selected'
                    }`
                  : `Custom (${scopedGroups.length} Sections)`}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[#77766F]">Workload</span>
              <span className="font-mono-tabular font-semibold text-[#171717]">
                {scopedGroups.length} Sections · {scopedSections.length} Sessions
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[#77766F]">Hours</span>
              <span className="font-mono-tabular text-[#171717]">
                {computedTiming.operatingHoursLabel}
              </span>
            </div>
          </div>

          {/* Pre-Generation Staff & Laboratory Readiness Check */}
          <div
            className={`p-3.5 rounded-xl border text-xs space-y-2 ${
              effectiveBlockers.length > 0
                ? 'bg-[#FFF6D6] border-[#E8D36B]'
                : 'bg-[#F7F6EF] border-[#E4E2DA]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#171717] inline-flex items-center gap-1.5">
                {effectiveBlockers.length > 0 ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#1B5E20] shrink-0" />
                )}
                <span>Staff &amp; Lab Assignment Readiness</span>
              </span>
              {loadingReadiness ? (
                <span className="font-mono-tabular text-[11px] text-[#77766F]">
                  Checking...
                </span>
              ) : assignmentSummary ? (
                <span className="font-mono-tabular text-[11px] font-semibold text-[#57564F]">
                  {assignmentSummary.generationReadyCount}/{assignmentSummary.totalOfferings} Ready
                </span>
              ) : null}
            </div>

            {effectiveBlockers.length > 0 ? (
              <>
                <p className="text-[11.5px] text-[#57564F] leading-snug">
                  <strong className="text-[#171717]">{effectiveBlockers.length}</strong> session blocker(s) must be resolved before generating:
                </p>
                <ul className="space-y-1 max-h-28 overflow-y-auto text-[11px] text-[#171717] font-mono-tabular">
                  {effectiveBlockers.slice(0, 6).map((b, i) => (
                    <li key={i} className="truncate">
                      • {b.courseCode} ({b.sectionCode}): <span className="font-sans text-[#57564F]">{b.reason}</span>
                    </li>
                  ))}
                  {effectiveBlockers.length > 6 && (
                    <li className="text-[#57564F] font-sans">
                      + {effectiveBlockers.length - 6} more offering blocker(s)
                    </li>
                  )}
                </ul>
                <button
                  type="button"
                  onClick={() => onNavigate('assignments')}
                  className="w-full py-2 px-3 rounded-lg bg-[#171717] hover:bg-black text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Course Assignments</span>
                </button>
              </>
            ) : (
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#57564F]">
                <span>All assignments ready</span>
                <button
                  type="button"
                  onClick={() => onNavigate('assignments')}
                  className="text-[#171717] font-semibold hover:underline shrink-0 cursor-pointer"
                >
                  Review
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleStartGeneration()}
            disabled={isGenerating || effectiveBlockers.length > 0}
            className="btn-primary w-full h-11 text-sm font-semibold justify-center cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <InlineButtonLoader loading={isGenerating} loadingText="Generating timetable...">
              <Play className="w-4 h-4 fill-current" />
              <span>
                {scopeMode === 'whole_university'
                  ? `Generate Whole-University (${scopedGroups.length} Sections)`
                  : scopeMode === 'department_wise'
                  ? `Generate ${
                      store.departments.find(d => d.id === selectedDeptId)?.code || 'Department'
                    } (${scopedGroups.length} Sections)`
                  : `Generate Selected (${scopedGroups.length} Sections)`}
              </span>
            </InlineButtonLoader>
          </button>

          {/* Conflict Analysis & Results */}
          <AnimatePresence>
            {solverCompleted && lastSolverStats && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.985 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                className={`p-4 rounded-xl space-y-3.5 border ${
                  lastSolverStats.conflictCount > 0 || lastSolverStats.unplacedCount > 0
                    ? 'bg-[#FFF6D6] border-[#E8D36B]'
                    : 'sf-pastel-lime border-transparent'
                }`}
              >
              <div className="flex items-center gap-2.5">
                <div className="w-6 h-6 rounded-full bg-[#171717] text-white flex items-center justify-center shrink-0">
                  {lastSolverStats.conflictCount > 0 || lastSolverStats.unplacedCount > 0 ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#E8D36B]" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#171717]">
                    {lastSolverStats.conflictCount > 0 || lastSolverStats.unplacedCount > 0
                      ? 'Draft Saved (Needs Review)'
                      : 'Draft Saved (Ready to Publish)'}
                  </div>
                  <div className="text-[11px] text-[#171717]/75 truncate">
                    {lastSolverStats.scheduledSemestersLabel} · {lastSolverStats.engineLabel || 'SmartGrid Solver'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 divide-x divide-black/10 border border-black/10 rounded-lg bg-white/60 text-center">
                <div className="py-2 px-1">
                  <div className="text-[10px] uppercase font-semibold text-[#57564F]">
                    Placed
                  </div>
                  <div className="font-serif-editorial text-lg font-bold text-[#171717] font-mono-tabular">
                    {lastSolverStats.placedCount}
                    {lastSolverStats.unplacedCount > 0 ? ` (${lastSolverStats.unplacedCount} unplaced)` : ''}
                  </div>
                </div>
                <div className="py-2 px-1">
                  <div className="text-[10px] uppercase font-semibold text-[#57564F]">
                    Clashes
                  </div>
                  <div className="font-serif-editorial text-lg font-bold text-[#171717] font-mono-tabular">
                    {lastSolverStats.conflictCount}
                  </div>
                </div>
                <div className="py-2 px-1">
                  <div className="text-[10px] uppercase font-semibold text-[#57564F]">
                    Utilization
                  </div>
                  <div className="font-serif-editorial text-lg font-bold text-[#171717] font-mono-tabular">
                    {lastSolverStats.roomUtilization}%
                  </div>
                </div>
              </div>

              {(lastSolverStats.fitnessScore !== undefined ||
                lastSolverStats.studentSatisfaction !== undefined ||
                lastSolverStats.fairnessScore !== undefined ||
                lastSolverStats.executionTimeMs !== undefined) && (
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-black/10 border border-black/10 rounded-lg bg-white/55 text-center text-[11px] font-mono-tabular">
                  <div className="py-1.5 px-1">
                    <span className="text-[#57564F] block text-[9.5px] uppercase font-sans font-semibold">Fitness</span>
                    <strong className="text-[#171717]">
                      {lastSolverStats.fitnessScore !== undefined ? `${Number(lastSolverStats.fitnessScore).toFixed(1)}%` : '—'}
                    </strong>
                  </div>
                  <div className="py-1.5 px-1">
                    <span className="text-[#57564F] block text-[9.5px] uppercase font-sans font-semibold">Satisfaction</span>
                    <strong className="text-[#171717]">
                      {lastSolverStats.studentSatisfaction !== undefined ? `${Number(lastSolverStats.studentSatisfaction).toFixed(1)}%` : '—'}
                    </strong>
                  </div>
                  <div className="py-1.5 px-1">
                    <span className="text-[#57564F] block text-[9.5px] uppercase font-sans font-semibold">Fairness</span>
                    <strong className="text-[#171717]">
                      {lastSolverStats.fairnessScore !== undefined ? `${Number(lastSolverStats.fairnessScore).toFixed(1)}%` : '—'}
                    </strong>
                  </div>
                  <div className="py-1.5 px-1">
                    <span className="text-[#57564F] block text-[9.5px] uppercase font-sans font-semibold">Runtime</span>
                    <strong className="text-[#171717]">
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
                <div className="grid grid-cols-3 divide-x divide-black/10 border border-black/10 rounded-lg bg-white/45 text-center text-[11px] font-mono-tabular">
                  <div className="py-1.5 px-1">
                    <span className="text-[#57564F] block text-[9.5px] uppercase font-sans font-semibold">Compactness</span>
                    <strong className="text-[#171717]">
                      {lastSolverStats.compactnessScore !== undefined ? `${Number(lastSolverStats.compactnessScore).toFixed(1)}%` : '—'}
                    </strong>
                  </div>
                  <div className="py-1.5 px-1">
                    <span className="text-[#57564F] block text-[9.5px] uppercase font-sans font-semibold">Avg Gap</span>
                    <strong className="text-[#171717]">
                      {lastSolverStats.studentGapMinutesAvg !== undefined ? `${Number(lastSolverStats.studentGapMinutesAvg).toFixed(1)}m` : '—'}
                    </strong>
                  </div>
                  <div className="py-1.5 px-1">
                    <span className="text-[#57564F] block text-[9.5px] uppercase font-sans font-semibold">Worst Batch</span>
                    <strong className="text-[#171717]">
                      {lastSolverStats.worstBatchSatisfaction !== undefined ? `${Number(lastSolverStats.worstBatchSatisfaction).toFixed(1)}%` : '—'}
                    </strong>
                  </div>
                </div>
              )}

              {lastSolverStats.algorithmSummary && (
                <div className="text-[11px] font-mono-tabular text-[#171717]/80 bg-white/60 rounded-lg px-2.5 py-1.5 border border-black/10">
                  {lastSolverStats.algorithmSummary}
                </div>
              )}

              {lastSolverStats.unplacedDiagnostics && lastSolverStats.unplacedDiagnostics.length > 0 && (
                <div className="text-[11px] text-[#8B1E1E] bg-[#FDE8E8]/80 rounded-lg p-2.5 border border-[#F5B5B5] space-y-1">
                  <div className="font-semibold">Unplaced Session Diagnostics:</div>
                  {lastSolverStats.unplacedDiagnostics.slice(0, 4).map((d, idx) => (
                    <div key={idx}>
                      • {d.courseCode || 'Course'} ({d.batchCode || d.sectionCode || 'Batch'}): {d.message || d.reasonCode}
                    </div>
                  ))}
                </div>
              )}

              {lastSolverStats.warnings && lastSolverStats.warnings.length > 0 && (
                <div className="text-[11px] text-[#57564F] bg-white/70 rounded-lg p-2.5 border border-black/10 space-y-1">
                  {lastSolverStats.warnings.slice(0, 3).map((w, wIdx) => (
                    <div key={wIdx}>• {w}</div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => onNavigate('timetables')}
                  className="w-full h-9 rounded-xl bg-[#171717] text-white text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-black transition-all active:scale-[0.98] cursor-pointer"
                >
                  <span>View Timetable</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('validation-reports')}
                    className="h-9 rounded-xl bg-white hover:bg-[#F7F6EF] text-[#171717] border border-[#171717]/25 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                  >
                    <FileCheck2 className="w-3.5 h-3.5 text-[#171717]" />
                    <span>View Report</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenScheduleHistory(lastSolverStats.timetableVersionId)}
                    className="h-9 rounded-xl bg-white hover:bg-[#F7F6EF] text-[#171717] border border-[#171717]/25 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5 text-[#171717]" />
                    <span>History</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleQuickExportGoogleSheets}
                  disabled={isExportingSheets}
                  className="w-full h-9 rounded-xl bg-white hover:bg-[#F7F6EF] text-[#171717] border border-[#171717]/20 text-xs font-semibold flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <InlineButtonLoader loading={isExportingSheets} loadingText="Exporting (.xlsx)...">
                    <FileSpreadsheet className="w-4 h-4 text-[#171717]" />
                    <span>Export (.xlsx)</span>
                  </InlineButtonLoader>
                </button>
              </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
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
