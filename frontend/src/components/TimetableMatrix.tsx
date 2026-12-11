import React, { useState, useRef, useEffect, useMemo } from 'react';
import type { RouteType } from './SmartGridNav';
import {
  useInstitutionalData,
  useWorkspaceLoadState,
  institutionalStore,
  buildEntrySlotUpdatePayload,
  doesGroupMatchDepartment,
  doesCourseMatchDepartment
} from '../data/store';
import { buildMatrixSchedule } from '../data/solverAdapter';
import {
  UNIVERSITY_SLOTS,
  DayOfWeek,
  computeAcademicScheduleConfig,
  getEffectiveSlotDisplayForDay,
  orderWorkingDaysFridayRightmost,
  parseTime24ToMinutes,
  minutesToTime24,
  isReducedDurationFridaySession,
  isExtendedLectureSession,
  isLabSession
} from '../types/institutional';
import {
  exportTimetableToGoogleSheetsWorkbook,
  buildCanonicalExportModel,
  CanonicalExportModel,
  CanonicalTimetableExportEntry
} from '../utils/googleSheetsExport';
import {
  Download,
  Sparkles,
  Building,
  FileText,
  FileSpreadsheet,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  Users,
  User,
  Lock,
  Coffee,
  ArrowRightLeft,
  AlertCircle,
  AlertTriangle,
  GripVertical,
  Printer,
  Clock,
  X,
  FileCheck2,
  MoreHorizontal
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { ClassDetailsModal, ClassItem } from './ClassDetailsModal';
import { jsPDF } from 'jspdf';
import {
  AuthenticatedVotingUser,
  solveOptimizationApi,
  getStoredUser,
  fetchInstitutionWorkspace,
  updateSectionSlotBackend,
  swapSectionsBackend,
  patchTimetableEntriesBackend,
  publishTimetableBackend,
  fetchReschedulingProposalsBackend,
  fetchReschedulingProposalDetailBackend,
  ReschedulingComparisonRowDTO
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import {
  extractElectiveGroupId,
  getAuthorizedDepartmentId,
  getNormalizedUserRole,
  isDepartmentAdminRole,
  isElectiveSection,
  isElectiveSectionEnrolledForUser,
  resolveUserCohort,
  resolveBrBatchCohorts,
  resolveFacultyInstructor
} from '../utils/userTimetableScope';
import { TimetableSkeleton } from './loading';
import { Badge, Button, DropdownMenu, IconButton, Modal, SearchInput, Select } from './ui';
import { formatChangeTypeBadge, getTodayDayOfWeek } from './role-workspaces/roleScheduleHelpers';

interface TimetableMatrixProps {
  onNavigate?: (route: RouteType) => void;
  onOpenAuth?: (mode?: 'signin' | 'signup') => void;
  onSignOut?: () => void;
  currentUser?: AuthenticatedVotingUser | null;
  hideNav?: boolean;
}

const PASTEL_PALETTE = [
  { bg: '#d9f8fb', border: 'rgba(6, 43, 66, 0.16)', accent: '#22595c', fillRgb: [217, 248, 251] as const, label: 'Cyan' },
  { bg: '#e8e7ff', border: 'rgba(83, 0, 255, 0.20)', accent: '#5300ff', fillRgb: [232, 231, 255] as const, label: 'Lavender' },
  { bg: '#ffe5f3', border: 'rgba(190, 24, 93, 0.20)', accent: '#be185d', fillRgb: [255, 229, 243] as const, label: 'Rose' },
  { bg: '#f7ead9', border: 'rgba(6, 43, 66, 0.18)', accent: '#ff4a22', fillRgb: [247, 234, 217] as const, label: 'Sand' },
  { bg: '#ddf6eb', border: 'rgba(22, 163, 74, 0.22)', accent: '#15803d', fillRgb: [221, 246, 235] as const, label: 'Sage' }
];

function getCoursePastel(code: string) {
  const clean = code.replace(/-L$/i, '');
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return PASTEL_PALETTE[hash % PASTEL_PALETTE.length];
}

interface PositionedDaySession {
  cls: ClassItem;
  startMinutes: number;
  endMinutes: number;
  durationMinutes: number;
  startTime24: string;
  endTime24: string;
  laneIndex: number;
  laneCount: number;
}

/**
 * Connected-component sweep-line interval lane assignment so concurrent sessions
 * always render cleanly side-by-side without hiding or overlapping one another.
 */
function assignOverlapLanes(
  items: Array<{
    cls: ClassItem;
    startMinutes: number;
    endMinutes: number;
    durationMinutes: number;
    startTime24: string;
    endTime24: string;
  }>
): PositionedDaySession[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes;
    if (b.durationMinutes !== a.durationMinutes) return b.durationMinutes - a.durationMinutes;
    return a.cls.code.localeCompare(b.cls.code);
  });

  // Partition into overlap clusters
  const clusters: Array<typeof sorted> = [];
  let currentCluster: typeof sorted = [];
  let clusterMaxEnd = -1;

  sorted.forEach(item => {
    if (currentCluster.length === 0 || item.startMinutes < clusterMaxEnd) {
      currentCluster.push(item);
      clusterMaxEnd = Math.max(clusterMaxEnd, item.endMinutes);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterMaxEnd = item.endMinutes;
    }
  });
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const result: PositionedDaySession[] = [];
  clusters.forEach(cluster => {
    const laneEnds: number[] = [];
    const assigned = cluster.map(item => {
      let laneIdx = laneEnds.findIndex(endMin => endMin <= item.startMinutes);
      if (laneIdx === -1) {
        laneIdx = laneEnds.length;
        laneEnds.push(item.endMinutes);
      } else {
        laneEnds[laneIdx] = item.endMinutes;
      }
      return { ...item, laneIndex: laneIdx };
    });
    const laneCount = Math.max(1, laneEnds.length);
    assigned.forEach(a => {
      result.push({
        cls: a.cls,
        startMinutes: a.startMinutes,
        endMinutes: a.endMinutes,
        durationMinutes: a.durationMinutes,
        startTime24: a.startTime24,
        endTime24: a.endTime24,
        laneIndex: a.laneIndex,
        laneCount
      });
    });
  });

  return result;
}

export const TimetableMatrix: React.FC<TimetableMatrixProps> = ({
  onNavigate,
  currentUser
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const { scheduleData, conflicts } = useMemo(() => buildMatrixSchedule(store), [store]);
  const hasGeneratedTimetable =
    store.scenarios.length > 0 || store.sections.some(s => Boolean(s.assignedSlot));

  const userRole = getNormalizedUserRole(currentUser);
  const isAdmin = !currentUser || userRole === 'admin';
  const isDeptAdmin = isDepartmentAdminRole(currentUser);
  const authorizedDeptId = getAuthorizedDepartmentId(currentUser);
  const isStudent = userRole === 'student';
  const isBr = userRole === 'br';
  const isFaculty = userRole === 'faculty';

  const matchedStudentCohort = isStudent ? resolveUserCohort(currentUser, store.studentGroups) : null;
  const brBatchCohorts = isBr ? resolveBrBatchCohorts(currentUser, store.studentGroups) : [];
  const defaultBrCohort = isBr
    ? resolveUserCohort(currentUser, brBatchCohorts) || brBatchCohorts[0] || null
    : null;
  const matchedFaculty = isFaculty ? resolveFacultyInstructor(currentUser, store.instructors) : null;

  const [calendarMode, setCalendarMode] = useState<'week' | 'day' | 'agenda'>('week');
  const [weekColumnSpan, setWeekColumnSpan] = useState<7 | 5>(() => {
    const hasWeekendClasses = store.sections.some(
      s => s.assignedSlot && (s.assignedSlot.day === 'Sat' || s.assignedSlot.day === 'Sun')
    );
    return hasWeekendClasses ? 7 : 5;
  });
  const [focusedDay, setFocusedDay] = useState<string>('Mon');
  const [perspective, setPerspective] = useState<'cohort' | 'master' | 'instructor' | 'room'>(() =>
    isFaculty ? 'instructor' : 'cohort'
  );
  const [selectedDeptId, setSelectedDeptId] = useState<string>(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'all'
  );
  const [selectedBatchFilter, setSelectedBatchFilter] = useState<string>('all');
  const [selectedCohortId, setSelectedCohortId] = useState<string>(() => {
    if (isStudent) return matchedStudentCohort?.id || '';
    if (isBr) return defaultBrCohort?.id || '';
    return store.selectedClassGroupId || store.studentGroups[0]?.id || '';
  });
  const [selectedInstructorId, setSelectedInstructorId] = useState<string>(() =>
    isFaculty ? matchedFaculty?.id || '' : store.instructors[0]?.id || ''
  );
  const [selectedRoomId, setSelectedRoomId] = useState<string>(store.rooms[0]?.id || '');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const effectivePerspective: 'cohort' | 'master' | 'instructor' | 'room' =
    isStudent || isBr ? 'cohort' : isFaculty ? 'instructor' : perspective;

  const effectiveCohortId = isStudent
    ? matchedStudentCohort?.id || ''
    : isBr
    ? brBatchCohorts.some(g => g.id === selectedCohortId)
      ? selectedCohortId
      : defaultBrCohort?.id || ''
    : selectedCohortId;

  const effectiveInstructorId = isFaculty ? matchedFaculty?.id || '' : selectedInstructorId;

  const [selectedClass, setSelectedClass] = useState<ClassItem | null>(null);
  const [isSweeping, setIsSweeping] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isMutatingSlot, setIsMutatingSlot] = useState(false);
  const isMutatingSlotRef = useRef(false);
  const [isExportingSheets, setIsExportingSheets] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportDropdownRef = useRef<HTMLDivElement>(null);
  const [roleScheduleChanges, setRoleScheduleChanges] = useState<
    Record<string, ReschedulingComparisonRowDTO>
  >({});
  const [mobileSelectedDay, setMobileSelectedDay] = useState<DayOfWeek>(() => {
    const t = getTodayDayOfWeek();
    return t === 'Sat' || t === 'Sun' ? 'Mon' : t;
  });

  useEffect(() => {
    if (isAdmin || !currentUser?.token) return;
    let cancelled = false;
    fetchReschedulingProposalsBackend(currentUser, currentUser.institutionId)
      .then(async proposals => {
        if (cancelled) return;
        const approved = proposals
          .filter(p => p.status === 'approved' || p.status === 'published')
          .slice(0, 4);
        if (approved.length === 0) return;
        const details = await Promise.all(
          approved.map(p =>
            fetchReschedulingProposalDetailBackend(currentUser, p.id).catch(() => null)
          )
        );
        if (cancelled) return;
        const map: Record<string, ReschedulingComparisonRowDTO> = {};
        details.forEach(d => {
          (d?.comparisonRows || []).forEach(row => {
            if (row.changeType && row.changeType !== 'unchanged' && !map[row.sectionId]) {
              map[row.sectionId] = row;
            }
          });
        });
        setRoleScheduleChanges(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin, currentUser]);

  // Interactive Drag-and-Drop and Slot Swap State (Admin-only)
  const [draggedClassItem, setDraggedClassItem] = useState<ClassItem | null>(null);
  const [dragOverCellKey, setDragOverCellKey] = useState<string | null>(null);

  const [conflictDialogData, setConflictDialogData] = useState<{
    sourceItem: ClassItem;
    targetDay: string;
    targetPeriod: string;
    targetRoomId?: string;
    conflicts: Array<{ type: string; message: string; severity: 'hard' | 'warning' }>;
    conflictingItem?: ClassItem | null;
  } | null>(null);

  const [swapDialogData, setSwapDialogData] = useState<{
    itemA: ClassItem;
    itemB: ClassItem;
    conflictsA: Array<{ type: string; message: string; severity: 'hard' | 'warning' }>;
    conflictsB: Array<{ type: string; message: string; severity: 'hard' | 'warning' }>;
  } | null>(null);

  useEffect(() => {
    if (isDeptAdmin && authorizedDeptId) {
      setSelectedDeptId(authorizedDeptId);
    }
    if (isStudent) {
      setPerspective('cohort');
      setSelectedCohortId(matchedStudentCohort?.id || '');
      return;
    }
    if (isBr) {
      setPerspective('cohort');
      setSelectedCohortId(prev =>
        brBatchCohorts.some(g => g.id === prev) ? prev : defaultBrCohort?.id || ''
      );
      return;
    }
    if (isFaculty) {
      setPerspective('instructor');
      setSelectedInstructorId(matchedFaculty?.id || '');
      return;
    }
    const selectedIsElectiveCohort = String(selectedCohortId || '').startsWith('eg::') &&
      (store.electiveGroups || []).some(eg => `eg::${eg.id}` === selectedCohortId);
    if (selectedIsElectiveCohort) {
      return;
    }
    if (store.selectedClassGroupId && store.studentGroups.some(g => g.id === store.selectedClassGroupId)) {
      setSelectedCohortId(store.selectedClassGroupId);
    } else if (!store.studentGroups.some(g => g.id === selectedCohortId) && store.studentGroups[0]) {
      setSelectedCohortId(store.studentGroups[0].id);
    }
  }, [
    isDeptAdmin,
    authorizedDeptId,
    isStudent,
    isBr,
    isFaculty,
    matchedStudentCohort?.id,
    defaultBrCohort?.id,
    matchedFaculty?.id,
    store.selectedClassGroupId,
    store.studentGroups
  ]);

  const handleSelectCohort = (groupId: string) => {
    if (isStudent || isFaculty) return;
    if (isBr && !brBatchCohorts.some(g => g.id === groupId)) return;
    setPerspective('cohort');
    setSelectedCohortId(groupId);
    institutionalStore.setSelectedClassGroupId(groupId);
  };

  const getGroupBatch = (g: { batchCode?: string; code: string }) =>
    (g.batchCode || g.code.split('-')[0] || '').trim().toUpperCase();
  const getGroupSection = (g: { section?: string; code: string }) =>
    (g.section || g.code.split('-')[2] || 'A').trim().toUpperCase();
  const groupMatchesDept = (
    g: { departmentCode?: string; departmentId?: string; academicBatchId?: string; programId: string; code: string },
    deptId: string
  ) => {
    return doesGroupMatchDepartment(g, deptId, store.programs, store.departments, store.academicBatches || []);
  };

  const availableBatchCodes = Array.from(
    new Set(
      store.studentGroups
        .filter(g => groupMatchesDept(g, selectedDeptId))
        .map(g => getGroupBatch(g))
        .filter(Boolean)
    )
  ).sort((a, b) => b.localeCompare(a));

  const departmentFilteredGroups = isStudent
    ? matchedStudentCohort
      ? [matchedStudentCohort]
      : []
    : isBr
    ? brBatchCohorts
    : store.studentGroups
        .filter(g => {
          if (!groupMatchesDept(g, selectedDeptId)) return false;
          if (selectedBatchFilter !== 'all' && getGroupBatch(g) !== selectedBatchFilter) {
            return false;
          }
          return true;
        })
        .sort((a, b) => a.code.localeCompare(b.code));

  const filteredElectiveGroups = isAdmin
    ? (store.electiveGroups || [])
        .filter(eg => {
          if (eg.isActive === false) return false;
          if (selectedDeptId === 'all') return true;
          if (eg.departmentId === selectedDeptId) return true;
          const crs = store.courses.find(c => c.id === eg.courseId);
          return crs ? doesCourseMatchDepartment(crs, selectedDeptId, store.departments) : false;
        })
        .sort((a, b) => `${a.courseCode}-${a.name}`.localeCompare(`${b.courseCode}-${b.name}`))
    : [];

  const adminCohortCycleIds = [
    ...departmentFilteredGroups.map(g => g.id),
    ...filteredElectiveGroups.map(eg => `eg::${eg.id}`)
  ];

  const activeElectiveGroupObj = isAdmin && effectiveCohortId.startsWith('eg::')
    ? (store.electiveGroups || []).find(eg => eg.id === effectiveCohortId.slice(4)) || null
    : null;

  const activeGroupIndex = isAdmin
    ? adminCohortCycleIds.findIndex(id => id === effectiveCohortId)
    : departmentFilteredGroups.findIndex(g => g.id === effectiveCohortId);
  const activeGroupObj = isStudent
    ? matchedStudentCohort
    : isBr
    ? brBatchCohorts.find(g => g.id === effectiveCohortId) || defaultBrCohort || null
    : activeElectiveGroupObj
    ? null
    : departmentFilteredGroups.find(g => g.id === effectiveCohortId) ||
      store.studentGroups.find(g => g.id === effectiveCohortId) ||
      departmentFilteredGroups[0] ||
      store.studentGroups[0] ||
      null;

  const handlePrevCohort = () => {
    const cycleList = isAdmin ? adminCohortCycleIds : departmentFilteredGroups.map(g => g.id);
    if (cycleList.length <= 1) return;
    const prevIdx = activeGroupIndex <= 0 ? cycleList.length - 1 : activeGroupIndex - 1;
    handleSelectCohort(cycleList[prevIdx]);
  };

  const handleNextCohort = () => {
    const cycleList = isAdmin ? adminCohortCycleIds : departmentFilteredGroups.map(g => g.id);
    if (cycleList.length <= 1) return;
    const nextIdx =
      activeGroupIndex < 0 || activeGroupIndex >= cycleList.length - 1 ? 0 : activeGroupIndex + 1;
    handleSelectCohort(cycleList[nextIdx]);
  };

  const computedTiming = useMemo(() => computeAcademicScheduleConfig(store.timeStructure), [store.timeStructure]);
  const dynamicSlots = computedTiming.slots.length > 0 ? computedTiming.slots : UNIVERSITY_SLOTS;
  const fridayEnabled = store.timeStructure.fridayEnabled !== false;

  // Canonical day ordering: Friday is ALWAYS rightmost among standard weekdays (Mon..Thu..Fri),
  // omitted completely when fridayEnabled is false, and Sat/Sun follow after Friday if active.
  const fiveDayWorkingList = orderWorkingDaysFridayRightmost(
    computedTiming.workingDays.length > 0 ? computedTiming.workingDays : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    fridayEnabled
  );
  const sevenDayList = orderWorkingDaysFridayRightmost(
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    fridayEnabled
  );
  const days: DayOfWeek[] = weekColumnSpan === 7 ? sevenDayList : fiveDayWorkingList;
  const activeFocusDay = (sevenDayList.includes(focusedDay as DayOfWeek) ? focusedDay : sevenDayList[0] || 'Mon') as DayOfWeek;

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(event.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleRunSweep = async () => {
    setIsSweeping(true);
    try {
      const user = currentUser || getStoredUser();
      institutionalStore.autoGenerateMissingSections();
      const fresh = institutionalStore.get();
      const activeTerm =
        fresh.terms.find(t => t.id === fresh.scenarios[0]?.termId) ||
        fresh.terms.find(t => t.status === 'active') ||
        fresh.terms[0];
      const useDeptScope =
        (effectivePerspective === 'cohort' || effectivePerspective === 'master') &&
        selectedDeptId !== 'all' &&
        fresh.departments.some(d => d.id === selectedDeptId);
      const payload = {
        universityId: fresh.institutionProfile?.id || user?.institutionId || institutionalStore.getCurrentInstitutionId(),
        algorithm: 'hybrid_dsatur_ga_sa',
        forceRescheduleAll: false,
        scope: {
          mode: (useDeptScope ? 'department_wise' : 'whole_university') as
            | 'department_wise'
            | 'whole_university',
          termIds: activeTerm?.id ? [activeTerm.id] : [],
          primaryTermId: activeTerm?.id || undefined,
          ...(useDeptScope ? { departmentId: selectedDeptId } : {})
        },
        timeStructure: fresh.timeStructure as unknown as Record<string, unknown>
      };

      const res = await solveOptimizationApi(payload, user);
      if ((res.entries && res.entries.length > 0) || (res.assignments && Object.keys(res.assignments).length > 0)) {
        const resolvedTermId =
          typeof res.scope?.primaryTermId === 'string' && res.scope.primaryTermId
            ? res.scope.primaryTermId
            : activeTerm?.id;
        institutionalStore.applyBackendOptimizationResult({
          assignments: res.assignments || {},
          entries: res.entries,
          strategyName: 'Python Hybrid AI Re-Optimization',
          algorithm: 'hybrid_dsatur_ga_sa',
          versionId: res.timetableVersionId,
          termId: resolvedTermId,
          fitness: {
            totalScore: res.metrics.totalScore,
            studentSatisfaction: res.metrics.studentSatisfaction,
            instructorSatisfaction: res.metrics.instructorSatisfaction,
            roomUtilization: res.metrics.roomUtilization,
            fairnessScore: res.metrics.fairnessScore,
            studentGapMinutesAvg: res.metrics.studentGapMinutesAvg,
            compactnessScore: res.metrics.compactnessScore,
            worstBatchSatisfaction: res.metrics.worstBatchSatisfaction
          },
          conflictCount: res.metrics.conflictCount
        });
        if (user?.token) {
          const instId =
            fresh.institutionProfile?.id ||
            user.institutionId ||
            institutionalStore.getCurrentInstitutionId();
          void fetchInstitutionWorkspace(user, instId, { skipCache: true })
            .then(workspace => {
              institutionalStore.hydrateFromWorkspacePayload(instId, workspace, user.id);
            })
            .catch(() => {});
        }
        showAppPopup({
          title: res.metrics.conflictCount === 0 ? 'Timetable Re-Optimized & Saved' : 'Re-Optimized Draft Saved in Supabase',
          message: `${res.metrics.placedCount} sessions synchronized (${res.metrics.conflictCount} hard conflicts, compactness ${Math.round(res.metrics.compactnessScore ?? res.metrics.studentSatisfaction ?? 0)}%).`,
          variant: res.metrics.conflictCount === 0 ? 'success' : 'info'
        });
      } else {
        throw new Error('Optimization engine returned zero session assignments.');
      }
    } catch (err) {
      showAppPopup({
        title: 'Re-Optimization Failed',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to re-optimize and persist timetable to Supabase.',
        variant: 'error'
      });
    } finally {
      setIsSweeping(false);
    }
  };

  const persistMovedSectionToSupabase = async (
    sectionId: string,
    slot: { day: DayOfWeek; timeSlot: string; roomId: string }
  ) => {
    const user = currentUser || getStoredUser();
    if (!user?.token) {
      throw new Error('Sign in as an administrator to persist slot edits to Supabase.');
    }
    const fresh = institutionalStore.get();
    const activeVersionId = fresh.scenarios[0]?.id;
    const entryUpdate = buildEntrySlotUpdatePayload(sectionId, fresh.sections, slot, fresh.timeStructure);
    if (activeVersionId) {
      await patchTimetableEntriesBackend(user, activeVersionId, {
        updates: [entryUpdate]
      });
    } else {
      await updateSectionSlotBackend(user, String(entryUpdate.sectionId || sectionId), slot);
    }
  };

  // Interactive Drag-and-Drop and Slot Swap Logic (Admin-only)
  const handleDropOnSlot = async (targetDay: string, rawTargetPeriod: string) => {
    if (!isAdmin || !draggedClassItem || isMutatingSlotRef.current) return;
    setDragOverCellKey(null);

    const isDraggedExt =
      Boolean(draggedClassItem.isExtendedLecture) || isExtendedLectureSession(draggedClassItem);
    const isDraggedLab = !isDraggedExt && isLabSession(draggedClassItem);
    let targetPeriod = rawTargetPeriod;

    const desiredSpan = draggedClassItem.spanSlots || (isDraggedLab ? computedTiming.labSpanSlots || 3 : 1);
    if ((isDraggedLab || isDraggedExt) && desiredSpan >= 2) {
      const targetSlotIdx = dynamicSlots.findIndex(s => s.period === rawTargetPeriod);
      if (targetSlotIdx >= 0) {
        const targetSession = dynamicSlots[targetSlotIdx].session;
        const sessionSlots = dynamicSlots.filter(s => s.session === targetSession);
        const posInSession = sessionSlots.findIndex(s => s.period === rawTargetPeriod);
        if (posInSession >= 0 && posInSession + desiredSpan > sessionSlots.length) {
          const clampedIndex = Math.max(0, sessionSlots.length - desiredSpan);
          targetPeriod = sessionSlots[clampedIndex]?.period || rawTargetPeriod;
        }
      }
    }

    if (draggedClassItem.day === targetDay && draggedClassItem.time === targetPeriod) {
      setDraggedClassItem(null);
      return;
    }

    const existingClasses = (scheduleData[targetPeriod]?.[targetDay] || []).filter(filterClass);
    const conflictingItem = existingClasses[0] || null;

    const validation = institutionalStore.validateSlotMoveOrSwap(
      draggedClassItem.id,
      targetDay as DayOfWeek,
      targetPeriod,
      draggedClassItem.roomId,
      conflictingItem ? conflictingItem.id : undefined
    );

    if (validation.hasConflicts || conflictingItem) {
      setConflictDialogData({
        sourceItem: draggedClassItem,
        targetDay,
        targetPeriod,
        targetRoomId: draggedClassItem.roomId,
        conflicts: validation.conflicts,
        conflictingItem
      });
    } else {
      const nextSlot = {
        day: targetDay as DayOfWeek,
        timeSlot: targetPeriod,
        roomId: draggedClassItem.roomId || store.rooms[0]?.id || ''
      };
      isMutatingSlotRef.current = true;
      setIsMutatingSlot(true);
      try {
        await persistMovedSectionToSupabase(draggedClassItem.id, nextSlot);
        institutionalStore.updateSectionSlot(draggedClassItem.id, nextSlot);
        showAppPopup({
          title: 'Session Moved',
          message: `Moved ${draggedClassItem.code} to ${targetDay} · ${targetPeriod} and saved to Supabase.`,
          variant: 'success'
        });
      } catch (err) {
        showAppPopup({
          title: 'Move Failed',
          message:
            err instanceof Error ? err.message : 'Unable to persist moved session to Supabase.',
          variant: 'error'
        });
      } finally {
        isMutatingSlotRef.current = false;
        setIsMutatingSlot(false);
      }
    }
    setDraggedClassItem(null);
  };

  const handleClassClick = (cls: ClassItem) => {
    setSelectedClass(cls);
  };

  const handleConfirmSwap = async () => {
    if (!swapDialogData || isMutatingSlotRef.current) return;
    const { itemA, itemB } = swapDialogData;
    const user = currentUser || getStoredUser();
    if (!user?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in as an administrator to swap sessions in Supabase.',
        variant: 'error'
      });
      return;
    }
    isMutatingSlotRef.current = true;
    setIsMutatingSlot(true);
    try {
      const fresh = institutionalStore.get();
      const activeVersionId = fresh.scenarios[0]?.id;
      const secA = fresh.sections.find(s => s.id === itemA.id);
      const secB = fresh.sections.find(s => s.id === itemB.id);
      if (activeVersionId && secA?.assignedSlot && secB?.assignedSlot) {
        const upA = buildEntrySlotUpdatePayload(itemA.id, fresh.sections, {
          day: secB.assignedSlot.day,
          timeSlot: secB.assignedSlot.timeSlot,
          roomId: secB.assignedSlot.roomId
        }, fresh.timeStructure);
        const upB = buildEntrySlotUpdatePayload(itemB.id, fresh.sections, {
          day: secA.assignedSlot.day,
          timeSlot: secA.assignedSlot.timeSlot,
          roomId: secA.assignedSlot.roomId
        }, fresh.timeStructure);
        await patchTimetableEntriesBackend(user, activeVersionId, { updates: [upA, upB] });
      } else {
        await swapSectionsBackend(user, itemA.id, itemB.id);
      }
      const res = institutionalStore.swapSectionSlots(itemA.id, itemB.id);
      setSwapDialogData(null);
      showAppPopup({ title: 'Sessions Swapped', message: res.message, variant: 'success' });
    } catch (err) {
      showAppPopup({
        title: 'Swap Failed',
        message: err instanceof Error ? err.message : 'Unable to save slot swap to Supabase.',
        variant: 'error'
      });
    } finally {
      isMutatingSlotRef.current = false;
      setIsMutatingSlot(false);
    }
  };

  const handleConfirmOverrideMove = async () => {
    if (!conflictDialogData || isMutatingSlotRef.current) return;
    const { sourceItem, targetDay, targetPeriod, targetRoomId } = conflictDialogData;
    const nextSlot = {
      day: targetDay as DayOfWeek,
      timeSlot: targetPeriod,
      roomId: targetRoomId || store.rooms[0]?.id || ''
    };
    isMutatingSlotRef.current = true;
    setIsMutatingSlot(true);
    try {
      await persistMovedSectionToSupabase(sourceItem.id, nextSlot);
      institutionalStore.updateSectionSlot(sourceItem.id, nextSlot);
      setConflictDialogData(null);
      showAppPopup({
        title: 'Session Moved (Override)',
        message: `Manually moved ${sourceItem.code} to ${targetDay} · ${targetPeriod} and saved to Supabase.`,
        variant: 'info'
      });
    } catch (err) {
      showAppPopup({
        title: 'Override Move Failed',
        message: err instanceof Error ? err.message : 'Unable to save slot move to Supabase.',
        variant: 'error'
      });
    } finally {
      isMutatingSlotRef.current = false;
      setIsMutatingSlot(false);
    }
  };

  const handleSwapConflictingClass = async () => {
    if (!conflictDialogData || !conflictDialogData.conflictingItem || isMutatingSlotRef.current) return;
    const { sourceItem, conflictingItem } = conflictDialogData;
    const user = currentUser || getStoredUser();
    if (!user?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in as an administrator to swap sessions in Supabase.',
        variant: 'error'
      });
      return;
    }
    isMutatingSlotRef.current = true;
    setIsMutatingSlot(true);
    try {
      const fresh = institutionalStore.get();
      const activeVersionId = fresh.scenarios[0]?.id;
      const secA = fresh.sections.find(s => s.id === sourceItem.id);
      const secB = fresh.sections.find(s => s.id === conflictingItem.id);
      if (activeVersionId && secA?.assignedSlot && secB?.assignedSlot) {
        const upA = buildEntrySlotUpdatePayload(sourceItem.id, fresh.sections, {
          day: secB.assignedSlot.day,
          timeSlot: secB.assignedSlot.timeSlot,
          roomId: secB.assignedSlot.roomId
        }, fresh.timeStructure);
        const upB = buildEntrySlotUpdatePayload(conflictingItem.id, fresh.sections, {
          day: secA.assignedSlot.day,
          timeSlot: secA.assignedSlot.timeSlot,
          roomId: secA.assignedSlot.roomId
        }, fresh.timeStructure);
        await patchTimetableEntriesBackend(user, activeVersionId, { updates: [upA, upB] });
      } else {
        await swapSectionsBackend(user, sourceItem.id, conflictingItem.id);
      }
      institutionalStore.swapSectionSlots(sourceItem.id, conflictingItem.id);
      setConflictDialogData(null);
      showAppPopup({
        title: 'Sessions Swapped',
        message: `Swapped ${sourceItem.code} and ${conflictingItem.code} in Supabase.`,
        variant: 'success'
      });
    } catch (err) {
      showAppPopup({
        title: 'Swap Failed',
        message: err instanceof Error ? err.message : 'Unable to persist swap to Supabase.',
        variant: 'error'
      });
    } finally {
      isMutatingSlotRef.current = false;
      setIsMutatingSlot(false);
    }
  };

  const filterClass = (cls: ClassItem) => {
    if (effectivePerspective === 'cohort') {
      const isPersonalCohort = isStudent || (isBr && (!defaultBrCohort || effectiveCohortId === defaultBrCohort.id));
      const enrolledPersonalElective =
        isPersonalCohort &&
        isElectiveSection(cls) &&
        isElectiveSectionEnrolledForUser(cls, currentUser?.id, store.electiveGroups);
      if (!enrolledPersonalElective) {
        if (
          !effectiveCohortId ||
          (cls.studentGroupId !== effectiveCohortId && !cls.sharedGroupIds?.includes(effectiveCohortId))
        ) {
          return false;
        }
      }
    } else if (effectivePerspective === 'instructor') {
      if (
        !effectiveInstructorId ||
        (cls.instructorId !== effectiveInstructorId && cls.labEngineerId !== effectiveInstructorId)
      ) {
        return false;
      }
    } else if (effectivePerspective === 'room') {
      if (selectedRoomId && cls.roomId !== selectedRoomId) return false;
    } else if (effectivePerspective === 'master' && selectedDeptId !== 'all') {
      const grp = store.studentGroups.find(g => g.id === cls.studentGroupId);
      const grpMatch = grp
        ? doesGroupMatchDepartment(grp, selectedDeptId, store.programs, store.departments, store.academicBatches || [])
        : false;
      const egId = extractElectiveGroupId(cls);
      const egObj = egId ? (store.electiveGroups || []).find(eg => eg.id === egId) : undefined;
      const egMatch = egObj?.departmentId === selectedDeptId;
      const crsMatch = cls.departmentId === selectedDeptId;
      if (!grpMatch && !crsMatch && !egMatch) return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const match =
        cls.code.toLowerCase().includes(q) ||
        cls.title.toLowerCase().includes(q) ||
        cls.prof.toLowerCase().includes(q) ||
        (cls.labEngineerName || '').toLowerCase().includes(q) ||
        cls.room.toLowerCase().includes(q) ||
        cls.cohort.toLowerCase().includes(q) ||
        (cls.electiveGroupName || '').toLowerCase().includes(q) ||
        (cls.electiveGroupCode || '').toLowerCase().includes(q) ||
        (cls.sourceSectionsSummary || '').toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  };

  const getActiveScopeLabel = () => {
    if (effectivePerspective === 'cohort') {
      if (activeElectiveGroupObj) {
        return `Elective_${(activeElectiveGroupObj.groupCode || activeElectiveGroupObj.name).replace(/\s+/g, '_')}`;
      }
      const g = store.studentGroups.find(x => x.id === effectiveCohortId);
      return g ? `Class_${g.code}` : currentUser?.batchCode ? `Class_${currentUser.batchCode}` : 'My_Timetable';
    }
    if (effectivePerspective === 'instructor') {
      const i = store.instructors.find(x => x.id === effectiveInstructorId);
      const labelName = i?.name || currentUser?.name || 'Faculty';
      return `Faculty_${labelName.replace(/\s+/g, '_')}`;
    }
    if (effectivePerspective === 'room') {
      const r = store.rooms.find(x => x.id === selectedRoomId);
      return r ? `Room_${r.code}` : 'Room_View';
    }
    if (selectedDeptId !== 'all') {
      const d = store.departments.find(x => x.id === selectedDeptId);
      return d ? `Dept_${d.code}` : 'Department';
    }
    return 'All_Classes_University';
  };

  const handleExportGoogleSheets = async (scope: 'filtered' | 'all') => {
    const safeScope = isAdmin ? scope : 'filtered';
    try {
      setIsExportingSheets(true);
      const scopeLabel = safeScope === 'all' ? 'All_University_Classes' : getActiveScopeLabel();
      const result = await exportTimetableToGoogleSheetsWorkbook({
        store,
        scheduleData,
        filterClass,
        scope: safeScope,
        scopeLabel,
        studentOrUserName: currentUser?.name || 'Academic Schedule'
      });
      showAppPopup({
        title: 'Workbook Exported',
        message: `Exported "${result.fileName}" (1 Weekly Overview + ${result.classSheetCount} Class/Section tabs · ${result.totalSessionsCount} sessions).`,
        variant: 'success'
      });
    } catch (err) {
      console.error('Google Sheets export error:', err);
      showAppPopup({
        title: 'Export Failed',
        message: 'Failed to generate Excel workbook. Please try again.',
        variant: 'error'
      });
    } finally {
      setIsExportingSheets(false);
      setShowExportMenu(false);
    }
  };

  // Canonical CSV Export
  const handleExportCSV = (scope: 'filtered' | 'all') => {
    const safeScope = isAdmin ? scope : 'filtered';
    const model = buildCanonicalExportModel({
      store,
      scheduleData,
      filterClass,
      scope: safeScope,
      daysOverride: days
    });

    const headers = [
      'Day',
      'Start Time (24h)',
      'End Time (24h)',
      'Duration (min)',
      'Time Window',
      'Session Type',
      'Slot Source',
      'Course Code',
      'Course Title',
      'Credits',
      'Course Instructor',
      'Lab Engineer',
      'Room / Facility',
      'Batch / Section',
      'Status'
    ];

    const escapeCsv = (val: string | number | undefined) =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;

    const rows = model.entries.map(e => [
      escapeCsv(e.day),
      escapeCsv(e.startTime24),
      escapeCsv(e.endTime24),
      e.durationMinutes,
      escapeCsv(e.timeDisplay),
      escapeCsv(
        e.sessionType === 'Extended Lecture'
          ? e.isSplitExtendedLecture
            ? 'Split Extended Lecture'
            : 'Extended Lecture'
          : e.sessionType === 'Lab'
          ? e.isSplitLab
            ? 'Split Lab'
            : 'Continuous Lab'
          : 'Lecture'
      ),
      escapeCsv(e.slotSource),
      escapeCsv(e.courseCode),
      escapeCsv(e.courseTitle),
      e.credits,
      escapeCsv(e.instructorName),
      escapeCsv(e.sessionType === 'Lab' ? e.labEngineerName || e.instructorName : '—'),
      escapeCsv(e.roomCode),
      escapeCsv(e.cohortCode),
      escapeCsv(e.hasConflict ? 'Conflict' : 'Valid')
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const scopeLabel = safeScope === 'all' ? 'All_University_Classes' : getActiveScopeLabel();
    link.href = url;
    link.download = `SmartGrid_Timetable_${scopeLabel}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showAppPopup({
      title: 'CSV Exported',
      message: `Exported ${model.entries.length} canonical sessions to CSV (${scopeLabel.replace(/_/g, ' ')}).`,
      variant: 'success'
    });
    setShowExportMenu(false);
  };

  // Canonical Proportional PDF Export via jsPDF
  const drawProportionalPdfPage = (
    doc: jsPDF,
    model: CanonicalExportModel,
    pageEntries: CanonicalTimetableExportEntry[],
    headerTitle: string,
    headerSubtitle: string,
    scopeRightLabel: string
  ) => {
    const pageWidth = 297;
    const margin = 10;
    const contentWidth = pageWidth - margin * 2;

    doc.setFillColor(6, 43, 66);
    doc.rect(margin, 8, contentWidth, 2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(6, 43, 66);
    doc.text(headerTitle, margin, 15.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(70, 92, 108);
    doc.text(headerSubtitle, margin, 20);

    const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    doc.text(`${scopeRightLabel}  •  ${dateStr}`, pageWidth - margin, 15.5, { align: 'right' });

    const hasFriCol = model.days.includes('Fri');
    const reducedFriEntries = hasFriCol
      ? pageEntries.filter(e => isReducedDurationFridaySession(e, model.computedTiming))
      : [];
    const regularEntries = pageEntries.filter(
      e => !hasFriCol || !isReducedDurationFridaySession(e, model.computedTiming)
    );

    const pdfColumns: Array<{
      key: string;
      day: DayOfWeek;
      isReducedFriday: boolean;
      title: string;
      entries: CanonicalTimetableExportEntry[];
    }> = model.days.map(day => {
      const fri = model.computedTiming.fridaySchedule;
      const dayTitle =
        day === 'Fri' && fri.mode === 'morning_only'
          ? `FRI (AM · ${fri.closingTime24})`
          : day === 'Fri' && fri.mode === 'jummah_break'
          ? `FRI (JUMMAH ${fri.jummahBreak.startTime24}–${fri.jummahBreak.endTime24})`
          : day.toUpperCase();
      return {
        key: day,
        day,
        isReducedFriday: false,
        title: dayTitle,
        entries: regularEntries.filter(e => e.day === day)
      };
    });

    if (hasFriCol && reducedFriEntries.length > 0) {
      pdfColumns.push({
        key: 'FriReduced',
        day: 'Fri',
        isReducedFriday: true,
        title: 'FRI · REDUCED',
        entries: reducedFriEntries
      });
    }

    const headerY = 23.5;
    const headerH = 7;
    const timeColW = 24;
    const numCols = Math.max(1, pdfColumns.length);
    const dayColW = (contentWidth - timeColW) / numCols;

    const gridTopY = headerY + headerH;
    const gridBottomY = 199;
    const gridHeight = gridBottomY - gridTopY;
    const spanMins = Math.max(60, model.timelineEndMinutes - model.timelineStartMinutes);
    const mmPerMin = gridHeight / spanMins;

    // Header row background
    doc.setFillColor(249, 240, 229);
    doc.setDrawColor(198, 206, 212);
    doc.setLineWidth(0.25);
    doc.rect(margin, headerY, contentWidth, headerH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(6, 43, 66);
    doc.text('TIME (24H)', margin + 2, headerY + 4.7);

    pdfColumns.forEach((col, dIdx) => {
      const colX = margin + timeColW + dIdx * dayColW;
      doc.line(colX, headerY, colX, gridBottomY);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(col.isReducedFriday ? 6.8 : 7.5);
      doc.setTextColor(col.isReducedFriday ? 146 : 6, col.isReducedFriday ? 64 : 43, col.isReducedFriday ? 14 : 66);
      doc.text(col.title, colX + 2.5, headerY + 4.7);
    });

    // Outer frame + Left time gutter background
    doc.setFillColor(252, 247, 241);
    doc.rect(margin, gridTopY, timeColW, gridHeight, 'F');
    doc.setDrawColor(198, 206, 212);
    doc.rect(margin, gridTopY, contentWidth, gridHeight, 'S');
    doc.line(margin + timeColW, gridTopY, margin + timeColW, gridBottomY);

    // Hour horizontal lines and labels
    for (let m = model.timelineStartMinutes; m <= model.timelineEndMinutes; m += 60) {
      const y = gridTopY + (m - model.timelineStartMinutes) * mmPerMin;
      doc.setDrawColor(228, 226, 218);
      doc.line(margin, y, margin + contentWidth, y);
      if (m < model.timelineEndMinutes) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor(87, 86, 79);
        doc.text(minutesToTime24(m), margin + 2.2, y + 4);
      }
    }

    // Official break bands (Midday & Jummah / Friday closed)
    model.breaks.forEach(brk => {
      const brkY = gridTopY + (brk.startMinutes - model.timelineStartMinutes) * mmPerMin;
      const brkH = Math.max(4, brk.durationMinutes * mmPerMin);
      pdfColumns.forEach((col, dIdx) => {
        if (!brk.appliesToDays.includes(col.day)) return;
        const colX = margin + timeColW + dIdx * dayColW;
        if (brk.kind === 'jummah') {
          doc.setFillColor(254, 243, 199);
          doc.setTextColor(146, 64, 14);
        } else {
          doc.setFillColor(240, 237, 226);
          doc.setTextColor(119, 118, 111);
        }
        doc.rect(colX + 0.3, brkY, dayColW - 0.6, brkH, 'F');
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(5.8);
        const brkText = doc.splitTextToSize(`${brk.label} (${brk.startTime24}–${brk.endTime24})`, dayColW - 3);
        doc.text(brkText[0] || brk.label, colX + 1.8, brkY + Math.min(brkH - 1.5, 4.2));
      });
    });

    // Session cards positioned by exact clock coordinates + overlap lanes
    pdfColumns.forEach((col, dIdx) => {
      const colX = margin + timeColW + dIdx * dayColW;
      const dayItems = col.entries.map(e => ({
        cls: e.classItem,
        startMinutes: e.startMinutes,
        endMinutes: e.endMinutes,
        durationMinutes: e.durationMinutes,
        startTime24: e.startTime24,
        endTime24: e.endTime24
      }));
      const positioned = assignOverlapLanes(dayItems);

      positioned.forEach(item => {
        const y = gridTopY + (item.startMinutes - model.timelineStartMinutes) * mmPerMin + 0.5;
        const h = Math.max(7, (item.endMinutes - item.startMinutes) * mmPerMin - 1);
        const laneW = (dayColW - 1.4) / item.laneCount;
        const x = colX + 0.7 + item.laneIndex * laneW;
        const w = Math.max(6, laneW - 0.5);

        const pastel = getCoursePastel(item.cls.code);
        doc.setFillColor(pastel.fillRgb[0], pastel.fillRgb[1], pastel.fillRgb[2]);
        doc.setDrawColor(item.cls.hasConflict ? 198 : 160, item.cls.hasConflict ? 40 : 158, item.cls.hasConflict ? 40 : 148);
        doc.roundedRect(x, y, w, h, 1, 1, 'FD');

        const isExt = Boolean(item.cls.isExtendedLecture) || isExtendedLectureSession(item.cls);
        const isLab = !isExt && isLabSession(item.cls);
        const typeSuffix = isExt ? ' [EXT LEC]' : isLab ? ' [LAB]' : '';
        const headerStr = col.isReducedFriday
          ? `${item.cls.code}${typeSuffix} · ${item.startTime24}–${item.endTime24} (${item.durationMinutes}m)`
          : `${item.cls.code}${typeSuffix} · ${item.startTime24}–${item.endTime24}`;
        const staffStr = isLab && item.cls.labEngineerName
          ? `${item.cls.prof} / Eng: ${item.cls.labEngineerName}`
          : item.cls.prof;
        const locStr = `${item.cls.room} · ${item.cls.cohort}`;

        const innerW = Math.max(5, w - 2.2);
        const fontSize = item.laneCount >= 3 ? 4.8 : item.laneCount === 2 ? 5.3 : 6;
        doc.setFontSize(fontSize);

        let textY = y + 3.2;
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(23, 23, 23);
        const headerLines = doc.splitTextToSize(headerStr, innerW);
        doc.text(headerLines[0] || headerStr, x + 1.1, textY);
        textY += 2.6;

        if (h > 10) {
          doc.setFont('helvetica', 'normal');
          const titleLines = doc.splitTextToSize(item.cls.title, innerW);
          const maxTitleLines = h >= 28 ? 3 : 2;
          titleLines.slice(0, maxTitleLines).forEach((ln: string) => {
            if (textY < y + h - 2.2) {
              doc.text(ln, x + 1.1, textY);
              textY += 2.4;
            }
          });
        }

        if (h > 13 && textY < y + h - 1.2) {
          doc.setFontSize(Math.max(4.5, fontSize - 0.6));
          doc.setTextColor(68, 68, 64);
          const metaLines = doc.splitTextToSize(`${staffStr} | ${locStr}`, innerW);
          metaLines.slice(0, h >= 24 ? 2 : 1).forEach((ln: string) => {
            if (textY < y + h - 0.8) {
              doc.text(ln, x + 1.1, textY);
              textY += 2.2;
            }
          });
        }
      });
    });
  };

  const handleExportPDF = (scope: 'filtered' | 'all') => {
    const safeScope = isAdmin ? scope : 'filtered';
    const model = buildCanonicalExportModel({
      store,
      scheduleData,
      filterClass,
      scope: safeScope,
      daysOverride: days
    });

    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4'
    });

    const scopeLabel = safeScope === 'all' ? 'All University Classes' : getActiveScopeLabel().replace(/_/g, ' ');

    if (safeScope === 'all') {
      drawProportionalPdfPage(
        doc,
        model,
        model.entries,
        `${model.institutionName.toUpperCase()} — UNIVERSITY TIMETABLE OVERVIEW`,
        `${model.termName.toUpperCase()}  •  ${model.computedTiming.summaryText}`,
        `${model.entries.length} Sessions`
      );

      const activeGroups = store.studentGroups.filter(g =>
        model.entries.some(e => e.studentGroupId === g.id || e.classItem.sharedGroupIds?.includes(g.id))
      );
      activeGroups.forEach(grp => {
        doc.addPage('a4', 'landscape');
        const grpEntries = model.entries.filter(
          e => e.studentGroupId === grp.id || e.classItem.sharedGroupIds?.includes(grp.id)
        );
        drawProportionalPdfPage(
          doc,
          model,
          grpEntries,
          `${model.institutionName.toUpperCase()} — SECTION TIMETABLE: ${grp.code}`,
          `${grp.name}  •  ${model.termName}  •  ${model.computedTiming.operatingHoursLabel}`,
          `${grpEntries.length} Sessions`
        );
      });
    } else {
      drawProportionalPdfPage(
        doc,
        model,
        model.entries,
        `${model.institutionName.toUpperCase()} — ${scopeLabel.toUpperCase()}`,
        `${model.termName.toUpperCase()}  •  ${model.computedTiming.summaryText}`,
        `${model.entries.length} Sessions`
      );
    }

    const fileLabel = safeScope === 'all' ? 'All_University_Classes' : getActiveScopeLabel();
    doc.save(`SmartGrid_Timetable_${fileLabel}.pdf`);

    showAppPopup({
      title: 'PDF Exported',
      message: `Exported canonical landscape PDF (${fileLabel.replace(/_/g, ' ')} · ${model.entries.length} sessions).`,
      variant: 'success'
    });
    setShowExportMenu(false);
  };

  const currentInstructorObj = store.instructors.find(i => i.id === effectiveInstructorId) || null;
  const currentRoomObj = store.rooms.find(r => r.id === selectedRoomId);
  const visibleDays: DayOfWeek[] = calendarMode === 'day' ? [activeFocusDay] : days;

  const activeFilteredSections = store.sections.filter(s => {
    if (!s.assignedSlot) return false;
    if (effectivePerspective === 'cohort') {
      const isPersonalCohort = isStudent || (isBr && (!defaultBrCohort || effectiveCohortId === defaultBrCohort.id));
      if (
        isPersonalCohort &&
        isElectiveSection(s) &&
        isElectiveSectionEnrolledForUser(s, currentUser?.id, store.electiveGroups)
      ) {
        return true;
      }
      return (
        Boolean(effectiveCohortId) &&
        (s.studentGroupId === effectiveCohortId || Boolean(s.sharedGroupIds?.includes(effectiveCohortId!)))
      );
    }
    if (effectivePerspective === 'instructor') {
      return (
        Boolean(effectiveInstructorId) &&
        (s.instructorId === effectiveInstructorId || s.labEngineerId === effectiveInstructorId)
      );
    }
    if (effectivePerspective === 'room') return s.assignedSlot.roomId === selectedRoomId;
    if (selectedDeptId !== 'all') {
      const grp = store.studentGroups.find(g => g.id === s.studentGroupId);
      if (grp && doesGroupMatchDepartment(grp, selectedDeptId, store.programs, store.departments, store.academicBatches || [])) {
        return true;
      }
      const egId = extractElectiveGroupId(s);
      if (egId) {
        const egObj = (store.electiveGroups || []).find(eg => eg.id === egId);
        if (egObj?.departmentId === selectedDeptId) return true;
      }
      const crs = store.courses.find(c => c.id === s.courseId);
      return crs ? doesCourseMatchDepartment(crs, selectedDeptId, store.departments) : false;
    }
    return true;
  });

  // Collect deduplicated filtered ClassItems per visible day, split reduced-duration Friday sessions,
  // & compute proportional timeline bounds + Student Idle Gap metric
  const {
    visibleItemsByDay,
    reducedFridayItems,
    matrixColumns,
    timelineStartMins,
    timelineEndMins,
    cohortGapStats
  } = useMemo(() => {
    const byDay = new Map<DayOfWeek, ClassItem[]>();
    visibleDays.forEach(d => byDay.set(d, []));

    const seenByDay = new Map<string, Set<string>>();
    visibleDays.forEach(d => seenByDay.set(d, new Set<string>()));

    let minStart = dynamicSlots[0]?.startMinutes ?? parseTime24ToMinutes(computedTiming.dayStartTime, 540);
    let maxEnd = dynamicSlots[dynamicSlots.length - 1]?.cycleEndMinutes ?? parseTime24ToMinutes(computedTiming.dayEndTime, 1020);

    Object.entries(scheduleData).forEach(([_period, dayMap]) => {
      Object.entries(dayMap).forEach(([rawDay, items]) => {
        const dNorm = visibleDays.find(vd => vd.toLowerCase() === rawDay.toLowerCase());
        if (!dNorm) return;
        const daySeen = seenByDay.get(dNorm)!;
        const list = byDay.get(dNorm)!;

        items.forEach(cls => {
          if (!filterClass(cls)) return;
          if (daySeen.has(cls.id)) return;
          daySeen.add(cls.id);
          list.push(cls);

          const st = cls.startMinutes ?? minStart;
          const en = cls.endMinutes ?? st + (cls.durationMinutes || computedTiming.periodLengthMinutes || 50);
          if (st < minStart) minStart = st;
          if (en > maxEnd) maxEnd = en;
        });
      });
    });

    // Compute daily unnecessary student idle gaps (excluding short transition buffer <= shortBreakMinutes and official breaks)
    let totalIdleMins = 0;
    let activeStudyDays = 0;
    if (effectivePerspective === 'cohort') {
      byDay.forEach((items, day) => {
        if (items.length === 0) return;
        activeStudyDays += 1;
        const sorted = [...items].sort((a, b) => (a.startMinutes ?? 540) - (b.startMinutes ?? 540));
        const brkStart =
          day === 'Fri' && computedTiming.fridaySchedule.jummahBreak.enabled
            ? computedTiming.fridaySchedule.jummahBreak.startMinutes
            : computedTiming.middayBreak.enabled
            ? computedTiming.middayBreak.startMinutes
            : -1;
        const brkEnd =
          day === 'Fri' && computedTiming.fridaySchedule.jummahBreak.enabled
            ? computedTiming.fridaySchedule.jummahBreak.endMinutes
            : computedTiming.middayBreak.enabled
            ? computedTiming.middayBreak.endMinutes
            : -1;
        const shortBuf = computedTiming.shortBreakEnabled ? computedTiming.shortBreakMinutes : 0;

        for (let i = 0; i < sorted.length - 1; i++) {
          const curEnd = sorted[i].endMinutes ?? (sorted[i].startMinutes ?? 540) + (sorted[i].durationMinutes ?? 50);
          const nextStart = sorted[i + 1].startMinutes ?? curEnd;
          if (nextStart <= curEnd) continue;
          let rawGap = nextStart - curEnd;
          if (brkStart >= 0 && brkEnd > brkStart) {
            const ov = Math.max(0, Math.min(nextStart, brkEnd) - Math.max(curEnd, brkStart));
            rawGap = Math.max(0, rawGap - ov);
          }
          if (rawGap > shortBuf) {
            totalIdleMins += rawGap - shortBuf;
          }
        }
      });
    }

    const hasFriVisible = visibleDays.includes('Fri');
    const allFriItems = hasFriVisible ? byDay.get('Fri') || [] : [];
    const regularFri: ClassItem[] = [];
    const reducedFri: ClassItem[] = [];
    allFriItems.forEach(cls => {
      if (isReducedDurationFridaySession(cls, computedTiming)) {
        reducedFri.push(cls);
      } else {
        regularFri.push(cls);
      }
    });

    const cols: Array<{
      key: string;
      day: DayOfWeek;
      label: string;
      isReducedFriday: boolean;
      items: ClassItem[];
    }> = visibleDays.map(d => ({
      key: d,
      day: d,
      label: d,
      isReducedFriday: false,
      items: d === 'Fri' ? regularFri : byDay.get(d) || []
    }));

    if (hasFriVisible && reducedFri.length > 0) {
      cols.push({
        key: 'FriReduced',
        day: 'Fri',
        label: 'Fri · Reduced',
        isReducedFriday: true,
        items: reducedFri
      });
    }

    return {
      visibleItemsByDay: byDay,
      reducedFridayItems: reducedFri,
      matrixColumns: cols,
      timelineStartMins: Math.floor(minStart / 60) * 60,
      timelineEndMins: Math.ceil(maxEnd / 60) * 60,
      cohortGapStats: {
        totalIdleMins,
        activeStudyDays,
        avgDailyIdleMins: activeStudyDays > 0 ? Math.round(totalIdleMins / activeStudyDays) : 0
      }
    };
  }, [scheduleData, visibleDays, dynamicSlots, computedTiming, effectivePerspective, effectiveCohortId, effectiveInstructorId, selectedRoomId, selectedDeptId, searchQuery]);

  const latestScenario = store.scenarios[0];
  const isDraftOrConflicted = conflicts.length > 0 || latestScenario?.status === 'draft';

  if (workspaceLoad.isLoading && !hasGeneratedTimetable) {
    return <TimetableSkeleton />;
  }

  if (!hasGeneratedTimetable) {
    return (
      <div className="space-y-5">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[#062b42]/10">
          <div className="space-y-0.5">
            <h1 className="font-serif-editorial text-[22px] sm:text-[26px] text-[#062b42] tracking-[-0.02em] leading-[1.15]">
              Timetables
            </h1>
            <p className="text-[12px] text-[#062b42]/62">
              {store.institutionProfile?.name || 'University'}
            </p>
          </div>
        </header>

        <div className="bg-white border border-dashed border-[#062b42]/22 rounded-[26px] p-10 sm:p-14 text-center space-y-5 shadow-[0_6px_24px_-12px_rgba(6,43,66,0.12)]">
          <div className="w-14 h-14 rounded-2xl bg-[#f9f0e5] border border-[#062b42]/12 flex items-center justify-center mx-auto text-[#ff4a22]">
            <Layers className="w-6 h-6" />
          </div>
          <div className="space-y-1.5 max-w-lg mx-auto">
            <h2 className="font-serif-editorial text-2xl text-[#062b42]">
              No Timetable Generated Yet
            </h2>
            {!isAdmin && (
              <p className="text-xs text-[#062b42]/68">
                A published university schedule has not been released by administration yet.
              </p>
            )}
          </div>

          {isAdmin && (
            <>
              <div className="text-xs font-mono-tabular text-[#062b42]/74">
                {store.departments.length} Departments · {store.rooms.length} Rooms ·{' '}
                {store.courses.length} Courses · {store.instructors.length} Faculty ·{' '}
                {store.studentGroups.length} Cohorts
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                {onNavigate && (
                  <Button
                    type="button"
                    variant="primary"
                    fillStyle="filled"
                    size="sm"
                    onClick={() => onNavigate('generate')}
                    leftIcon={<Sparkles className="w-3.5 h-3.5" />}
                  >
                    Generate Timetable
                  </Button>
                )}
                {onNavigate && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onNavigate('setup')}
                  >
                    Manage Data
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  const PX_PER_MIN = 1.55;
  const timelineSpanMins = Math.max(120, timelineEndMins - timelineStartMins);
  const timelineHeightPx = Math.round(timelineSpanMins * PX_PER_MIN);
  const hourTicks: number[] = [];
  for (let m = timelineStartMins; m <= timelineEndMins; m += 60) {
    hourTicks.push(m);
  }

  return (
    <div className="space-y-4">
      {/* =========================================================
          1. COMPACT EDITORIAL HEADER & EXPORT / PRINT / OPTIMIZE
         ========================================================= */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[#062b42]/10">
        <div className="space-y-0.5 min-w-0">
          <h1 className="font-serif-editorial text-[22px] sm:text-[26px] text-[#062b42] tracking-[-0.02em] leading-[1.15]">
            {isStudent
              ? `My Timetable · ${activeGroupObj?.code || currentUser?.batchCode || 'Student'}`
              : isBr
              ? `Batch Timetable · ${activeGroupObj?.code || currentUser?.batchCode || 'Batch'}`
              : isFaculty
              ? `Teaching Timetable · ${currentInstructorObj?.name || currentUser?.name || 'Faculty'}`
              : effectivePerspective === 'cohort' && activeElectiveGroupObj
              ? `Elective · ${activeElectiveGroupObj.name} (${activeElectiveGroupObj.courseCode})`
              : effectivePerspective === 'cohort' && activeGroupObj
              ? `Timetable · ${getGroupBatch(activeGroupObj)} ${activeGroupObj.departmentCode || activeGroupObj.code.split('-')[1] || ''} Sec ${getGroupSection(activeGroupObj)}`
              : effectivePerspective === 'instructor' && currentInstructorObj
              ? `Faculty Timetable · ${currentInstructorObj.name}`
              : effectivePerspective === 'room' && currentRoomObj
              ? `Facility Schedule · ${currentRoomObj.code}`
              : selectedDeptId !== 'all'
              ? `${store.departments.find(d => d.id === selectedDeptId)?.name || 'Department'} Timetable`
              : 'University Master Timetable'}
          </h1>
          <p className="text-[11.5px] text-[#062b42]/62 font-mono-tabular">
            {computedTiming.operatingHoursLabel} · {computedTiming.fridaySchedule.summaryText}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
          <div className="relative" ref={exportDropdownRef}>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              loading={isExportingSheets}
              loadingText="Exporting..."
              onClick={() => setShowExportMenu(!showExportMenu)}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              rightIcon={
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    showExportMenu ? 'rotate-180' : ''
                  }`}
                />
              }
              title="Export timetable to Excel (.xlsx), PDF, or CSV"
            >
              Export
            </Button>

            <AnimatePresence>
              {showExportMenu && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute right-0 mt-2 w-80 bg-white border border-[#062b42]/14 rounded-2xl shadow-[0_24px_60px_-20px_rgba(6,43,66,0.3)] z-50 py-2 origin-top-right"
                >
                  <div className="px-4 py-2 border-b border-[#062b42]/10">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/60">
                      Excel Workbook (.xlsx)
                    </div>
                  </div>

                  <div className="p-2 space-y-1">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleExportGoogleSheets('all')}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-[#f9f0e5] transition-colors cursor-pointer text-[#062b42]"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 text-[#ff4a22]" />
                          <span>All Classes Workbook (.xlsx)</span>
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleExportGoogleSheets('filtered')}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-[#f9f0e5] transition-colors cursor-pointer text-[#062b42]"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 text-[#22595c]" />
                        <span>{isAdmin ? 'Active View (.xlsx)' : 'My Timetable (.xlsx)'}</span>
                      </span>
                    </button>
                  </div>

                  <div className="mx-2 my-1 border-t border-[#062b42]/10" />

                  <div className="p-2 space-y-1">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleExportPDF('all')}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-[#f9f0e5] transition-colors cursor-pointer text-[#062b42]"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <FileText className="w-3.5 h-3.5 text-[#5300ff]" />
                          <span>All Sections Pack (.pdf)</span>
                        </span>
                        <span className="text-[10px] font-mono-tabular text-[#062b42]/60">Multi-Page</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleExportPDF('filtered')}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-[#f9f0e5] transition-colors cursor-pointer text-[#062b42]"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <FileText className="w-3.5 h-3.5 text-[#062b42]" />
                        <span>{isAdmin ? 'Export Active View (.pdf)' : 'Export My Timetable (.pdf)'}</span>
                      </span>
                      <span className="text-[10px] font-mono-tabular text-[#062b42]/60">Landscape</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleExportCSV('filtered')}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between hover:bg-[#f9f0e5] transition-colors cursor-pointer text-[#062b42]"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <Layers className="w-3.5 h-3.5 text-[#062b42]" />
                        <span>{isAdmin ? 'Export Active View (.csv)' : 'Export My Timetable (.csv)'}</span>
                      </span>
                      <span className="text-[10px] font-mono-tabular text-[#062b42]/60">CSV</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {isAdmin && Boolean(currentUser) && (
            <Button
              type="button"
              variant="primary"
              fillStyle="filled"
              size="xs"
              loading={isSweeping}
              loadingText="Optimizing..."
              onClick={handleRunSweep}
              leftIcon={<Sparkles className="w-3.5 h-3.5" />}
            >
              Re-Optimize
            </Button>
          )}

          <DropdownMenu
            align="right"
            trigger={
              <IconButton
                type="button"
                variant="outline"
                size="sm"
                aria-label="More timetable actions"
                icon={<MoreHorizontal className="w-4 h-4" />}
              />
            }
            items={[
              {
                id: 'print-timetable',
                label: 'Print Timetable',
                icon: <Printer className="w-3.5 h-3.5" />,
                onSelect: () => window.print()
              },
              ...(isAdmin && onNavigate
                ? [
                    {
                      id: 'view-report',
                      label: 'Validation & Reports',
                      icon: <FileCheck2 className="w-3.5 h-3.5" />,
                      onSelect: () => onNavigate('validation-reports')
                    }
                  ]
                : [])
            ]}
          />
        </div>
      </header>

      {/* Draft / Conflict Notice Banner */}
      <AnimatePresence>
        {isDraftOrConflicted && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className={`px-4 py-3 rounded-[18px] border text-xs flex flex-wrap items-center justify-between gap-3 ${
              conflicts.length > 0
                ? 'bg-[#fee2e2]/80 border-[#dc2626]/35 text-[#991b1b]'
                : 'bg-[#fef3c7]/75 border-[#d97706]/35 text-[#92400e]'
            }`}
          >
            <div className="flex items-center gap-2.5 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {conflicts.length > 0
                  ? `${conflicts.length} hard clash${conflicts.length > 1 ? 'es' : ''} detected (${conflicts[0]?.description}). Publishing is blocked until resolved.`
                  : 'Active timetable is currently saved as a Draft awaiting publication.'}
              </span>
            </div>
            {isAdmin && (
              <div className="flex items-center gap-2 no-print">
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('validation-reports')}
                    className="px-3 py-1.5 rounded-full bg-white border border-[#062b42]/18 text-[#062b42] text-[11px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#f9f0e5] transition-colors cursor-pointer"
                  >
                    <FileCheck2 className="w-3 h-3" />
                    <span>View Report</span>
                  </button>
                )}
                {conflicts.length === 0 && latestScenario?.status === 'draft' && (
                  <button
                    type="button"
                    disabled={isPublishing}
                    onClick={async () => {
                      if (isPublishing) return;
                      const user = currentUser || getStoredUser();
                      if (!user?.token) {
                        showAppPopup({
                          title: 'Sign-In Required',
                          message: 'Sign in as an administrator to publish timetables in Supabase.',
                          variant: 'error'
                        });
                        return;
                      }
                      setIsPublishing(true);
                      try {
                        const instId =
                          store.institutionProfile?.id ||
                          user.institutionId ||
                          institutionalStore.getCurrentInstitutionId();
                        await publishTimetableBackend(user, latestScenario.id);
                        institutionalStore.restoreScenario(latestScenario.id);
                        void fetchInstitutionWorkspace(user, instId)
                          .then(freshWorkspace => {
                            institutionalStore.hydrateFromWorkspacePayload(instId, freshWorkspace, user.id);
                          })
                          .catch(() => {});
                        showAppPopup({
                          title: 'Timetable Published',
                          message: `"${latestScenario.name}" is now published in Supabase.`,
                          variant: 'success'
                        });
                      } catch (err) {
                        showAppPopup({
                          title: 'Publish Blocked',
                          message:
                            err instanceof Error
                              ? err.message
                              : 'Unable to publish timetable draft in Supabase.',
                          variant: 'error'
                        });
                      } finally {
                        setIsPublishing(false);
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-[0.97] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {isPublishing && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                    <span>{isPublishing ? 'Publishing...' : 'Publish'}</span>
                  </button>
                )}
                {conflicts.length > 0 && (
                  <Button
                    type="button"
                    variant="secondary"
                    fillStyle="filled"
                    size="xs"
                    loading={isSweeping}
                    loadingText="Resolving..."
                    onClick={handleRunSweep}
                  >
                    Auto-Resolve Conflicts
                  </Button>
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* =========================================================
          2. COMPACT SCOPE & VIEW SELECTOR
         ========================================================= */}
      <div className="bg-white border border-[#062b42]/10 rounded-2xl p-3 space-y-2.5 no-print">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          {isAdmin ? (
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#f3e6d6]/75 border border-[#062b42]/10 shrink-0">
              {[
                { id: 'cohort' as const, label: 'Class / Section', icon: Users },
                { id: 'master' as const, label: 'Master Grid', icon: Layers },
                { id: 'instructor' as const, label: 'Faculty', icon: User },
                { id: 'room' as const, label: 'Room / Lab', icon: Building }
              ].map(tab => {
                const Icon = tab.icon;
                const active = effectivePerspective === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPerspective(tab.id)}
                    className={`h-7.5 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#062b42] text-[#f9f0e5]'
                        : 'text-[#062b42]/70 hover:text-[#062b42]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 px-3 h-9 rounded-lg bg-[#fcf7f1] border border-[#062b42]/10 text-xs shrink-0">
              {isFaculty ? (
                <User className="w-3.5 h-3.5 text-[#5300ff] shrink-0" />
              ) : (
                <Users className="w-3.5 h-3.5 text-[#ff4a22] shrink-0" />
              )}
              <span className="font-semibold text-[#062b42]">
                {isStudent &&
                  (activeGroupObj
                    ? `${activeGroupObj.code} · ${activeGroupObj.name}`
                    : `${currentUser?.batchCode || 'Student'} · ${currentUser?.section || 'Section'}`)}
                {isBr && `${currentUser?.batchCode || activeGroupObj?.code || 'Batch'} · Batch Representative`}
                {isFaculty && `${currentInstructorObj?.name || currentUser?.name} · ${currentInstructorObj?.title || 'Faculty'}`}
              </span>
              <span className="text-[#062b42]/60 font-mono-tabular">
                ({activeFilteredSections.length})
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {effectivePerspective === 'cohort' && (
              <div
                className="inline-flex items-center gap-1.5 px-2.5 h-8.5 rounded-lg bg-[#fcf7f1] border border-[#062b42]/10 text-[11px] font-mono-tabular text-[#062b42]"
                title="Student idle time between consecutive sessions excluding short buffers and midday/Jummah breaks"
              >
                <Clock className="w-3.5 h-3.5 text-[#ff4a22]" />
                <span>
                  Gap: <strong>{cohortGapStats.avgDailyIdleMins}m/day</strong>
                </span>
              </div>
            )}

            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f3e6d6]/75 border border-[#062b42]/10 shrink-0">
              {[
                { id: 'week' as const, label: 'Week' },
                { id: 'day' as const, label: 'Day' },
                { id: 'agenda' as const, label: 'Agenda' }
              ].map(mode => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setCalendarMode(mode.id)}
                  className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center transition-colors cursor-pointer ${
                    calendarMode === mode.id
                      ? 'bg-[#062b42] text-[#f9f0e5]'
                      : 'text-[#062b42]/70 hover:text-[#062b42]'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            <SearchInput
              size="sm"
              placeholder="Filter course, prof, room..."
              value={searchQuery}
              onValueChange={setSearchQuery}
              className="w-full sm:w-48 shrink-0"
            />
          </div>
        </div>

        {/* ROW 2 */}
        <div className="min-h-[44px] pt-3 border-t border-[#062b42]/10 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {isAdmin && (effectivePerspective === 'cohort' || effectivePerspective === 'master') && (
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#fcf7f1] border border-[#062b42]/12 shrink-0">
                {!(isDeptAdmin && authorizedDeptId) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDeptId('all');
                      if (effectivePerspective === 'cohort') {
                        const firstMatch = store.studentGroups.find(
                          g => selectedBatchFilter === 'all' || getGroupBatch(g) === selectedBatchFilter
                        );
                        if (firstMatch) handleSelectCohort(firstMatch.id);
                      }
                    }}
                    className={`h-7 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      selectedDeptId === 'all'
                        ? 'bg-white text-[#062b42] border border-[#062b42]/16 shadow-2xs'
                        : 'text-[#062b42]/65 hover:text-[#062b42] border border-transparent'
                    }`}
                  >
                    All Fields
                  </button>
                )}
                {store.departments
                  .filter(dept => !(isDeptAdmin && authorizedDeptId) || dept.id === authorizedDeptId)
                  .map(dept => (
                    <button
                      key={dept.id}
                      type="button"
                      onClick={() => {
                        setSelectedDeptId(dept.id);
                        if (effectivePerspective === 'cohort') {
                          const firstInDept = store.studentGroups.find(
                            g =>
                              groupMatchesDept(g, dept.id) &&
                              (selectedBatchFilter === 'all' || getGroupBatch(g) === selectedBatchFilter)
                          );
                          const fallbackInDept = store.studentGroups.find(g => groupMatchesDept(g, dept.id));
                          if (firstInDept) {
                            handleSelectCohort(firstInDept.id);
                          } else if (fallbackInDept) {
                            setSelectedBatchFilter('all');
                            handleSelectCohort(fallbackInDept.id);
                          }
                        }
                      }}
                      className={`h-7 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        selectedDeptId === dept.id
                          ? 'bg-white text-[#062b42] border border-[#062b42]/16 shadow-2xs'
                          : 'text-[#062b42]/65 hover:text-[#062b42] border border-transparent'
                      }`}
                    >
                      {dept.code}
                    </button>
                  ))}
              </div>
            )}

            {isAdmin && effectivePerspective === 'cohort' && availableBatchCodes.length > 0 && (
              <Select
                size="sm"
                value={selectedBatchFilter}
                onChange={e => {
                  const nextBatch = e.target.value;
                  setSelectedBatchFilter(nextBatch);
                  const firstMatch = store.studentGroups.find(
                    g =>
                      groupMatchesDept(g, selectedDeptId) &&
                      (nextBatch === 'all' || getGroupBatch(g) === nextBatch)
                  );
                  if (firstMatch) handleSelectCohort(firstMatch.id);
                }}
                className="w-[136px] shrink-0"
                title="Filter by Batch (e.g. 2K24)"
              >
                <option value="all">All Batches</option>
                {availableBatchCodes.map(batch => (
                  <option key={batch} value={batch}>
                    Batch {batch}
                  </option>
                ))}
              </Select>
            )}

            {isAdmin && effectivePerspective === 'cohort' && (
              <div className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={handlePrevCohort}
                  className="w-8 h-8 rounded-lg bg-[#fcf7f1] hover:bg-[#f3e6d6] border border-[#062b42]/14 flex items-center justify-center text-[#062b42] cursor-pointer shrink-0 transition-colors"
                  title="Previous Section"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <Select
                  size="sm"
                  value={effectiveCohortId}
                  onChange={e => handleSelectCohort(e.target.value)}
                  className="w-[245px]"
                >
                  {departmentFilteredGroups.length > 0 && (
                    <optgroup label="Class Sections">
                      {departmentFilteredGroups.map(g => (
                        <option key={g.id} value={g.id}>
                          {g.code} — Sec {getGroupSection(g)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {filteredElectiveGroups.length > 0 && (
                    <optgroup label="Elective Groups">
                      {filteredElectiveGroups.map(eg => (
                        <option key={eg.id} value={`eg::${eg.id}`}>
                          {eg.courseCode} — {eg.name} ({eg.enrolledCount ?? 0} enrolled)
                        </option>
                      ))}
                    </optgroup>
                  )}
                </Select>
                <button
                  type="button"
                  onClick={handleNextCohort}
                  className="w-8 h-8 rounded-lg bg-[#fcf7f1] hover:bg-[#f3e6d6] border border-[#062b42]/14 flex items-center justify-center text-[#062b42] cursor-pointer shrink-0 transition-colors"
                  title="Next Section"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                {departmentFilteredGroups.length > 1 && departmentFilteredGroups.length <= 6 && (
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-[#fcf7f1] border border-[#062b42]/12">
                    {departmentFilteredGroups.map(g => {
                      const isSel = g.id === effectiveCohortId;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => handleSelectCohort(g.id)}
                          className={`h-7 px-2.5 rounded-lg text-xs font-mono-tabular font-semibold transition-colors cursor-pointer ${
                            isSel
                              ? 'bg-[#062b42] text-[#f9f0e5]'
                              : 'text-[#062b42]/70 hover:text-[#062b42]'
                          }`}
                          title={`View separate timetable for ${g.code}`}
                        >
                          Sec {getGroupSection(g)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {isAdmin && effectivePerspective === 'instructor' && (
              <div className="inline-flex flex-wrap items-center gap-2">
                <Select
                  size="sm"
                  value={effectiveInstructorId}
                  onChange={e => setSelectedInstructorId(e.target.value)}
                  className="w-[280px]"
                >
                  {store.instructors.map(i => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.staffRole === 'lab_engineer' ? 'Lab Engineer' : i.title})
                    </option>
                  ))}
                </Select>
              </div>
            )}

            {isAdmin && effectivePerspective === 'room' && (
              <div className="inline-flex flex-wrap items-center gap-2">
                <Select
                  size="sm"
                  value={selectedRoomId}
                  onChange={e => setSelectedRoomId(e.target.value)}
                  className="w-[280px]"
                >
                  {store.rooms.map(r => (
                    <option key={r.id} value={r.id}>
                      {r.type === 'lab' ? 'Lab' : 'Classroom'}: {r.code} ({r.capacity} seats)
                    </option>
                  ))}
                </Select>
              </div>
            )}

            {isBr && (
              brBatchCohorts.length > 1 ? (
                <div className="inline-flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={handlePrevCohort}
                    className="w-8 h-8 rounded-lg bg-[#fcf7f1] hover:bg-[#f3e6d6] border border-[#062b42]/14 flex items-center justify-center text-[#062b42] cursor-pointer shrink-0"
                    title="Previous Section in Batch"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  {brBatchCohorts.length > 0 && (
                    <div className="w-[240px] min-w-0">
                      <Select
                        size="sm"
                        value={effectiveCohortId}
                        onChange={e => handleSelectCohort(e.target.value)}
                      >
                        {brBatchCohorts.map(g => (
                          <option key={g.id} value={g.id}>
                            {g.code} — {g.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={handleNextCohort}
                    className="w-8 h-8 rounded-lg bg-[#fcf7f1] hover:bg-[#f3e6d6] border border-[#062b42]/14 flex items-center justify-center text-[#062b42] cursor-pointer shrink-0"
                    title="Next Section in Batch"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="text-xs text-[#062b42]/70">
                  Assigned Batch Section:{' '}
                  <strong className="text-[#062b42] font-mono-tabular">
                    {activeGroupObj
                      ? `${activeGroupObj.code}${
                          activeGroupObj.homeRoom || store.rooms.find(r => r.id === (activeGroupObj as { homeRoomId?: string }).homeRoomId)?.code
                            ? ` (${activeGroupObj.homeRoom || store.rooms.find(r => r.id === (activeGroupObj as { homeRoomId?: string }).homeRoomId)?.code})`
                            : ''
                        }`
                      : currentUser?.batchCode}
                  </strong>
                </div>
              )
            )}

            {isStudent && (
              <div className="text-xs text-[#062b42]/70">
                Personal Class Schedule ·{' '}
                <strong className="text-[#062b42] font-mono-tabular">
                  {activeGroupObj
                    ? `${activeGroupObj.code} · Home Room ${
                        activeGroupObj.homeRoom ||
                        store.rooms.find(r => r.id === (activeGroupObj as { homeRoomId?: string }).homeRoomId)?.code ||
                        'Assigned per Session'
                      }`
                    : `${currentUser?.batchCode || ''} ${currentUser?.section || ''}`}
                </strong>
              </div>
            )}

            {isFaculty && (
              <div className="text-xs text-[#062b42]/70">
                Personal Teaching Load ·{' '}
                <strong className="text-[#062b42]">
                  {currentInstructorObj ? currentInstructorObj.name : (currentUser?.name || currentUser?.email)}
                </strong>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {calendarMode === 'week' && (
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#fcf7f1] border border-[#062b42]/12 h-9">
                {[
                  { span: 7 as const, label: fridayEnabled ? '7-Day (Mon–Sun)' : '6-Day (No Fri)' },
                  {
                    span: 5 as const,
                    label: fridayEnabled ? '5-Day (Mon–Fri)' : '4-Day (Mon–Thu)'
                  }
                ].map(opt => (
                  <button
                    key={opt.span}
                    type="button"
                    onClick={() => setWeekColumnSpan(opt.span)}
                    className={`h-7 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      weekColumnSpan === opt.span
                        ? 'bg-white text-[#062b42] border border-[#062b42]/16 shadow-2xs'
                        : 'text-[#062b42]/65 hover:text-[#062b42] border border-transparent'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {calendarMode === 'day' && (
              <div className="inline-flex items-center gap-1 bg-[#fcf7f1] p-1 rounded-xl border border-[#062b42]/12 h-9">
                {sevenDayList.map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setFocusedDay(d)}
                    className={`h-7 w-10 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center justify-center transition-colors ${
                      activeFocusDay === d
                        ? 'bg-[#062b42] text-[#f9f0e5]'
                        : 'text-[#062b42]/68 hover:text-[#062b42]'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* =========================================================
          3. EXACT PROPORTIONAL TIME-AXIS TIMETABLE GRID OR AGENDA
         ========================================================= */}
      {!isAdmin && activeFilteredSections.length === 0 ? (
        <div className="bg-white border border-[#062b42]/12 rounded-[22px] p-10 text-center space-y-2">
          <div className="font-serif-editorial text-xl text-[#062b42]">
            No Scheduled Sessions Found
          </div>
          <p className="text-xs text-[#062b42]/68 max-w-md mx-auto">
            {isFaculty
              ? `No teaching sessions are currently assigned to ${currentUser?.name || 'your account'} in this term.`
              : `No timetable sessions are currently assigned to ${currentUser?.batchCode || 'your cohort'} ${currentUser?.section || ''} in this term.`}
          </p>
        </div>
      ) : calendarMode === 'agenda' ? (
        <div className="bg-white border border-[#062b42]/12 rounded-[22px] p-5 sm:p-6 space-y-4 shadow-[0_8px_24px_-12px_rgba(6,43,66,0.12)]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#062b42]/10">
            <h2 className="font-serif-editorial text-xl text-[#062b42]">
              Course Agenda —{' '}
              {isFaculty
                ? currentInstructorObj?.name || currentUser?.name
                : effectivePerspective === 'cohort' && activeElectiveGroupObj
                ? `${activeElectiveGroupObj.name} (${activeElectiveGroupObj.courseCode})`
                : effectivePerspective === 'cohort' && activeGroupObj
                ? activeGroupObj.code
                : 'All Scheduled Sessions'}
            </h2>
            <span className="text-xs text-[#062b42]/68 font-mono-tabular">
              {activeFilteredSections.length} scheduled blocks
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {visibleDays.flatMap(day => {
              const dayItems = [...(visibleItemsByDay.get(day) || [])].sort(
                (a, b) => (a.startMinutes ?? 540) - (b.startMinutes ?? 540)
              );
              return dayItems.map(cls => {
                const pastel = getCoursePastel(cls.code);
                const isExt = Boolean(cls.isExtendedLecture) || isExtendedLectureSession(cls);
                const isLab = !isExt && isLabSession(cls);
                const start24 = cls.startTime24 || minutesToTime24(cls.startMinutes ?? 540);
                const end24 =
                  cls.endTime24 ||
                  minutesToTime24((cls.startMinutes ?? 540) + (cls.durationMinutes ?? 50));
                const durMins = cls.durationMinutes || computedTiming.periodLengthMinutes;
                const isReducedFri = isReducedDurationFridaySession(cls, computedTiming);
                return (
                  <div
                    key={`${day}-${cls.id}`}
                    onClick={() => handleClassClick(cls)}
                    style={{
                      backgroundColor: pastel.bg,
                      borderColor: cls.hasConflict ? '#dc2626' : pastel.border
                    }}
                    className={`p-4 rounded-2xl border text-[#062b42] cursor-pointer hover:-translate-y-0.5 hover:shadow-[0_12px_28px_-14px_rgba(6,43,66,0.25)] transition-all space-y-2.5 ${
                      cls.hasConflict ? 'ring-2 ring-[#dc2626]/40' : ''
                    }`}
                  >
                    {(() => {
                      const delta = roleScheduleChanges[cls.id];
                      const badge = delta ? formatChangeTypeBadge(delta.changeType) : null;
                      return badge ? (
                        <div className="pb-1">
                          <Badge tone={badge.tone} dot>
                            {badge.label}
                          </Badge>
                        </div>
                      ) : null;
                    })()}
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-mono-tabular font-bold text-[#062b42]">
                        <span>{cls.code}</span>
                        {isExt && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#ff4a22] text-white text-[9.5px] font-semibold">
                            {cls.isSplitExtendedLecture ? `EXT SPLIT · ${durMins}m` : `EXT LEC · ${durMins}m`}
                          </span>
                        )}
                        {isLab && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#062b42] text-[#f9f0e5] text-[9.5px] font-semibold">
                            {cls.isSplitLab ? `SPLIT LAB · ${durMins}m` : `LAB · ${durMins}m`}
                          </span>
                        )}
                        {cls.isElectiveGroup && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#5300ff] text-white text-[9.5px] font-semibold">
                            Elective
                          </span>
                        )}
                        {isReducedFri && (
                          <span className="px-1.5 py-0.5 rounded bg-[#fef3c7] border border-[#d97706]/35 text-[#92400e] text-[9.5px] font-semibold">
                            Fri · Reduced {durMins}m
                          </span>
                        )}
                      </span>
                      <span className="font-mono-tabular font-semibold text-[#062b42]/80">
                        {day} · {start24}–{end24}
                      </span>
                    </div>
                    <div className="font-serif-editorial text-[17px] leading-snug text-[#062b42]">
                      {cls.title}
                    </div>
                    <div className="text-xs text-[#062b42]/82 pt-2 border-t border-[#062b42]/10 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular font-semibold">{cls.room}</span>
                        <span className="truncate">{isFaculty ? cls.cohort : cls.prof}</span>
                      </div>
                      {isLab && cls.labEngineerName && (
                        <div className="text-[11px] text-[#062b42]/76">
                          Lab Engineer: <strong className="font-semibold">{cls.labEngineerName}</strong>
                        </div>
                      )}
                    </div>
                  </div>
                );
              });
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {!isAdmin && (
            <div className="md:hidden bg-white border border-[#062b42]/12 rounded-[22px] p-4 space-y-3.5 shadow-[0_8px_24px_-12px_rgba(6,43,66,0.12)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/65">
                  Daily Mobile View
                </span>
                <span className="text-[11px] font-mono-tabular text-[#062b42]/65">
                  {activeFilteredSections.length} weekly slots
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {days.map(d => {
                  const active = (days.includes(mobileSelectedDay) ? mobileSelectedDay : days[0]) === d;
                  const count = (visibleItemsByDay.get(d) || []).length;
                  return (
                    <button
                      key={`mob-day-${d}`}
                      type="button"
                      onClick={() => setMobileSelectedDay(d)}
                      className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold border cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                        active
                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                          : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/14'
                      }`}
                    >
                      <span>{d}</span>
                      <span className="font-mono-tabular text-[10px] opacity-80">{count}</span>
                    </button>
                  );
                })}
              </div>
              {(() => {
                const effDay = days.includes(mobileSelectedDay) ? mobileSelectedDay : days[0];
                const mobItems = [...(visibleItemsByDay.get(effDay) || [])].sort(
                  (a, b) => (a.startMinutes ?? 540) - (b.startMinutes ?? 540)
                );
                const standardMobItems =
                  effDay === 'Fri'
                    ? mobItems.filter(cls => !isReducedDurationFridaySession(cls, computedTiming))
                    : mobItems;
                const reducedMobItems =
                  effDay === 'Fri'
                    ? mobItems.filter(cls => isReducedDurationFridaySession(cls, computedTiming))
                    : [];

                const fri = computedTiming.fridaySchedule;
                const showMobMidday =
                  computedTiming.middayBreak.enabled &&
                  computedTiming.middayBreak.durationMinutes > 0 &&
                  (effDay !== 'Fri' || fri.mode === 'standard');
                const showMobJummah =
                  effDay === 'Fri' &&
                  fri.mode === 'jummah_break' &&
                  fri.jummahBreak.enabled &&
                  fri.jummahBreak.durationMinutes > 0;

                const renderMobCard = (cls: ClassItem, isReduced = false) => {
                  const pastel = getCoursePastel(cls.code);
                  const isExt = Boolean(cls.isExtendedLecture) || isExtendedLectureSession(cls);
                  const isLab = !isExt && isLabSession(cls);
                  const start24 = cls.startTime24 || minutesToTime24(cls.startMinutes ?? 540);
                  const end24 =
                    cls.endTime24 ||
                    minutesToTime24((cls.startMinutes ?? 540) + (cls.durationMinutes ?? 50));
                  const durMins = cls.durationMinutes || computedTiming.periodLengthMinutes;
                  const delta = roleScheduleChanges[cls.id];
                  const changeBadge = delta ? formatChangeTypeBadge(delta.changeType) : null;
                  return (
                    <div
                      key={`mob-${effDay}-${cls.id}`}
                      onClick={() => handleClassClick(cls)}
                      style={{
                        backgroundColor: pastel.bg,
                        borderColor: cls.hasConflict ? '#dc2626' : pastel.border
                      }}
                      className="rounded-2xl border p-3.5 text-[#062b42] space-y-2 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[12px] font-bold">
                          <span>{cls.code}</span>
                          {isExt && (
                            <Badge tone="warning">
                              {cls.isSplitExtendedLecture ? `EXT SPLIT · ${durMins}m` : `EXT LEC · ${durMins}m`}
                            </Badge>
                          )}
                          {isLab && (
                            <Badge tone="violet">LAB · {durMins}m</Badge>
                          )}
                          {cls.isElectiveGroup && (
                            <Badge tone="violet">Elective</Badge>
                          )}
                          {isReduced && (
                            <span className="px-1.5 py-0.5 rounded bg-[#fef3c7] border border-[#d97706]/35 text-[#92400e] text-[10px] font-semibold">
                              Reduced · {durMins}m
                            </span>
                          )}
                          {changeBadge && (
                            <Badge tone={changeBadge.tone} dot>
                              {changeBadge.label}
                            </Badge>
                          )}
                        </span>
                        <span className="font-mono-tabular text-[12px] font-semibold">
                          {start24}–{end24}
                        </span>
                      </div>
                      <div className="font-serif-editorial text-[16px] leading-snug">
                        {cls.title}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#062b42]/80 pt-1.5 border-t border-[#062b42]/10">
                        <span className="font-mono-tabular font-semibold">{cls.room}</span>
                        <span className="truncate">{isFaculty ? cls.cohort : cls.prof}</span>
                      </div>
                    </div>
                  );
                };

                if (mobItems.length === 0) {
                  return (
                    <div className="rounded-2xl border border-dashed border-[#062b42]/18 bg-[#fcf7f1] p-5 text-center text-[12.5px] text-[#062b42]/68">
                      No sessions scheduled for {effDay}.
                    </div>
                  );
                }
                return (
                  <div className="space-y-3">
                    {showMobMidday && (
                      <div className="rounded-xl bg-[#f9f0e5] border border-[#062b42]/12 px-3 py-2 flex items-center justify-between text-[11px] text-[#062b42]/80">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Coffee className="w-3.5 h-3.5 text-[#ff4a22]" />
                          Midday Break
                        </span>
                        <span className="font-mono-tabular">
                          {computedTiming.middayBreak.startTime24}–{computedTiming.middayBreak.endTime24}
                        </span>
                      </div>
                    )}
                    {showMobJummah && (
                      <div className="rounded-xl bg-[#fef3c7]/75 border border-[#d97706]/35 px-3 py-2 flex items-center justify-between text-[11px] text-[#92400e]">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Coffee className="w-3.5 h-3.5 text-[#d97706]" />
                          Jummah Break
                        </span>
                        <span className="font-mono-tabular">
                          {fri.jummahBreak.startTime24}–{fri.jummahBreak.endTime24}
                        </span>
                      </div>
                    )}
                    {standardMobItems.length > 0 && (
                      <div className="space-y-2.5">
                        {standardMobItems.map(cls => renderMobCard(cls, false))}
                      </div>
                    )}
                    {reducedMobItems.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-[#062b42]/10">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#92400e]">
                          Fri · Reduced ({reducedMobItems.length})
                        </div>
                        <div className="space-y-2.5">
                          {reducedMobItems.map(cls => renderMobCard(cls, true))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

        <div className={`${!isAdmin ? 'hidden md:block' : ''} bg-white border border-[#062b42]/12 rounded-[22px] w-full overflow-hidden shadow-[0_10px_28px_-14px_rgba(6,43,66,0.12)]`}>
          <div className="overflow-x-auto">
            <div className={matrixColumns.length >= 6 ? 'min-w-[880px]' : matrixColumns.length >= 5 ? 'min-w-[780px]' : 'w-full'}>
              {/* Day Header Bar */}
              <div className="flex border-b border-[#062b42]/12 bg-[#f9f0e5]/85">
                <div className="w-[78px] sm:w-[92px] shrink-0 py-3 px-3 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/68 border-r border-[#062b42]/12 flex items-center">
                  Time (24h)
                </div>
                <div
                  className="flex-1 grid min-w-0"
                  style={{
                    gridTemplateColumns: `repeat(${Math.max(1, matrixColumns.length)}, minmax(0, 1fr))`
                  }}
                >
                  {matrixColumns.map((col, idx) => {
                    const day = col.day;
                    const isWeekend = day === 'Sat' || day === 'Sun';
                    const fri = computedTiming.fridaySchedule;
                    return (
                      <div
                        key={col.key}
                        className={`py-2.5 px-3 text-xs sm:text-sm font-serif-editorial text-[#062b42] overflow-hidden ${
                          idx > 0 ? 'border-l border-[#062b42]/10' : ''
                        } ${
                          col.isReducedFriday
                            ? 'bg-[#fef3c7]/55 text-[#92400e]'
                            : isWeekend
                            ? 'bg-[#f3e6d6]/55 text-[#062b42]/65'
                            : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <span className="truncate font-semibold">{col.label}</span>
                          {!col.isReducedFriday && day === 'Fri' && fri.mode === 'jummah_break' && (
                            <span
                              className="text-[10px] font-sans font-mono-tabular font-normal text-[#062b42]/65 truncate shrink"
                              title={`Friday Jummah Break: ${fri.jummahBreak.fullRangeLabel}`}
                            >
                              {fri.jummahBreak.startTime24}–{fri.jummahBreak.endTime24}
                            </span>
                          )}
                          {!col.isReducedFriday && day === 'Fri' && fri.mode === 'morning_only' && (
                            <span
                              className="text-[10px] font-sans font-mono-tabular font-normal text-[#062b42]/65 truncate shrink"
                              title={`Friday Half-Day: ${fri.operatingHoursLabel}`}
                            >
                              AM · {fri.closingTime24}
                            </span>
                          )}
                          {col.isReducedFriday && (
                            <span className="text-[10px] font-sans font-mono-tabular font-medium text-[#92400e]/85 truncate shrink">
                              {col.items.length} shortened
                            </span>
                          )}
                          {isWeekend && (
                            <span className="text-[10px] font-sans font-normal text-[#062b42]/60 truncate">
                              Off
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Continuous Proportional Time-Axis Body */}
              <div className="flex relative bg-white" style={{ height: `${timelineHeightPx}px` }}>
                {/* Left Vertical Clock Gutter */}
                <div className="w-[78px] sm:w-[92px] shrink-0 relative bg-[#fcf7f1] border-r border-[#062b42]/12 select-none">
                  {hourTicks.map((m, idx) => {
                    const topPx = (m - timelineStartMins) * PX_PER_MIN;
                    const isLast = idx === hourTicks.length - 1;
                    return (
                      <div
                        key={m}
                        style={{ top: `${isLast ? Math.max(0, topPx - 16) : topPx}px` }}
                        className="absolute inset-x-0 px-2.5 pt-1 flex flex-col"
                      >
                        <span className="font-mono-tabular text-[10.5px] font-bold text-[#062b42] leading-none">
                          {minutesToTime24(m)}
                        </span>
                        {!isLast && (
                          <span className="font-mono-tabular text-[9px] text-[#062b42]/55 mt-0.5 leading-none">
                            {m >= 720 ? (m === 720 ? '12 PM' : `${m / 60 - 12} PM`) : `${m / 60} AM`}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Day Columns Grid */}
                <div
                  className="flex-1 grid relative min-w-0"
                  style={{
                    gridTemplateColumns: `repeat(${Math.max(1, matrixColumns.length)}, minmax(0, 1fr))`
                  }}
                >
                  {matrixColumns.map((col, dIdx) => {
                    const day = col.day;
                    const dayItems = col.items;
                    const positionedItems = assignOverlapLanes(
                      dayItems.map(cls => {
                        const st =
                          cls.startMinutes ?? parseTime24ToMinutes(cls.startTime24 || '09:00', 540);
                        const dur = cls.durationMinutes || computedTiming.periodLengthMinutes || 50;
                        const en = cls.endMinutes ?? st + dur;
                        return {
                          cls,
                          startMinutes: st,
                          endMinutes: en,
                          durationMinutes: Math.max(20, en - st),
                          startTime24: cls.startTime24 || minutesToTime24(st),
                          endTime24: cls.endTime24 || minutesToTime24(en)
                        };
                      })
                    );

                    const middayApplies =
                      computedTiming.middayBreak.enabled &&
                      computedTiming.middayBreak.durationMinutes > 0 &&
                      (day !== 'Fri' || computedTiming.fridaySchedule.mode === 'standard');

                    const fri = computedTiming.fridaySchedule;
                    const showJummahBand =
                      day === 'Fri' &&
                      fri.mode === 'jummah_break' &&
                      fri.jummahBreak.enabled &&
                      fri.jummahBreak.durationMinutes > 0;
                    const showFridayClosedBand =
                      day === 'Fri' &&
                      fri.mode === 'morning_only' &&
                      timelineEndMins > fri.jummahBreak.startMinutes;

                    return (
                      <div
                        key={col.key}
                        className={`relative h-full overflow-hidden ${
                          dIdx > 0 ? 'border-l border-[#062b42]/10' : ''
                        } ${
                          col.isReducedFriday
                            ? 'bg-[#fefcf6]'
                            : day === 'Sat' || day === 'Sun'
                            ? 'bg-[#fcf7f1]/70'
                            : ''
                        }`}
                      >
                        {/* Hourly Guide Lines */}
                        {hourTicks.map(m => {
                          const topPx = (m - timelineStartMins) * PX_PER_MIN;
                          return (
                            <div
                              key={`line-${col.key}-${m}`}
                              style={{ top: `${topPx}px` }}
                              className="absolute inset-x-0 border-t border-[#062b42]/8 pointer-events-none"
                            />
                          );
                        })}

                        {/* Interactive Slot Drop Targets */}
                        {isAdmin &&
                          !col.isReducedFriday &&
                          draggedClassItem &&
                          dynamicSlots.map(slotMeta => {
                            const effSlot = getEffectiveSlotDisplayForDay(
                              day,
                              slotMeta.period,
                              computedTiming
                            );
                            if (day === 'Fri' && !effSlot.isOpen) return null;
                            const sStart =
                              effSlot.slot?.startMinutes ?? slotMeta.startMinutes ?? 540;
                            const sEnd =
                              effSlot.slot?.lectureEndMinutes ??
                              slotMeta.lectureEndMinutes ??
                              sStart + 50;
                            const topPx = (sStart - timelineStartMins) * PX_PER_MIN;
                            const hPx = Math.max(28, (sEnd - sStart) * PX_PER_MIN);
                            const cellKey = `${day}__${slotMeta.slotNumber}`;
                            const isOver = dragOverCellKey === cellKey;
                            return (
                              <div
                                key={`drop-${cellKey}`}
                                onDragOver={e => {
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'move';
                                  if (dragOverCellKey !== cellKey) setDragOverCellKey(cellKey);
                                }}
                                onDragLeave={() => {
                                  if (dragOverCellKey === cellKey) setDragOverCellKey(null);
                                }}
                                onDrop={e => {
                                  e.preventDefault();
                                  handleDropOnSlot(day, slotMeta.period);
                                }}
                                style={{ top: `${topPx}px`, height: `${hPx}px` }}
                                className={`absolute inset-x-1 z-30 rounded-xl border-2 border-dashed transition-colors flex items-center justify-center text-[10px] font-mono-tabular font-semibold ${
                                  isOver
                                    ? 'bg-[#c9fcff]/85 border-[#ff4a22] text-[#062b42]'
                                    : 'bg-[#f9f0e5]/65 border-[#062b42]/25 text-[#062b42]/70'
                                }`}
                              >
                                Drop {day} · {minutesToTime24(sStart)}
                              </div>
                            );
                          })}

                        {/* Protected Midday Break Band */}
                        {middayApplies && (
                          <div
                            style={{
                              top: `${
                                (computedTiming.middayBreak.startMinutes - timelineStartMins) *
                                PX_PER_MIN
                              }px`,
                              height: `${computedTiming.middayBreak.durationMinutes * PX_PER_MIN}px`
                            }}
                            className="absolute inset-x-0 z-10 bg-[#f9f0e5]/90 border-y border-[#062b42]/12 flex flex-col items-center justify-center text-center px-2 pointer-events-none"
                          >
                            <div className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#062b42]/80">
                              <Coffee className="w-3 h-3 text-[#ff4a22] shrink-0" />
                              <span className="truncate">Midday Break</span>
                            </div>
                            <span className="text-[9.5px] font-mono-tabular text-[#062b42]/60 truncate">
                              {computedTiming.middayBreak.startTime24}–
                              {computedTiming.middayBreak.endTime24}
                            </span>
                          </div>
                        )}

                        {/* Friday Jummah Break Band */}
                        {showJummahBand && (
                          <div
                            style={{
                              top: `${
                                (fri.jummahBreak.startMinutes - timelineStartMins) * PX_PER_MIN
                              }px`,
                              height: `${fri.jummahBreak.durationMinutes * PX_PER_MIN}px`
                            }}
                            className="absolute inset-x-0 z-10 bg-[#fef3c7]/65 border-y border-[#d97706]/35 flex flex-col items-center justify-center text-center px-2 pointer-events-none overflow-hidden"
                          >
                            <div className="w-full inline-flex items-center justify-center gap-1 text-[10.5px] font-semibold text-[#92400e]">
                              <Coffee className="w-3 h-3 text-[#d97706] shrink-0" />
                              <span className="truncate">Jummah Break</span>
                            </div>
                            <span className="w-full text-[9.5px] font-mono-tabular text-[#92400e]/80 truncate">
                              {fri.jummahBreak.startTime24}–{fri.jummahBreak.endTime24}
                            </span>
                          </div>
                        )}

                        {/* Friday Half-Day Closed Band */}
                        {showFridayClosedBand && (
                          <div
                            style={{
                              top: `${
                                (fri.jummahBreak.startMinutes - timelineStartMins) * PX_PER_MIN
                              }px`,
                              height: `${
                                (timelineEndMins - fri.jummahBreak.startMinutes) * PX_PER_MIN
                              }px`
                            }}
                            className="absolute inset-x-0 z-10 bg-[#fcf7f1]/92 border-t border-dashed border-[#062b42]/18 flex flex-col items-center justify-center text-center px-2 pointer-events-none overflow-hidden"
                          >
                            <span className="w-full text-[10.5px] font-semibold text-[#062b42]/68 truncate">
                              Closed (Jummah)
                            </span>
                            <span className="w-full text-[9.5px] font-mono-tabular text-[#062b42]/50 truncate">
                              From {fri.closingTime24}
                            </span>
                          </div>
                        )}

                        {/* Instructor Unavailable Overlays */}
                        {effectivePerspective === 'instructor' &&
                          currentInstructorObj?.unavailableSlots
                            .filter(u => u.day === day)
                            .map((u, uIdx) => {
                              const matchedSlot = dynamicSlots.find(s => s.period === u.timeSlot);
                              const uStart = matchedSlot?.startMinutes ?? 540;
                              const uEnd = matchedSlot?.lectureEndMinutes ?? uStart + 50;
                              return (
                                <div
                                  key={`unavail-${day}-${uIdx}`}
                                  style={{
                                    top: `${(uStart - timelineStartMins) * PX_PER_MIN}px`,
                                    height: `${Math.max(24, (uEnd - uStart) * PX_PER_MIN)}px`
                                  }}
                                  className="absolute inset-x-1 z-10 rounded-xl bg-[#f3e6d6]/70 border border-dashed border-[#062b42]/22 flex items-center justify-center text-[9.5px] font-medium text-[#062b42]/65 pointer-events-none"
                                >
                                  Unavailable
                                </div>
                              );
                            })}

                        {/* Exact Time-Scaled Session Cards with Side-by-Side Overlap Lanes */}
                        {positionedItems.map(item => {
                          const {
                            cls,
                            laneIndex,
                            laneCount,
                            startMinutes,
                            endMinutes,
                            durationMinutes,
                            startTime24,
                            endTime24
                          } = item;
                          const pastel = getCoursePastel(cls.code);
                          const isExt = Boolean(cls.isExtendedLecture) || isExtendedLectureSession(cls);
                          const isLab = !isExt && isLabSession(cls);
                          const topPx = (startMinutes - timelineStartMins) * PX_PER_MIN + 1;
                          const heightPx = Math.max(
                            46,
                            (endMinutes - startMinutes) * PX_PER_MIN - 2
                          );
                          const isTallBlock = heightPx >= 120;
                          const isNarrowLane = laneCount >= 2 || matrixColumns.length >= 7;

                          return (
                            <div
                              key={cls.id}
                              draggable={isAdmin}
                              onDragStart={
                                isAdmin
                                  ? e => {
                                      e.dataTransfer.setData('text/plain', cls.id);
                                      setDraggedClassItem(cls);
                                    }
                                  : undefined
                              }
                              onDragEnd={
                                isAdmin
                                  ? () => {
                                      setDraggedClassItem(null);
                                      setDragOverCellKey(null);
                                    }
                                  : undefined
                              }
                              onClick={() => handleClassClick(cls)}
                              style={{
                                top: `${topPx}px`,
                                height: `${heightPx}px`,
                                left: `calc(${(laneIndex / laneCount) * 100}% + 3px)`,
                                width: `calc(${100 / laneCount}% - 6px)`,
                                backgroundColor: pastel.bg,
                                borderColor: cls.hasConflict ? '#dc2626' : pastel.border
                              }}
                              className={`absolute z-20 rounded-xl border text-[#062b42] flex flex-col justify-between transition-[transform,box-shadow,filter] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:z-30 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-12px_rgba(6,43,66,0.3)] active:scale-[0.98] overflow-hidden ${
                                isNarrowLane ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                              } ${cls.hasConflict ? 'ring-2 ring-[#dc2626]' : ''} ${
                                isExt
                                  ? 'shadow-[inset_0_3px_0_0_#ff4a22]'
                                  : isLab
                                  ? 'shadow-[inset_0_3px_0_0_#062b42]'
                                  : ''
                              } ${isAdmin ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
                              title={`${cls.code} — ${cls.title} (${startTime24}–${endTime24}, ${durationMinutes}m${isExt ? ', Extended Lecture' : ''})\nInstructor: ${cls.prof}${
                                isLab && cls.labEngineerName
                                  ? `\nLab Engineer: ${cls.labEngineerName}`
                                  : ''
                              }\nRoom: ${cls.room} · ${cls.cohort}`}
                            >
                              {/* Header Meta */}
                              <div className="flex items-center justify-between gap-1 text-[9.5px] font-mono-tabular font-bold text-[#062b42] min-w-0">
                                <span className="inline-flex items-center gap-1 truncate">
                                  {isAdmin && !isNarrowLane && (
                                    <GripVertical className="w-2.5 h-2.5 text-[#062b42]/45 shrink-0" />
                                  )}
                                  <span className="truncate">{cls.code}</span>
                                  {(!isNarrowLane || col.isReducedFriday) && (
                                    <span
                                      className={`shrink-0 ${
                                        isExt
                                          ? 'px-1.5 py-0.2 rounded-full bg-[#ff4a22] text-white text-[8.5px]'
                                          : isLab
                                          ? 'px-1.5 py-0.2 rounded-full bg-[#062b42] text-[#f9f0e5] text-[8.5px]'
                                          : col.isReducedFriday
                                          ? 'px-1 py-0.2 rounded bg-[#fef3c7] text-[#92400e] text-[8.5px] font-semibold'
                                          : 'text-[#062b42]/72 font-medium'
                                      }`}
                                    >
                                      {isExt
                                        ? cls.isSplitExtendedLecture
                                          ? `EXT ${durationMinutes}m`
                                          : `EXT LEC ${durationMinutes}m`
                                        : isLab
                                        ? cls.isSplitLab || col.isReducedFriday
                                          ? `LAB ${durationMinutes}m`
                                          : 'LAB'
                                        : `${durationMinutes}m`}
                                    </span>
                                  )}
                                  {cls.isElectiveGroup && !isNarrowLane && (
                                    <span className="px-1 py-0.2 rounded-full bg-[#5300ff]/14 text-[#5300ff] text-[8px] font-bold shrink-0">
                                      ELEC
                                    </span>
                                  )}
                                </span>
                                <span className="inline-flex items-center gap-0.5 shrink-0">
                                  {roleScheduleChanges[cls.id] && (
                                    <span
                                      className="w-2 h-2 rounded-full bg-[#ff4a22] shrink-0"
                                      title={`Schedule updated: ${roleScheduleChanges[cls.id].changeType}`}
                                    />
                                  )}
                                  {cls.hasConflict && (
                                    <AlertCircle className="w-2.5 h-2.5 text-[#dc2626] shrink-0" />
                                  )}
                                  {cls.isLocked && <Lock className="w-2.5 h-2.5 text-[#062b42] shrink-0" />}
                                </span>
                              </div>

                              {/* Course Title */}
                              <div
                                className={`${
                                  isTallBlock
                                    ? 'font-serif-editorial text-xs sm:text-[13px] font-semibold line-clamp-3 my-auto py-1'
                                    : 'font-semibold text-[10.5px] leading-tight line-clamp-2'
                                } text-[#062b42] break-words`}
                              >
                                {cls.title}
                              </div>

                              {/* Footer: Staff + Room + Exact Time */}
                              <div className="pt-1 border-t border-[#062b42]/12 text-[9px] text-[#062b42]/84 leading-tight space-y-0.5 min-w-0">
                                <div className="truncate font-medium">
                                  {effectivePerspective === 'instructor' ? cls.cohort : cls.prof}
                                </div>
                                {isLab && cls.labEngineerName && (isTallBlock || heightPx >= 72) && (
                                  <div className="truncate text-[#062b42]/76">
                                    Eng:{' '}
                                    <strong className="font-semibold">{cls.labEngineerName}</strong>
                                  </div>
                                )}
                                <div className="flex items-center justify-between gap-1 font-mono-tabular font-semibold text-[#062b42] min-w-0">
                                  <span className="truncate">
                                    {cls.room}
                                    {effectivePerspective === 'master' ? ` · ${cls.cohort}` : ''}
                                  </span>
                                  {(!isNarrowLane || col.isReducedFriday) && (
                                    <span className="shrink-0 text-[8.5px] text-[#062b42]/72">
                                      {startTime24}–{endTime24}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
        </div>
      )}

      {/* Class Inspector & Contextual Editing Modal */}
      <ClassDetailsModal
        classItem={selectedClass}
        onClose={() => setSelectedClass(null)}
        canEdit={isAdmin}
      />

      {/* Conflict Inspector & Resolution Modal */}
      <Modal
        open={Boolean(conflictDialogData)}
        onClose={() => {
          if (!isMutatingSlot) setConflictDialogData(null);
        }}
        size="lg"
        title="Timetable Conflict Inspector"
        subtitle="Review detected resource collisions before swapping or overriding"
        footer={
          conflictDialogData && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isMutatingSlot}
                onClick={() => setConflictDialogData(null)}
              >
                Cancel
              </Button>
              {conflictDialogData.conflictingItem && (
                <Button
                  type="button"
                  variant="primary"
                  fillStyle="filled"
                  size="sm"
                  loading={isMutatingSlot}
                  loadingText="Swapping..."
                  onClick={handleSwapConflictingClass}
                  leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
                >
                  Swap With Existing
                </Button>
              )}
              <Button
                type="button"
                variant="destructive"
                fillStyle="filled"
                size="sm"
                loading={isMutatingSlot}
                loadingText="Moving..."
                onClick={handleConfirmOverrideMove}
              >
                Override &amp; Move
              </Button>
            </>
          )
        }
      >
        {conflictDialogData && (
          <div className="space-y-4">
            <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/10 bg-[#fcf7f1] text-xs">
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-[#062b42]/65 font-medium">Dragged Session</span>
                <span className="font-mono-tabular font-semibold text-[#062b42] text-right">
                  {conflictDialogData.sourceItem.code} · {conflictDialogData.sourceItem.title}
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-[#062b42]/65 font-medium">Target Slot</span>
                <span className="font-mono-tabular font-semibold text-[#062b42]">
                  {conflictDialogData.targetDay} · {conflictDialogData.targetPeriod}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/62">
                Constraints &amp; Collisions ({conflictDialogData.conflicts.length})
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {conflictDialogData.conflicts.map((c, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-xl text-xs flex items-start gap-2.5 border ${
                      c.severity === 'hard'
                        ? 'bg-[#fee2e2]/85 border-[#dc2626]/32 text-[#991b1b]'
                        : 'bg-[#fef3c7]/80 border-[#d97706]/35 text-[#92400e]'
                    }`}
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="leading-snug">
                      <Badge tone={c.severity === 'hard' ? 'error' : 'warning'} className="mr-1.5">
                        {c.type}
                      </Badge>
                      {c.message}
                    </div>
                  </div>
                ))}
                {conflictDialogData.conflictingItem && (
                  <div className="p-3 rounded-xl text-xs flex items-start gap-2.5 border border-[#062b42]/14 bg-[#f9f0e5] text-[#062b42]">
                    <ArrowRightLeft className="w-4 h-4 shrink-0 mt-0.5 text-[#ff4a22]" />
                    <div className="leading-snug">
                      Occupied by{' '}
                      <strong>
                        {conflictDialogData.conflictingItem.code} ·{' '}
                        {conflictDialogData.conflictingItem.title}
                      </strong>{' '}
                      ({conflictDialogData.conflictingItem.prof}).
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Swap Confirmation Modal */}
      <Modal
        open={Boolean(swapDialogData)}
        onClose={() => {
          if (!isMutatingSlot) setSwapDialogData(null);
        }}
        size="lg"
        title="Confirm Position Swap"
        subtitle="Review slot exchange and constraint validation before committing to Supabase"
        footer={
          swapDialogData && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isMutatingSlot}
                onClick={() => setSwapDialogData(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                fillStyle="filled"
                size="sm"
                loading={isMutatingSlot}
                loadingText="Swapping..."
                onClick={handleConfirmSwap}
                leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
              >
                Confirm Swap
              </Button>
            </>
          )
        }
      >
        {swapDialogData && (
          <div className="space-y-4">
            <div className="border border-[#062b42]/12 rounded-2xl bg-[#fcf7f1] grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10 text-xs overflow-hidden">
              <div className="p-4 space-y-1">
                <div className="text-[10.5px] uppercase font-semibold tracking-[0.07em] text-[#062b42]/58">
                  Session A
                </div>
                <div className="font-mono-tabular font-bold text-[#062b42]">
                  {swapDialogData.itemA.code}
                </div>
                <div className="font-medium text-[#062b42]">{swapDialogData.itemA.title}</div>
                <div className="text-[11px] text-[#062b42]/68 font-mono-tabular pt-1">
                  From: {swapDialogData.itemA.day} · {swapDialogData.itemA.time}
                </div>
                <div className="text-[11px] font-semibold text-[#ff4a22] font-mono-tabular">
                  To: {swapDialogData.itemB.day} · {swapDialogData.itemB.time}
                </div>
              </div>

              <div className="p-4 space-y-1">
                <div className="text-[10.5px] uppercase font-semibold tracking-[0.07em] text-[#062b42]/58">
                  Session B
                </div>
                <div className="font-mono-tabular font-bold text-[#062b42]">
                  {swapDialogData.itemB.code}
                </div>
                <div className="font-medium text-[#062b42]">{swapDialogData.itemB.title}</div>
                <div className="text-[11px] text-[#062b42]/68 font-mono-tabular pt-1">
                  From: {swapDialogData.itemB.day} · {swapDialogData.itemB.time}
                </div>
                <div className="text-[11px] font-semibold text-[#ff4a22] font-mono-tabular">
                  To: {swapDialogData.itemA.day} · {swapDialogData.itemA.time}
                </div>
              </div>
            </div>

            {(swapDialogData.conflictsA.length > 0 || swapDialogData.conflictsB.length > 0) && (
              <div className="p-3.5 rounded-2xl bg-[#fef3c7]/80 border border-[#d97706]/35 text-xs text-[#92400e] space-y-1.5">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#d97706]" />
                  <span>Validation Warnings</span>
                </div>
                <ul className="list-disc list-inside text-[11px] space-y-0.5">
                  {swapDialogData.conflictsA.map((c, i) => (
                    <li key={`a-${i}`}>[Session A] {c.message}</li>
                  ))}
                  {swapDialogData.conflictsB.map((c, i) => (
                    <li key={`b-${i}`}>[Session B] {c.message}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
