import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Edit3,
  FlaskConical,
  Layers,
  Lock,
  Plus,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users
} from 'lucide-react';
import { showAppPopup } from './ToastPopupHost';
import { TableSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  MetricCard,
  Modal,
  ProgressBar,
  SearchInput,
  Select
} from './ui';
import {
  addElectiveGroupMembersApi,
  AssignmentApiError,
  AuthenticatedVotingUser,
  createElectiveGroupApi,
  deleteElectiveGroupApi,
  fetchElectiveEligibleStudentsApi,
  fetchElectiveGroupsApi,
  removeElectiveGroupMemberApi,
  updateElectiveGroupApi
} from '../services/votingApi';
import type {
  AssignmentLaboratoryDTO,
  AssignmentWorkspaceResponseDTO,
  ElectiveCourseOptionDTO,
  ElectiveEligibleStudentDTO,
  ElectiveGroupDTO,
  ElectiveGroupSourceSummaryDTO,
  StaffWorkloadDTO
} from '../types/institutional';

interface ElectiveGroupsPanelProps {
  currentUser: AuthenticatedVotingUser;
  institutionId: string;
  isDeptAdmin: boolean;
  authorizedDeptId: string | null;
  staffDirectory: StaffWorkloadDTO[];
  laboratories: AssignmentLaboratoryDTO[];
  hierarchy?: AssignmentWorkspaceResponseDTO['hierarchy'];
  onDataChanged?: () => void;
}

function normalizeSourceSummary(group: ElectiveGroupDTO): ElectiveGroupSourceSummaryDTO[] {
  if (Array.isArray(group.sourceSectionsSummary)) {
    return group.sourceSectionsSummary;
  }
  return [];
}

export const ElectiveGroupsPanel: React.FC<ElectiveGroupsPanelProps> = ({
  currentUser,
  institutionId,
  isDeptAdmin,
  authorizedDeptId,
  staffDirectory,
  laboratories,
  hierarchy,
  onDataChanged
}) => {
  const [groups, setGroups] = useState<ElectiveGroupDTO[]>([]);
  const [electiveCourses, setElectiveCourses] = useState<ElectiveCourseOptionDTO[]>([]);
  const [summary, setSummary] = useState({
    totalGroups: 0,
    totalEnrolledStudents: 0,
    totalCapacity: 0,
    unassignedInstructorCount: 0,
    electiveCoursesCount: 0
  });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [courseFilter, setCourseFilter] = useState('all');
  const [termFilter, setTermFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');

  // Selected Group Detail
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [rosterSearch, setRosterSearch] = useState('');
  const [removingStudentId, setRemovingStudentId] = useState<string | null>(null);

  // Create / Edit Group Modal
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ElectiveGroupDTO | null>(null);
  const [formCourseId, setFormCourseId] = useState('');
  const [formTermId, setFormTermId] = useState('');
  const [formDeptId, setFormDeptId] = useState('');
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formCapacity, setFormCapacity] = useState(40);
  const [formInstructorId, setFormInstructorId] = useState('');
  const [formLabEngineerId, setFormLabEngineerId] = useState('');
  const [formAssignedLabId, setFormAssignedLabId] = useState('');
  const [formEligibleDepts, setFormEligibleDepts] = useState<string[]>([]);
  const [formEligibleProgs, setFormEligibleProgs] = useState<string[]>([]);
  const [formEligibleSems, setFormEligibleSems] = useState<number[]>([]);
  const [formShowEligibility, setFormShowEligibility] = useState(false);
  const [formNotes, setFormNotes] = useState('');
  const [formIsActive, setFormIsActive] = useState(true);
  const [isSavingGroup, setIsSavingGroup] = useState(false);

  // Allocate Students Modal
  const [allocateGroup, setAllocateGroup] = useState<ElectiveGroupDTO | null>(null);
  const [allocDeptId, setAllocDeptId] = useState('all');
  const [allocProgId, setAllocProgId] = useState('all');
  const [allocBatchId, setAllocBatchId] = useState('all');
  const [allocSectionId, setAllocSectionId] = useState('all');
  const [allocSearch, setAllocSearch] = useState('');
  const [eligibleStudents, setEligibleStudents] = useState<ElectiveEligibleStudentDTO[]>([]);
  const [allocCounts, setAllocCounts] = useState({
    total: 0,
    eligible: 0,
    alreadyInGroup: 0,
    conflictingGroup: 0,
    ineligible: 0
  });
  const [isLoadingEligible, setIsLoadingEligible] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [isAddingMembers, setIsAddingMembers] = useState(false);

  // Safe Delete Modal
  const [deleteTarget, setDeleteTarget] = useState<ElectiveGroupDTO | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadGroups = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setLoadError(null);
      try {
        const res = await fetchElectiveGroupsApi(currentUser, {
          universityId: institutionId,
          courseId: courseFilter !== 'all' ? courseFilter : undefined,
          termId: termFilter !== 'all' ? termFilter : undefined,
          departmentId: deptFilter !== 'all' ? deptFilter : undefined,
          search: searchQuery.trim() || undefined
        });
        setGroups(res.groups || []);
        setElectiveCourses(res.electiveCourses || []);
        setSummary(res.summary);
        setSelectedGroupId(prev => {
          if (prev && res.groups.some(g => g.id === prev)) return prev;
          return res.groups[0]?.id || null;
        });
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Unable to load elective groups.');
      } finally {
        setIsLoading(false);
      }
    },
    [currentUser, institutionId, courseFilter, termFilter, deptFilter, searchQuery]
  );

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  const selectedGroup = useMemo(
    () => groups.find(g => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId]
  );

  useEffect(() => {
    if (allocateGroup) {
      const refreshed = groups.find(g => g.id === allocateGroup.id);
      if (refreshed) setAllocateGroup(refreshed);
    }
  }, [groups, allocateGroup]);

  const filteredRoster = useMemo(() => {
    if (!selectedGroup) return [];
    const roster = selectedGroup.enrolledStudents || [];
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter(st =>
      [
        st.name,
        st.email || '',
        st.registrationNumber || '',
        st.homeBatchCode || '',
        st.departmentCode || '',
        st.programCode || '',
        st.sectionName || ''
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [selectedGroup, rosterSearch]);

  const selectedFormCourse = useMemo(
    () => electiveCourses.find(c => c.id === formCourseId) || null,
    [electiveCourses, formCourseId]
  );

  const openCreateModal = () => {
    const defaultCourse = electiveCourses[0] || null;
    const defaultCourseId = defaultCourse?.id || '';
    const existingForCourse = groups.filter(g => g.courseId === defaultCourseId);
    const nextIdx = existingForCourse.length + 1;
    setEditingGroup(null);
    setFormCourseId(defaultCourseId);
    setFormTermId(hierarchy?.terms?.[0]?.id || '');
    setFormDeptId(
      isDeptAdmin && authorizedDeptId
        ? authorizedDeptId
        : defaultCourse?.departmentId || hierarchy?.departments?.[0]?.id || ''
    );
    setFormName(defaultCourse ? `${defaultCourse.code} Group ${nextIdx}` : '');
    setFormCode(`G${nextIdx}`);
    setFormCapacity(40);
    setFormInstructorId('');
    setFormLabEngineerId('');
    setFormAssignedLabId('');
    setFormEligibleDepts([]);
    setFormEligibleProgs([]);
    setFormEligibleSems([]);
    setFormShowEligibility(false);
    setFormNotes('');
    setFormIsActive(true);
    setShowGroupModal(true);
  };

  const openEditModal = (grp: ElectiveGroupDTO) => {
    setEditingGroup(grp);
    setFormCourseId(grp.courseId);
    setFormTermId(grp.termId || hierarchy?.terms?.[0]?.id || '');
    setFormDeptId(grp.departmentId || '');
    setFormName(grp.name);
    setFormCode(grp.groupCode);
    setFormCapacity(grp.capacity);
    setFormInstructorId(grp.instructorId || '');
    setFormLabEngineerId(grp.requiresLab ? grp.labEngineerId || '' : '');
    setFormAssignedLabId(grp.requiresLab ? grp.assignedLabId || '' : '');
    const eDepts = grp.eligibleDepartmentIds || [];
    const eProgs = grp.eligibleProgramIds || [];
    const eSems = grp.eligibleSemesters || [];
    setFormEligibleDepts(eDepts);
    setFormEligibleProgs(eProgs);
    setFormEligibleSems(eSems);
    setFormShowEligibility(eDepts.length > 0 || eProgs.length > 0 || eSems.length > 0);
    setFormNotes(grp.notes || '');
    setFormIsActive(grp.isActive);
    setShowGroupModal(true);
  };

  const handleFormCourseChange = (nextCourseId: string) => {
    setFormCourseId(nextCourseId);
    const crs = electiveCourses.find(c => c.id === nextCourseId);
    if (!crs) return;
    if (!editingGroup) {
      const count = groups.filter(g => g.courseId === nextCourseId).length + 1;
      setFormName(`${crs.code} Group ${count}`);
      setFormCode(`G${count}`);
      if (!(isDeptAdmin && authorizedDeptId) && crs.departmentId) {
        setFormDeptId(crs.departmentId);
      }
    }
    if (!crs.requiresLab) {
      setFormLabEngineerId('');
      setFormAssignedLabId('');
    }
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formCourseId) {
      showAppPopup({
        title: 'Elective Course Required',
        message: 'Select an elective course before saving this group.',
        variant: 'info'
      });
      return;
    }
    if (!formName.trim()) {
      showAppPopup({
        title: 'Group Name Required',
        message: 'Provide a group name such as AI Group 1.',
        variant: 'info'
      });
      return;
    }
    const requiresLab = Boolean(selectedFormCourse?.requiresLab || editingGroup?.requiresLab);
    setIsSavingGroup(true);
    try {
      if (editingGroup) {
        const res = await updateElectiveGroupApi(currentUser, editingGroup.id, {
          name: formName.trim(),
          groupCode: formCode.trim() || undefined,
          termId: formTermId || undefined,
          departmentId: formDeptId || undefined,
          capacity: Number(formCapacity) || 40,
          instructorId: formInstructorId || null,
          labEngineerId: requiresLab ? formLabEngineerId || null : null,
          assignedLabId: requiresLab ? formAssignedLabId || null : null,
          eligibleDepartmentIds: formEligibleDepts,
          eligibleProgramIds: formEligibleProgs,
          eligibleSemesters: formEligibleSems,
          notes: formNotes.trim(),
          isActive: formIsActive
        });
        showAppPopup({
          title: 'Elective Group Updated',
          message: res.message,
          variant: 'success'
        });
        setSelectedGroupId(res.group?.id || editingGroup.id);
      } else {
        const res = await createElectiveGroupApi(currentUser, {
          universityId: institutionId,
          courseId: formCourseId,
          name: formName.trim(),
          groupCode: formCode.trim() || undefined,
          termId: formTermId || undefined,
          departmentId: formDeptId || undefined,
          capacity: Number(formCapacity) || 40,
          instructorId: formInstructorId || null,
          labEngineerId: requiresLab ? formLabEngineerId || null : null,
          assignedLabId: requiresLab ? formAssignedLabId || null : null,
          eligibleDepartmentIds: formEligibleDepts,
          eligibleProgramIds: formEligibleProgs,
          eligibleSemesters: formEligibleSems,
          notes: formNotes.trim(),
          isActive: formIsActive
        });
        showAppPopup({
          title: 'Elective Group Created',
          message: res.message,
          variant: 'success'
        });
        if (res.group?.id) setSelectedGroupId(res.group.id);
      }
      setShowGroupModal(false);
      await loadGroups(true);
      onDataChanged?.();
    } catch (err) {
      showAppPopup({
        title: 'Unable to Save Elective Group',
        message: err instanceof Error ? err.message : 'Request failed.',
        variant: 'error'
      });
    } finally {
      setIsSavingGroup(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteElectiveGroupApi(currentUser, deleteTarget.id);
      showAppPopup({
        title: 'Elective Group Deleted',
        message: res.message,
        variant: 'info'
      });
      setDeleteTarget(null);
      await loadGroups(true);
      onDataChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete elective group.';
      setDeleteError(msg);
      if (!(err instanceof AssignmentApiError && err.status === 409)) {
        showAppPopup({
          title: 'Delete Failed',
          message: msg,
          variant: 'error'
        });
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRemoveMember = async (groupId: string, studentId: string, studentName: string) => {
    setRemovingStudentId(studentId);
    try {
      const res = await removeElectiveGroupMemberApi(currentUser, groupId, studentId);
      showAppPopup({
        title: 'Student Removed',
        message: `${studentName} removed from ${res.group?.name || 'elective group'}.`,
        variant: 'info'
      });
      await loadGroups(true);
      onDataChanged?.();
    } catch (err) {
      showAppPopup({
        title: 'Removal Failed',
        message: err instanceof Error ? err.message : 'Unable to remove student.',
        variant: 'error'
      });
    } finally {
      setRemovingStudentId(null);
    }
  };

  // Cascading options for Allocate Students modal
  const allocPrograms = useMemo(() => {
    const progs = hierarchy?.programs || [];
    if (allocDeptId === 'all') return progs;
    return progs.filter(p => p.departmentId === allocDeptId);
  }, [hierarchy?.programs, allocDeptId]);

  const allocBatches = useMemo(() => {
    const batches = hierarchy?.academicBatches || [];
    return batches.filter(b => {
      if (allocDeptId !== 'all' && b.departmentId && b.departmentId !== allocDeptId) return false;
      if (allocProgId !== 'all' && b.programId && b.programId !== allocProgId) return false;
      return true;
    });
  }, [hierarchy?.academicBatches, allocDeptId, allocProgId]);

  const allocSections = useMemo(() => {
    const secs = hierarchy?.sections || [];
    return secs.filter(s => {
      if (allocDeptId !== 'all' && s.departmentId !== allocDeptId) return false;
      if (allocProgId !== 'all' && s.programId !== allocProgId) return false;
      if (allocBatchId !== 'all') {
        if (s.academicBatchId) return s.academicBatchId === allocBatchId;
        const targetBatch = allocBatches.find(b => b.id === allocBatchId);
        if (targetBatch && (s.batchCode || s.cohortCode) !== targetBatch.batchCode) return false;
      }
      return true;
    });
  }, [hierarchy?.sections, allocDeptId, allocProgId, allocBatchId, allocBatches]);

  const loadEligibleStudents = useCallback(async () => {
    if (!allocateGroup) return;
    setIsLoadingEligible(true);
    try {
      const res = await fetchElectiveEligibleStudentsApi(currentUser, {
        universityId: institutionId,
        groupId: allocateGroup.id,
        departmentId: allocDeptId !== 'all' ? allocDeptId : undefined,
        programId: allocProgId !== 'all' ? allocProgId : undefined,
        academicBatchId: allocBatchId !== 'all' ? allocBatchId : undefined,
        sectionId: allocSectionId !== 'all' ? allocSectionId : undefined,
        search: allocSearch.trim() || undefined
      });
      setEligibleStudents(res.students || []);
      setAllocCounts(res.counts);
      setSelectedStudentIds(prev =>
        prev.filter(id => res.students.some(st => st.studentId === id && st.eligible))
      );
    } catch (err) {
      showAppPopup({
        title: 'Unable to Load Students',
        message: err instanceof Error ? err.message : 'Failed to fetch eligible students.',
        variant: 'error'
      });
    } finally {
      setIsLoadingEligible(false);
    }
  }, [
    allocateGroup,
    currentUser,
    institutionId,
    allocDeptId,
    allocProgId,
    allocBatchId,
    allocSectionId,
    allocSearch
  ]);

  useEffect(() => {
    if (allocateGroup) {
      void loadEligibleStudents();
    }
  }, [allocateGroup, loadEligibleStudents]);

  const openAllocateModal = (grp: ElectiveGroupDTO) => {
    setAllocateGroup(grp);
    setAllocDeptId('all');
    setAllocProgId('all');
    setAllocBatchId('all');
    setAllocSectionId('all');
    setAllocSearch('');
    setSelectedStudentIds([]);
  };

  const eligibleVisibleStudents = useMemo(
    () => eligibleStudents.filter(s => s.eligible),
    [eligibleStudents]
  );

  const allEligibleVisibleSelected =
    eligibleVisibleStudents.length > 0 &&
    eligibleVisibleStudents.every(s => selectedStudentIds.includes(s.studentId));

  const toggleAllEligibleVisible = () => {
    if (allEligibleVisibleSelected) {
      const visIds = new Set(eligibleVisibleStudents.map(s => s.studentId));
      setSelectedStudentIds(prev => prev.filter(id => !visIds.has(id)));
    } else {
      const rem = allocateGroup
        ? Math.max(0, allocateGroup.capacity - allocateGroup.enrolledCount)
        : eligibleVisibleStudents.length;
      const merged = new Set(selectedStudentIds);
      for (const s of eligibleVisibleStudents) {
        if (merged.size >= rem && !merged.has(s.studentId)) break;
        merged.add(s.studentId);
      }
      setSelectedStudentIds(Array.from(merged));
    }
  };

  const handleEnrollSelected = async () => {
    if (!allocateGroup || selectedStudentIds.length === 0) return;
    setIsAddingMembers(true);
    try {
      const res = await addElectiveGroupMembersApi(currentUser, allocateGroup.id, {
        studentIds: selectedStudentIds,
        skipIneligible: false
      });
      showAppPopup({
        title: 'Students Enrolled',
        message: res.message,
        variant: 'success'
      });
      setSelectedStudentIds([]);
      await Promise.all([loadGroups(true), loadEligibleStudents()]);
      onDataChanged?.();
    } catch (err) {
      showAppPopup({
        title: 'Enrollment Blocked',
        message: err instanceof Error ? err.message : 'Unable to add selected students.',
        variant: 'error'
      });
    } finally {
      setIsAddingMembers(false);
    }
  };

  const handleBulkAddSection = async () => {
    if (!allocateGroup || allocSectionId === 'all') return;
    setIsAddingMembers(true);
    try {
      const res = await addElectiveGroupMembersApi(currentUser, allocateGroup.id, {
        sectionBatchId: allocSectionId,
        skipIneligible: true
      });
      const skipNote =
        res.skipped && res.skipped.length > 0
          ? ` (${res.skipped.length} skipped due to eligibility, conflict, or capacity)`
          : '';
      showAppPopup({
        title: 'Section Bulk Enrollment Complete',
        message: `${res.message}${skipNote}`,
        variant: res.addedCount > 0 ? 'success' : 'info'
      });
      setSelectedStudentIds([]);
      await Promise.all([loadGroups(true), loadEligibleStudents()]);
      onDataChanged?.();
    } catch (err) {
      showAppPopup({
        title: 'Section Enrollment Blocked',
        message: err instanceof Error ? err.message : 'Unable to bulk add students from this section.',
        variant: 'error'
      });
    } finally {
      setIsAddingMembers(false);
    }
  };

  const activeFaculty = useMemo(
    () => staffDirectory.filter(s => s.staffRole === 'faculty' && s.isActive),
    [staffDirectory]
  );
  const activeLabEngineers = useMemo(
    () => staffDirectory.filter(s => s.staffRole === 'lab_engineer' && s.isActive),
    [staffDirectory]
  );

  const formProgramsForDepts = useMemo(() => {
    const progs = hierarchy?.programs || [];
    if (formEligibleDepts.length === 0) return progs;
    return progs.filter(p => formEligibleDepts.includes(p.departmentId));
  }, [hierarchy?.programs, formEligibleDepts]);

  return (
    <div className="space-y-5">
      {/* KPI Summary Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricCard
          label="Elective Groups"
          value={summary.totalGroups}
          sublabel={`${summary.electiveCoursesCount} elective course(s)`}
          accentTone="navy"
          icon={<Layers className="w-4 h-4" />}
        />
        <MetricCard
          label="Enrolled Students"
          value={`${summary.totalEnrolledStudents} / ${summary.totalCapacity}`}
          sublabel="Cross-section seats filled"
          accentTone="cyan"
          icon={<Users className="w-4 h-4" />}
        />
        <MetricCard
          label="Assigned Faculty"
          value={Math.max(0, summary.totalGroups - summary.unassignedInstructorCount)}
          sublabel="Groups with instructor"
          accentTone="violet"
          icon={<UserCheck className="w-4 h-4" />}
        />
        <MetricCard
          label="Needs Instructor"
          value={summary.unassignedInstructorCount}
          sublabel="Require faculty assignment"
          accentTone={summary.unassignedInstructorCount > 0 ? 'orange' : 'cream'}
          icon={<AlertTriangle className="w-4 h-4" />}
        />
      </div>

      {/* Filters + Create Group Action Bar */}
      <Card padding="md" className="border-[#062b42]/10 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 flex-1">
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Elective Course
              </label>
              <Select size="sm" value={courseFilter} onChange={e => setCourseFilter(e.target.value)}>
                <option value="all">All Elective Courses ({electiveCourses.length})</option>
                {electiveCourses.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.title}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Academic Term
              </label>
              <Select size="sm" value={termFilter} onChange={e => setTermFilter(e.target.value)}>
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
                onChange={e => setDeptFilter(e.target.value)}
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
                Search Groups
              </label>
              <SearchInput
                size="sm"
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder="Group name, code, instructor..."
              />
            </div>
          </div>

          <div className="shrink-0">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={electiveCourses.length === 0}
              onClick={openCreateModal}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
            >
              Create Elective Group
            </Button>
          </div>
        </div>

        {!isLoading && electiveCourses.length === 0 && (
          <Alert variant="info" title="No Elective Courses Configured">
            Mark one or more courses as Electives in Academic Setup before creating cross-section elective groups.
          </Alert>
        )}
      </Card>

      {loadError && (
        <Alert
          variant="error"
          title="Unable to Load Elective Groups"
          action={
            <Button type="button" variant="secondary" size="xs" onClick={() => void loadGroups()}>
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      {/* Master-Detail Content */}
      {isLoading ? (
        <TableSkeleton rows={5} columns={5} showToolbar={false} />
      ) : groups.length === 0 ? (
        <Card padding="lg" className="border-[#062b42]/10">
          <EmptyState
            icon={<BookOpen className="w-5 h-5" />}
            title="No elective groups created yet"
            description="Create elective groups (e.g., AI Group 1, AI Group 2) to combine students across different departments, programs, batches, and sections into shared elective classes."
            action={
              electiveCourses.length > 0 ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={openCreateModal}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Create First Elective Group
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left List */}
          <div className="lg:col-span-5 space-y-2.5">
            {groups.map(grp => {
              const active = selectedGroup?.id === grp.id;
              const pct = Math.min(100, Math.round((grp.enrolledCount / Math.max(1, grp.capacity)) * 100));
              const sources = normalizeSourceSummary(grp);
              return (
                <div
                  key={grp.id}
                  onClick={() => setSelectedGroupId(grp.id)}
                  className={`rounded-2xl border p-4 cursor-pointer transition-all ${
                    active
                      ? 'bg-[#fcf7f1] border-[#062b42] shadow-[0_10px_28px_-16px_rgba(6,43,66,0.3)]'
                      : 'bg-white border-[#062b42]/12 hover:border-[#062b42]/30'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-tabular text-[11px] font-bold text-[#ff4a22]">
                          {grp.courseCode}
                        </span>
                        <span className="text-[#062b42]/30">·</span>
                        <span className="font-mono-tabular text-[11px] font-semibold text-[#5300ff]">
                          {grp.groupCode}
                        </span>
                        {!grp.isActive && <Badge tone="neutral">Inactive</Badge>}
                        {grp.hasPublishedImpact && (
                          <Badge tone="navy">
                            <Lock className="w-2.5 h-2.5" />
                            <span>Published</span>
                          </Badge>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-[#062b42] mt-0.5 truncate">
                        {grp.name}
                      </h4>
                      <p className="text-xs text-[#4a6274] truncate">{grp.courseTitle}</p>
                    </div>
                    <Badge tone={grp.enrolledCount >= grp.capacity ? 'warning' : 'cyan'}>
                      <span className="font-mono-tabular">
                        {grp.enrolledCount}/{grp.capacity}
                      </span>
                    </Badge>
                  </div>

                  <div className="mt-3 space-y-2">
                    <ProgressBar
                      value={pct}
                      tone={grp.enrolledCount >= grp.capacity ? 'orange' : 'navy'}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4a6274]">
                      <span>
                        Instructor:{' '}
                        <strong className={grp.instructorName ? 'text-[#062b42]' : 'text-[#d97706]'}>
                          {grp.instructorName || 'Unassigned'}
                        </strong>
                      </span>
                      <span className="font-mono-tabular text-[#6c7c89]">
                        {grp.isExtendedLecture
                          ? 'Extended Lecture'
                          : grp.requiresLab
                          ? 'Includes Lab'
                          : 'Lecture Only'}
                      </span>
                    </div>
                    {sources.length > 0 && (
                      <div className="text-[11px] text-[#6c7c89] truncate">
                        Sections: {sources.map(s => `${s.batchCode} (${s.count})`).join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Detail Panel */}
          {selectedGroup && (
            <Card padding="none" className="lg:col-span-7 overflow-hidden border-[#062b42]/12">
              <div className="px-5 py-4 bg-[#fcf7f1] border-b border-[#062b42]/10 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-mono-tabular font-bold text-[#ff4a22]">
                      {selectedGroup.courseCode}
                    </span>
                    <span className="text-[#062b42]/30">·</span>
                    <span className="font-mono-tabular font-semibold text-[#5300ff]">
                      Code: {selectedGroup.groupCode}
                    </span>
                    {selectedGroup.termName && (
                      <>
                        <span className="text-[#062b42]/30">·</span>
                        <span className="text-[#4a6274]">{selectedGroup.termName}</span>
                      </>
                    )}
                  </div>
                  <h3 className="font-serif-editorial text-2xl text-[#062b42] mt-0.5">
                    {selectedGroup.name}
                  </h3>
                  <p className="text-xs text-[#4a6274]">
                    {selectedGroup.courseTitle} · {selectedGroup.departmentCode || 'GEN'} ·{' '}
                    {selectedGroup.isExtendedLecture
                      ? `Extended Lecture (${selectedGroup.lectureHours || 3}h/wk Classroom)`
                      : selectedGroup.requiresLab
                      ? `Lecture (${selectedGroup.lectureHours}h) + Lab (${selectedGroup.labHours}h)`
                      : `Lecture Only (${selectedGroup.lectureHours || selectedGroup.creditHours || 3}h/wk)`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    onClick={() => openAllocateModal(selectedGroup)}
                    leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                  >
                    Allocate Students
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => openEditModal(selectedGroup)}
                    leftIcon={<Edit3 className="w-3.5 h-3.5" />}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    onClick={() => {
                      setDeleteError(null);
                      setDeleteTarget(selectedGroup);
                    }}
                    leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                  >
                    Delete
                  </Button>
                </div>
              </div>

              <div className="p-5 space-y-5 bg-white">
                {/* Teaching & Capacity Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-[#062b42]/10 bg-[#f9f0e5]/55 p-3.5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6c7c89]">
                      Assigned Instructor
                    </div>
                    {selectedGroup.instructorName ? (
                      <div className="text-sm font-semibold text-[#062b42]">
                        {selectedGroup.instructorName}
                        {selectedGroup.instructorCode && (
                          <span className="ml-1.5 font-mono-tabular text-xs font-normal text-[#6c7c89]">
                            ({selectedGroup.instructorCode})
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs font-semibold text-[#d97706]">
                        Unassigned — assign faculty before generating
                      </div>
                    )}
                    {!selectedGroup.requiresLab ? (
                      <div className="text-[11px] text-[#6c7c89] pt-1">
                        Non-lab elective: scheduled in lecture rooms with no Lab Engineer required.
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#4a6274] pt-1">
                        Lab Eng:{' '}
                        <strong className={selectedGroup.labEngineerName ? 'text-[#062b42]' : 'text-[#d97706]'}>
                          {selectedGroup.labEngineerName || 'Unassigned'}
                        </strong>
                        {selectedGroup.assignedLabName && ` · ${selectedGroup.assignedLabName}`}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[#062b42]/10 bg-[#f9f0e5]/55 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6c7c89]">
                        Enrollment &amp; Capacity
                      </span>
                      <span className="font-mono-tabular text-xs font-bold text-[#062b42]">
                        {selectedGroup.enrolledCount} / {selectedGroup.capacity}
                      </span>
                    </div>
                    <ProgressBar
                      value={Math.min(
                        100,
                        Math.round((selectedGroup.enrolledCount / Math.max(1, selectedGroup.capacity)) * 100)
                      )}
                      tone={selectedGroup.enrolledCount >= selectedGroup.capacity ? 'orange' : 'navy'}
                    />
                    <div className="text-[11px] text-[#4a6274] font-mono-tabular">
                      {Math.max(0, selectedGroup.capacity - selectedGroup.enrolledCount)} remaining seat(s)
                    </div>
                  </div>
                </div>

                {/* Cross-Section Breakdown */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6c7c89]">
                    Participating Home Sections (Non-Destructive)
                  </div>
                  {normalizeSourceSummary(selectedGroup).length === 0 ? (
                    <p className="text-xs text-[#6c7c89]">
                      No students enrolled yet. Use Allocate Students to select students across departments, batches, or sections.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {normalizeSourceSummary(selectedGroup).map((src, idx) => (
                        <Badge key={`${src.batchId}-${idx}`} tone="neutral">
                          <span className="font-mono-tabular">
                            {src.departmentCode ? `${src.departmentCode} · ` : ''}
                            {src.batchCode} ({src.count})
                          </span>
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>

                {/* Eligibility Rules Summary if Configured */}
                {((selectedGroup.eligibleDepartmentIds?.length || 0) > 0 ||
                  (selectedGroup.eligibleProgramIds?.length || 0) > 0 ||
                  (selectedGroup.eligibleSemesters?.length || 0) > 0) && (
                  <div className="rounded-xl border border-[#5300ff]/20 bg-[#dddcff]/25 px-3.5 py-2.5 text-xs text-[#062b42] flex flex-wrap items-center gap-2">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#5300ff]" />
                    <span className="font-semibold">Eligibility Restrictions:</span>
                    {(selectedGroup.eligibleDepartmentIds?.length || 0) > 0 && (
                      <span>{selectedGroup.eligibleDepartmentIds?.length} dept(s)</span>
                    )}
                    {(selectedGroup.eligibleProgramIds?.length || 0) > 0 && (
                      <span>· {selectedGroup.eligibleProgramIds?.length} program(s)</span>
                    )}
                    {(selectedGroup.eligibleSemesters?.length || 0) > 0 && (
                      <span className="font-mono-tabular">
                        · Sem {selectedGroup.eligibleSemesters?.join(', ')}
                      </span>
                    )}
                  </div>
                )}

                {/* Enrolled Student Roster */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#062b42]">
                      Enrolled Student Roster ({selectedGroup.enrolledCount})
                    </h4>
                    <div className="w-full sm:w-64">
                      <SearchInput
                        size="sm"
                        value={rosterSearch}
                        onValueChange={setRosterSearch}
                        placeholder="Search enrolled student..."
                      />
                    </div>
                  </div>

                  {filteredRoster.length === 0 ? (
                    <div className="border border-dashed border-[#062b42]/18 rounded-xl py-8 text-center text-xs text-[#6c7c89]">
                      {(selectedGroup.enrolledStudents || []).length === 0
                        ? 'No students enrolled in this elective group yet.'
                        : 'No enrolled students match your search.'}
                    </div>
                  ) : (
                    <div className="border border-[#062b42]/12 rounded-xl overflow-hidden">
                      <div className="overflow-x-auto max-h-96 overflow-y-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-[#062b42]/10 bg-[#f9f0e5] text-[11px] uppercase tracking-wider text-[#6c7c89]">
                              <th className="py-2.5 px-3.5">Student</th>
                              <th className="py-2.5 px-3">Reg. No</th>
                              <th className="py-2.5 px-3">Home Dept / Batch / Section</th>
                              <th className="py-2.5 px-3.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#062b42]/8 text-xs">
                            {filteredRoster.map(st => (
                              <tr key={st.studentId} className="hover:bg-[#fcf7f1]/70">
                                <td className="py-2.5 px-3.5">
                                  <div className="font-semibold text-[#062b42]">{st.name}</div>
                                  {st.email && (
                                    <div className="text-[11px] text-[#6c7c89]">{st.email}</div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 font-mono-tabular text-[#4a6274]">
                                  {st.registrationNumber || '—'}
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-mono-tabular font-semibold text-[#062b42]">
                                    {st.homeBatchCode || st.batchCode || '—'}
                                    {st.sectionName ? ` · Sec ${st.sectionName}` : ''}
                                  </div>
                                  <div className="text-[11px] text-[#6c7c89]">
                                    {st.departmentCode || 'GEN'}
                                    {st.programCode ? ` · ${st.programCode}` : ''}
                                    {st.semester ? ` · Sem ${st.semester}` : ''}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3.5 text-right">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    loading={removingStudentId === st.studentId}
                                    onClick={() =>
                                      void handleRemoveMember(selectedGroup.id, st.studentId, st.name)
                                    }
                                    leftIcon={<UserMinus className="w-3.5 h-3.5 text-[#dc2626]" />}
                                    className="text-[#dc2626]"
                                  >
                                    Remove
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* CREATE / EDIT ELECTIVE GROUP MODAL */}
      <Modal
        open={showGroupModal}
        onClose={() => setShowGroupModal(false)}
        size="lg"
        title={editingGroup ? `Edit ${editingGroup.name}` : 'Create Elective Group'}
        subtitle="Configure group identity, capacity, faculty instructor, and optional cross-department eligibility."
        footer={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => setShowGroupModal(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="elective-group-form"
              variant="primary"
              size="sm"
              loading={isSavingGroup}
              loadingText="Saving..."
            >
              {editingGroup ? 'Save Group Changes' : 'Create Elective Group'}
            </Button>
          </>
        }
      >
        <form id="elective-group-form" onSubmit={handleSaveGroup} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Elective Course *
              </label>
              <Select
                size="sm"
                value={formCourseId}
                disabled={Boolean(editingGroup)}
                onChange={e => handleFormCourseChange(e.target.value)}
              >
                <option value="">Select elective course...</option>
                {electiveCourses.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.title}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Academic Term
              </label>
              <Select size="sm" value={formTermId} onChange={e => setFormTermId(e.target.value)}>
                {(hierarchy?.terms || []).map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.code})
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Group Name *
              </label>
              <input
                type="text"
                required
                value={formName}
                onChange={e => setFormName(e.target.value)}
                placeholder="e.g., AI Group 1"
                className="w-full rounded-xl border border-[#062b42]/18 bg-white px-3 py-2 text-xs text-[#062b42] focus:border-[#062b42] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Group Code
              </label>
              <input
                type="text"
                value={formCode}
                onChange={e => setFormCode(e.target.value)}
                placeholder="e.g., G1"
                className="w-full rounded-xl border border-[#062b42]/18 bg-white px-3 py-2 text-xs font-mono-tabular text-[#062b42] focus:border-[#062b42] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Seat Capacity *
              </label>
              <input
                type="number"
                min={editingGroup ? Math.max(1, editingGroup.enrolledCount) : 1}
                max={500}
                required
                value={formCapacity}
                onChange={e => setFormCapacity(Number(e.target.value))}
                className="w-full rounded-xl border border-[#062b42]/18 bg-white px-3 py-2 text-xs font-mono-tabular text-[#062b42] focus:border-[#062b42] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Owning Department
              </label>
              <Select
                size="sm"
                value={formDeptId}
                disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                onChange={e => setFormDeptId(e.target.value)}
              >
                <option value="">Default from course</option>
                {(hierarchy?.departments || []).map(d => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Faculty Instructor
              </label>
              <Select
                size="sm"
                value={formInstructorId}
                onChange={e => setFormInstructorId(e.target.value)}
              >
                <option value="">Unassigned (assign later)</option>
                {activeFaculty.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.departmentCode || 'GEN'} · {s.currentWeeklyHours}/{s.maxWeeklyHours}h)
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {/* Conditional Lab Controls: NEVER shown for non-lab / extended lecture courses */}
          {selectedFormCourse?.requiresLab || editingGroup?.requiresLab ? (
            <div className="rounded-xl border border-[#5300ff]/20 bg-[#dddcff]/20 p-3.5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#062b42]">
                <FlaskConical className="w-4 h-4 text-[#5300ff]" />
                <span>Laboratory Component Staff &amp; Facility</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                    Lab Engineer
                  </label>
                  <Select
                    size="sm"
                    value={formLabEngineerId}
                    onChange={e => setFormLabEngineerId(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {activeLabEngineers.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.departmentCode || 'GEN'} · {s.currentWeeklyHours}/{s.maxWeeklyHours}h)
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                    Specific Laboratory (Optional)
                  </label>
                  <Select
                    size="sm"
                    value={formAssignedLabId}
                    onChange={e => setFormAssignedLabId(e.target.value)}
                  >
                    <option value="">Auto-select compatible lab</option>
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
            </div>
          ) : (
            <div className="rounded-xl border border-[#062b42]/10 bg-[#fcf7f1] px-3.5 py-2.5 text-xs text-[#4a6274]">
              {selectedFormCourse?.isExtendedLecture || editingGroup?.isExtendedLecture
                ? 'Extended Lecture elective: uses a Faculty Instructor and Classroom only. No Lab Engineer or Laboratory is required.'
                : 'Lecture-only elective: requires a Faculty Instructor and Classroom only. No Lab Engineer or Laboratory is required.'}
            </div>
          )}

          {/* Optional Eligibility Rules */}
          <div className="border border-[#062b42]/12 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setFormShowEligibility(v => !v)}
              className="w-full px-3.5 py-2.5 bg-[#fcf7f1] flex items-center justify-between text-xs font-semibold text-[#062b42] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#5300ff]" />
                <span>Eligibility Restrictions (Optional)</span>
              </span>
              <span className="text-[11px] text-[#6c7c89] font-normal">
                {formEligibleDepts.length === 0 &&
                formEligibleProgs.length === 0 &&
                formEligibleSems.length === 0
                  ? 'Open to all active students'
                  : 'Custom rules active'}
              </span>
            </button>

            {formShowEligibility && (
              <div className="p-3.5 space-y-3 bg-white border-t border-[#062b42]/10 text-xs">
                <div>
                  <div className="text-[11px] font-semibold text-[#6c7c89] uppercase mb-1.5">
                    Eligible Departments (leave all unchecked for any)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(hierarchy?.departments || []).map(d => {
                      const checked = formEligibleDepts.includes(d.id);
                      return (
                        <label
                          key={d.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#062b42]/14 bg-[#fcf7f1]/70 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setFormEligibleDepts(prev =>
                                checked ? prev.filter(x => x !== d.id) : [...prev, d.id]
                              )
                            }
                            className="accent-[#ff4a22]"
                          />
                          <span className="font-mono-tabular font-semibold">{d.code}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-[#6c7c89] uppercase mb-1.5">
                    Eligible Programs (leave all unchecked for any)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {formProgramsForDepts.map(p => {
                      const checked = formEligibleProgs.includes(p.id);
                      return (
                        <label
                          key={p.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#062b42]/14 bg-[#fcf7f1]/70 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setFormEligibleProgs(prev =>
                                checked ? prev.filter(x => x !== p.id) : [...prev, p.id]
                              )
                            }
                            className="accent-[#ff4a22]"
                          />
                          <span className="font-mono-tabular font-semibold">{p.code}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-[#6c7c89] uppercase mb-1.5">
                    Eligible Semesters (leave all unchecked for any)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[1, 2, 3, 4, 5, 6, 7, 8].map(sem => {
                      const checked = formEligibleSems.includes(sem);
                      return (
                        <label
                          key={sem}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#062b42]/14 bg-[#fcf7f1]/70 cursor-pointer font-mono-tabular"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setFormEligibleSems(prev =>
                                checked ? prev.filter(x => x !== sem) : [...prev, sem].sort((a, b) => a - b)
                              )
                            }
                            className="accent-[#ff4a22]"
                          />
                          <span>Sem {sem}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                Admin Notes (Optional)
              </label>
              <input
                type="text"
                value={formNotes}
                onChange={e => setFormNotes(e.target.value)}
                placeholder="Optional room preference or track notes..."
                className="w-full rounded-xl border border-[#062b42]/18 bg-white px-3 py-2 text-xs text-[#062b42] focus:border-[#062b42] focus:outline-none"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#062b42] cursor-pointer pt-5">
              <input
                type="checkbox"
                checked={formIsActive}
                onChange={e => setFormIsActive(e.target.checked)}
                className="accent-[#ff4a22]"
              />
              <span>Group is active for scheduling</span>
            </label>
          </div>
        </form>
      </Modal>

      {/* ALLOCATE STUDENTS ACROSS SECTIONS MODAL */}
      <Modal
        open={Boolean(allocateGroup)}
        onClose={() => setAllocateGroup(null)}
        size="xl"
        title={allocateGroup ? `Allocate Students — ${allocateGroup.name}` : 'Allocate Students'}
        subtitle={
          allocateGroup
            ? `${allocateGroup.courseCode} (${allocateGroup.courseTitle}) · ${allocateGroup.enrolledCount}/${allocateGroup.capacity} seats filled · Original home batch & section remain unchanged.`
            : undefined
        }
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#4a6274] font-mono-tabular">
              Selected:{' '}
              <strong className="text-[#062b42]">{selectedStudentIds.length}</strong> · Remaining capacity:{' '}
              <strong
                className={
                  allocateGroup &&
                  selectedStudentIds.length > Math.max(0, allocateGroup.capacity - allocateGroup.enrolledCount)
                    ? 'text-[#dc2626]'
                    : 'text-[#062b42]'
                }
              >
                {allocateGroup ? Math.max(0, allocateGroup.capacity - allocateGroup.enrolledCount) : 0}
              </strong>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setAllocateGroup(null)}>
                Close
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={isAddingMembers}
                loadingText="Enrolling..."
                disabled={selectedStudentIds.length === 0 || isAddingMembers}
                onClick={() => void handleEnrollSelected()}
                leftIcon={<UserPlus className="w-3.5 h-3.5" />}
              >
                Enroll Selected ({selectedStudentIds.length})
              </Button>
            </div>
          </div>
        }
      >
        {allocateGroup && (
          <div className="space-y-4">
            {/* Cascading Filters */}
            <div className="rounded-xl border border-[#062b42]/12 bg-[#fcf7f1] p-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                    1. Department
                  </label>
                  <Select
                    size="sm"
                    value={allocDeptId}
                    onChange={e => {
                      setAllocDeptId(e.target.value);
                      setAllocProgId('all');
                      setAllocBatchId('all');
                      setAllocSectionId('all');
                    }}
                  >
                    <option value="all">All Departments</option>
                    {(hierarchy?.departments || []).map(d => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                    2. Program
                  </label>
                  <Select
                    size="sm"
                    value={allocProgId}
                    onChange={e => {
                      setAllocProgId(e.target.value);
                      setAllocBatchId('all');
                      setAllocSectionId('all');
                    }}
                  >
                    <option value="all">All Programs</option>
                    {allocPrograms.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                    3. Academic Batch
                  </label>
                  <Select
                    size="sm"
                    value={allocBatchId}
                    onChange={e => {
                      setAllocBatchId(e.target.value);
                      setAllocSectionId('all');
                    }}
                  >
                    <option value="all">All Batches</option>
                    {allocBatches.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.batchCode} · Sem {b.semester}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-[#6c7c89] uppercase tracking-wider mb-1">
                    4. Home Section
                  </label>
                  <Select
                    size="sm"
                    value={allocSectionId}
                    onChange={e => setAllocSectionId(e.target.value)}
                  >
                    <option value="all">All Sections</option>
                    {allocSections.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.code} ({s.studentCount} seats)
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#062b42]/10">
                <div className="w-full sm:w-72">
                  <SearchInput
                    size="sm"
                    value={allocSearch}
                    onValueChange={setAllocSearch}
                    placeholder="Search student name, email, reg no..."
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={eligibleVisibleStudents.length === 0}
                    onClick={toggleAllEligibleVisible}
                  >
                    {allEligibleVisibleSelected
                      ? 'Deselect Eligible Visible'
                      : `Select Eligible Visible (${eligibleVisibleStudents.length})`}
                  </Button>
                  {allocSectionId !== 'all' && (
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      loading={isAddingMembers}
                      onClick={() => void handleBulkAddSection()}
                      leftIcon={<Users className="w-3.5 h-3.5" />}
                    >
                      Add Entire Filtered Section
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* Summary Chips */}
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-tabular text-[#4a6274]">
              <span>Showing: <strong className="text-[#062b42]">{allocCounts.total}</strong></span>
              <span className="text-[#14532d]">Eligible: <strong>{allocCounts.eligible}</strong></span>
              <span>Already Enrolled: <strong>{allocCounts.alreadyInGroup}</strong></span>
              <span className="text-[#d97706]">In Competing Group: <strong>{allocCounts.conflictingGroup}</strong></span>
              <span className="text-[#dc2626]">Ineligible: <strong>{allocCounts.ineligible}</strong></span>
            </div>

            {/* Student Selection Table */}
            <div className="border border-[#062b42]/12 rounded-xl overflow-hidden">
              {isLoadingEligible ? (
                <TableSkeleton rows={5} columns={4} showToolbar={false} className="border-0 shadow-none" />
              ) : eligibleStudents.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#6c7c89]">
                  No students match the current department, program, batch, section, or search filter.
                </div>
              ) : (
                <div className="max-h-80 overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#062b42]/10 bg-[#f9f0e5] text-[11px] uppercase tracking-wider text-[#6c7c89]">
                        <th className="py-2.5 pl-3.5 pr-2 w-9">
                          <input
                            type="checkbox"
                            checked={allEligibleVisibleSelected}
                            disabled={eligibleVisibleStudents.length === 0}
                            onChange={toggleAllEligibleVisible}
                            className="accent-[#ff4a22]"
                          />
                        </th>
                        <th className="py-2.5 px-3">Student</th>
                        <th className="py-2.5 px-3">Home Hierarchy</th>
                        <th className="py-2.5 px-3.5">Eligibility Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8 text-xs">
                      {eligibleStudents.map(st => {
                        const checked = selectedStudentIds.includes(st.studentId);
                        return (
                          <tr
                            key={st.studentId}
                            className={
                              checked
                                ? 'bg-[#fcf7f1]'
                                : st.eligible
                                ? 'hover:bg-[#fcf7f1]/60'
                                : 'bg-[#f8fafc]/70 opacity-85'
                            }
                          >
                            <td className="py-2.5 pl-3.5 pr-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!st.eligible}
                                onChange={() =>
                                  setSelectedStudentIds(prev =>
                                    prev.includes(st.studentId)
                                      ? prev.filter(x => x !== st.studentId)
                                      : [...prev, st.studentId]
                                  )
                                }
                                className="accent-[#ff4a22] disabled:opacity-40"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-[#062b42]">{st.name}</div>
                              <div className="text-[11px] text-[#6c7c89] font-mono-tabular">
                                {st.registrationNumber || st.email || st.studentId}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono-tabular font-semibold text-[#062b42]">
                                {st.homeBatchCode || st.batchCode || 'No Section'}
                                {st.sectionName ? ` · Sec ${st.sectionName}` : ''}
                              </div>
                              <div className="text-[11px] text-[#6c7c89]">
                                {st.departmentCode || 'GEN'}
                                {st.programCode ? ` · ${st.programCode}` : ''}
                                {st.semester ? ` · Sem ${st.semester}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5">
                              {st.eligible ? (
                                <Badge tone="success">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Eligible</span>
                                </Badge>
                              ) : st.alreadyInGroup ? (
                                <Badge tone="neutral">Already Enrolled</Badge>
                              ) : st.reasonCode === 'conflicting_elective_group' ? (
                                <Badge tone="warning">
                                  In {st.conflictGroup?.groupCode || st.conflictGroup?.name || 'Competing Group'}
                                </Badge>
                              ) : (
                                <Badge tone="error">
                                  <AlertCircle className="w-3 h-3" />
                                  <span>{st.reason || 'Ineligible'}</span>
                                </Badge>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* SAFE DELETE MODAL */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        size="sm"
        title="Delete Elective Group"
        footer={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              loading={isDeleting}
              loadingText="Deleting..."
              onClick={() => void handleConfirmDelete()}
            >
              Confirm Delete
            </Button>
          </>
        }
      >
        {deleteTarget && (
          <div className="space-y-3 text-xs text-[#062b42]">
            <p>
              Delete elective group <strong>{deleteTarget.name}</strong> ({deleteTarget.courseCode} ·{' '}
              {deleteTarget.enrolledCount} enrolled student(s))?
            </p>
            <p className="text-[#4a6274]">
              Enrolled students will simply be unlinked from this elective group; their original department, batch, and home section remain untouched.
            </p>
            {deleteTarget.hasPublishedImpact && !deleteError && (
              <Alert variant="warning" title="Published Timetable Check">
                This group appears in a published or approved timetable version and cannot be deleted until removed or unpublished.
              </Alert>
            )}
            {deleteError && (
              <Alert variant="error" title="Deletion Blocked">
                {deleteError}
              </Alert>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
