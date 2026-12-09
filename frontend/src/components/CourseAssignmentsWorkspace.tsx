import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  FlaskConical,
  History,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  UserCheck,
  X,
  MoreHorizontal
} from 'lucide-react';
import { RouteType } from './SmartGridNav';
import { ElectiveGroupsPanel } from './ElectiveGroupsPanel';
import { showAppPopup } from './ToastPopupHost';
import { institutionalStore } from '../data/store';
import { getAuthorizedDepartmentId, isDepartmentAdminRole } from '../utils/userTimetableScope';
import { TableSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Card,
  DropdownMenu,
  EmptyState,
  IconButton,
  MetricCard,
  Modal,
  PageHeader,
  ProgressBar,
  SearchInput,
  SegmentedTabs,
  Select
} from './ui';
import {
  applyBulkAssignmentApi,
  AssignmentApiError,
  assignSectionsToCourseApi,
  AuthenticatedVotingUser,
  clearOfferingAssignmentApi,
  copySectionAssignmentsApi,
  fetchAssignmentHistoryApi,
  fetchAssignmentWorkspaceApi,
  fetchInstitutionWorkspace,
  previewBulkAssignmentApi,
  saveOfferingAssignmentApi,
  syncAssignmentOfferingsApi,
  validateOfferingAssignmentApi
} from '../services/votingApi';
import type {
  AssignmentLaboratoryDTO,
  AssignmentOfferingDTO,
  AssignmentTimetableImpactDTO,
  AssignmentValidationResultDTO,
  AssignmentWorkspaceResponseDTO,
  BulkPreviewResponseDTO,
  CopySectionResponseDTO,
  StaffWorkloadDTO
} from '../types/institutional';

interface CourseAssignmentsWorkspaceProps {
  currentUser: AuthenticatedVotingUser;
  onNavigate: (route: RouteType) => void;
}

type WorkspaceTab = 'offerings' | 'elective_groups' | 'workload' | 'history';
type SortField = 'course' | 'section' | 'hours' | 'status';

interface PendingImpactConfirm {
  mode: 'single' | 'clear_single' | 'bulk' | 'copy' | 'clear_bulk' | 'section_assign';
  title: string;
  description: string;
  affectedVersions?: Array<{ versionId: string; name: string; status: string }>;
  affectedCount?: number;
}

const STATUS_META: Record<
  AssignmentOfferingDTO['assignmentStatus'],
  {
    label: string;
    colorClass: string;
    badgeVariant: 'success' | 'warning' | 'error' | 'neutral';
    sortRank: number;
  }
> = {
  assigned: {
    label: 'Assigned',
    colorClass: 'text-[#16a34a]',
    badgeVariant: 'success',
    sortRank: 4
  },
  partial: {
    label: 'Partial',
    colorClass: 'text-[#d97706]',
    badgeVariant: 'warning',
    sortRank: 2
  },
  invalid: {
    label: 'Invalid',
    colorClass: 'text-[#dc2626]',
    badgeVariant: 'error',
    sortRank: 1
  },
  unassigned: {
    label: 'Unassigned',
    colorClass: 'text-[#6c7c89]',
    badgeVariant: 'neutral',
    sortRank: 3
  }
};

export const CourseAssignmentsWorkspace: React.FC<CourseAssignmentsWorkspaceProps> = ({
  currentUser,
  onNavigate
}) => {
  const institutionId =
    currentUser.institutionId || institutionalStore.getCurrentInstitutionId();
  const isDeptAdmin = isDepartmentAdminRole(currentUser);
  const authorizedDeptId = getAuthorizedDepartmentId(currentUser);

  // Workspace API data & loading states
  const [workspace, setWorkspace] = useState<AssignmentWorkspaceResponseDTO | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // Navigation tabs
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('offerings');

  // Cascading hierarchy & table filters
  const [termFilter, setTermFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'all'
  );
  const [cohortFilter, setCohortFilter] = useState('all');
  const [programFilter, setProgramFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [componentFilter, setComponentFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('status');
  const [sortAsc, setSortAsc] = useState(true);

  // Multi-select checkboxes
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Section-Based Assignment Builder state (1. Term -> 2. Dept/Program -> 3. Batch -> 4. Course -> 5. Sections -> 6/7. Instructor / Lab Engineer)
  const [builderOfferingsPool, setBuilderOfferingsPool] = useState<AssignmentOfferingDTO[]>([]);
  const [builderTermId, setBuilderTermId] = useState('');
  const [builderDeptId, setBuilderDeptId] = useState(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : ''
  );
  const [builderProgramId, setBuilderProgramId] = useState('');
  const [builderBatchId, setBuilderBatchId] = useState('');
  const [builderCourseId, setBuilderCourseId] = useState('');
  const [builderSelectedSectionIds, setBuilderSelectedSectionIds] = useState<string[]>([]);
  const [builderInstructorId, setBuilderInstructorId] = useState('');
  const [builderLabEngineerId, setBuilderLabEngineerId] = useState('');
  const [builderAssignedLabId, setBuilderAssignedLabId] = useState('');
  const [builderAllowOverride, setBuilderAllowOverride] = useState(false);
  const [isAssigningSections, setIsAssigningSections] = useState<'instructor' | 'lab' | 'clear' | null>(null);
  const [pendingSectionPayload, setPendingSectionPayload] = useState<
    Parameters<typeof assignSectionsToCourseApi>[1] | null
  >(null);

  // Detail Drawer State (preserving edits on failed save)
  const [activeOfferingId, setActiveOfferingId] = useState<string | null>(null);
  const [draftInstructorId, setDraftInstructorId] = useState<string>('');
  const [draftLabEngineerId, setDraftDraftLabEngineerId] = useState<string>('');
  const [draftAssignedLabId, setDraftAssignedLabId] = useState<string>('');
  const [allowWorkloadOverride, setAllowWorkloadOverride] = useState(false);
  const [staffPickerMode, setStaffPickerMode] = useState<'lecture' | 'lab' | null>(null);
  const [staffPickerSearch, setStaffPickerSearch] = useState('');
  const [liveValidation, setLiveValidation] = useState<
    | (AssignmentValidationResultDTO & {
        updatedWorkloadPreview?: {
          instructor?: StaffWorkloadDTO | null;
          labEngineer?: StaffWorkloadDTO | null;
        };
      })
    | null
  >(null);
  const [isValidating, setIsValidating] = useState(false);
  const [isSavingSingle, setIsSavingSingle] = useState(false);

  // Bulk Assign Modal
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkInstructorId, setBulkInstructorId] = useState('');
  const [bulkLabEngineerId, setBulkLabEngineerId] = useState('');
  const [bulkAssignedLabId, setBulkAssignedLabId] = useState('');
  const [bulkOverwrite, setBulkOverwrite] = useState(false);
  const [bulkAllowOverride, setBulkAllowOverride] = useState(false);
  const [bulkPreview, setBulkPreview] = useState<BulkPreviewResponseDTO | null>(null);
  const [isLoadingBulkPreview, setIsLoadingBulkPreview] = useState(false);
  const [isApplyingBulk, setIsApplyingBulk] = useState(false);

  // Copy Section Modal
  const [showCopyModal, setShowCopyModal] = useState(false);
  const [copySourceSectionId, setCopySourceSectionId] = useState('');
  const [copyTargetSectionIds, setCopyTargetSectionIds] = useState<string[]>([]);
  const [copyOverwrite, setCopyOverwrite] = useState(false);
  const [copyAllowOverride, setCopyAllowOverride] = useState(false);
  const [copyPreview, setCopyPreview] = useState<CopySectionResponseDTO | null>(null);
  const [isLoadingCopyPreview, setIsLoadingCopyPreview] = useState(false);
  const [isApplyingCopy, setIsApplyingCopy] = useState(false);
  const [isClearingBulk, setIsClearingBulk] = useState(false);

  // Timetable Impact Confirmation Modal (HTTP 409)
  const [impactConfirm, setImpactConfirm] = useState<PendingImpactConfirm | null>(null);

  // Staff Workload Overview tab filters & detail
  const [workloadDeptFilter, setWorkloadDeptFilter] = useState(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'all'
  );
  const [workloadRoleFilter, setWorkloadRoleFilter] = useState('all');
  const [workloadSearch, setWorkloadSearch] = useState('');
  const [selectedStaffForDetail, setSelectedStaffForDetail] = useState<StaffWorkloadDTO | null>(null);

  // Assignment History tab state
  const [historyRows, setHistoryRows] = useState<
    Array<{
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
    }>
  >([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const syncStoreWithInstitution = useCallback(async () => {
    try {
      const ws = await fetchInstitutionWorkspace(currentUser, institutionId);
      institutionalStore.hydrateFromWorkspacePayload(institutionId, ws, currentUser.id);
    } catch {
      // Non-fatal background store refresh
    }
  }, [currentUser, institutionId]);

  const loadWorkspace = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setLoadError(null);
      try {
        const hasFilters =
          termFilter !== 'all' ||
          deptFilter !== 'all' ||
          cohortFilter !== 'all' ||
          programFilter !== 'all' ||
          sectionFilter !== 'all' ||
          statusFilter !== 'all' ||
          componentFilter !== 'all' ||
          Boolean(searchQuery.trim());

        const filteredPromise = fetchAssignmentWorkspaceApi(currentUser, {
          universityId: institutionId,
          termId: termFilter !== 'all' ? termFilter : undefined,
          departmentId: deptFilter !== 'all' ? deptFilter : undefined,
          cohortCode: cohortFilter !== 'all' ? cohortFilter : undefined,
          programId: programFilter !== 'all' ? programFilter : undefined,
          sectionId: sectionFilter !== 'all' ? sectionFilter : undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          componentType: componentFilter !== 'all' ? componentFilter : undefined,
          search: searchQuery.trim() || undefined
        });
        const fullPoolPromise = hasFilters
          ? fetchAssignmentWorkspaceApi(currentUser, {
              universityId: institutionId,
              departmentId: isDeptAdmin && authorizedDeptId ? authorizedDeptId : undefined
            })
          : null;

        const [res, fullRes] = await Promise.all([
          filteredPromise,
          fullPoolPromise ?? Promise.resolve(null)
        ]);
        setWorkspace(res);
        setBuilderOfferingsPool(fullRes ? fullRes.offerings : res.offerings);
        setSelectedIds(prev => prev.filter(id => res.offerings.some(o => o.id === id)));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load Course Assignment Workspace.';
        setLoadError(msg);
      } finally {
        setIsLoading(false);
      }
    },
    [
      currentUser,
      institutionId,
      isDeptAdmin,
      authorizedDeptId,
      termFilter,
      deptFilter,
      cohortFilter,
      programFilter,
      sectionFilter,
      statusFilter,
      componentFilter,
      searchQuery
    ]
  );

  useEffect(() => {
    if (isDeptAdmin && authorizedDeptId) {
      if (deptFilter !== authorizedDeptId) setDeptFilter(authorizedDeptId);
      if (workloadDeptFilter !== authorizedDeptId) setWorkloadDeptFilter(authorizedDeptId);
      if (builderDeptId !== authorizedDeptId) setBuilderDeptId(authorizedDeptId);
    }
  }, [isDeptAdmin, authorizedDeptId, deptFilter, workloadDeptFilter, builderDeptId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const loadHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const res = await fetchAssignmentHistoryApi(currentUser, institutionId);
      setHistoryRows(res.history || []);
    } catch (err) {
      showAppPopup({
        title: 'History Unavailable',
        message: err instanceof Error ? err.message : 'Failed to load assignment history.',
        variant: 'error'
      });
    } finally {
      setIsLoadingHistory(false);
    }
  }, [currentUser, institutionId]);

  useEffect(() => {
    if (activeTab === 'history') {
      void loadHistory();
    }
  }, [activeTab, loadHistory]);

  useEffect(() => {
    if (!activeOfferingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveOfferingId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeOfferingId]);

  // Cascading dropdown options derived from workspace hierarchy
  const hierarchy = workspace?.hierarchy;
  const availableCohorts = useMemo(() => {
    if (!hierarchy) return [];
    const matching = hierarchy.sections.filter(
      s => deptFilter === 'all' || s.departmentId === deptFilter
    );
    return Array.from(new Set(matching.map(s => s.cohortCode).filter(Boolean))).sort();
  }, [hierarchy, deptFilter]);

  const availablePrograms = useMemo(() => {
    if (!hierarchy) return [];
    return hierarchy.programs.filter(
      p => deptFilter === 'all' || p.departmentId === deptFilter
    );
  }, [hierarchy, deptFilter]);

  const availableSections = useMemo(() => {
    if (!hierarchy) return [];
    return hierarchy.sections.filter(s => {
      if (deptFilter !== 'all' && s.departmentId !== deptFilter) return false;
      if (cohortFilter !== 'all' && s.cohortCode !== cohortFilter) return false;
      if (programFilter !== 'all' && s.programId !== programFilter) return false;
      return true;
    });
  }, [hierarchy, deptFilter, cohortFilter, programFilter]);

  // Section-Based Assignment Builder cascading data
  useEffect(() => {
    if (!hierarchy) return;
    if (!builderTermId && hierarchy.terms.length > 0) {
      setBuilderTermId(hierarchy.terms[0].id);
    }
    if (!builderDeptId && !isDeptAdmin && hierarchy.departments.length > 0) {
      setBuilderDeptId(hierarchy.departments[0].id);
    }
  }, [hierarchy, builderTermId, builderDeptId, isDeptAdmin]);

  const builderPrograms = useMemo(() => {
    if (!hierarchy) return [];
    return hierarchy.programs.filter(p => !builderDeptId || p.departmentId === builderDeptId);
  }, [hierarchy, builderDeptId]);

  const builderBatches = useMemo(() => {
    if (!hierarchy) return [];
    const rawBatches = hierarchy.academicBatches || [];
    return rawBatches.filter(b => {
      if (builderDeptId && b.departmentId && b.departmentId !== builderDeptId) return false;
      if (builderProgramId && b.programId && b.programId !== builderProgramId) return false;
      return true;
    });
  }, [hierarchy, builderDeptId, builderProgramId]);

  const builderCourses = useMemo(() => {
    if (!hierarchy) return [];
    return (hierarchy.courses || []).filter(c => {
      if (builderDeptId && c.departmentId && c.departmentId !== builderDeptId) return false;
      if (builderProgramId && c.programId && c.programId !== builderProgramId) return false;
      return true;
    });
  }, [hierarchy, builderDeptId, builderProgramId]);

  const selectedBuilderCourse = useMemo(
    () => (hierarchy?.courses || []).find(c => c.id === builderCourseId) || null,
    [hierarchy, builderCourseId]
  );

  const builderBatchSections = useMemo(() => {
    if (!hierarchy || !builderBatchId) return [];
    const targetBatch = (hierarchy.academicBatches || []).find(b => b.id === builderBatchId);
    return hierarchy.sections
      .filter(s => {
        if (s.academicBatchId) return s.academicBatchId === builderBatchId;
        if (!targetBatch) return false;
        const codeMatch = (s.batchCode || s.cohortCode || '').toUpperCase() === targetBatch.batchCode.toUpperCase();
        const progMatch = !targetBatch.programId || !s.programId || s.programId === targetBatch.programId;
        return codeMatch && progMatch;
      })
      .sort((a, b) => a.sectionCode.localeCompare(b.sectionCode, undefined, { numeric: true }));
  }, [hierarchy, builderBatchId]);

  const builderOfferingBySectionId = useMemo(() => {
    const map = new Map<string, AssignmentOfferingDTO>();
    if (!builderCourseId) return map;
    for (const off of builderOfferingsPool) {
      if (off.courseId !== builderCourseId) continue;
      if (builderTermId && off.termId && off.termId !== builderTermId) continue;
      map.set(off.batchId, off);
    }
    return map;
  }, [builderOfferingsPool, builderCourseId, builderTermId]);

  const selectedCourseAllOfferings = useMemo(() => {
    if (!builderCourseId) return [];
    return builderOfferingsPool
      .filter(o => o.courseId === builderCourseId && (!builderTermId || !o.termId || o.termId === builderTermId))
      .sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel, undefined, { numeric: true }));
  }, [builderOfferingsPool, builderCourseId, builderTermId]);

  const executeSectionAssignment = async (
    payload: Parameters<typeof assignSectionsToCourseApi>[1],
    actionKind: 'instructor' | 'lab' | 'clear'
  ) => {
    setIsAssigningSections(actionKind);
    try {
      const res = await assignSectionsToCourseApi(currentUser, payload);
      setImpactConfirm(null);
      setPendingSectionPayload(null);
      showAppPopup({
        title: actionKind === 'clear' ? 'Section Assignment Removed' : 'Section Assignments Saved',
        message: res.message,
        variant: actionKind === 'clear' ? 'info' : 'success'
      });
      await loadWorkspace(true);
      void syncStoreWithInstitution().catch(() => {});
    } catch (err) {
      if (err instanceof AssignmentApiError && err.status === 409 && err.data?.requiresConfirmation) {
        setPendingSectionPayload(payload);
        setImpactConfirm({
          mode: 'section_assign',
          title: 'Confirm Timetable Impact',
          description: err.message,
          affectedCount: Number(err.data.publishedImpactCount || payload.batchIds.length)
        });
      } else {
        showAppPopup({
          title: 'Section Assignment Blocked',
          message: err instanceof Error ? err.message : 'Unable to save section assignments.',
          variant: 'error'
        });
      }
    } finally {
      setIsAssigningSections(null);
    }
  };

  const handleAssignBuilderInstructor = () => {
    if (!builderCourseId || builderSelectedSectionIds.length === 0 || !builderInstructorId) return;
    void executeSectionAssignment(
      {
        universityId: institutionId,
        termId: builderTermId || undefined,
        courseId: builderCourseId,
        batchIds: builderSelectedSectionIds,
        instructorId: builderInstructorId,
        allowWorkloadOverride: builderAllowOverride
      },
      'instructor'
    );
  };

  const handleAssignBuilderLabEngineer = () => {
    if (!builderCourseId || builderSelectedSectionIds.length === 0) return;
    if (!builderLabEngineerId && !builderAssignedLabId) return;
    const payload: Parameters<typeof assignSectionsToCourseApi>[1] = {
      universityId: institutionId,
      termId: builderTermId || undefined,
      courseId: builderCourseId,
      batchIds: builderSelectedSectionIds,
      allowWorkloadOverride: builderAllowOverride
    };
    if (builderLabEngineerId) payload.labEngineerId = builderLabEngineerId;
    if (builderAssignedLabId) payload.assignedLabId = builderAssignedLabId;
    void executeSectionAssignment(payload, 'lab');
  };

  const handleRemoveSectionStaffRole = (batchId: string, role: 'instructorId' | 'labEngineerId') => {
    if (!builderCourseId) return;
    void executeSectionAssignment(
      {
        universityId: institutionId,
        termId: builderTermId || undefined,
        courseId: builderCourseId,
        batchIds: [batchId],
        ...(role === 'instructorId' ? { instructorId: null } : { labEngineerId: null })
      },
      'clear'
    );
  };

  // Reset downstream filters smoothly when upstream changes
  const handleDepartmentChange = (val: string) => {
    if (isDeptAdmin && authorizedDeptId) return;
    setDeptFilter(val);
    setCohortFilter('all');
    setProgramFilter('all');
    setSectionFilter('all');
  };
  const handleCohortChange = (val: string) => {
    setCohortFilter(val);
    setSectionFilter('all');
  };
  const handleProgramChange = (val: string) => {
    setProgramFilter(val);
    setSectionFilter('all');
  };

  // Sorted offerings
  const sortedOfferings = useMemo(() => {
    const items = [...(workspace?.offerings || [])];
    items.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'course') {
        cmp = a.courseCode.localeCompare(b.courseCode);
      } else if (sortField === 'section') {
        cmp = a.sectionLabel.localeCompare(b.sectionLabel);
      } else if (sortField === 'hours') {
        cmp = a.totalWeeklyHours - b.totalWeeklyHours;
      } else {
        cmp =
          STATUS_META[a.assignmentStatus].sortRank -
          STATUS_META[b.assignmentStatus].sortRank;
      }
      if (cmp === 0) cmp = a.courseCode.localeCompare(b.courseCode);
      return sortAsc ? cmp : -cmp;
    });
    return items;
  }, [workspace?.offerings, sortField, sortAsc]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const activeOffering = useMemo(
    () => workspace?.offerings.find(o => o.id === activeOfferingId) || null,
    [workspace?.offerings, activeOfferingId]
  );

  // Open Detail Drawer for an offering
  const openOfferingDrawer = (offering: AssignmentOfferingDTO) => {
    setActiveOfferingId(offering.id);
    setDraftInstructorId(offering.instructorId || '');
    setDraftDraftLabEngineerId(offering.labEngineerId || '');
    setDraftAssignedLabId(offering.assignedLabId || '');
    setAllowWorkloadOverride(false);
    setStaffPickerMode(null);
    setStaffPickerSearch('');
    setLiveValidation({
      valid: offering.valid,
      staffReady: offering.staffReady,
      status: offering.assignmentStatus,
      errors: offering.validationErrors,
      warnings: offering.validationWarnings,
      missingFields: offering.missingFields,
      timetableImpact: offering.timetableImpact
    });
  };

  // Dry-run live validation whenever drawer selections change
  const runDryValidation = useCallback(
    async (
      offeringId: string,
      instId: string,
      engId: string,
      labId: string,
      overrideCap: boolean
    ) => {
      setIsValidating(true);
      try {
        const res = await validateOfferingAssignmentApi(currentUser, {
          universityId: institutionId,
          offeringId,
          instructorId: instId || null,
          labEngineerId: engId || null,
          assignedLabId: labId || null,
          allowWorkloadOverride: overrideCap
        });
        setLiveValidation(res);
      } catch (err) {
        showAppPopup({
          title: 'Validation Check Failed',
          message: err instanceof Error ? err.message : 'Unable to validate assignment.',
          variant: 'error'
        });
      } finally {
        setIsValidating(false);
      }
    },
    [currentUser, institutionId]
  );

  const handleDraftChange = (
    patch: Partial<{
      instructorId: string;
      labEngineerId: string;
      assignedLabId: string;
      allowOverride: boolean;
    }>
  ) => {
    if (!activeOffering) return;
    const nextInst = patch.instructorId !== undefined ? patch.instructorId : draftInstructorId;
    const nextEng = patch.labEngineerId !== undefined ? patch.labEngineerId : draftLabEngineerId;
    const nextLab = patch.assignedLabId !== undefined ? patch.assignedLabId : draftAssignedLabId;
    const nextOv = patch.allowOverride !== undefined ? patch.allowOverride : allowWorkloadOverride;

    if (patch.instructorId !== undefined) setDraftInstructorId(nextInst);
    if (patch.labEngineerId !== undefined) setDraftDraftLabEngineerId(nextEng);
    if (patch.assignedLabId !== undefined) setDraftAssignedLabId(nextLab);
    if (patch.allowOverride !== undefined) setAllowWorkloadOverride(nextOv);

    void runDryValidation(activeOffering.id, nextInst, nextEng, nextLab, nextOv);
  };

  const handleSaveSingle = async (confirmImpact = false) => {
    if (!activeOffering) return;
    const isExt = activeOffering.isExtendedLecture || activeOffering.courseType === 'extended_lecture';
    const needsLab = !isExt && activeOffering.requiresLab;
    setIsSavingSingle(true);
    try {
      await saveOfferingAssignmentApi(currentUser, activeOffering.id, {
        universityId: institutionId,
        instructorId: (activeOffering.requiresLecture || isExt) ? (draftInstructorId || null) : null,
        labEngineerId: needsLab ? (draftLabEngineerId || null) : null,
        assignedLabId: needsLab ? (draftAssignedLabId || null) : null,
        allowWorkloadOverride,
        confirmTimetableImpact: confirmImpact
      });
      setImpactConfirm(null);
      showAppPopup({
        title: 'Assignment Saved',
        message: `${activeOffering.courseCode} (${activeOffering.sectionLabel}) updated cleanly.`,
        variant: 'success'
      });
      await loadWorkspace(true);
      void syncStoreWithInstitution().catch(() => {});
    } catch (err) {
      if (err instanceof AssignmentApiError && err.status === 409 && err.data?.requiresConfirmation) {
        const impact = err.data.timetableImpact as AssignmentTimetableImpactDTO | undefined;
        setImpactConfirm({
          mode: 'single',
          title: 'Confirm Timetable Impact',
          description: err.message,
          affectedVersions: impact?.affectedVersions,
          affectedCount: impact?.affectedEntriesCount
        });
      } else if (err instanceof AssignmentApiError && err.status === 422 && err.data?.validation) {
        setLiveValidation(err.data.validation as AssignmentValidationResultDTO);
        showAppPopup({
          title: 'Validation Blocked Save',
          message: err.message,
          variant: 'error'
        });
      } else {
        showAppPopup({
          title: 'Failed to Save Assignment',
          message: err instanceof Error ? err.message : 'Unable to save assignment.',
          variant: 'error'
        });
      }
    } finally {
      setIsSavingSingle(false);
    }
  };

  const handleClearSingle = async (confirmImpact = false) => {
    if (!activeOffering) return;
    setIsSavingSingle(true);
    try {
      await clearOfferingAssignmentApi(currentUser, {
        universityId: institutionId,
        offeringIds: [activeOffering.id],
        fields: ['instructorId', 'labEngineerId', 'assignedLabId'],
        confirmTimetableImpact: confirmImpact
      });
      setImpactConfirm(null);
      setDraftInstructorId('');
      setDraftDraftLabEngineerId('');
      setDraftAssignedLabId('');
      showAppPopup({
        title: 'Assignment Cleared',
        message: `Cleared staff & lab assignments for ${activeOffering.courseCode} (${activeOffering.sectionLabel}).`,
        variant: 'info'
      });
      await loadWorkspace(true);
      void syncStoreWithInstitution().catch(() => {});
    } catch (err) {
      if (err instanceof AssignmentApiError && err.status === 409 && err.data?.requiresConfirmation) {
        setImpactConfirm({
          mode: 'clear_single',
          title: 'Confirm Clearing Published Offering',
          description: err.message,
          affectedCount: Number(err.data.publishedImpactCount || 1)
        });
      } else {
        showAppPopup({
          title: 'Clear Failed',
          message: err instanceof Error ? err.message : 'Unable to clear assignment.',
          variant: 'error'
        });
      }
    } finally {
      setIsSavingSingle(false);
    }
  };

  const handleSyncOfferings = async () => {
    setIsSyncing(true);
    try {
      const res = await syncAssignmentOfferingsApi(currentUser, {
        universityId: institutionId,
        termId: termFilter !== 'all' ? termFilter : undefined,
        departmentId: deptFilter !== 'all' ? deptFilter : undefined
      });
      showAppPopup({
        title: 'Course Offerings Synchronized',
        message: res.message,
        variant: res.createdCount > 0 ? 'success' : 'info'
      });
      await loadWorkspace(true);
      void syncStoreWithInstitution().catch(() => {});
    } catch (err) {
      showAppPopup({
        title: 'Sync Failed',
        message: err instanceof Error ? err.message : 'Failed to synchronize offerings.',
        variant: 'error'
      });
    } finally {
      setIsSyncing(false);
    }
  };

  // Multi-selection helpers
  const allVisibleSelected =
    sortedOfferings.length > 0 && sortedOfferings.every(o => selectedIds.includes(o.id));
  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      const visSet = new Set(sortedOfferings.map(o => o.id));
      setSelectedIds(prev => prev.filter(id => !visSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...sortedOfferings.map(o => o.id)]);
      setSelectedIds(Array.from(merged));
    }
  };
  const toggleRow = (id: string) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  // Bulk Assign workflow
  const openBulkModal = () => {
    setBulkInstructorId('');
    setBulkLabEngineerId('');
    setBulkAssignedLabId('');
    setBulkOverwrite(false);
    setBulkAllowOverride(false);
    setBulkPreview(null);
    setShowBulkModal(true);
  };

  const handlePreviewBulk = async () => {
    if (!bulkInstructorId && !bulkLabEngineerId && !bulkAssignedLabId) {
      showAppPopup({
        title: 'Select Field to Assign',
        message: 'Choose at least a Lecture Instructor, Lab Engineer, or Specific Lab to preview.',
        variant: 'info'
      });
      return;
    }
    setIsLoadingBulkPreview(true);
    try {
      const res = await previewBulkAssignmentApi(currentUser, {
        universityId: institutionId,
        offeringIds: selectedIds,
        instructorId: bulkInstructorId || null,
        labEngineerId: bulkLabEngineerId || null,
        assignedLabId: bulkAssignedLabId || null,
        overwriteExisting: bulkOverwrite,
        allowWorkloadOverride: bulkAllowOverride
      });
      setBulkPreview(res);
    } catch (err) {
      showAppPopup({
        title: 'Bulk Preview Failed',
        message: err instanceof Error ? err.message : 'Unable to compute bulk preview.',
        variant: 'error'
      });
    } finally {
      setIsLoadingBulkPreview(false);
    }
  };

  const handleApplyBulk = async (confirmImpact = false) => {
    setIsApplyingBulk(true);
    try {
      const res = await applyBulkAssignmentApi(currentUser, {
        universityId: institutionId,
        offeringIds: selectedIds,
        instructorId: bulkInstructorId || null,
        labEngineerId: bulkLabEngineerId || null,
        assignedLabId: bulkAssignedLabId || null,
        overwriteExisting: bulkOverwrite,
        allowWorkloadOverride: bulkAllowOverride,
        confirmTimetableImpact: confirmImpact
      });
      setImpactConfirm(null);
      setShowBulkModal(false);
      setSelectedIds([]);
      showAppPopup({
        title: 'Bulk Assignment Applied',
        message: res.message,
        variant: 'success'
      });
      await loadWorkspace(true);
      void syncStoreWithInstitution().catch(() => {});
    } catch (err) {
      if (err instanceof AssignmentApiError && err.status === 409 && err.data?.requiresConfirmation) {
        setImpactConfirm({
          mode: 'bulk',
          title: 'Confirm Bulk Timetable Impact',
          description: err.message,
          affectedCount: Number(err.data.publishedImpactCount || 0)
        });
      } else {
        showAppPopup({
          title: 'Bulk Apply Blocked',
          message: err instanceof Error ? err.message : 'Unable to apply bulk updates.',
          variant: 'error'
        });
      }
    } finally {
      setIsApplyingBulk(false);
    }
  };

  const handleClearBulk = async (confirmImpact = false) => {
    if (selectedIds.length === 0 || isClearingBulk) return;
    setIsClearingBulk(true);
    try {
      const res = await clearOfferingAssignmentApi(currentUser, {
        universityId: institutionId,
        offeringIds: selectedIds,
        fields: ['instructorId', 'labEngineerId', 'assignedLabId'],
        confirmTimetableImpact: confirmImpact
      });
      setImpactConfirm(null);
      setSelectedIds([]);
      showAppPopup({
        title: 'Selected Assignments Cleared',
        message: res.message,
        variant: 'info'
      });
      await loadWorkspace(true);
      void syncStoreWithInstitution().catch(() => {});
    } catch (err) {
      if (err instanceof AssignmentApiError && err.status === 409 && err.data?.requiresConfirmation) {
        setImpactConfirm({
          mode: 'clear_bulk',
          title: 'Confirm Clearing Published Offerings',
          description: err.message,
          affectedCount: Number(err.data.publishedImpactCount || selectedIds.length)
        });
      } else {
        showAppPopup({
          title: 'Clear Failed',
          message: err instanceof Error ? err.message : 'Unable to clear selected assignments.',
          variant: 'error'
        });
      }
    } finally {
      setIsClearingBulk(false);
    }
  };

  // Copy Section workflow
  const openCopyModal = () => {
    const secs = hierarchy?.sections || [];
    setCopySourceSectionId(secs[0]?.id || '');
    setCopyTargetSectionIds([]);
    setCopyOverwrite(false);
    setCopyAllowOverride(false);
    setCopyPreview(null);
    setShowCopyModal(true);
  };

  const handlePreviewCopy = async () => {
    if (!copySourceSectionId || copyTargetSectionIds.length === 0) {
      showAppPopup({
        title: 'Select Source & Targets',
        message: 'Pick one source section and at least one target section.',
        variant: 'info'
      });
      return;
    }
    setIsLoadingCopyPreview(true);
    try {
      const res = await copySectionAssignmentsApi(currentUser, {
        universityId: institutionId,
        sourceSectionId: copySourceSectionId,
        targetSectionIds: copyTargetSectionIds,
        previewOnly: true,
        overwriteExisting: copyOverwrite,
        allowWorkloadOverride: copyAllowOverride
      });
      setCopyPreview(res);
    } catch (err) {
      showAppPopup({
        title: 'Copy Preview Failed',
        message: err instanceof Error ? err.message : 'Unable to preview section copy.',
        variant: 'error'
      });
    } finally {
      setIsLoadingCopyPreview(false);
    }
  };

  const handleApplyCopy = async (confirmImpact = false) => {
    setIsApplyingCopy(true);
    try {
      const res = await copySectionAssignmentsApi(currentUser, {
        universityId: institutionId,
        sourceSectionId: copySourceSectionId,
        targetSectionIds: copyTargetSectionIds,
        previewOnly: false,
        overwriteExisting: copyOverwrite,
        allowWorkloadOverride: copyAllowOverride,
        confirmTimetableImpact: confirmImpact
      });
      setImpactConfirm(null);
      setShowCopyModal(false);
      showAppPopup({
        title: 'Section Assignments Copied',
        message: res.message || `Copied ${res.copiedCount || 0} assignment(s).`,
        variant: 'success'
      });
      await loadWorkspace(true);
      void syncStoreWithInstitution().catch(() => {});
    } catch (err) {
      if (err instanceof AssignmentApiError && err.status === 409 && err.data?.requiresConfirmation) {
        setImpactConfirm({
          mode: 'copy',
          title: 'Confirm Copy Over Published Schedule',
          description: err.message,
          affectedCount: Number(err.data.publishedImpactCount || 0)
        });
      } else {
        showAppPopup({
          title: 'Copy Blocked',
          message: err instanceof Error ? err.message : 'Unable to copy section assignments.',
          variant: 'error'
        });
      }
    } finally {
      setIsApplyingCopy(false);
    }
  };

  // Filtered staff list for Drawer Picker & Staff Workload Overview
  const staffDirectory = workspace?.staffDirectory || [];
  const laboratories = workspace?.laboratories || [];

  const filteredPickerStaff = useMemo(() => {
    if (!staffPickerMode) return [];
    const q = staffPickerSearch.trim().toLowerCase();
    return staffDirectory
      .filter(s => {
        if (staffPickerMode === 'lecture' && s.staffRole !== 'faculty') return false;
        if (staffPickerMode === 'lab' && s.staffRole !== 'lab_engineer') return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          (s.email || '').toLowerCase().includes(q) ||
          (s.staffCode || '').toLowerCase().includes(q) ||
          (s.departmentCode || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        if (activeOffering) {
          const aSameDept = a.departmentId === activeOffering.departmentId ? 0 : 1;
          const bSameDept = b.departmentId === activeOffering.departmentId ? 0 : 1;
          if (aSameDept !== bSameDept) return aSameDept - bSameDept;
        }
        return a.utilizationPct - b.utilizationPct;
      });
  }, [staffDirectory, staffPickerMode, staffPickerSearch, activeOffering]);

  const filteredWorkloadStaff = useMemo(() => {
    const q = workloadSearch.trim().toLowerCase();
    return staffDirectory.filter(s => {
      if (workloadDeptFilter !== 'all' && s.departmentId !== workloadDeptFilter) return false;
      if (workloadRoleFilter !== 'all' && s.staffRole !== workloadRoleFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q) ||
        (s.staffCode || '').toLowerCase().includes(q)
      );
    });
  }, [staffDirectory, workloadDeptFilter, workloadRoleFilter, workloadSearch]);

  const summary = workspace?.summary;
  const selectedStaffInstructor = staffDirectory.find(s => s.id === draftInstructorId);
  const selectedStaffEngineer = staffDirectory.find(s => s.id === draftLabEngineerId);

  const confirmModalProceed = () => {
    if (!impactConfirm) return;
    if (impactConfirm.mode === 'single') void handleSaveSingle(true);
    else if (impactConfirm.mode === 'clear_single') void handleClearSingle(true);
    else if (impactConfirm.mode === 'bulk') void handleApplyBulk(true);
    else if (impactConfirm.mode === 'copy') void handleApplyCopy(true);
    else if (impactConfirm.mode === 'clear_bulk') void handleClearBulk(true);
    else if (impactConfirm.mode === 'section_assign' && pendingSectionPayload) {
      const actionKind =
        'instructorId' in pendingSectionPayload && pendingSectionPayload.instructorId === null
          ? 'clear'
          : 'labEngineerId' in pendingSectionPayload && pendingSectionPayload.labEngineerId === null
            ? 'clear'
            : 'labEngineerId' in pendingSectionPayload || 'assignedLabId' in pendingSectionPayload
              ? 'lab'
              : 'instructor';
      void executeSectionAssignment({ ...pendingSectionPayload, confirmTimetableImpact: true }, actionKind);
    }
  };

  return (
    <div className="space-y-6 text-[#062b42]">
      {/* Header Bar */}
      <PageHeader
        title="Course Assignments"
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSyncOfferings}
              loading={isSyncing}
              loadingText="Syncing..."
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              <span>Sync Offerings</span>
              {summary && summary.unsyncedOfferingsCount > 0 && (
                <span className="font-mono-tabular text-[11px] font-semibold text-[#d97706] ml-0.5">
                  ({summary.unsyncedOfferingsCount})
                </span>
              )}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => onNavigate('generate')}
              leftIcon={<Sparkles className="w-3.5 h-3.5" />}
              rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
            >
              Generate Timetable
            </Button>
            <DropdownMenu
              align="right"
              trigger={
                <IconButton
                  variant="outline"
                  size="sm"
                  aria-label="More assignment actions"
                  icon={<MoreHorizontal className="w-4 h-4" />}
                />
              }
              items={[
                {
                  id: 'copy-section',
                  label: 'Copy Section Assignments',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: openCopyModal
                }
              ]}
            />
          </>
        }
      />

      {/* Summary KPI Strip */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <button
            type="button"
            onClick={() => {
              setActiveTab('offerings');
              setStatusFilter('all');
            }}
            className="text-left w-full rounded-[20px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          >
            <MetricCard
              label="Total Offerings"
              value={summary.totalOfferings}
              sublabel={`${summary.labOfferingsCount} include labs`}
              accentTone="cream"
            />
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('offerings');
              setStatusFilter('assigned');
            }}
            className="text-left w-full rounded-[20px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          >
            <MetricCard
              label="Solver Ready"
              value={summary.generationReadyCount}
              sublabel={`${summary.completeCount} fully pinned`}
              accentTone="cyan"
            />
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('offerings');
              setStatusFilter('missing_instructor');
            }}
            className="text-left w-full rounded-[20px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          >
            <MetricCard
              label="Missing Instructor"
              value={summary.missingInstructorCount}
              sublabel="Filter missing lecture"
              accentTone={summary.missingInstructorCount > 0 ? 'orange' : 'cream'}
            />
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('offerings');
              setStatusFilter('missing_lab_engineer');
            }}
            className="text-left w-full rounded-[20px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          >
            <MetricCard
              label="Missing Lab Eng."
              value={summary.missingLabEngineerCount}
              sublabel="Filter missing lab staff"
              accentTone={summary.missingLabEngineerCount > 0 ? 'orange' : 'cream'}
            />
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('offerings');
              setStatusFilter('missing_lab');
            }}
            className="text-left w-full rounded-[20px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          >
            <MetricCard
              label="Unpinned Labs"
              value={summary.missingLaboratoryCount}
              sublabel="Filter auto-select labs"
              accentTone="violet"
            />
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('offerings');
              setStatusFilter('invalid');
            }}
            className="text-left w-full rounded-[20px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          >
            <MetricCard
              label="Invalid Conflicts"
              value={summary.invalidCount}
              sublabel="Inspect blocked rows"
              accentTone={summary.invalidCount > 0 ? 'orange' : 'cream'}
            />
          </button>
        </div>
      )}

      {/* Workspace Tab Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SegmentedTabs
          layoutId="sg-assignments-workspace-tab"
          value={activeTab}
          onChange={v => setActiveTab(v as WorkspaceTab)}
          items={[
            {
              id: 'offerings',
              label: 'Course Offerings',
              badge: workspace?.offerings.length
            },
            {
              id: 'elective_groups',
              label: 'Elective Groups',
              badge: workspace?.offerings.filter(o => o.isElectiveGroup).length || undefined
            },
            {
              id: 'workload',
              label: 'Staff Workload Overview',
              badge: staffDirectory.length
            },
            {
              id: 'history',
              label: 'Assignment History'
            }
          ]}
        />

        {summary && summary.generationReadyCount < summary.totalOfferings && (
          <Badge tone="warning">
            <AlertTriangle className="w-3.5 h-3.5 mr-1 shrink-0" />
            {summary.totalOfferings - summary.generationReadyCount} incomplete offering(s)
          </Badge>
        )}
      </div>

      {/* TAB: ELECTIVE GROUPS MANAGEMENT */}
      {activeTab === 'elective_groups' && (
        <ElectiveGroupsPanel
          currentUser={currentUser}
          institutionId={institutionId}
          isDeptAdmin={isDeptAdmin}
          authorizedDeptId={authorizedDeptId}
          staffDirectory={staffDirectory}
          laboratories={laboratories}
          hierarchy={hierarchy}
          onDataChanged={() => {
            void loadWorkspace(true);
            void syncStoreWithInstitution().catch(() => {});
          }}
        />
      )}

      {/* Error State */}
      {loadError && (
        <Alert
          variant="error"
          title="Unable to Load Assignments"
          action={
            <Button type="button" variant="secondary" size="xs" onClick={() => loadWorkspace()}>
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      {/* TAB 1: COURSE OFFERINGS WORKSPACE */}
      {activeTab === 'offerings' && (
        <div className="space-y-4">
          {/* Dedicated Section-Based Staff Assignment Planner */}
          <Card
            title="Section-Based Staff Assignment"
            subtitle="Select Term, Department, Program, Batch, and Course, then assign Instructors and Lab Engineers independently per section."
            padding="md"
            className="space-y-4 border-[#062b42]/12"
          >
            {/* Steps 1–4: Academic Term -> Department -> Program -> Batch -> Course */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  1. Academic Term
                </label>
                <Select
                  size="sm"
                  value={builderTermId}
                  onChange={e => setBuilderTermId(e.target.value)}
                >
                  {(hierarchy?.terms || []).length === 0 && <option value="">Current Term</option>}
                  {(hierarchy?.terms || []).map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.code})
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  2. Department
                </label>
                <Select
                  size="sm"
                  value={builderDeptId}
                  disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                  onChange={e => {
                    if (isDeptAdmin && authorizedDeptId) return;
                    setBuilderDeptId(e.target.value);
                    setBuilderProgramId('');
                    setBuilderBatchId('');
                    setBuilderCourseId('');
                    setBuilderSelectedSectionIds([]);
                  }}
                >
                  {!(isDeptAdmin && authorizedDeptId) && <option value="">All Departments</option>}
                  {(hierarchy?.departments || [])
                    .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                    .map(d => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                </Select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  3. Program
                </label>
                <Select
                  size="sm"
                  value={builderProgramId}
                  onChange={e => {
                    setBuilderProgramId(e.target.value);
                    setBuilderBatchId('');
                    setBuilderSelectedSectionIds([]);
                  }}
                >
                  <option value="">All Programs</option>
                  {builderPrograms.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  4. Batch
                </label>
                <Select
                  size="sm"
                  value={builderBatchId}
                  onChange={e => {
                    setBuilderBatchId(e.target.value);
                    setBuilderSelectedSectionIds([]);
                  }}
                >
                  <option value="">Select Batch...</option>
                  {builderBatches.map(b => (
                    <option key={b.id} value={b.id}>
                      {b.batchCode} · Sem {b.semester}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  5. Course
                </label>
                <Select
                  size="sm"
                  value={builderCourseId}
                  onChange={e => {
                    setBuilderCourseId(e.target.value);
                    setBuilderInstructorId('');
                    setBuilderLabEngineerId('');
                    setBuilderAssignedLabId('');
                  }}
                >
                  <option value="">Select Course...</option>
                  {builderCourses.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.title} (
                      {c.isExtendedLecture
                        ? `Ext ${c.lectureCredits} Cr`
                        : c.requiresLecture && c.requiresLab
                          ? `${c.lectureCredits}+${c.labCredits} Cr`
                          : c.requiresLab
                            ? `Lab ${c.labCredits} Cr`
                            : `${c.lectureCredits} Cr`}
                      )
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {/* Steps 6–8: Section Multi-Select + Independent Instructor & Lab Engineer Assignment */}
            {builderBatchId && builderCourseId && selectedBuilderCourse ? (
              <div className="space-y-4 pt-3 border-t border-[#062b42]/10">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  {/* Batch Sections List */}
                  <div className="lg:col-span-7 border border-[#062b42]/12 rounded-xl overflow-hidden bg-white">
                    <div className="px-3.5 py-2.5 bg-[#f9f0e5] border-b border-[#062b42]/10 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[#062b42]">
                          6. Batch Sections ({builderBatchSections.length})
                        </div>
                        <div className="text-[11px] text-[#6c7c89]">
                          Select one or more sections of this batch to assign staff for{' '}
                          <span className="font-mono-tabular font-semibold text-[#062b42]">
                            {selectedBuilderCourse.code}
                          </span>
                          .
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setBuilderSelectedSectionIds(builderBatchSections.map(s => s.id))}
                          className="font-semibold text-[#062b42] hover:text-[#ff4a22] cursor-pointer"
                        >
                          Select All
                        </button>
                        <span className="text-[#062b42]/25">|</span>
                        <button
                          type="button"
                          onClick={() => {
                            const missingIds = builderBatchSections
                              .filter(sec => {
                                const off = builderOfferingBySectionId.get(sec.id);
                                if (!off) return true;
                                if (selectedBuilderCourse.requiresLecture && !off.instructorId) return true;
                                if (selectedBuilderCourse.requiresLab && !off.labEngineerId) return true;
                                return false;
                              })
                              .map(s => s.id);
                            setBuilderSelectedSectionIds(missingIds);
                          }}
                          className="font-semibold text-[#d97706] hover:underline cursor-pointer"
                        >
                          Select Missing
                        </button>
                        {builderSelectedSectionIds.length > 0 && (
                          <>
                            <span className="text-[#062b42]/25">|</span>
                            <button
                              type="button"
                              onClick={() => setBuilderSelectedSectionIds([])}
                              className="text-[#6c7c89] hover:text-[#062b42] cursor-pointer"
                            >
                              Clear ({builderSelectedSectionIds.length})
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {builderBatchSections.length === 0 ? (
                      <div className="p-5 text-xs text-[#6c7c89] text-center">
                        No sections found for the selected batch. Add sections in Academic Setup first.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#062b42]/8 max-h-80 overflow-y-auto">
                        {builderBatchSections.map(sec => {
                          const checked = builderSelectedSectionIds.includes(sec.id);
                          const off = builderOfferingBySectionId.get(sec.id);
                          const hasInst = Boolean(off?.instructorId);
                          const hasEng = Boolean(off?.labEngineerId);
                          const isBusy = isAssigningSections !== null;
                          return (
                            <div
                              key={sec.id}
                              className={`px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs transition-colors ${
                                checked ? 'bg-[#fcf7f1]' : 'bg-white hover:bg-[#fcf7f1]/60'
                              }`}
                            >
                              <label className="flex items-center gap-2.5 min-w-[160px] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setBuilderSelectedSectionIds(prev =>
                                      prev.includes(sec.id) ? prev.filter(x => x !== sec.id) : [...prev, sec.id]
                                    )
                                  }
                                  className="rounded border-[#062b42]/30 accent-[#ff4a22]"
                                />
                                <div>
                                  <div className="font-mono-tabular font-semibold text-[#062b42]">
                                    Section {sec.sectionCode} · {sec.code}
                                  </div>
                                  <div className="font-mono-tabular text-[11px] text-[#6c7c89]">
                                    {sec.studentCount} students
                                  </div>
                                </div>
                              </label>

                              <div className="flex flex-wrap items-center gap-3">
                                {selectedBuilderCourse.requiresLecture && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-[#6c7c89]">Instructor:</span>
                                    {hasInst ? (
                                      <span className="inline-flex items-center gap-1 font-semibold text-[#062b42]">
                                        <span>{off?.instructorName}</span>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          title="Remove instructor from this section"
                                          onClick={() => handleRemoveSectionStaffRole(sec.id, 'instructorId')}
                                          className="text-[#dc2626]/80 hover:text-[#dc2626] p-0.5 cursor-pointer disabled:opacity-40"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </span>
                                    ) : (
                                      <span className="font-semibold text-[#d97706]">Missing</span>
                                    )}
                                  </div>
                                )}

                                {selectedBuilderCourse.requiresLab ? (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-[#6c7c89]">Lab Eng:</span>
                                    {hasEng ? (
                                      <span className="inline-flex items-center gap-1 font-semibold text-[#062b42]">
                                        <span>{off?.labEngineerName}</span>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          title="Remove lab engineer from this section"
                                          onClick={() => handleRemoveSectionStaffRole(sec.id, 'labEngineerId')}
                                          className="text-[#dc2626]/80 hover:text-[#dc2626] p-0.5 cursor-pointer disabled:opacity-40"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </span>
                                    ) : (
                                      <span className="font-semibold text-[#d97706]">Missing</span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-[#6c7c89]">
                                    Lab Eng: Not required
                                  </span>
                                )}

                                {off && (
                                  <button
                                    type="button"
                                    onClick={() => openOfferingDrawer(off)}
                                    className="text-[11px] font-semibold text-[#062b42]/75 hover:text-[#ff4a22] underline-offset-2 hover:underline cursor-pointer"
                                  >
                                    Details
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Independent Instructor & Lab Engineer Assignment Controls */}
                  <div className="lg:col-span-5 space-y-3">
                    {selectedBuilderCourse.requiresLecture && (
                      <div className="border border-[#062b42]/12 rounded-xl p-3.5 bg-[#fcf7f1] space-y-2.5">
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-semibold text-[#062b42]">
                            7. Assign Faculty Instructor
                          </div>
                          <span className="font-mono-tabular text-[11px] text-[#6c7c89]">
                            {selectedBuilderCourse.isExtendedLecture
                              ? `${selectedBuilderCourse.lectureHours}h/wk Ext Lecture`
                              : `${selectedBuilderCourse.lectureHours}h/wk Lecture`}
                          </span>
                        </div>
                        <Select
                          size="sm"
                          value={builderInstructorId}
                          onChange={e => setBuilderInstructorId(e.target.value)}
                        >
                          <option value="">Choose Faculty Instructor...</option>
                          {staffDirectory
                            .filter(s => s.staffRole === 'faculty' && s.isActive)
                            .map(s => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.departmentCode || 'GEN'} · {s.currentWeeklyHours}/{s.maxWeeklyHours}h)
                              </option>
                            ))}
                        </Select>
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          fullWidth
                          loading={isAssigningSections === 'instructor'}
                          loadingText="Assigning..."
                          disabled={
                            builderSelectedSectionIds.length === 0 ||
                            !builderInstructorId ||
                            isAssigningSections !== null
                          }
                          onClick={handleAssignBuilderInstructor}
                          leftIcon={<UserCheck className="w-3.5 h-3.5" />}
                        >
                          Assign Instructor ({builderSelectedSectionIds.length} sec)
                        </Button>
                      </div>
                    )}

                    {selectedBuilderCourse.requiresLab ? (
                      <div className="border border-[#062b42]/12 rounded-xl p-3.5 bg-[#fcf7f1] space-y-2.5">
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-semibold text-[#062b42]">
                            8. Assign Lab Engineer
                          </div>
                          <span className="font-mono-tabular text-[11px] text-[#6c7c89]">
                            {selectedBuilderCourse.labHours}h/wk Lab
                          </span>
                        </div>
                        <Select
                          size="sm"
                          value={builderLabEngineerId}
                          onChange={e => setBuilderLabEngineerId(e.target.value)}
                        >
                          <option value="">Choose Lab Engineer...</option>
                          {staffDirectory
                            .filter(s => s.staffRole === 'lab_engineer' && s.isActive)
                            .map(s => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.departmentCode || 'GEN'} · {s.currentWeeklyHours}/{s.maxWeeklyHours}h)
                              </option>
                            ))}
                        </Select>
                        <Select
                          size="sm"
                          value={builderAssignedLabId}
                          onChange={e => setBuilderAssignedLabId(e.target.value)}
                        >
                          <option value="">Optional: Pin specific lab room (auto-select)</option>
                          {laboratories
                            .filter(l => l.isAvailable)
                            .map(l => (
                              <option key={l.id} value={l.id}>
                                {l.code} — {l.name} ({l.capacity} cap)
                              </option>
                            ))}
                        </Select>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          fullWidth
                          loading={isAssigningSections === 'lab'}
                          loadingText="Assigning..."
                          disabled={
                            builderSelectedSectionIds.length === 0 ||
                            (!builderLabEngineerId && !builderAssignedLabId) ||
                            isAssigningSections !== null
                          }
                          onClick={handleAssignBuilderLabEngineer}
                          leftIcon={<FlaskConical className="w-3.5 h-3.5" />}
                        >
                          Assign Lab Engineer ({builderSelectedSectionIds.length} sec)
                        </Button>
                      </div>
                    ) : (
                      <div className="border border-[#062b42]/10 rounded-xl px-3.5 py-2.5 text-[11px] text-[#6c7c89] bg-[#fcf7f1]/60">
                        {selectedBuilderCourse.isExtendedLecture
                          ? 'Extended Lecture courses require a Faculty Instructor and Classroom only; no Lab Engineer is required.'
                          : 'Lecture-only courses do not require a Lab Engineer.'}
                      </div>
                    )}

                    <label className="inline-flex items-center gap-2 text-[11px] text-[#4a6274] cursor-pointer px-1">
                      <input
                        type="checkbox"
                        checked={builderAllowOverride}
                        onChange={e => setBuilderAllowOverride(e.target.checked)}
                        className="rounded border-[#062b42]/30 accent-[#ff4a22]"
                      />
                      <span>Allow weekly workload cap override if needed</span>
                    </label>
                  </div>
                </div>

                {/* Course-Wide Existing Assignments Summary */}
                {selectedCourseAllOfferings.length > 0 && (
                  <div className="border border-[#062b42]/10 rounded-xl bg-[#f9f0e5]/55 px-3.5 py-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-[#062b42]">
                        Existing Assignments for {selectedBuilderCourse.code} ({selectedCourseAllOfferings.length} section{selectedCourseAllOfferings.length === 1 ? '' : 's'})
                      </span>
                      <span className="font-mono-tabular text-[#6c7c89]">
                        {selectedCourseAllOfferings.filter(o => o.staffReady).length}/{selectedCourseAllOfferings.length} ready
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedCourseAllOfferings.map(o => {
                        const missingInst = o.requiresLecture && !o.instructorId;
                        const missingEng = o.requiresLab && !o.labEngineerId;
                        const hasGap = missingInst || missingEng;
                        return (
                          <button
                            key={o.id}
                            type="button"
                            onClick={() => openOfferingDrawer(o)}
                            className={`text-left px-2.5 py-1.5 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                              hasGap
                                ? 'bg-white border-[#d97706]/45 text-[#062b42] hover:border-[#d97706]'
                                : 'bg-white border-[#062b42]/12 text-[#062b42] hover:border-[#062b42]/35'
                            }`}
                          >
                            <span className="font-mono-tabular font-semibold">{o.sectionLabel}</span>
                            {o.requiresLecture && (
                              <span className={missingInst ? 'text-[#d97706] font-semibold' : 'text-[#4a6274]'}>
                                {' · '}
                                {o.instructorName || 'Missing Instructor'}
                              </span>
                            )}
                            {o.requiresLab && (
                              <span className={missingEng ? 'text-[#d97706] font-semibold' : 'text-[#4a6274]'}>
                                {' · Lab: '}
                                {o.labEngineerName || 'Missing Lab Eng.'}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="pt-2 border-t border-[#062b42]/10 text-xs text-[#6c7c89]">
                Pick a Batch and Course above to view its sections and assign Instructors or Lab Engineers per section.
              </div>
            )}
          </Card>

          {/* Cascading Hierarchy Filter Bar */}
          <Card padding="md" className="space-y-3 border-[#062b42]/10">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  Academic Term
                </label>
                <Select
                  size="sm"
                  value={termFilter}
                  onChange={e => setTermFilter(e.target.value)}
                >
                  <option value="all">All Terms</option>
                  {(hierarchy?.terms || []).map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.code})
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  Department
                </label>
                <Select
                  size="sm"
                  value={deptFilter}
                  disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                  onChange={e => handleDepartmentChange(e.target.value)}
                >
                  {!(isDeptAdmin && authorizedDeptId) && <option value="all">All Departments</option>}
                  {(hierarchy?.departments || [])
                    .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                    .map(d => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                </Select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  Cohort / Batch
                </label>
                <Select
                  size="sm"
                  value={cohortFilter}
                  onChange={e => handleCohortChange(e.target.value)}
                >
                  <option value="all">All Cohorts</option>
                  {availableCohorts.map(c => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  Program
                </label>
                <Select
                  size="sm"
                  value={programFilter}
                  onChange={e => handleProgramChange(e.target.value)}
                >
                  <option value="all">All Programs</option>
                  {availablePrograms.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  Section
                </label>
                <Select
                  size="sm"
                  value={sectionFilter}
                  onChange={e => setSectionFilter(e.target.value)}
                >
                  <option value="all">All Sections</option>
                  {availableSections.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.code} ({s.studentCount} students)
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-[#062b42]/10 items-center">
              <div className="md:col-span-5">
                <SearchInput
                  size="sm"
                  value={searchQuery}
                  onValueChange={setSearchQuery}
                  placeholder="Search course code, title, section, instructor, lab..."
                />
              </div>
              <div className="md:col-span-3">
                <Select
                  size="sm"
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value)}
                >
                  <option value="all">All Statuses</option>
                  <option value="missing_instructor">Missing Lecture Instructor</option>
                  <option value="missing_lab_engineer">Missing Lab Engineer</option>
                  <option value="missing_lab">No Specific Lab Pinned</option>
                  <option value="invalid">Invalid / Conflicts</option>
                  <option value="unassigned">Unassigned Only</option>
                  <option value="partial">Partial Assignment</option>
                  <option value="assigned">Assigned &amp; Complete</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  size="sm"
                  value={componentFilter}
                  onChange={e => setComponentFilter(e.target.value)}
                >
                  <option value="all">All Components</option>
                  <option value="lecture">Includes Lecture</option>
                  <option value="extended_lecture">Extended Lecture</option>
                  <option value="lab">Includes Lab</option>
                  <option value="lecture_lab">Lecture + Lab</option>
                </Select>
              </div>
              <div className="md:col-span-2 flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  fullWidth
                  onClick={() => {
                    setTermFilter('all');
                    if (!(isDeptAdmin && authorizedDeptId)) setDeptFilter('all');
                    setCohortFilter('all');
                    setProgramFilter('all');
                    setSectionFilter('all');
                    setStatusFilter('all');
                    setComponentFilter('all');
                    setSearchQuery('');
                  }}
                >
                  Reset Filters
                </Button>
              </div>
            </div>
          </Card>

          {/* Bulk Selection Action Bar */}
          {selectedIds.length > 0 && (
            <div className="bg-[#062b42] text-white rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border border-[#062b42]">
              <div className="text-xs font-medium">
                <span className="font-mono-tabular font-bold text-[#c9fcff]">{selectedIds.length}</span>{' '}
                offering(s) selected for batch assignment
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  fillStyle="filled"
                  onClick={openBulkModal}
                  leftIcon={<UserCheck className="w-3.5 h-3.5" />}
                >
                  Bulk Assign
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  loading={isClearingBulk}
                  loadingText="Clearing..."
                  onClick={() => handleClearBulk(false)}
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                  className="text-white border border-white/25 hover:bg-white/10"
                >
                  Clear Selected
                </Button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="px-2.5 py-1 text-xs text-white/75 hover:text-white cursor-pointer"
                >
                  Deselect
                </button>
              </div>
            </div>
          )}

          {/* Offerings Table */}
          <Card padding="none" className="overflow-hidden border-[#062b42]/10">
            {isLoading ? (
              <TableSkeleton rows={7} columns={6} showToolbar={false} className="border-0 shadow-none" />
            ) : sortedOfferings.length === 0 ? (
              <EmptyState
                icon={<Layers className="w-5 h-5" />}
                title="No course offerings match the active filters"
                description="Sync missing offerings from the curriculum catalog or relax your current hierarchy filters."
                action={
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={isSyncing}
                    loadingText="Syncing..."
                    onClick={handleSyncOfferings}
                    leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                  >
                    Sync Course Offerings
                  </Button>
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#062b42]/10 bg-[#f9f0e5] text-[11px] uppercase tracking-wider text-[#6c7c89]">
                      <th className="py-3 pl-4 pr-2 w-9">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleAllVisible}
                          aria-label="Select all visible offerings"
                          className="rounded border-[#062b42]/30 accent-[#ff4a22] focus:ring-0"
                        />
                      </th>
                      <th className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSort('course')}
                          className="inline-flex items-center gap-1 font-semibold hover:text-[#062b42] cursor-pointer"
                        >
                          <span>Course &amp; Component</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSort('section')}
                          className="inline-flex items-center gap-1 font-semibold hover:text-[#062b42] cursor-pointer"
                        >
                          <span>Section / Hierarchy</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort('hours')}
                          className="inline-flex items-center gap-1 font-semibold hover:text-[#062b42] cursor-pointer"
                        >
                          <span>Load</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-3">Lecture Instructor</th>
                      <th className="py-3 px-3">Lab Engineer</th>
                      <th className="py-3 px-3">Assigned Lab</th>
                      <th className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSort('status')}
                          className="inline-flex items-center gap-1 font-semibold hover:text-[#062b42] cursor-pointer"
                        >
                          <span>Status</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 pl-3 pr-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#062b42]/8 text-xs">
                    {sortedOfferings.map(off => {
                      const meta = STATUS_META[off.assignmentStatus];
                      const isChecked = selectedIds.includes(off.id);
                      const isActiveRow = activeOfferingId === off.id;
                      return (
                        <tr
                          key={off.id}
                          className={`transition-colors ${
                            isActiveRow
                              ? 'bg-[#c9fcff]/30'
                              : isChecked
                              ? 'bg-[#dddcff]/25'
                              : 'hover:bg-[#fcf7f1]'
                          }`}
                        >
                          <td className="py-3 pl-4 pr-2 align-top">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleRow(off.id)}
                              aria-label={`Select ${off.courseCode} ${off.sectionLabel}`}
                              className="mt-0.5 rounded border-[#062b42]/30 accent-[#ff4a22] focus:ring-0"
                            />
                          </td>
                          <td className="py-3 px-3 align-top">
                            <div className="font-mono-tabular font-bold text-[#062b42]">
                              {off.courseCode}
                            </div>
                            <div className="text-[#4a6274] truncate max-w-[230px]">
                              {off.courseTitle}
                            </div>
                            <div className="text-[11px] text-[#6c7c89] mt-0.5">
                              {off.isExtendedLecture || off.courseType === 'extended_lecture'
                                ? `Extended Lecture (${off.lectureHours || off.totalWeeklyHours}h · Classroom)`
                                : off.requiresLecture && off.requiresLab
                                  ? `Lecture (${off.lectureHours}h) · Lab (${off.labHours}h)`
                                  : off.requiresLab
                                    ? `Lab Only (${off.labHours}h)`
                                    : `Lecture Only (${off.lectureHours}h)`}
                            </div>
                          </td>
                          <td className="py-3 px-3 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono-tabular font-semibold text-[#062b42]">
                                {off.isElectiveGroup ? (off.electiveGroupName || off.sectionLabel) : off.sectionLabel}
                              </span>
                              {off.isElectiveGroup && (
                                <Badge tone="violet">Elective Group</Badge>
                              )}
                            </div>
                            <div className="text-[11px] text-[#6c7c89]">
                              {off.departmentCode || 'GEN'} · {off.cohortCode}
                              {off.programCode ? ` · ${off.programCode}` : ''}
                            </div>
                            <div className="font-mono-tabular text-[11px] text-[#6c7c89]">
                              {off.isElectiveGroup
                                ? `${off.enrolledCount ?? off.expectedStudents} enrolled`
                                : `${off.expectedStudents} students`}
                            </div>
                            {off.isElectiveGroup && off.sourceSectionsSummary && (
                              <div className="text-[10.5px] text-[#4a6274] truncate max-w-[200px]" title={off.sourceSectionsSummary}>
                                {off.sourceSectionsSummary}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 align-top text-right font-mono-tabular whitespace-nowrap">
                            <div className="font-semibold text-[#062b42]">
                              {off.lectureCredits}+{off.labCredits} cr
                            </div>
                            <div className="text-[11px] text-[#6c7c89]">
                              {off.totalWeeklyHours} h/wk
                            </div>
                          </td>
                          <td className="py-3 px-3 align-top">
                            {!off.requiresLecture ? (
                              <span className="text-[#94a3b8]">Not applicable</span>
                            ) : off.instructorName ? (
                              <div>
                                <div className="font-semibold text-[#062b42]">{off.instructorName}</div>
                                <div className="font-mono-tabular text-[11px] text-[#6c7c89]">
                                  {off.instructorCode}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[#d97706] font-semibold">Unassigned</span>
                            )}
                          </td>
                          <td className="py-3 px-3 align-top">
                            {off.isExtendedLecture || off.courseType === 'extended_lecture' || !off.requiresLab ? (
                              <span className="text-[#94a3b8]">Not applicable</span>
                            ) : off.labEngineerName ? (
                              <div>
                                <div className="font-semibold text-[#062b42]">{off.labEngineerName}</div>
                                <div className="font-mono-tabular text-[11px] text-[#6c7c89]">
                                  {off.labEngineerCode}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[#d97706] font-semibold">Unassigned</span>
                            )}
                          </td>
                          <td className="py-3 px-3 align-top">
                            {off.isExtendedLecture || off.courseType === 'extended_lecture' || !off.requiresLab ? (
                              <span className="text-[#94a3b8]">—</span>
                            ) : off.assignedLabId ? (
                              <div>
                                <div className="font-mono-tabular font-semibold text-[#062b42]">
                                  {off.assignedLabCode}
                                </div>
                                <div className="text-[11px] text-[#6c7c89] truncate max-w-[140px]">
                                  {off.assignedLabName}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[#6c7c89]">Auto-select</span>
                            )}
                          </td>
                          <td className="py-3 px-3 align-top">
                            <Badge tone={meta.badgeVariant}>
                              {meta.label}
                            </Badge>
                            {off.validationErrors.length > 0 && (
                              <div className="text-[11px] text-[#dc2626] mt-1 max-w-[200px] leading-snug">
                                {off.validationErrors[0].message}
                              </div>
                            )}
                            {off.validationErrors.length === 0 && off.validationWarnings.length > 0 && (
                              <div className="text-[11px] text-[#d97706] mt-1 max-w-[200px] leading-snug">
                                {off.validationWarnings[0].message}
                              </div>
                            )}
                          </td>
                          <td className="py-3 pl-3 pr-4 align-top text-right">
                            <Button
                              type="button"
                              variant="secondary"
                              size="xs"
                              onClick={() => openOfferingDrawer(off)}
                            >
                              Assign
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: STAFF WORKLOAD OVERVIEW */}
      {activeTab === 'workload' && (
        <div className="space-y-4">
          <Card padding="md" className="flex flex-col lg:flex-row gap-3 lg:items-end justify-between border-[#062b42]/10">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full lg:w-auto flex-1">
              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  Department
                </label>
                <Select
                  size="sm"
                  value={workloadDeptFilter}
                  disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                  onChange={e => {
                    if (!(isDeptAdmin && authorizedDeptId)) setWorkloadDeptFilter(e.target.value);
                  }}
                >
                  {!(isDeptAdmin && authorizedDeptId) && <option value="all">All Departments</option>}
                  {(hierarchy?.departments || [])
                    .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                    .map(d => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                </Select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  Staff Role
                </label>
                <Select
                  size="sm"
                  value={workloadRoleFilter}
                  onChange={e => setWorkloadRoleFilter(e.target.value)}
                >
                  <option value="all">All Roles</option>
                  <option value="faculty">Faculty (Lecture Instructors)</option>
                  <option value="lab_engineer">Lab Engineers</option>
                </Select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                  Search Staff
                </label>
                <SearchInput
                  size="sm"
                  value={workloadSearch}
                  onValueChange={setWorkloadSearch}
                  placeholder="Name, email, or code..."
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-[#4a6274] font-mono-tabular shrink-0 pb-1">
              <span>Total: <strong className="text-[#062b42]">{filteredWorkloadStaff.length}</strong></span>
              <span className="text-[#dc2626]">
                Overloaded: <strong>{filteredWorkloadStaff.filter(s => s.currentWeeklyHours > s.maxWeeklyHours).length}</strong>
              </span>
              <span>
                Unassigned: <strong className="text-[#062b42]">{filteredWorkloadStaff.filter(s => s.currentWeeklyHours === 0).length}</strong>
              </span>
            </div>
          </Card>

          <Card padding="none" className="overflow-hidden border-[#062b42]/10">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#062b42]/10 bg-[#f9f0e5] text-[11px] uppercase tracking-wider text-[#6c7c89]">
                    <th className="py-3 px-4">Staff Member</th>
                    <th className="py-3 px-3">Role &amp; Dept</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Courses</th>
                    <th className="py-3 px-3 text-right">Lec Hrs</th>
                    <th className="py-3 px-3 text-right">Lab Hrs</th>
                    <th className="py-3 px-3 text-right">Total / Max</th>
                    <th className="py-3 px-3 w-48">Utilization</th>
                    <th className="py-3 px-4 text-right">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#062b42]/8 text-xs">
                  {filteredWorkloadStaff.map(st => {
                    const overloaded = st.currentWeeklyHours > st.maxWeeklyHours;
                    const barPct = Math.min(100, Math.round(st.utilizationPct));
                    return (
                      <tr
                        key={st.id}
                        onClick={() => setSelectedStaffForDetail(st)}
                        className="hover:bg-[#fcf7f1] cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#062b42]">{st.name}</div>
                          <div className="text-[11px] text-[#6c7c89]">
                            <span className="font-mono-tabular">{st.staffCode}</span>
                            {st.email && !st.email.endsWith('@smartgrid.edu') ? ` · ${st.email}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-[#062b42] font-medium">
                            {st.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty Instructor'}
                          </div>
                          <div className="text-[11px] text-[#6c7c89]">
                            {st.departmentCode || 'GEN'} · {st.designation}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <Badge tone={st.isActive ? 'success' : 'error'}>
                            {st.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular">
                          {st.assignedCoursesCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular">
                          {st.currentLectureHours}h
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular">
                          {st.currentLabHours}h
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono-tabular font-semibold ${
                            overloaded ? 'text-[#dc2626]' : 'text-[#062b42]'
                          }`}
                        >
                          {st.currentWeeklyHours} / {st.maxWeeklyHours}h
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <ProgressBar
                              value={barPct}
                              tone={overloaded ? 'orange' : st.utilizationPct > 85 ? 'violet' : 'navy'}
                              className="flex-1"
                            />
                            <span className="font-mono-tabular text-[11px] w-10 text-right text-[#4a6274]">
                              {st.utilizationPct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular">
                          <span className={overloaded ? 'text-[#dc2626] font-semibold' : 'text-[#4a6274]'}>
                            {st.remainingCapacityHours}h
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredWorkloadStaff.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-xs text-[#6c7c89]">
                        No instructors or lab engineers found for this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: ASSIGNMENT HISTORY */}
      {activeTab === 'history' && (
        <Card padding="none" className="overflow-hidden border-[#062b42]/10">
          {isLoadingHistory ? (
            <TableSkeleton rows={5} columns={5} showToolbar={false} className="border-0 shadow-none" />
          ) : historyRows.length === 0 ? (
            <EmptyState
              icon={<History className="w-5 h-5" />}
              title="No course assignment changes recorded yet"
              description="Pin or modify instructors, lab engineers, or laboratory rooms to begin building an immutable assignment audit trail."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#062b42]/10 bg-[#f9f0e5] text-[11px] uppercase tracking-wider text-[#6c7c89]">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-3">Actor</th>
                    <th className="py-3 px-3">Action</th>
                    <th className="py-3 px-3">Summary</th>
                    <th className="py-3 px-4">Change Diff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#062b42]/8 text-xs">
                  {historyRows.map(log => (
                    <tr key={log.id} className="hover:bg-[#fcf7f1] transition-colors">
                      <td className="py-3 px-4 font-mono-tabular text-[11px] text-[#6c7c89] whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-[#062b42]">{log.actor_name || 'Admin'}</div>
                        <div className="text-[11px] text-[#6c7c89]">{log.actor_role || 'admin'}</div>
                      </td>
                      <td className="py-3 px-3">
                        <Badge tone="navy">
                          {log.action}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 text-[#062b42]">{log.summary}</td>
                      <td className="py-3 px-4 font-mono-tabular text-[11px] text-[#4a6274]">
                        {log.previous_value || log.new_value
                          ? `${log.previous_value || 'none'} → ${log.new_value || 'none'}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* SLIDE-OVER DETAIL ASSIGNMENT DRAWER */}
      {activeOffering && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#062b42]/45 backdrop-blur-[2px]">
          <div className="w-full max-w-xl bg-white h-full border-l border-[#062b42]/15 flex flex-col">
            {/* Drawer Header */}
            <div className="px-6 py-5 border-b border-[#062b42]/10 flex items-start justify-between gap-4 bg-[#fcf7f1]">
              <div>
                <div className="font-mono-tabular text-xs font-semibold text-[#ff4a22]">
                  {activeOffering.courseCode} · {activeOffering.sectionLabel}
                </div>
                <h2 className="font-serif-editorial text-2xl text-[#062b42] mt-0.5">
                  {activeOffering.courseTitle}
                </h2>
                <div className="text-xs text-[#4a6274] mt-1 font-mono-tabular">
                  {activeOffering.departmentCode} · {activeOffering.cohortCode} · {activeOffering.expectedStudents} students · {activeOffering.totalWeeklyHours} h/wk total
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveOfferingId(null)}
                className="p-2 text-[#6c7c89] hover:text-[#062b42] hover:bg-[#f3e6d6]/50 rounded-full transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff4a22]"
                aria-label="Close assignment drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 bg-white">
              {/* Lecture Instructor Assignment Block */}
              <div className="border border-[#062b42]/12 rounded-2xl p-4 space-y-3 bg-white">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-[#062b42]">
                      {activeOffering.isExtendedLecture || activeOffering.courseType === 'extended_lecture'
                        ? 'Extended Lecture Component'
                        : 'Lecture Component'}
                    </h3>
                    <p className="text-[11px] text-[#6c7c89] font-mono-tabular">
                      {activeOffering.isExtendedLecture || activeOffering.courseType === 'extended_lecture'
                        ? `${activeOffering.lectureCredits} credit hr · ${activeOffering.lectureHours || activeOffering.totalWeeklyHours} contact hrs/wk (Classroom only)`
                        : activeOffering.requiresLecture
                          ? `${activeOffering.lectureCredits} credit hr · ${activeOffering.lectureHours} contact hrs/wk`
                          : 'No lecture sessions in this course'}
                    </p>
                  </div>
                  {(activeOffering.requiresLecture || activeOffering.isExtendedLecture || activeOffering.courseType === 'extended_lecture') && draftInstructorId && (
                    <button
                      type="button"
                      onClick={() => handleDraftChange({ instructorId: '' })}
                      className="text-[11px] font-semibold text-[#dc2626] hover:underline cursor-pointer"
                    >
                      Clear Instructor
                    </button>
                  )}
                </div>

                {activeOffering.requiresLecture || activeOffering.isExtendedLecture || activeOffering.courseType === 'extended_lecture' ? (
                  <>
                    <div className="flex items-center justify-between gap-3 p-3.5 bg-[#f9f0e5] border border-[#062b42]/10 rounded-xl">
                      <div className="min-w-0">
                        {selectedStaffInstructor ? (
                          <>
                            <div className="text-xs font-semibold text-[#062b42]">
                              {selectedStaffInstructor.name}
                            </div>
                            <div className="text-[11px] text-[#4a6274] font-mono-tabular mt-0.5">
                              {selectedStaffInstructor.staffCode} · {selectedStaffInstructor.departmentCode} ·{' '}
                              {(liveValidation?.updatedWorkloadPreview?.instructor?.currentWeeklyHours ??
                                selectedStaffInstructor.currentWeeklyHours)}
                              /{selectedStaffInstructor.maxWeeklyHours} h/wk
                            </div>
                          </>
                        ) : (
                          <div className="text-xs text-[#d97706] font-semibold">
                            No Lecture Instructor assigned
                          </div>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() => {
                          setStaffPickerMode(staffPickerMode === 'lecture' ? null : 'lecture');
                          setStaffPickerSearch('');
                        }}
                      >
                        {staffPickerMode === 'lecture' ? 'Hide Picker' : 'Choose Faculty'}
                      </Button>
                    </div>

                    {staffPickerMode === 'lecture' && (
                      <div className="border border-[#062b42]/12 rounded-xl bg-white overflow-hidden">
                        <div className="p-2.5 border-b border-[#062b42]/10 bg-[#fcf7f1]">
                          <SearchInput
                            size="sm"
                            value={staffPickerSearch}
                            onValueChange={setStaffPickerSearch}
                            placeholder="Filter faculty by name, code, or department..."
                          />
                        </div>
                        <div className="max-h-56 overflow-y-auto divide-y divide-[#062b42]/8">
                          {filteredPickerStaff.map(st => {
                            const selected = draftInstructorId === st.id;
                            return (
                              <button
                                key={st.id}
                                type="button"
                                disabled={!st.isActive}
                                onClick={() => {
                                  handleDraftChange({ instructorId: st.id });
                                  setStaffPickerMode(null);
                                }}
                                className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                  selected ? 'bg-[#c9fcff]/35' : 'hover:bg-[#fcf7f1]'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#062b42] flex items-center gap-2">
                                    <span>{st.name}</span>
                                    {!st.isActive && (
                                      <Badge tone="error">Inactive</Badge>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[#6c7c89] font-mono-tabular">
                                    {st.staffCode} · {st.departmentCode} · {st.assignedCoursesCount} courses · {st.unavailableSlots.length} blocked slots
                                  </div>
                                </div>
                                <div className="text-right shrink-0 font-mono-tabular w-20">
                                  <div className="text-[11px] font-semibold text-[#062b42] mb-1">
                                    {st.currentWeeklyHours}/{st.maxWeeklyHours}h
                                  </div>
                                  <ProgressBar value={st.utilizationPct} tone="navy" />
                                </div>
                              </button>
                            );
                          })}
                          {filteredPickerStaff.length === 0 && (
                            <div className="p-4 text-center text-xs text-[#6c7c89]">
                              No matching active faculty instructors found.
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-[#6c7c89]">
                    Lab-only course
                  </p>
                )}
              </div>

              {/* Lab Engineer & Specific Laboratory Block */}
              <div className="border border-[#062b42]/12 rounded-2xl p-4 space-y-3 bg-white">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-[#062b42] inline-flex items-center gap-1.5">
                      <FlaskConical className="w-3.5 h-3.5 text-[#5300ff]" />
                      <span>Laboratory Component</span>
                    </h3>
                    <p className="text-[11px] text-[#6c7c89] font-mono-tabular">
                      {activeOffering.isExtendedLecture || activeOffering.courseType === 'extended_lecture'
                        ? 'Not required for Extended Lecture (uses Faculty & Classroom)'
                        : activeOffering.requiresLab
                          ? `${activeOffering.labCredits} lab cr · ${activeOffering.labHours} contact hrs/wk (3h continuous blocks)`
                          : 'No laboratory component on this course'}
                    </p>
                  </div>
                  {activeOffering.requiresLab && !(activeOffering.isExtendedLecture || activeOffering.courseType === 'extended_lecture') && draftLabEngineerId && (
                    <button
                      type="button"
                      onClick={() => handleDraftChange({ labEngineerId: '' })}
                      className="text-[11px] font-semibold text-[#dc2626] hover:underline cursor-pointer"
                    >
                      Clear Lab Engineer
                    </button>
                  )}
                </div>

                {activeOffering.requiresLab && !(activeOffering.isExtendedLecture || activeOffering.courseType === 'extended_lecture') ? (
                  <>
                    {/* Lab Engineer Picker */}
                    <div className="flex items-center justify-between gap-3 p-3.5 bg-[#f9f0e5] border border-[#062b42]/10 rounded-xl">
                      <div className="min-w-0">
                        {selectedStaffEngineer ? (
                          <>
                            <div className="text-xs font-semibold text-[#062b42]">
                              {selectedStaffEngineer.name}
                            </div>
                            <div className="text-[11px] text-[#4a6274] font-mono-tabular mt-0.5">
                              {selectedStaffEngineer.staffCode} · {selectedStaffEngineer.departmentCode} ·{' '}
                              {(liveValidation?.updatedWorkloadPreview?.labEngineer?.currentWeeklyHours ??
                                selectedStaffEngineer.currentWeeklyHours)}
                              /{selectedStaffEngineer.maxWeeklyHours} h/wk
                            </div>
                          </>
                        ) : (
                          <div className="text-xs text-[#d97706] font-semibold">
                            No Lab Engineer assigned
                          </div>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() => {
                          setStaffPickerMode(staffPickerMode === 'lab' ? null : 'lab');
                          setStaffPickerSearch('');
                        }}
                      >
                        {staffPickerMode === 'lab' ? 'Hide Picker' : 'Choose Lab Engineer'}
                      </Button>
                    </div>

                    {staffPickerMode === 'lab' && (
                      <div className="border border-[#062b42]/12 rounded-xl bg-white overflow-hidden">
                        <div className="p-2.5 border-b border-[#062b42]/10 bg-[#fcf7f1]">
                          <SearchInput
                            size="sm"
                            value={staffPickerSearch}
                            onValueChange={setStaffPickerSearch}
                            placeholder="Filter lab engineers by name, code, or department..."
                          />
                        </div>
                        <div className="max-h-56 overflow-y-auto divide-y divide-[#062b42]/8">
                          {filteredPickerStaff.map(st => {
                            const selected = draftLabEngineerId === st.id;
                            return (
                              <button
                                key={st.id}
                                type="button"
                                disabled={!st.isActive}
                                onClick={() => {
                                  handleDraftChange({ labEngineerId: st.id });
                                  setStaffPickerMode(null);
                                }}
                                className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                  selected ? 'bg-[#c9fcff]/35' : 'hover:bg-[#fcf7f1]'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#062b42] flex items-center gap-2">
                                    <span>{st.name}</span>
                                    {!st.isActive && (
                                      <Badge tone="error">Inactive</Badge>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[#6c7c89] font-mono-tabular">
                                    {st.staffCode} · {st.departmentCode} · {st.assignedCoursesCount} labs
                                  </div>
                                </div>
                                <div className="text-right shrink-0 font-mono-tabular">
                                  <div className="text-[11px] font-semibold text-[#062b42]">
                                    {st.currentWeeklyHours}/{st.maxWeeklyHours}h
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                          {filteredPickerStaff.length === 0 && (
                            <div className="p-4 text-center text-xs text-[#6c7c89]">
                              No matching active lab engineers found. Add staff with Lab Engineer role in Setup.
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Specific Laboratory Pinning */}
                    <div className="pt-2 space-y-1.5">
                      <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider">
                        Specific Assigned Laboratory (Optional Pinning)
                      </label>
                      <Select
                        size="sm"
                        value={draftAssignedLabId}
                        onChange={e => handleDraftChange({ assignedLabId: e.target.value })}
                      >
                        <option value="">Auto-select compatible lab during generation</option>
                        {laboratories.map((lab: AssignmentLaboratoryDTO) => (
                          <option key={lab.id} value={lab.id} disabled={!lab.isAvailable}>
                            {lab.code} — {lab.name} ({lab.capacity} seats
                            {!lab.isAvailable ? ' · Unavailable' : ''}
                            {lab.capacity < activeOffering.expectedStudents ? ' · Below capacity' : ''})
                          </option>
                        ))}
                      </Select>
                      <p className="text-[11px] text-[#6c7c89]">
                        Locks lab sessions to this room during generation.
                      </p>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-[#6c7c89]">
                    No lab component
                  </p>
                )}
              </div>

              {/* Validation & Readiness Feedback Panel */}
              <div className="border border-[#062b42]/12 rounded-2xl p-4 bg-[#fcf7f1] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#062b42] inline-flex items-center gap-1.5">
                    {isValidating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff4a22]" />
                    ) : liveValidation?.valid && liveValidation?.staffReady ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16a34a]" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#d97706]" />
                    )}
                    <span>Live Assignment Validation</span>
                  </span>
                  {liveValidation && (
                    <Badge tone={STATUS_META[liveValidation.status].badgeVariant}>
                      {STATUS_META[liveValidation.status].label}
                    </Badge>
                  )}
                </div>

                {liveValidation?.errors && liveValidation.errors.length > 0 && (
                  <ul className="space-y-1 text-xs text-[#dc2626]">
                    {liveValidation.errors.map((e, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{e.message}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {liveValidation?.warnings && liveValidation.warnings.length > 0 && (
                  <ul className="space-y-1 text-xs text-[#d97706]">
                    {liveValidation.warnings.map((w, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{w.message}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {liveValidation?.valid &&
                  (!liveValidation.warnings || liveValidation.warnings.length === 0) &&
                  liveValidation.staffReady && (
                    <p className="text-xs text-[#16a34a] font-medium">
                      Ready for timetable generation
                    </p>
                  )}

                {((liveValidation?.errors?.some(e => e.code.includes('workload')) ||
                  liveValidation?.warnings?.some(w => w.code.includes('workload'))) ??
                  false) && (
                  <label className="flex items-center gap-2 pt-2 border-t border-[#062b42]/10 text-xs text-[#062b42] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowWorkloadOverride}
                      onChange={e => handleDraftChange({ allowOverride: e.target.checked })}
                      className="rounded border-[#062b42]/30 accent-[#ff4a22] focus:ring-0"
                    />
                    <span>Allow weekly workload cap override for this offering</span>
                  </label>
                )}

                {liveValidation?.timetableImpact?.hasPublishedImpact && (
                  <div className="pt-2 border-t border-[#062b42]/10 text-[11px] text-[#4a6274]">
                    Referenced in published/active timetable version(s):{' '}
                    {liveValidation.timetableImpact.affectedVersions.map(v => v.name).join(', ')}. Saving requires confirmation; published versions stay intact until regeneration.
                  </div>
                )}
              </div>
            </div>

            {/* Drawer Footer */}
            <div className="px-6 py-4 border-t border-[#062b42]/10 bg-[#fcf7f1] flex items-center justify-between gap-3">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                loading={isSavingSingle}
                loadingText="Working..."
                onClick={() => handleClearSingle(false)}
              >
                Clear Assignment
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setActiveOfferingId(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={isSavingSingle}
                  loadingText="Saving..."
                  disabled={liveValidation !== null && !liveValidation.valid}
                  onClick={() => handleSaveSingle(false)}
                  leftIcon={<Check className="w-3.5 h-3.5" />}
                >
                  Save Changes
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STAFF WORKLOAD DETAIL MODAL */}
      <Modal
        open={Boolean(selectedStaffForDetail)}
        onClose={() => setSelectedStaffForDetail(null)}
        size="lg"
        title={selectedStaffForDetail?.name || 'Staff Workload'}
        subtitle={
          selectedStaffForDetail
            ? `${selectedStaffForDetail.staffCode} · ${selectedStaffForDetail.departmentCode} · ${selectedStaffForDetail.currentWeeklyHours}/${selectedStaffForDetail.maxWeeklyHours} h/wk (${selectedStaffForDetail.utilizationPct}%)`
            : undefined
        }
      >
        {selectedStaffForDetail && (
          <div className="space-y-4">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6c7c89] mb-2">
                Assigned Course Offerings ({selectedStaffForDetail.assignedOfferings.length})
              </h4>
              {selectedStaffForDetail.assignedOfferings.length === 0 ? (
                <p className="text-xs text-[#6c7c89]">No course offerings currently assigned.</p>
              ) : (
                <div className="border border-[#062b42]/12 rounded-xl divide-y divide-[#062b42]/8 overflow-hidden">
                  {selectedStaffForDetail.assignedOfferings.map((ao, i) => (
                    <div key={i} className="px-4 py-2.5 flex items-center justify-between text-xs bg-white">
                      <div>
                        <span className="font-mono-tabular font-bold text-[#062b42]">{ao.courseCode}</span>{' '}
                        <span className="text-[#4a6274]">— {ao.courseTitle}</span>
                        <div className="text-[11px] text-[#6c7c89] mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span>
                            {ao.isElectiveGroup ? (ao.electiveGroupName || ao.sectionLabel) : `Section ${ao.sectionLabel}`} · {ao.role}
                          </span>
                          {ao.isElectiveGroup && (
                            <Badge tone="violet">
                              Elective{typeof ao.enrolledCount === 'number' ? ` · ${ao.enrolledCount} students` : ''}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <Badge tone="navy">
                        <span className="font-mono-tabular">{ao.hours} h/wk</span>
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedStaffForDetail.unavailableSlots.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6c7c89] mb-2">
                  Unavailable Time Windows
                </h4>
                <div className="flex flex-wrap gap-2 text-xs font-mono-tabular">
                  {selectedStaffForDetail.unavailableSlots.map((u, idx) => (
                    <Badge key={idx} tone="warning">
                      {u.day} {u.startTime}–{u.endTime}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* BULK ASSIGNMENT MODAL */}
      <Modal
        open={showBulkModal}
        onClose={() => setShowBulkModal(false)}
        size="xl"
        title={`Bulk Assign Across ${selectedIds.length} Offering(s)`}
        subtitle="Preview conflict checks and published schedule impact before applying changes across selected offerings."
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={isLoadingBulkPreview}
              loadingText="Previewing..."
              disabled={isApplyingBulk}
              onClick={handlePreviewBulk}
            >
              Preview Changes
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowBulkModal(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={isApplyingBulk}
                loadingText="Applying..."
                disabled={!bulkPreview || bulkPreview.invalidCount > 0 || bulkPreview.applicableCount === 0}
                onClick={() => handleApplyBulk(false)}
              >
                Apply Changes
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase mb-1">
                Lecture Instructor (Optional)
              </label>
              <Select
                size="sm"
                value={bulkInstructorId}
                onChange={e => {
                  setBulkInstructorId(e.target.value);
                  setBulkPreview(null);
                }}
              >
                <option value="">Leave unchanged</option>
                {staffDirectory
                  .filter(s => s.staffRole === 'faculty' && s.isActive)
                  .map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.currentWeeklyHours}/{s.maxWeeklyHours}h)
                    </option>
                  ))}
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase mb-1">
                Lab Engineer (Optional)
              </label>
              <Select
                size="sm"
                value={bulkLabEngineerId}
                onChange={e => {
                  setBulkLabEngineerId(e.target.value);
                  setBulkPreview(null);
                }}
              >
                <option value="">Leave unchanged</option>
                {staffDirectory
                  .filter(s => s.staffRole === 'lab_engineer' && s.isActive)
                  .map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.currentWeeklyHours}/{s.maxWeeklyHours}h)
                    </option>
                  ))}
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase mb-1">
                Specific Laboratory (Optional)
              </label>
              <Select
                size="sm"
                value={bulkAssignedLabId}
                onChange={e => {
                  setBulkAssignedLabId(e.target.value);
                  setBulkPreview(null);
                }}
              >
                <option value="">Leave unchanged</option>
                {laboratories
                  .filter(l => l.isAvailable)
                  .map(l => (
                    <option key={l.id} value={l.id}>
                      {l.code} — {l.name} ({l.capacity} cap)
                    </option>
                  ))}
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1 text-xs text-[#062b42]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={bulkOverwrite}
                onChange={e => {
                  setBulkOverwrite(e.target.checked);
                  setBulkPreview(null);
                }}
                className="rounded border-[#062b42]/30 accent-[#ff4a22]"
              />
              <span>Overwrite already assigned offerings (otherwise fills unassigned only)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={bulkAllowOverride}
                onChange={e => {
                  setBulkAllowOverride(e.target.checked);
                  setBulkPreview(null);
                }}
                className="rounded border-[#062b42]/30 accent-[#ff4a22]"
              />
              <span>Allow weekly workload cap override</span>
            </label>
          </div>

          {bulkPreview && (
            <div className="border border-[#062b42]/12 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-[#f9f0e5] border-b border-[#062b42]/10 flex flex-wrap gap-4 text-xs font-mono-tabular">
                <span>Will Update: <strong>{bulkPreview.applicableCount}</strong></span>
                <span>Overwrites: <strong>{bulkPreview.overwriteCount}</strong></span>
                <span className={bulkPreview.invalidCount > 0 ? 'text-[#dc2626]' : ''}>
                  Invalid: <strong>{bulkPreview.invalidCount}</strong>
                </span>
                {bulkPreview.publishedImpactCount > 0 && (
                  <span className="text-[#d97706]">
                    Published Schedule Impact: <strong>{bulkPreview.publishedImpactCount}</strong>
                  </span>
                )}
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-[#062b42]/8 text-xs">
                {bulkPreview.previewRows.map(r => (
                  <div key={r.offeringId} className="px-4 py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-[#062b42]">
                        <span className="font-mono-tabular">{r.courseCode}</span> · {r.sectionLabel}
                      </div>
                      {r.changedFields.length === 0 ? (
                        <div className="text-[11px] text-[#6c7c89]">
                          Skipped ({r.skippedReasons.join(', ') || 'unchanged'})
                        </div>
                      ) : (
                        <div className="text-[11px] text-[#4a6274]">
                          Fields: {r.changedFields.join(', ')}
                        </div>
                      )}
                      {r.errors.length > 0 && (
                        <div className="text-[11px] text-[#dc2626] mt-0.5">{r.errors[0].message}</div>
                      )}
                    </div>
                    <Badge tone={r.valid ? 'success' : 'error'}>
                      {r.valid ? 'Valid' : 'Blocked'}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* COPY SECTION MODAL */}
      <Modal
        open={showCopyModal}
        onClose={() => setShowCopyModal(false)}
        size="lg"
        title="Copy Assignments Between Sections"
        subtitle="Replicate validated lecturer, lab engineer, and laboratory pins from a source section onto parallel sections."
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={isLoadingCopyPreview}
              loadingText="Previewing..."
              disabled={isApplyingCopy}
              onClick={handlePreviewCopy}
            >
              Preview Copy
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowCopyModal(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={isApplyingCopy}
                loadingText="Copying..."
                disabled={
                  !copyPreview ||
                  (copyPreview.invalidCount || 0) > 0 ||
                  (copyPreview.willApplyCount || 0) === 0
                }
                onClick={() => handleApplyCopy(false)}
              >
                Confirm Copy
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase mb-1">
              Source Section
            </label>
            <Select
              size="sm"
              value={copySourceSectionId}
              onChange={e => {
                const nextSrc = e.target.value;
                setCopySourceSectionId(nextSrc);
                setCopyTargetSectionIds(prev => prev.filter(id => id !== nextSrc));
                setCopyPreview(null);
              }}
            >
              {(hierarchy?.sections || []).map(s => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase mb-1">
              Target Sections
            </label>
            <div className="max-h-40 overflow-y-auto border border-[#062b42]/12 rounded-xl divide-y divide-[#062b42]/8">
              {(hierarchy?.sections || [])
                .filter(s => s.id !== copySourceSectionId)
                .map(s => {
                  const checked = copyTargetSectionIds.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className="px-3.5 py-2 flex items-center gap-2.5 text-xs hover:bg-[#fcf7f1] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setCopyTargetSectionIds(prev =>
                            prev.includes(s.id) ? prev.filter(x => x !== s.id) : [...prev, s.id]
                          );
                          setCopyPreview(null);
                        }}
                        className="rounded border-[#062b42]/30 accent-[#ff4a22]"
                      />
                      <span className="font-mono-tabular font-semibold text-[#062b42]">{s.code}</span>
                      <span className="text-[#6c7c89]">{s.cohortCode}</span>
                    </label>
                  );
                })}
            </div>
          </div>

          <div className="flex flex-wrap gap-6 text-xs text-[#062b42]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={copyOverwrite}
                onChange={e => {
                  setCopyOverwrite(e.target.checked);
                  setCopyPreview(null);
                }}
                className="rounded border-[#062b42]/30 accent-[#ff4a22]"
              />
              <span>Overwrite existing target assignments</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={copyAllowOverride}
                onChange={e => {
                  setCopyAllowOverride(e.target.checked);
                  setCopyPreview(null);
                }}
                className="rounded border-[#062b42]/30 accent-[#ff4a22]"
              />
              <span>Allow weekly workload cap override</span>
            </label>
          </div>

          {copyPreview && (
            <div className="border border-[#062b42]/12 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-[#f9f0e5] border-b border-[#062b42]/10 text-xs font-mono-tabular flex flex-wrap gap-4">
                <span>Matched: <strong>{copyPreview.matchedOfferings || 0}</strong></span>
                <span>Will Apply: <strong>{copyPreview.willApplyCount || 0}</strong></span>
                <span>Overwrites: <strong>{copyPreview.overwriteCount || 0}</strong></span>
                <span className={(copyPreview.invalidCount || 0) > 0 ? 'text-[#dc2626]' : ''}>
                  Invalid: <strong>{copyPreview.invalidCount || 0}</strong>
                </span>
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-[#062b42]/8 text-xs">
                {(copyPreview.items || []).map(item => (
                  <div key={item.offeringId} className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono-tabular font-semibold text-[#062b42]">{item.courseCode}</span> · {item.sectionLabel}
                      {item.errors.length > 0 && (
                        <div className="text-[11px] text-[#dc2626]">{item.errors[0].message}</div>
                      )}
                    </div>
                    <Badge tone={item.valid ? 'success' : 'error'}>
                      {item.valid ? `${item.changedFields.length} field(s)` : 'Invalid'}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* TIMETABLE IMPACT CONFIRMATION MODAL (HTTP 409) */}
      <Modal
        open={Boolean(impactConfirm)}
        onClose={() => setImpactConfirm(null)}
        size="md"
        title={impactConfirm?.title || 'Confirm Timetable Impact'}
        footer={
          <div className="w-full flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isSavingSingle || isApplyingBulk || isApplyingCopy || isClearingBulk || isAssigningSections !== null}
              onClick={() => {
                setImpactConfirm(null);
                setPendingSectionPayload(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={isSavingSingle || isApplyingBulk || isApplyingCopy || isClearingBulk || isAssigningSections !== null}
              loadingText="Saving..."
              onClick={confirmModalProceed}
            >
              Confirm &amp; Save Change
            </Button>
          </div>
        }
      >
        {impactConfirm && (
          <div className="space-y-3">
            <Alert variant="warning" title="Published Schedule Impact">
              {impactConfirm.description}
            </Alert>
            {impactConfirm.affectedVersions && impactConfirm.affectedVersions.length > 0 && (
              <div className="p-3 bg-[#f9f0e5] border border-[#062b42]/10 rounded-xl text-xs text-[#062b42]">
                Versions impacted:{' '}
                <span className="font-semibold">
                  {impactConfirm.affectedVersions.map(v => `${v.name} (${v.status})`).join(', ')}
                </span>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
