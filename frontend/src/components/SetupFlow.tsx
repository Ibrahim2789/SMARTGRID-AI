import React, { useState, useEffect, useMemo } from 'react';
import { RouteType } from './SmartGridNav';
import {
  institutionalStore,
  useInstitutionalData,
  useWorkspaceLoadState,
  doesCourseMatchDepartment,
  doesGroupMatchDepartment
} from '../data/store';
import {
  getAuthorizedDepartmentId,
  isDepartmentAdminRole,
  isUniversityAdminRole
} from '../utils/userTimetableScope';
import {
  Room,
  Course,
  CourseType,
  LabSessionMode,
  Instructor,
  StudentGroup,
  Department,
  Program,
  AcademicBatch,
  DegreeLevel,
  DayOfWeek,
  RoomType,
  StaffRole,
  SessionKind,
  computeAcademicScheduleConfig,
  getEffectiveSlotDisplayForDay,
  isExtendedLectureSession,
  isLabSession
} from '../types/institutional';
import {
  Check,
  X,
  Plus,
  Download,
  Trash2,
  ArrowRight,
  ArrowLeft,
  Layers,
  BookOpen,
  Clock,
  Calendar,
  Users,
  DoorOpen,
  Building2,
  ArrowUpDown
} from 'lucide-react';
import { showAppPopup } from './ToastPopupHost';
import { TableSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  SegmentedTabs,
  Select
} from './ui';
import {
  AuthenticatedVotingUser,
  fetchInstitutionWorkspace,
  createDepartmentBackend,
  updateDepartmentBackend,
  createProgramBackend,
  updateProgramBackend,
  createAcademicBatchBackend,
  updateAcademicBatchBackend,
  createClassroomBackend,
  updateClassroomBackend,
  createCourseBackend,
  updateCourseBackend,
  createInstructorBackend,
  updateInstructorBackend,
  updateInstructorAvailabilityBackend,
  createBatchCatalogBackend,
  updateBatchBackend,
  createSectionBackend,
  autoGenerateSectionsBackend,
  bulkDeleteCatalogBackend,
  BulkCatalogEntity,
  fetchStudentsBackend,
  BackendStudentDirectoryDTO
} from '../services/votingApi';

interface SetupFlowProps {
  initialStep?: number;
  onStepChange?: (stepIdx: number) => void;
  onNavigate: (route: RouteType) => void;
  currentUser?: AuthenticatedVotingUser | null;
}

export const SetupFlow: React.FC<SetupFlowProps> = ({
  initialStep = 2,
  onStepChange,
  onNavigate,
  currentUser
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const computedTiming = computeAcademicScheduleConfig(store.timeStructure);
  const isDeptAdmin = isDepartmentAdminRole(currentUser);
  const isUniAdmin = isUniversityAdminRole(currentUser);
  const authorizedDeptId = getAuthorizedDepartmentId(currentUser);
  const authorizedDept = store.departments.find(d => d.id === authorizedDeptId);
  const authorizedDeptCode = authorizedDept?.code || '';
  const normalizeStepForRole = (rawStep: number) => {
    const cleanStep = rawStep === 6 ? 3 : rawStep;
    return isDeptAdmin && (cleanStep === 0 || cleanStep === 1) ? 2 : cleanStep;
  };
  const [activeStep, setActiveStep] = useState(() => normalizeStepForRole(initialStep));

  useEffect(() => {
    setActiveStep(normalizeStepForRole(initialStep));
  }, [initialStep, isDeptAdmin]);

  const selectStep = (idx: number) => {
    const cleanIdx = idx === 6 ? 3 : idx;
    setActiveStep(cleanIdx);
    onStepChange?.(cleanIdx);
    setSideDrawerOpen(false);
    setExpandedRowId(null);
    setSelectedRowIds([]);
  };

  const [sideDrawerOpen, setSideDrawerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  // Instructor modal availability state
  const [selectedInstructorForGrid, setSelectedInstructorForGrid] = useState<Instructor | null>(null);

  // Inspect Batch Sections Modal state
  const [inspectingBatch, setInspectingBatch] = useState<AcademicBatch | null>(null);

  // Registered Students directory from GET /api/students
  const [registeredStudents, setRegisteredStudents] = useState<BackendStudentDirectoryDTO[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);

  useEffect(() => {
    if (!currentUser?.token) return;
    if (activeStep === 4 || activeStep === 8) {
      let cancelled = false;
      setLoadingStudents(true);
      const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();
      fetchStudentsBackend(currentUser, uniId)
        .then(rows => {
          if (!cancelled) setRegisteredStudents(rows);
        })
        .catch(() => {
          if (!cancelled) setRegisteredStudents([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingStudents(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [activeStep, currentUser, store.institutionProfile?.id]);

  // Search, Filter & Sort states per step
  const [deptSearch, setDeptSearch] = useState('');
  const [progSearch, setProgSearch] = useState('');
  const [progDeptFilter, setProgDeptFilter] = useState<string>(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'ALL'
  );
  const [batchSearch, setBatchSearch] = useState('');
  const [batchDeptFilter, setBatchDeptFilter] = useState<string>(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'ALL'
  );
  const [batchProgFilter, setBatchProgFilter] = useState<string>('ALL');

  const [roomSearch, setRoomSearch] = useState('');
  const [roomTypeFilter, setRoomTypeFilter] = useState<'ALL' | RoomType>('ALL');
  const [roomSortKey, setRoomSortKey] = useState<'code' | 'building' | 'capacity' | 'type'>('code');
  const [roomSortAsc, setRoomSortAsc] = useState(true);

  const [courseSearch, setCourseSearch] = useState('');
  const [courseDeptFilter, setCourseDeptFilter] = useState<string>(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'ALL'
  );
  const [courseTypeFilter, setCourseTypeFilter] = useState<
    'ALL' | 'lecture' | 'extended_lecture' | 'lab' | 'elective'
  >('ALL');
  const [courseSortKey, setCourseSortKey] = useState<'code' | 'title' | 'type' | 'sections'>('code');
  const [courseSortAsc, setCourseSortAsc] = useState(true);

  const [instSearch, setInstSearch] = useState('');
  const [instDeptFilter, setInstDeptFilter] = useState<string>(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'ALL'
  );
  const [instRoleFilter, setInstRoleFilter] = useState<'ALL' | StaffRole>('ALL');
  const [instStatusFilter, setInstStatusFilter] = useState<'ALL' | 'available' | 'restricted'>('ALL');
  const [instSortKey, setInstSortKey] = useState<'name' | 'dept' | 'load'>('name');
  const [instSortAsc, setInstSortAsc] = useState(true);

  const [groupSearch, setGroupSearch] = useState('');
  const [groupBatchFilter, setGroupBatchFilter] = useState<string>('ALL');
  const [groupProgFilter, setGroupProgFilter] = useState<string>('ALL');
  const [groupDeptFilter, setGroupDeptFilter] = useState<string>(() =>
    isDeptAdmin && authorizedDeptId ? authorizedDeptId : 'ALL'
  );
  const [groupYearFilter, setGroupYearFilter] = useState<string>('ALL');
  const [groupSortKey, setGroupSortKey] = useState<'code' | 'dept' | 'semester' | 'size'>('code');
  const [groupSortAsc, setGroupSortAsc] = useState(true);

  useEffect(() => {
    if (isDeptAdmin && authorizedDeptId) {
      if (courseDeptFilter !== authorizedDeptId) setCourseDeptFilter(authorizedDeptId);
      if (instDeptFilter !== authorizedDeptId) setInstDeptFilter(authorizedDeptId);
      if (progDeptFilter !== authorizedDeptId) setProgDeptFilter(authorizedDeptId);
      if (batchDeptFilter !== authorizedDeptId) setBatchDeptFilter(authorizedDeptId);
      if (groupDeptFilter !== authorizedDeptId) setGroupDeptFilter(authorizedDeptId);
    }
  }, [isDeptAdmin, authorizedDeptId, courseDeptFilter, instDeptFilter, progDeptFilter, batchDeptFilter, groupDeptFilter]);

  const [sectionSearch, setSectionSearch] = useState('');
  const [sectionTypeFilter, setSectionTypeFilter] = useState<
    'ALL' | 'Lecture' | 'Extended Lecture' | 'Lab'
  >('ALL');

  // Pagination states
  const PAGE_SIZE = 15;
  const [progPage, setProgPage] = useState(1);
  const [batchPage, setBatchPage] = useState(1);
  const [roomPage, setRoomPage] = useState(1);
  const [coursePage, setCoursePage] = useState(1);
  const [instructorPage, setInstructorPage] = useState(1);
  const [groupPage, setGroupPage] = useState(1);
  const [sectionPage, setSectionPage] = useState(1);

  // Forms
  const [newSubDeptInput, setNewSubDeptInput] = useState('');
  const [deptForm, setDeptForm] = useState({
    code: '',
    name: '',
    school: 'School of Engineering & Sciences',
    subDepartments: [] as string[]
  });

  const [roomForm, setRoomForm] = useState({
    code: '',
    buildingName: 'Alan Turing Hall',
    capacity: 45,
    type: 'lecture' as RoomType,
    equipment: 'Projector, Whiteboard, Audio System',
    assignedLabEngineerId: ''
  });

  const [courseForm, setCourseForm] = useState({
    code: '',
    title: '',
    departmentId: store.departments[0]?.id || 'dept-cs',
    programId: '',
    courseType: 'lecture' as CourseType,
    lectureCredits: 3,
    labCredits: 0,
    assignedBatchId: '',
    semester: 1,
    labSessionMode: 'continuous' as LabSessionMode,
    isElective: false,
    electivePoolName: '',
    requiredRoomType: 'lecture' as RoomType
  });

  const [instructorForm, setInstructorForm] = useState({
    name: '',
    email: '',
    title: 'Associate Professor',
    staffRole: 'faculty' as StaffRole,
    staffCode: '',
    isActive: true,
    departmentId: store.departments[0]?.id || 'dept-cs',
    subDepartment: '',
    qualifiedCourseIds: [] as string[],
    maxWeeklyHours: 50
  });

  const [progForm, setProgForm] = useState({
    departmentId: (isDeptAdmin && authorizedDeptId) || store.departments[0]?.id || '',
    code: '',
    name: '',
    degreeLevel: 'Undergraduate' as DegreeLevel,
    totalSemesters: 8
  });

  const [batchForm, setBatchForm] = useState({
    departmentId: (isDeptAdmin && authorizedDeptId) || store.departments[0]?.id || '',
    programId: store.programs[0]?.id || '',
    batchCode: '2K25',
    name: '',
    year: 1,
    semester: 1
  });

  const [groupForm, setGroupForm] = useState({
    name: '',
    code: '',
    departmentId: (isDeptAdmin && authorizedDeptId) || store.departments[0]?.id || '',
    programId: store.programs[0]?.id || '',
    academicBatchId: '',
    batchCode: '2K25',
    departmentCode: store.departments[0]?.code || 'BSCS',
    section: 'A',
    sectionsInput: 'A, B',
    semester: 1,
    year: 1,
    size: 40,
    sharedCourseIds: [] as string[]
  });

  const [sectionForm, setSectionForm] = useState({
    courseId: store.courses[0]?.id || '',
    instructorId: '',
    studentGroupId: store.studentGroups[0]?.id || '',
    sessionType: 'Lecture' as SessionKind,
    sharedGroupIds: [] as string[],
    expectedEnrollment: 35
  });

  const [isMutating, setIsMutating] = useState(false);
  const [isAutoGeneratingSections, setIsAutoGeneratingSections] = useState(false);
  const [isAddingSection, setIsAddingSection] = useState(false);
  const [isSavingAvailability, setIsSavingAvailability] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const selectedIdSet = useMemo(() => new Set(selectedRowIds), [selectedRowIds]);
  const [bulkDeleteTarget, setBulkDeleteTarget] = useState<{
    mode: 'selected' | 'all';
    entity: BulkCatalogEntity;
    label: string;
    ids: string[];
    description: string;
  } | null>(null);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  useEffect(() => {
    setSelectedRowIds([]);
  }, [store.institutionProfile?.id]);

  const toggleRowSelection = (id: string) => {
    setSelectedRowIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const togglePageSelection = (pageIds: string[]) => {
    if (pageIds.length === 0) return;
    const allSelectedOnPage = pageIds.every(id => selectedIdSet.has(id));
    if (allSelectedOnPage) {
      const pageSet = new Set(pageIds);
      setSelectedRowIds(prev => prev.filter(id => !pageSet.has(id)));
    } else {
      setSelectedRowIds(prev => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const renderSelectionBar = (
    entity: BulkCatalogEntity,
    label: string,
    allVisibleIds: string[],
    description: string
  ) => {
    const validSelectedIds = allVisibleIds.filter(id => selectedIdSet.has(id));
    if (validSelectedIds.length === 0) return null;
    const allSelected = validSelectedIds.length === allVisibleIds.length;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-[14px] bg-[#fff5f0] border border-[#ff4a22]/25 text-xs text-[#062b42]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold font-mono-tabular">
            {validSelectedIds.length} of {allVisibleIds.length} {label.toLowerCase()} selected
          </span>
          {!allSelected && (
            <button
              type="button"
              onClick={() => setSelectedRowIds(allVisibleIds)}
              className="font-semibold text-[#ff4a22] hover:underline cursor-pointer"
            >
              Select all {allVisibleIds.length} rows
            </button>
          )}
          <button
            type="button"
            onClick={() => setSelectedRowIds([])}
            className="text-[#062b42]/65 hover:text-[#062b42] font-medium cursor-pointer"
          >
            Clear selection
          </button>
        </div>
        <Button
          variant="destructive"
          fillStyle="filled"
          size="xs"
          disabled={isMutating || isBulkDeleting}
          onClick={() =>
            setBulkDeleteTarget({
              mode: 'selected',
              entity,
              label,
              ids: validSelectedIds,
              description
            })
          }
          leftIcon={<Trash2 className="w-3.5 h-3.5" />}
        >
          Delete Selected ({validSelectedIds.length})
        </Button>
      </div>
    );
  };

  const handleConfirmBulkDelete = async () => {
    if (!bulkDeleteTarget || isBulkDeleting) return;
    const authUser = requireAuthUser();
    if (!authUser) return;
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();
    setIsBulkDeleting(true);
    try {
      const res = await bulkDeleteCatalogBackend(authUser, {
        universityId: uniId,
        entity: bulkDeleteTarget.entity,
        ids: bulkDeleteTarget.ids
      });
      const removedIds = res.deletedIds?.length ? res.deletedIds : bulkDeleteTarget.ids;
      institutionalStore.bulkRemoveCatalogEntities(bulkDeleteTarget.entity, removedIds);
      const removedSet = new Set(removedIds);
      setSelectedRowIds(prev => prev.filter(id => !removedSet.has(id)));
      triggerBackgroundWorkspaceSync(authUser, uniId);
      showToast(`Deleted ${res.deletedCount ?? removedIds.length} ${bulkDeleteTarget.label.toLowerCase()}.`);
      setBulkDeleteTarget(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : `Unable to bulk delete ${bulkDeleteTarget.label.toLowerCase()}.`);
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const showToast = (msg: string) => {
    showAppPopup({
      title: 'Catalog Updated',
      message: msg,
      variant: 'success'
    });
  };

  const showError = (msg: string) => {
    showAppPopup({
      title: 'Database Error',
      message: msg,
      variant: 'error'
    });
  };

  const requireAuthUser = (): AuthenticatedVotingUser | null => {
    if (!currentUser?.token) {
      showError('Please sign in with an authorized institutional account to modify Supabase data.');
      return null;
    }
    return currentUser;
  };

  const syncWorkspaceFromSupabase = async (authUser: AuthenticatedVotingUser, uniId?: string) => {
    const targetUniId = uniId || store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();
    const workspace = await fetchInstitutionWorkspace(authUser, targetUniId);
    institutionalStore.hydrateFromWorkspacePayload(targetUniId, workspace, authUser.id);
  };

  const triggerBackgroundWorkspaceSync = (authUser: AuthenticatedVotingUser, uniId?: string) => {
    void syncWorkspaceFromSupabase(authUser, uniId).catch(() => {});
  };

  const renderPagination = (currentPage: number, totalItems: number, setPage: (p: number) => void) => {
    const totalPages = Math.ceil(totalItems / PAGE_SIZE) || 1;
    if (totalPages <= 1) return null;

    return (
      <Pagination
        page={currentPage}
        totalPages={totalPages}
        totalItems={totalItems}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
        className="px-4 py-3 bg-[#fcf7f1] border-t border-[#062b42]/10"
      />
    );
  };

  const activeTerm = store.terms.find(t => t.status === 'active') || store.terms[0];

  const steps = [
    {
      title: 'Departments & Term',
      subtitle: `${store.departments.length} departments`,
      icon: Building2,
      isDone: store.departments.length > 0
    },
    {
      title: 'Campus Rooms & Labs',
      subtitle: `${store.rooms.length} facilities`,
      icon: DoorOpen,
      isDone: store.rooms.length > 0
    },
    {
      title: 'Course Catalog',
      subtitle: `${store.courses.length} courses`,
      icon: BookOpen,
      isDone: store.courses.length > 0
    },
    {
      title: 'Instructors & Availability',
      subtitle: `${store.instructors.length} instructors`,
      icon: Users,
      isDone: store.instructors.length > 0
    },
    {
      title: 'Sections',
      subtitle: `${store.studentGroups.length} sections`,
      icon: Layers,
      isDone: store.studentGroups.length > 0
    },
    {
      title: 'Course Sections',
      subtitle: `${store.sections.length} offerings`,
      icon: Calendar,
      isDone: store.sections.length > 0
    }
  ];

  const handleNext = () => {
    if (activeStep < steps.length - 1) {
      selectStep(activeStep + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      onNavigate('generate');
    }
  };

  const handlePrev = () => {
    if (activeStep > 0) {
      selectStep(activeStep - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleDownloadTemplate = (type: string) => {
    let csvContent = 'data:text/csv;charset=utf-8,';
    if (type === 'rooms') {
      csvContent += 'code,building,capacity,type,equipment,assignedLabEngineer\nHALL-101,Turing Hall,60,lecture,Projector,\nLAB-201,Computing Wing,40,lab,Workstations,Engr. Bilal Tariq\n';
    } else if (type === 'courses') {
      csvContent += 'code,title,courseType,lectureCredits,labCredits,weeklyHours,assignedInstructor,assignedLabEngineer,subDepartment,isElective,roomType\nCS-101,Introduction to CS,lecture_lab,3,1,6,Dr. Sarah Chen,Engr. Bilal Tariq,AI & Data Systems,no,lecture\n';
    }
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `smartgrid_${type}_template.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast(`Downloaded CSV template for ${type}.`);
  };

  // --- Step 0: Department Actions ---
  const handleOpenAddDept = (dept?: Department) => {
    setValidationError(null);
    setNewSubDeptInput('');
    if (dept) {
      setEditingItem(dept);
      setDeptForm({
        code: dept.code,
        name: dept.name,
        school: dept.school || 'School of Engineering & Sciences',
        subDepartments: [...(dept.subDepartments || [])]
      });
    } else {
      setEditingItem(null);
      setDeptForm({
        code: '',
        name: '',
        school: 'School of Engineering & Sciences',
        subDepartments: []
      });
    }
    setSideDrawerOpen(true);
  };

  const handleSaveDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptForm.code.trim() || !deptForm.name.trim()) {
      setValidationError('Department code and name are required.');
      return;
    }
    const authUser = requireAuthUser();
    if (!authUser) return;

    const cleanCode = deptForm.code.trim().toUpperCase();
    const cleanName = deptForm.name.trim();
    const cleanSchool = deptForm.school.trim();
    const pendingSub = newSubDeptInput.trim();
    const cleanSubs = Array.from(
      new Set([
        ...deptForm.subDepartments.map(s => s.trim()).filter(Boolean),
        ...(pendingSub ? [pendingSub] : [])
      ])
    );
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();

    setIsMutating(true);
    try {
      if (editingItem) {
        await updateDepartmentBackend(authUser, editingItem.id, {
          code: cleanCode,
          name: cleanName,
          school: cleanSchool,
          subDepartments: cleanSubs
        });
        institutionalStore.updateDepartment(editingItem.id, {
          code: cleanCode,
          name: cleanName,
          school: cleanSchool,
          subDepartments: cleanSubs
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Updated department ${cleanCode} in Supabase.`);
      } else {
        const res = await createDepartmentBackend(authUser, {
          universityId: uniId,
          code: cleanCode,
          name: cleanName,
          school: cleanSchool,
          facultyGroup: cleanSchool,
          subDepartments: cleanSubs
        });
        const created = (res.department || {}) as Record<string, unknown>;
        const deptId = String(created.id || `dept-${cleanCode.toLowerCase()}-${Date.now()}`);
        institutionalStore.addDepartment({
          id: deptId,
          code: String(created.code || cleanCode),
          name: String(created.name || cleanName),
          school: String(created.school || cleanSchool || 'Academic Division'),
          colorHex: String(created.colorHex || created.color_hex || '#1E3A8A'),
          subDepartments: cleanSubs
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Added department ${cleanName} to Supabase.`);
      }
      setSideDrawerOpen(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to save department to Supabase.');
    } finally {
      setIsMutating(false);
    }
  };

  // --- Step 1: Room Actions ---
  const handleOpenAddRoom = (room?: Room) => {
    setValidationError(null);
    if (room) {
      setEditingItem(room);
      setRoomForm({
        code: room.code,
        buildingName: room.name || 'Alan Turing Hall',
        capacity: room.capacity,
        type: room.type,
        equipment: room.equipment.join(', '),
        assignedLabEngineerId: room.assignedLabEngineerId || ''
      });
    } else {
      setEditingItem(null);
      setRoomForm({
        code: '',
        buildingName: 'Alan Turing Hall',
        capacity: 45,
        type: 'lecture',
        equipment: 'Projector, Whiteboard, Audio System',
        assignedLabEngineerId: ''
      });
    }
    setSideDrawerOpen(true);
  };

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomForm.code.trim()) {
      setValidationError('Room code is required.');
      return;
    }
    if (roomForm.capacity <= 0) {
      setValidationError('Room capacity must be greater than zero.');
      return;
    }
    const authUser = requireAuthUser();
    if (!authUser) return;

    const cleanCode = roomForm.code.trim();
    const cleanName = roomForm.buildingName.trim() || cleanCode;
    const eqList = roomForm.equipment.split(',').map(s => s.trim()).filter(Boolean);
    const assignedLabEng =
      roomForm.type === 'lab' && roomForm.assignedLabEngineerId
        ? roomForm.assignedLabEngineerId
        : undefined;
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();

    setIsMutating(true);
    try {
      if (editingItem) {
        await updateClassroomBackend(authUser, editingItem.id, {
          code: cleanCode,
          name: cleanName,
          building: cleanName,
          capacity: Number(roomForm.capacity),
          type: roomForm.type,
          equipment: eqList,
          isAccessible: true,
          isAvailable: editingItem.isAvailable ?? true,
          assignedLabEngineerId: assignedLabEng || null
        });
        institutionalStore.updateRoom(editingItem.id, {
          code: cleanCode,
          name: cleanName,
          capacity: Number(roomForm.capacity),
          type: roomForm.type,
          equipment: eqList,
          isAccessible: true,
          isAvailable: editingItem.isAvailable ?? true,
          assignedLabEngineerId: assignedLabEng
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Updated room ${cleanCode} in Supabase.`);
      } else {
        const res = await createClassroomBackend(authUser, {
          universityId: uniId,
          code: cleanCode,
          name: cleanName,
          building: cleanName,
          capacity: Number(roomForm.capacity),
          type: roomForm.type,
          equipment: eqList,
          isAccessible: true,
          isAvailable: true,
          assignedLabEngineerId: assignedLabEng
        });
        const created = (res.classroom || {}) as Record<string, unknown>;
        institutionalStore.addRoom({
          id: String(created.id || `room-${Date.now()}`),
          buildingId: String(created.building_id || created.buildingId || store.buildings[0]?.id || ''),
          code: String(created.code || cleanCode),
          name: String(created.name || cleanName),
          capacity: Number(created.capacity || roomForm.capacity),
          type: (created.type as RoomType) || roomForm.type,
          equipment: eqList,
          isAccessible: true,
          isAvailable: true,
          assignedLabEngineerId: assignedLabEng
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Added room ${cleanCode} (${roomForm.capacity} seats) to Supabase.`);
      }
      setSideDrawerOpen(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to save classroom to Supabase.');
    } finally {
      setIsMutating(false);
    }
  };

  // --- Step 2: Course Actions ---
  const handleOpenAddCourse = (course?: Course) => {
    setValidationError(null);
    if (course) {
      setEditingItem(course);
      const isExtCourse = course.courseType === 'extended_lecture';
      const isPureLab =
        !isExtCourse && (course.requiredRoomType === 'lab' || course.code.endsWith('-L'));
      const inferredLabCr = isExtCourse
        ? 0
        : (course.labCredits ??
          (course.labHours && course.labHours > 0
            ? Math.max(1, Math.round(course.labHours / 3))
            : isPureLab
              ? course.creditHours || 1
              : 0));
      const inferredLecCr = isExtCourse
        ? (course.lectureCredits ?? (course.creditHours || 1))
        : (course.lectureCredits ??
          (isPureLab
            ? 0
            : course.creditHours > 0
              ? Math.max(0, course.creditHours - inferredLabCr)
              : course.lectureHours && course.lectureHours > 0
                ? course.lectureHours
                : 3));
      const inferredType: CourseType =
        course.courseType ||
        (inferredLecCr > 0 && inferredLabCr > 0
          ? 'lecture_lab'
          : inferredLabCr > 0
            ? 'lab'
            : 'lecture');
      setCourseForm({
        code: course.code,
        title: course.title,
        departmentId: course.departmentId || store.departments[0]?.id || 'dept-cs',
        programId: course.programId || '',
        courseType: inferredType,
        lectureCredits: inferredLecCr,
        labCredits: inferredLabCr,
        assignedBatchId: course.assignedBatchId || '',
        semester: course.semester || 1,
        labSessionMode: course.labSessionMode || 'continuous',
        isElective: Boolean(course.isElective),
        electivePoolName: course.electivePoolName || '',
        requiredRoomType:
          isExtCourse && course.requiredRoomType === 'lab'
            ? 'lecture'
            : course.requiredRoomType
      });
    } else {
      setEditingItem(null);
      setCourseForm({
        code: '',
        title: '',
        departmentId: (isDeptAdmin && authorizedDeptId) || store.departments[0]?.id || 'dept-cs',
        programId: '',
        courseType: 'lecture',
        lectureCredits: 3,
        labCredits: 0,
        assignedBatchId: '',
        semester: 1,
        labSessionMode: 'continuous',
        isElective: false,
        electivePoolName: '',
        requiredRoomType: 'lecture'
      });
    }
    setSideDrawerOpen(true);
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courseForm.code.trim() || !courseForm.title.trim()) {
      setValidationError('Course code and title are required.');
      return;
    }

    const isExtendedLecture = courseForm.courseType === 'extended_lecture';
    const lecCr = courseForm.courseType === 'lab' ? 0 : Math.max(0, Number(courseForm.lectureCredits) || 0);
    const labCr =
      courseForm.courseType === 'lecture' || isExtendedLecture
        ? 0
        : Math.max(0, Number(courseForm.labCredits) || 0);
    const totalCr = lecCr + labCr;
    if (totalCr <= 0) {
      setValidationError(
        isExtendedLecture
          ? 'Specify at least 1 Extended Lecture Credit.'
          : 'Specify at least 1 Lecture Credit or 1 Lab Credit.'
      );
      return;
    }

    const authUser = requireAuthUser();
    if (!authUser) return;

    // Academic rules:
    // - Lecture: 1 CR = 1 scheduled hr/wk
    // - Lab: 1 CR = 3 scheduled hrs/wk (Laboratory room + Lab Engineer)
    // - Extended Lecture: 1 CR = 3 scheduled hrs/wk (180 min/CR in Classroom + Faculty Instructor)
    const lecHours = isExtendedLecture ? lecCr * 3 : lecCr * 1;
    const labHours = labCr * 3;
    const weeklyContactHours = lecHours + labHours;
    const effectiveCourseType: CourseType = isExtendedLecture
      ? 'extended_lecture'
      : lecCr > 0 && labCr > 0
        ? 'lecture_lab'
        : labCr > 0
          ? 'lab'
          : 'lecture';
    const effectiveRoomType: RoomType = isExtendedLecture
      ? (courseForm.requiredRoomType === 'lab' ? 'lecture' : courseForm.requiredRoomType)
      : labCr > 0 && lecCr === 0
        ? 'lab'
        : courseForm.requiredRoomType === 'lab' && lecCr > 0
          ? 'lecture'
          : courseForm.requiredRoomType;

    const cleanCode = courseForm.code.trim().toUpperCase();
    const cleanTitle = courseForm.title.trim();
    const cleanPool = courseForm.isElective ? courseForm.electivePoolName.trim() || undefined : undefined;
    const deptCode =
      store.departments.find(d => d.id === courseForm.departmentId)?.code || 'BSCS';
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();

    const payload = {
      universityId: uniId,
      termId: activeTerm?.id || undefined,
      code: cleanCode,
      title: cleanTitle,
      departmentId: courseForm.departmentId,
      departmentCode: deptCode,
      programId: courseForm.programId || undefined,
      batchId: courseForm.assignedBatchId || undefined,
      assignedBatchId: courseForm.assignedBatchId || undefined,
      semester: Number(courseForm.semester) || undefined,
      type: effectiveCourseType === 'lab' ? 'Lab' : isExtendedLecture ? 'Extended Lecture' : 'Theory',
      courseType: effectiveCourseType,
      creditHours: totalCr,
      lectureCredits: lecCr,
      labCredits: labCr,
      lectureHours: lecHours,
      labHours: labHours,
      hoursPerWeek: weeklyContactHours,
      requiredRoomType: effectiveRoomType,
      labSessionMode: isExtendedLecture ? 'continuous' : courseForm.labSessionMode,
      isElective: courseForm.isElective,
      electivePoolName: cleanPool
    };

    setIsMutating(true);
    try {
      if (editingItem) {
        const res = await updateCourseBackend(authUser, editingItem.id, payload);
        institutionalStore.updateCourse(editingItem.id, {
          code: cleanCode,
          title: cleanTitle,
          departmentId: courseForm.departmentId,
          programId: courseForm.programId || undefined,
          assignedBatchId: courseForm.assignedBatchId || undefined,
          semester: Number(courseForm.semester) || undefined,
          courseType: effectiveCourseType,
          creditHours: totalCr,
          lectureCredits: lecCr,
          labCredits: labCr,
          lectureHours: lecHours,
          labHours: labHours,
          weeklyContactHours,
          requiredRoomType: effectiveRoomType,
          labSessionMode: isExtendedLecture ? 'continuous' : courseForm.labSessionMode,
          isElective: courseForm.isElective,
          electivePoolName: cleanPool
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        const linkedMsg =
          !courseForm.isElective && Number(res.createdOfferingsCount || 0) > 0
            ? ` · Auto-linked ${res.createdOfferingsCount} section offering(s).`
            : '';
        showToast(
          `Updated course ${cleanCode} (${lecCr}+${labCr} Cr · ${weeklyContactHours}h/wk) in Supabase${linkedMsg}`
        );
      } else {
        const res = await createCourseBackend(authUser, payload);
        const created = (res.course || {}) as Record<string, unknown>;
        institutionalStore.addCourse({
          id: String(created.id || `crs-${Date.now()}`),
          departmentId: String(created.department_id || created.departmentId || courseForm.departmentId),
          programId: String(created.program_id || created.programId || courseForm.programId || '') || undefined,
          code: String(created.code || cleanCode),
          title: String(created.title || cleanTitle),
          courseType: effectiveCourseType,
          creditHours: totalCr,
          lectureCredits: lecCr,
          labCredits: labCr,
          lectureHours: lecHours,
          labHours: labHours,
          weeklyContactHours,
          requiredRoomType: effectiveRoomType,
          assignedBatchId: courseForm.assignedBatchId || undefined,
          semester: Number(courseForm.semester) || undefined,
          labSessionMode: isExtendedLecture ? 'continuous' : courseForm.labSessionMode,
          isElective: courseForm.isElective,
          electivePoolName: cleanPool
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        const linkedMsg =
          !courseForm.isElective && Number(res.createdOfferingsCount || 0) > 0
            ? ` Auto-linked ${res.createdOfferingsCount} section offering(s) for staff assignment.`
            : '';
        showToast(
          `Added course ${cleanCode} — ${cleanTitle} (${weeklyContactHours}h/wk) to Supabase.${linkedMsg}`
        );
      }
      setSideDrawerOpen(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to save course to Supabase.');
    } finally {
      setIsMutating(false);
    }
  };

  // --- Step 3: Instructor & Lab Engineer Actions ---
  const handleOpenAddInstructor = (inst?: Instructor) => {
    setValidationError(null);
    if (inst) {
      setEditingItem(inst);
      setInstructorForm({
        name: inst.name,
        email: inst.email && !inst.email.endsWith('@smartgrid.edu') ? inst.email : '',
        title: inst.title || (inst.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Professor'),
        staffRole: inst.staffRole || 'faculty',
        staffCode: inst.staffCode || '',
        isActive: inst.isActive !== false,
        departmentId: inst.departmentId,
        subDepartment: inst.subDepartment || '',
        qualifiedCourseIds: [...(inst.qualifiedCourseIds || [])],
        maxWeeklyHours: inst.maxWeeklyHours
      });
    } else {
      setEditingItem(null);
      setInstructorForm({
        name: '',
        email: '',
        title: 'Associate Professor',
        staffRole: 'faculty',
        staffCode: '',
        isActive: true,
        departmentId: (isDeptAdmin && authorizedDeptId) || store.departments[0]?.id || 'dept-cs',
        subDepartment: '',
        qualifiedCourseIds: [],
        maxWeeklyHours: 50
      });
    }
    setSideDrawerOpen(true);
  };

  const handleSaveInstructor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instructorForm.name.trim()) {
      setValidationError('Staff member name is required.');
      return;
    }
    const maxWeeklyVal = Number(instructorForm.maxWeeklyHours);
    if (!Number.isFinite(maxWeeklyVal) || maxWeeklyVal < 1 || maxWeeklyVal > 50) {
      setValidationError('Max weekly hours must be between 1 and 50.');
      return;
    }
    const authUser = requireAuthUser();
    if (!authUser) return;

    const cleanName = instructorForm.name.trim();
    const emailVal = instructorForm.email.trim().toLowerCase() || undefined;
    const deptCode =
      store.departments.find(d => d.id === instructorForm.departmentId)?.code || 'BSCS';
    const defaultTitle =
      instructorForm.title.trim() ||
      (instructorForm.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty Member');
    const cleanSubDept = instructorForm.subDepartment.trim() || undefined;
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();

    const payload = {
      universityId: uniId,
      name: cleanName,
      email: emailVal || '',
      departmentId: instructorForm.departmentId,
      departmentCode: deptCode,
      subDepartment: cleanSubDept,
      title: defaultTitle,
      designation: defaultTitle,
      staffRole: instructorForm.staffRole,
      staffCode: instructorForm.staffCode.trim() || undefined,
      isActive: instructorForm.isActive,
      qualifiedCourseIds: instructorForm.qualifiedCourseIds,
      maxWeeklyHours: Number(instructorForm.maxWeeklyHours)
    };

    setIsMutating(true);
    try {
      if (editingItem) {
        await updateInstructorBackend(authUser, editingItem.id, payload);
        institutionalStore.updateInstructor(editingItem.id, {
          name: cleanName,
          email: emailVal,
          departmentId: instructorForm.departmentId,
          subDepartment: cleanSubDept,
          title: defaultTitle,
          staffRole: instructorForm.staffRole,
          staffCode: instructorForm.staffCode.trim() || undefined,
          isActive: instructorForm.isActive,
          qualifiedCourseIds: instructorForm.qualifiedCourseIds,
          maxWeeklyHours: Number(instructorForm.maxWeeklyHours)
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Updated profile for ${cleanName} in Supabase.`);
      } else {
        const res = await createInstructorBackend(authUser, {
          ...payload,
          maxConsecutiveHours: 3,
          preferredDays: ['Mon', 'Wed', 'Fri'],
          unavailableSlots: []
        });
        const created = (res.instructor || {}) as Record<string, unknown>;
        institutionalStore.addInstructor({
          id: String(created.id || `inst-${Date.now()}`),
          departmentId: instructorForm.departmentId,
          subDepartment: cleanSubDept,
          staffRole: instructorForm.staffRole,
          staffCode: instructorForm.staffCode.trim() || undefined,
          isActive: instructorForm.isActive,
          qualifiedCourseIds: instructorForm.qualifiedCourseIds,
          name: String(created.name || cleanName),
          email: String(created.email || emailVal),
          title: defaultTitle,
          maxWeeklyHours: Number(instructorForm.maxWeeklyHours),
          maxConsecutiveHours: 3,
          preferredDays: ['Mon', 'Wed', 'Fri'],
          unavailableSlots: []
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(
          `Added ${instructorForm.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty'} ${cleanName} to Supabase.`
        );
      }
      setSideDrawerOpen(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to save instructor to Supabase.');
    } finally {
      setIsMutating(false);
    }
  };

  // --- Step 7: Fields / Programs Actions ---
  const handleOpenAddProgram = (prog?: Program) => {
    setValidationError(null);
    const defaultDeptId =
      (isDeptAdmin && authorizedDeptId) ||
      (progDeptFilter !== 'ALL' ? progDeptFilter : store.departments[0]?.id) ||
      '';
    if (prog) {
      setEditingItem(prog);
      setProgForm({
        departmentId: prog.departmentId || defaultDeptId,
        code: prog.code || '',
        name: prog.name || '',
        degreeLevel: prog.degreeLevel || 'Undergraduate',
        totalSemesters: prog.totalSemesters || 8
      });
    } else {
      setEditingItem(null);
      setProgForm({
        departmentId: defaultDeptId,
        code: '',
        name: '',
        degreeLevel: 'Undergraduate',
        totalSemesters: 8
      });
    }
    setSideDrawerOpen(true);
  };

  const handleSaveProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!progForm.departmentId || !progForm.code.trim() || !progForm.name.trim()) {
      setValidationError('Department, field/program code, and name are required.');
      return;
    }
    const authUser = requireAuthUser();
    if (!authUser) return;
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();
    const cleanCode = progForm.code.trim().toUpperCase();
    const cleanName = progForm.name.trim();

    setIsMutating(true);
    try {
      if (editingItem) {
        await updateProgramBackend(authUser, editingItem.id, {
          departmentId: progForm.departmentId,
          code: cleanCode,
          name: cleanName,
          degreeLevel: progForm.degreeLevel,
          totalSemesters: Number(progForm.totalSemesters) || 8
        });
        institutionalStore.updateProgram(editingItem.id, {
          departmentId: progForm.departmentId,
          code: cleanCode,
          name: cleanName,
          degreeLevel: progForm.degreeLevel,
          totalSemesters: Number(progForm.totalSemesters) || 8
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Updated field/program ${cleanCode} — ${cleanName}.`);
      } else {
        const res = await createProgramBackend(authUser, {
          universityId: uniId,
          departmentId: progForm.departmentId,
          code: cleanCode,
          name: cleanName,
          degreeLevel: progForm.degreeLevel,
          totalSemesters: Number(progForm.totalSemesters) || 8
        });
        const created = (res.program || {}) as Record<string, unknown>;
        institutionalStore.addProgram({
          id: String(created.id || `prog-${Date.now()}`),
          departmentId: progForm.departmentId,
          code: String(created.code || cleanCode),
          name: String(created.name || cleanName),
          degreeLevel: progForm.degreeLevel,
          totalSemesters: Number(progForm.totalSemesters) || 8
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Added field/program ${cleanCode} — ${cleanName}.`);
      }
      setSideDrawerOpen(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to save field/program.');
    } finally {
      setIsMutating(false);
    }
  };

  // --- Step 8: Academic Batches Actions ---
  const handleOpenAddAcademicBatch = (batch?: AcademicBatch) => {
    setValidationError(null);
    const defaultDeptId =
      (isDeptAdmin && authorizedDeptId) ||
      (batchDeptFilter !== 'ALL' ? batchDeptFilter : store.departments[0]?.id) ||
      '';
    const matchingProgs = store.programs.filter(p => !defaultDeptId || p.departmentId === defaultDeptId);
    const defaultProgId =
      (batchProgFilter !== 'ALL' ? batchProgFilter : matchingProgs[0]?.id || store.programs[0]?.id) || '';

    if (batch) {
      setEditingItem(batch);
      setBatchForm({
        departmentId: batch.departmentId || defaultDeptId,
        programId: batch.programId || defaultProgId,
        batchCode: batch.batchCode || '',
        name: batch.name || '',
        year: Number(batch.year || 1),
        semester: Number(batch.semester || 1)
      });
    } else {
      setEditingItem(null);
      setBatchForm({
        departmentId: defaultDeptId,
        programId: defaultProgId,
        batchCode: '2K25',
        name: '',
        year: 1,
        semester: 1
      });
    }
    setSideDrawerOpen(true);
  };

  const handleSaveAcademicBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = batchForm.batchCode.trim().toUpperCase();
    if (!batchForm.departmentId || !batchForm.programId || !cleanCode) {
      setValidationError('Department, Field/Program, and Batch code (e.g. 2K25) are required.');
      return;
    }
    const authUser = requireAuthUser();
    if (!authUser) return;
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();
    const prog = store.programs.find(p => p.id === batchForm.programId);
    const cleanName =
      batchForm.name.trim() || `Batch ${cleanCode}${prog ? ` — ${prog.name}` : ''}`;

    setIsMutating(true);
    try {
      if (editingItem) {
        await updateAcademicBatchBackend(authUser, editingItem.id, {
          departmentId: batchForm.departmentId,
          programId: batchForm.programId,
          termId: activeTerm?.id,
          batchCode: cleanCode,
          name: cleanName,
          year: Number(batchForm.year) || 1,
          semester: Number(batchForm.semester) || 1
        });
        institutionalStore.updateAcademicBatch(editingItem.id, {
          departmentId: batchForm.departmentId,
          programId: batchForm.programId,
          termId: activeTerm?.id,
          batchCode: cleanCode,
          name: cleanName,
          year: Number(batchForm.year) || 1,
          semester: Number(batchForm.semester) || 1
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Updated batch ${cleanCode}.`);
      } else {
        const res = await createAcademicBatchBackend(authUser, {
          universityId: uniId,
          departmentId: batchForm.departmentId,
          programId: batchForm.programId,
          termId: activeTerm?.id,
          batchCode: cleanCode,
          name: cleanName,
          year: Number(batchForm.year) || 1,
          semester: Number(batchForm.semester) || 1
        });
        const created = (res.academicBatch || {}) as Record<string, unknown>;
        institutionalStore.addAcademicBatch({
          id: String(created.id || `ab-${Date.now()}`),
          departmentId: batchForm.departmentId,
          programId: batchForm.programId,
          termId: activeTerm?.id,
          batchCode: cleanCode,
          name: cleanName,
          year: Number(batchForm.year) || 1,
          semester: Number(batchForm.semester) || 1
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Created batch ${cleanCode} under ${prog?.code || 'selected field'}.`);
      }
      setSideDrawerOpen(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to save batch.');
    } finally {
      setIsMutating(false);
    }
  };

  // --- Step 4: Section Management Actions (Department -> Field/Program -> Batch -> Section) ---
  const handleOpenAddGroup = (grp?: StudentGroup) => {
    setValidationError(null);
    const allBatches = store.academicBatches || [];
    if (grp) {
      setEditingItem(grp);
      const parts = grp.code.split('-');
      const matchedBatch =
        (grp.academicBatchId ? allBatches.find(b => b.id === grp.academicBatchId) : undefined) ||
        allBatches.find(
          b =>
            b.programId === grp.programId &&
            b.batchCode.toUpperCase() === (grp.batchCode || parts[0] || '').toUpperCase()
        );
      const prog =
        store.programs.find(p => p.id === (grp.programId || matchedBatch?.programId)) ||
        store.programs[0];
      const dept =
        store.departments.find(
          d => d.id === (grp.departmentId || matchedBatch?.departmentId || prog?.departmentId)
        ) || store.departments[0];
      const batch = grp.batchCode || matchedBatch?.batchCode || parts[0] || '2K25';
      const sec = grp.section || parts[parts.length - 1] || 'A';
      setGroupForm({
        name: grp.name,
        code: grp.code,
        departmentId: dept?.id || '',
        programId: prog?.id || '',
        academicBatchId: matchedBatch?.id || '',
        batchCode: batch,
        departmentCode: prog?.code || dept?.code || grp.departmentCode || 'ACAD',
        section: sec,
        sectionsInput: sec,
        semester: grp.semester || grp.year * 2 - 1 || 1,
        year: grp.year,
        size: grp.size,
        sharedCourseIds: [...(grp.sharedCourseIds || [])]
      });
    } else {
      setEditingItem(null);
      const pickedDeptId =
        (isDeptAdmin && authorizedDeptId) ||
        (groupDeptFilter !== 'ALL' ? groupDeptFilter : store.departments[0]?.id) ||
        '';
      const deptProgs = store.programs.filter(p => !pickedDeptId || p.departmentId === pickedDeptId);
      const pickedProgId =
        (groupProgFilter !== 'ALL' && deptProgs.some(p => p.id === groupProgFilter)
          ? groupProgFilter
          : deptProgs[0]?.id || store.programs[0]?.id) || '';
      const progBatches = allBatches.filter(b => !pickedProgId || b.programId === pickedProgId);
      const pickedBatch =
        (groupBatchFilter !== 'ALL'
          ? progBatches.find(
              b => b.id === groupBatchFilter || b.batchCode.toUpperCase() === groupBatchFilter.toUpperCase()
            )
          : undefined) || progBatches[0];
      const pickedProg = store.programs.find(p => p.id === (pickedBatch?.programId || pickedProgId));
      const pickedDept = store.departments.find(d => d.id === (pickedBatch?.departmentId || pickedDeptId));

      setGroupForm({
        name: '',
        code: '',
        departmentId: pickedDept?.id || '',
        programId: pickedProg?.id || '',
        academicBatchId: pickedBatch?.id || '',
        batchCode: pickedBatch?.batchCode || '2K25',
        departmentCode: pickedProg?.code || pickedDept?.code || 'ACAD',
        section: 'A',
        sectionsInput: 'A, B',
        semester: pickedBatch?.semester || 1,
        year: pickedBatch?.year || 1,
        size: 40,
        sharedCourseIds: []
      });
    }
    setSideDrawerOpen(true);
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const authUser = requireAuthUser();
    if (!authUser) return;

    const allBatches = store.academicBatches || [];
    const selectedBatchObj = groupForm.academicBatchId
      ? allBatches.find(b => b.id === groupForm.academicBatchId)
      : undefined;
    const selectedProgObj =
      store.programs.find(p => p.id === (selectedBatchObj?.programId || groupForm.programId)) || undefined;
    const selectedDeptObj =
      store.departments.find(
        d => d.id === (selectedBatchObj?.departmentId || selectedProgObj?.departmentId || groupForm.departmentId)
      ) || undefined;

    const cleanBatch = (selectedBatchObj?.batchCode || groupForm.batchCode).trim().toUpperCase();
    const cleanFieldCode = (
      selectedProgObj?.code ||
      selectedDeptObj?.code ||
      groupForm.departmentCode
    )
      .trim()
      .toUpperCase();
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();

    if (editingItem) {
      const cleanSection = groupForm.section.trim().toUpperCase() || 'A';
      const cleanCode =
        groupForm.code.trim().toUpperCase() ||
        [cleanBatch, cleanFieldCode, cleanSection].filter(Boolean).join('-');
      if (!cleanCode) {
        setValidationError('Batch and section name are required.');
        return;
      }
      const cleanName = groupForm.name.trim() || `Section ${cleanSection}`;
      setIsMutating(true);
      try {
        await updateBatchBackend(authUser, editingItem.id, {
          code: cleanCode,
          name: cleanName,
          departmentId: selectedDeptObj?.id || groupForm.departmentId || undefined,
          programId: selectedProgObj?.id || groupForm.programId || undefined,
          academicBatchId: selectedBatchObj?.id || groupForm.academicBatchId || undefined,
          batchCode: cleanBatch,
          departmentCode: selectedDeptObj?.code || cleanFieldCode,
          section: cleanSection,
          semester: Number(groupForm.semester),
          year: Number(groupForm.year),
          size: Number(groupForm.size),
          studentCount: Number(groupForm.size),
          sharedCourseIds: groupForm.sharedCourseIds
        });
        institutionalStore.updateStudentGroup(editingItem.id, {
          code: cleanCode,
          name: cleanName,
          departmentId: selectedDeptObj?.id || groupForm.departmentId || undefined,
          programId: selectedProgObj?.id || groupForm.programId || editingItem.programId,
          academicBatchId: selectedBatchObj?.id || groupForm.academicBatchId || undefined,
          batchCode: cleanBatch,
          departmentCode: selectedDeptObj?.code || cleanFieldCode,
          section: cleanSection,
          semester: Number(groupForm.semester),
          year: Number(groupForm.year),
          size: Number(groupForm.size),
          sharedCourseIds: groupForm.sharedCourseIds
        });
        triggerBackgroundWorkspaceSync(authUser, uniId);
        showToast(`Updated Section ${cleanSection} (${cleanCode}) in Supabase.`);
        setSideDrawerOpen(false);
      } catch (err) {
        setValidationError(err instanceof Error ? err.message : 'Unable to update section.');
      } finally {
        setIsMutating(false);
      }
      return;
    }

    if (!cleanBatch || (!selectedDeptObj && !cleanFieldCode)) {
      setValidationError('Select Department, Field / Program, and Batch first.');
      return;
    }

    const parsedSections = Array.from(
      new Set(
        (groupForm.sectionsInput || 'A')
          .split(/[,;\s/]+/)
          .map(s => s.trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const sectionsToCreate = parsedSections.length > 0 ? parsedSections : ['A'];
    const existingCodes = new Set(store.studentGroups.map(g => g.code.toUpperCase()));

    const toCreate = sectionsToCreate.filter(
      sec => !existingCodes.has(`${cleanBatch}-${cleanFieldCode}-${sec}`)
    );

    if (toCreate.length === 0) {
      setValidationError(`All requested sections for ${cleanBatch} (${cleanFieldCode}) already exist.`);
      return;
    }

    setIsMutating(true);
    try {
      const results = await Promise.all(
        toCreate.map(async sec => {
          const fullCode = `${cleanBatch}-${cleanFieldCode}-${sec}`;
          const cleanName = groupForm.name.trim()
            ? toCreate.length > 1
              ? `${groupForm.name.trim()} — Section ${sec}`
              : groupForm.name.trim()
            : `Section ${sec}`;

          const res = await createBatchCatalogBackend(authUser, {
            universityId: uniId,
            code: fullCode,
            name: cleanName,
            departmentId: selectedDeptObj?.id || groupForm.departmentId || undefined,
            programId: selectedProgObj?.id || groupForm.programId || undefined,
            academicBatchId: selectedBatchObj?.id || groupForm.academicBatchId || undefined,
            termId: activeTerm?.id,
            batchCode: cleanBatch,
            departmentCode: selectedDeptObj?.code || cleanFieldCode,
            section: sec,
            year: Number(groupForm.year),
            semester: Number(groupForm.semester),
            size: Number(groupForm.size),
            studentCount: Number(groupForm.size),
            sharedCourseIds: groupForm.sharedCourseIds
          });
          return { sec, fullCode, cleanName, created: (res.batch || {}) as Record<string, unknown> };
        })
      );

      results.forEach(({ sec, fullCode, cleanName, created }) => {
        institutionalStore.addStudentGroup({
          id: String(created.id || `grp-${Date.now()}-${sec}`),
          programId: selectedProgObj?.id || groupForm.programId || '',
          departmentId: selectedDeptObj?.id || groupForm.departmentId || undefined,
          academicBatchId: selectedBatchObj?.id || groupForm.academicBatchId || undefined,
          termId: activeTerm?.id,
          batchCode: cleanBatch,
          departmentCode: selectedDeptObj?.code || cleanFieldCode,
          section: sec,
          name: cleanName,
          code: fullCode,
          year: Number(groupForm.year),
          semester: Number(groupForm.semester),
          size: Number(groupForm.size),
          sharedCourseIds: groupForm.sharedCourseIds
        });
      });

      const createdLabels = results.map(r => `Section ${r.sec}`);
      triggerBackgroundWorkspaceSync(authUser, uniId);
      showToast(
        `Created ${createdLabels.length} section${createdLabels.length > 1 ? 's' : ''} under ${cleanBatch}: ${createdLabels.join(', ')}.`
      );
      setSideDrawerOpen(false);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to save sections.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleAddSectionInline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAddingSection) return;
    const authUser = requireAuthUser();
    if (!authUser) return;

    const courseId = sectionForm.courseId || store.courses[0]?.id;
    const instructorId = sectionForm.instructorId || store.instructors[0]?.id;
    const studentGroupId = sectionForm.studentGroupId || store.studentGroups[0]?.id;
    if (!courseId || !instructorId || !studentGroupId) {
      showError('Select a course, instructor, and cohort before creating a section.');
      return;
    }

    const isExt = sectionForm.sessionType === 'Extended Lecture';
    const isLab = !isExt && sectionForm.sessionType === 'Lab';
    const sessionSpan = isExt
      ? (computedTiming.labSpanSlots || 3)
      : isLab
        ? (computedTiming.labSpanSlots || 3)
        : 1;
    const sessionDuration = isExt ? 180 : isLab ? (computedTiming.labDurationMinutes || 180) : computedTiming.periodLengthMinutes;
    const extraCohorts = sectionForm.sharedGroupIds.filter(id => id !== studentGroupId);
    const totalExpected =
      (store.studentGroups.find(g => g.id === studentGroupId)?.size || 35) +
      extraCohorts.reduce((acc, gid) => acc + (store.studentGroups.find(g => g.id === gid)?.size || 0), 0);
    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();

    const nextSectionNum = `0${store.sections.filter(s => s.courseId === courseId).length + 1}`;
    setIsAddingSection(true);
    try {
      const res = await createSectionBackend(authUser, {
        universityId: uniId,
        courseId,
        termId: activeTerm?.id,
        sectionNumber: nextSectionNum,
        sessionType: sectionForm.sessionType,
        spanSlots: sessionSpan,
        expectedEnrollment: totalExpected || Number(sectionForm.expectedEnrollment) || 35,
        instructorId,
        studentGroupId,
        sharedGroupIds: extraCohorts.length > 0 ? extraCohorts : []
      });
      const created = (res.section || {}) as Record<string, unknown>;
      institutionalStore.addSection({
        id: String(created.id || `sec-${Date.now()}`),
        courseId,
        termId: activeTerm?.id || '',
        sectionNumber: String(created.section_code || created.sectionNumber || nextSectionNum),
        sessionType: sectionForm.sessionType,
        componentType: isExt ? 'extended_lecture' : isLab ? 'lab' : 'lecture',
        spanSlots: sessionSpan,
        durationMinutes: sessionDuration,
        expectedEnrollment: totalExpected || Number(sectionForm.expectedEnrollment) || 35,
        instructorId,
        studentGroupId,
        sharedGroupIds: extraCohorts.length > 0 ? extraCohorts : []
      });
      triggerBackgroundWorkspaceSync(authUser, uniId);
      const course = store.courses.find(c => c.id === courseId);
      const group = store.studentGroups.find(g => g.id === studentGroupId);
      showToast(
        `Added ${isExt ? 'Extended Lecture (3h)' : isLab ? 'Lab (3h)' : 'Lecture (1h)'} section for ${course?.code} (${group?.code}${
          extraCohorts.length > 0 ? ` +${extraCohorts.length} shared` : ''
        }).`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save course section to Supabase.');
    } finally {
      setIsAddingSection(false);
    }
  };

  // --- Filtered & Sorted Datasets for Horizontal Tables ---
  const filteredDepartments = useMemo(() => {
    const q = deptSearch.trim().toLowerCase();
    return store.departments.filter(
      d =>
        !q ||
        d.code.toLowerCase().includes(q) ||
        d.name.toLowerCase().includes(q) ||
        (d.school || '').toLowerCase().includes(q) ||
        (d.subDepartments || []).some(sub => sub.toLowerCase().includes(q))
    );
  }, [store.departments, deptSearch]);

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    const list = store.rooms.filter(r => {
      if (roomTypeFilter !== 'ALL' && r.type !== roomTypeFilter) return false;
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.type.toLowerCase().includes(q) ||
        r.equipment.some(eq => eq.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (roomSortKey === 'code') cmp = a.code.localeCompare(b.code);
      else if (roomSortKey === 'building') cmp = a.name.localeCompare(b.name);
      else if (roomSortKey === 'capacity') cmp = a.capacity - b.capacity;
      else if (roomSortKey === 'type') cmp = a.type.localeCompare(b.type);
      return roomSortAsc ? cmp : -cmp;
    });
  }, [store.rooms, roomSearch, roomTypeFilter, roomSortKey, roomSortAsc]);

  const filteredCourses = useMemo(() => {
    const q = courseSearch.trim().toLowerCase();
    const list = store.courses.filter(c => {
      if (courseDeptFilter !== 'ALL' && c.departmentId !== courseDeptFilter) return false;
      const isExt = c.courseType === 'extended_lecture';
      const hasLab =
        !isExt &&
        (c.requiredRoomType === 'lab' ||
          c.code.endsWith('-L') ||
          (c.labCredits && c.labCredits > 0) ||
          (c.labHours && c.labHours > 0));
      const hasLecture =
        !isExt &&
        (c.lectureCredits !== undefined ? c.lectureCredits > 0 : c.requiredRoomType !== 'lab');
      if (courseTypeFilter === 'lab' && !hasLab) return false;
      if (courseTypeFilter === 'lecture' && !hasLecture) return false;
      if (courseTypeFilter === 'extended_lecture' && !isExt) return false;
      if (courseTypeFilter === 'elective' && !c.isElective) return false;
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        (c.electivePoolName || '').toLowerCase().includes(q) ||
        (isExt ? 'extended lecture' : c.requiredRoomType).toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (courseSortKey === 'code') cmp = a.code.localeCompare(b.code);
      else if (courseSortKey === 'title') cmp = a.title.localeCompare(b.title);
      else if (courseSortKey === 'type') cmp = a.requiredRoomType.localeCompare(b.requiredRoomType);
      else if (courseSortKey === 'sections') {
        const secA = store.sections.filter(s => s.courseId === a.id).length;
        const secB = store.sections.filter(s => s.courseId === b.id).length;
        cmp = secA - secB;
      }
      return courseSortAsc ? cmp : -cmp;
    });
  }, [
    store.courses,
    store.sections,
    courseSearch,
    courseDeptFilter,
    courseTypeFilter,
    courseSortKey,
    courseSortAsc
  ]);

  const filteredInstructors = useMemo(() => {
    const q = instSearch.trim().toLowerCase();
    const list = store.instructors.filter(inst => {
      if (instDeptFilter !== 'ALL' && inst.departmentId !== instDeptFilter) return false;
      const effectiveRole: StaffRole = inst.staffRole || 'faculty';
      if (instRoleFilter !== 'ALL' && effectiveRole !== instRoleFilter) return false;
      if (instStatusFilter === 'available' && inst.unavailableSlots.length > 0) return false;
      if (instStatusFilter === 'restricted' && inst.unavailableSlots.length === 0) return false;
      if (!q) return true;
      const dept = store.departments.find(d => d.id === inst.departmentId);
      const qualifiedCodes = (inst.qualifiedCourseIds || [])
        .map(cid => store.courses.find(c => c.id === cid)?.code || '')
        .join(' ');
      return (
        inst.name.toLowerCase().includes(q) ||
        (inst.email || '').toLowerCase().includes(q) ||
        (inst.title || '').toLowerCase().includes(q) ||
        (inst.subDepartment || '').toLowerCase().includes(q) ||
        qualifiedCodes.toLowerCase().includes(q) ||
        (dept?.code || '').toLowerCase().includes(q) ||
        (dept?.name || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (instSortKey === 'name') cmp = a.name.localeCompare(b.name);
      else if (instSortKey === 'dept') {
        const dA = store.departments.find(d => d.id === a.departmentId)?.code || '';
        const dB = store.departments.find(d => d.id === b.departmentId)?.code || '';
        cmp = dA.localeCompare(dB);
      } else if (instSortKey === 'load') {
        const loadA = store.sections.filter(s => s.instructorId === a.id).length;
        const loadB = store.sections.filter(s => s.instructorId === b.id).length;
        cmp = loadA - loadB;
      }
      return instSortAsc ? cmp : -cmp;
    });
  }, [
    store.instructors,
    store.departments,
    store.courses,
    store.sections,
    instSearch,
    instDeptFilter,
    instRoleFilter,
    instStatusFilter,
    instSortKey,
    instSortAsc
  ]);

  const resolveSectionHierarchy = (grp: StudentGroup) => {
    const allBatches = store.academicBatches || [];
    const parts = String(grp.code || '').split('-');
    const matchedBatch =
      (grp.academicBatchId ? allBatches.find(b => b.id === grp.academicBatchId) : undefined) ||
      allBatches.find(
        b =>
          b.programId === grp.programId &&
          b.batchCode.toUpperCase() === (grp.batchCode || parts[0] || '').toUpperCase()
      );
    const prog = store.programs.find(p => p.id === (grp.programId || matchedBatch?.programId));
    const dept =
      store.departments.find(
        d => d.id === (grp.departmentId || matchedBatch?.departmentId || prog?.departmentId)
      ) ||
      store.departments.find(
        d => d.code.toUpperCase() === String(grp.departmentCode || '').toUpperCase()
      );
    const batchCode = (matchedBatch?.batchCode || grp.batchCode || parts[0] || '').toUpperCase();
    const sectionName = (grp.section || parts[parts.length - 1] || 'A').toUpperCase();
    const enrolledFromDirectory = registeredStudents.filter(st => st.batch_id === grp.id).length;
    const enrolledCount =
      typeof grp.enrolledStudentCount === 'number' && grp.enrolledStudentCount > 0
        ? grp.enrolledStudentCount
        : enrolledFromDirectory;

    return {
      dept,
      prog,
      batch: matchedBatch,
      batchCode,
      sectionName,
      enrolledCount
    };
  };

  const filteredPrograms = useMemo(() => {
    const q = progSearch.trim().toLowerCase();
    return store.programs
      .filter(p => {
        if (isDeptAdmin && authorizedDeptId && p.departmentId !== authorizedDeptId) return false;
        if (progDeptFilter !== 'ALL' && p.departmentId !== progDeptFilter) return false;
        if (!q) return true;
        const dept = store.departments.find(d => d.id === p.departmentId);
        return (
          p.code.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          (dept?.code || '').toLowerCase().includes(q) ||
          (dept?.name || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [store.programs, store.departments, progSearch, progDeptFilter, isDeptAdmin, authorizedDeptId]);

  const filteredAcademicBatches = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    const list = store.academicBatches || [];
    return list
      .filter(b => {
        const prog = store.programs.find(p => p.id === b.programId);
        const effDeptId = b.departmentId || prog?.departmentId || '';
        if (isDeptAdmin && authorizedDeptId && effDeptId !== authorizedDeptId) return false;
        if (batchDeptFilter !== 'ALL' && effDeptId !== batchDeptFilter) return false;
        if (batchProgFilter !== 'ALL' && b.programId !== batchProgFilter) return false;
        if (!q) return true;
        const dept = store.departments.find(d => d.id === effDeptId);
        return (
          b.batchCode.toLowerCase().includes(q) ||
          b.name.toLowerCase().includes(q) ||
          (prog?.code || '').toLowerCase().includes(q) ||
          (prog?.name || '').toLowerCase().includes(q) ||
          (dept?.code || '').toLowerCase().includes(q) ||
          (dept?.name || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.batchCode.localeCompare(a.batchCode));
  }, [
    store.academicBatches,
    store.programs,
    store.departments,
    batchSearch,
    batchDeptFilter,
    batchProgFilter,
    isDeptAdmin,
    authorizedDeptId
  ]);

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    const list = store.studentGroups.filter(g => {
      const h = resolveSectionHierarchy(g);
      if (isDeptAdmin && authorizedDeptId) {
        if (h.dept?.id && h.dept.id !== authorizedDeptId) return false;
        if (!h.dept?.id && !doesGroupMatchDepartment(g, authorizedDeptId, store.programs, store.departments, store.academicBatches || [])) {
          return false;
        }
      }
      if (groupDeptFilter !== 'ALL') {
        if (h.dept?.id !== groupDeptFilter && h.dept?.code !== groupDeptFilter && g.departmentCode !== groupDeptFilter) {
          return false;
        }
      }
      if (groupProgFilter !== 'ALL' && h.prog?.id !== groupProgFilter && g.programId !== groupProgFilter) {
        return false;
      }
      if (groupBatchFilter !== 'ALL') {
        const matchesBatchId = h.batch?.id === groupBatchFilter || g.academicBatchId === groupBatchFilter;
        const matchesBatchCode = h.batchCode === groupBatchFilter.toUpperCase();
        if (!matchesBatchId && !matchesBatchCode) return false;
      }
      if (groupYearFilter !== 'ALL' && String(g.year) !== groupYearFilter) return false;
      if (!q) return true;
      return (
        g.code.toLowerCase().includes(q) ||
        g.name.toLowerCase().includes(q) ||
        h.batchCode.toLowerCase().includes(q) ||
        h.sectionName.toLowerCase().includes(q) ||
        (h.prog?.name || '').toLowerCase().includes(q) ||
        (h.prog?.code || '').toLowerCase().includes(q) ||
        (h.dept?.name || '').toLowerCase().includes(q) ||
        (h.dept?.code || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const hA = resolveSectionHierarchy(a);
      const hB = resolveSectionHierarchy(b);
      let cmp = 0;
      if (groupSortKey === 'code') {
        cmp = `${hA.batchCode}-${hA.sectionName}`.localeCompare(`${hB.batchCode}-${hB.sectionName}`) || a.code.localeCompare(b.code);
      } else if (groupSortKey === 'dept') {
        cmp = (hA.dept?.code || '').localeCompare(hB.dept?.code || '');
      } else if (groupSortKey === 'semester') {
        cmp = (a.semester || a.year) - (b.semester || b.year);
      } else if (groupSortKey === 'size') {
        cmp = hA.enrolledCount - hB.enrolledCount || a.size - b.size;
      }
      return groupSortAsc ? cmp : -cmp;
    });
  }, [
    store.studentGroups,
    store.academicBatches,
    store.programs,
    store.departments,
    registeredStudents,
    groupSearch,
    groupBatchFilter,
    groupProgFilter,
    groupDeptFilter,
    groupYearFilter,
    groupSortKey,
    groupSortAsc,
    isDeptAdmin,
    authorizedDeptId
  ]);

  const filteredSections = useMemo(() => {
    const q = sectionSearch.trim().toLowerCase();
    return store.sections.filter(sec => {
      if (isDeptAdmin && authorizedDeptId) {
        const crs = store.courses.find(c => c.id === sec.courseId);
        const grp = store.studentGroups.find(g => g.id === sec.studentGroupId);
        const matchesCourse = crs ? doesCourseMatchDepartment(crs, authorizedDeptId, store.departments) : false;
        const matchesGroup = grp
          ? doesGroupMatchDepartment(grp, authorizedDeptId, store.programs, store.departments, store.academicBatches || [])
          : false;
        if (!matchesCourse && !matchesGroup) return false;
      }
      const isExt = isExtendedLectureSession({
        sessionType: sec.sessionType,
        componentType: sec.componentType,
        courseType: store.courses.find(c => c.id === sec.courseId)?.courseType
      });
      const isLab = !isExt && isLabSession({
        sessionType: sec.sessionType,
        componentType: sec.componentType,
        spanSlots: sec.spanSlots,
        sectionNumber: sec.sectionNumber
      });
      if (sectionTypeFilter === 'Lab' && !isLab) return false;
      if (sectionTypeFilter === 'Extended Lecture' && !isExt) return false;
      if (sectionTypeFilter === 'Lecture' && (isLab || isExt)) return false;
      if (!q) return true;
      const course = store.courses.find(c => c.id === sec.courseId);
      const inst = store.instructors.find(i => i.id === sec.instructorId);
      const grp = store.studentGroups.find(g => g.id === sec.studentGroupId);
      const sharedCodes = (sec.sharedGroupIds || [])
        .map(gid => store.studentGroups.find(g => g.id === gid)?.code || '')
        .join(' ');
      return (
        (course?.code || '').toLowerCase().includes(q) ||
        (course?.title || '').toLowerCase().includes(q) ||
        (inst?.name || '').toLowerCase().includes(q) ||
        (grp?.code || '').toLowerCase().includes(q) ||
        sharedCodes.toLowerCase().includes(q)
      );
    });
  }, [
    store.sections,
    store.courses,
    store.instructors,
    store.studentGroups,
    store.academicBatches,
    store.programs,
    store.departments,
    sectionSearch,
    sectionTypeFilter,
    isDeptAdmin,
    authorizedDeptId
  ]);

  const isClassesAndSectionsGroup =
    activeStep === 4 || activeStep === 5 || activeStep === 0 || activeStep === 7 || activeStep === 8;
  const isInstructorsGroup = activeStep === 3;

  const currentSectionTitle =
    activeStep === 1
      ? 'Classrooms & Laboratories'
      : activeStep === 2
      ? 'Courses'
      : isInstructorsGroup
      ? 'Instructors & Availability'
      : activeStep === 7
      ? 'Fields & Degree Programs'
      : activeStep === 8
      ? 'Academic Batches'
      : activeStep === 4
      ? 'Sections & Enrolled Students'
      : activeStep === 5
      ? 'Course Section Mappings'
      : 'Departments & Academic Hierarchy';

  return (
    <div className="space-y-6 text-[#062b42]">
      {/* =========================================================
          1. CONTEXTUAL PAGE HEADING & INTERNAL SUB-VIEW TABS
         ========================================================= */}
      <PageHeader
        title={currentSectionTitle}
        subtitle={
          isDeptAdmin && authorizedDept
            ? `${authorizedDept.code} — ${authorizedDept.name}`
            : undefined
        }
        actions={
          <Button
            variant="primary"
            size="sm"
            onClick={() => onNavigate('generate')}
            rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
          >
            Generate Timetable
          </Button>
        }
      />

      {/* Internal Sub-Tabs for Academic Hierarchy (University -> Dept -> Field/Program -> Batch -> Section -> Offerings) */}
      {isClassesAndSectionsGroup && (
        <SegmentedTabs
          value={String(activeStep)}
          onChange={val => selectStep(Number(val))}
          layoutId="sg-setup-cohorts-tab"
          ariaLabel="Academic hierarchy views"
          items={[
            ...(isUniAdmin
              ? [
                  {
                    id: '0',
                    label: 'Departments',
                    badge: store.departments.length
                  }
                ]
              : []),
            {
              id: '7',
              label: 'Fields / Programs',
              badge: filteredPrograms.length
            },
            {
              id: '8',
              label: 'Batches',
              badge: filteredAcademicBatches.length
            },
            {
              id: '4',
              label: 'Sections',
              badge: filteredGroups.length
            },
            {
              id: '5',
              label: 'Course Offerings',
              badge: filteredSections.length
            }
          ]}
        />
      )}

      {/* =========================================================
          2. HORIZONTAL ROW-BASED DATA TABLES
         ========================================================= */}
      <div className="space-y-6">
        {workspaceLoad.isLoading &&
        store.departments.length === 0 &&
        store.rooms.length === 0 &&
        store.courses.length === 0 ? (
          <TableSkeleton showHeader={true} rows={6} columns={5} />
        ) : (
        <>
        {/* STEP 0: Departments & Academic Time Grid (Compact Horizontal Table) */}
        {activeStep === 0 && (
          <Card
            title={`University Departments (${filteredDepartments.length})`}
            subtitle="Academic departments, teacher sub-divisions, and institution-wide scheduling slots."
            action={
              <div className="flex flex-wrap items-center gap-2.5">
                <SearchInput
                  size="sm"
                  placeholder="Search departments..."
                  value={deptSearch}
                  onValueChange={setDeptSearch}
                  className="w-56"
                />
                {isUniAdmin && (
                  <>
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={filteredDepartments.length === 0 || isMutating || isBulkDeleting}
                      onClick={() =>
                        setBulkDeleteTarget({
                          mode: 'all',
                          entity: 'departments',
                          label: 'Departments',
                          ids: filteredDepartments.map(d => d.id),
                          description:
                            'This will permanently remove all listed departments along with their linked academic programs and courses.'
                        })
                      }
                      leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                    >
                      Delete All Rows
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => handleOpenAddDept()}
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                    >
                      Add Department
                    </Button>
                  </>
                )}
              </div>
            }
            footer={
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleNext}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  Continue to Classrooms & Labs
                </Button>
              </div>
            }
          >
            <div className="space-y-6">
              {isUniAdmin &&
                renderSelectionBar(
                  'departments',
                  'Departments',
                  filteredDepartments.map(d => d.id),
                  'This will permanently remove the selected departments along with their linked academic programs and courses.'
                )}

              {/* Compact Horizontal Table of Departments */}
              <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                        {isUniAdmin && (
                          <th className="py-3 pl-4 pr-2 w-10">
                            <Checkbox
                              checked={
                                filteredDepartments.length > 0 &&
                                filteredDepartments.every(d => selectedIdSet.has(d.id))
                              }
                              indeterminate={
                                filteredDepartments.some(d => selectedIdSet.has(d.id)) &&
                                !filteredDepartments.every(d => selectedIdSet.has(d.id))
                              }
                              disabled={filteredDepartments.length === 0}
                              onChange={() => togglePageSelection(filteredDepartments.map(d => d.id))}
                              ariaLabel="Select all departments"
                            />
                          </th>
                        )}
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] w-28">Code</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Department Name &amp; Teacher Sub-Departments</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] hidden md:table-cell">Academic School</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right font-mono-tabular">Courses</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right font-mono-tabular">Staff</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right font-mono-tabular">Sections</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right w-24">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8">
                      {filteredDepartments.map(dept => {
                        const courseCount = store.courses.filter(c => c.departmentId === dept.id).length;
                        const instCount = store.instructors.filter(i => i.departmentId === dept.id).length;
                        const progIds = new Set(
                          store.programs.filter(p => p.departmentId === dept.id).map(p => p.id)
                        );
                        const groupCount = store.studentGroups.filter(
                          g => progIds.has(g.programId) || g.departmentCode === dept.code
                        ).length;
                        const isSelected = selectedIdSet.has(dept.id);

                        return (
                          <tr
                            key={dept.id}
                            className={`transition-colors ${
                              isSelected ? 'bg-[#fff5f0]/75' : 'hover:bg-[#fcf7f1]'
                            }`}
                          >
                            {isUniAdmin && (
                              <td className="py-3 pl-4 pr-2">
                                <Checkbox
                                  checked={isSelected}
                                  onChange={() => toggleRowSelection(dept.id)}
                                  ariaLabel={`Select department ${dept.code}`}
                                />
                              </td>
                            )}
                            <td className="py-3 px-4">
                              <Badge tone="navy" className="font-mono-tabular font-bold">
                                {dept.code}
                              </Badge>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[#062b42]">{dept.name}</div>
                              <div className="text-[11px] text-[#062b42]/60 mt-0.5">
                                {dept.subDepartments && dept.subDepartments.length > 0
                                  ? `Teacher divisions (staff only): ${dept.subDepartments.join(' · ')}`
                                  : 'No internal teacher sub-departments'}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-[#062b42]/70 hidden md:table-cell">
                              {dept.school || 'School of Engineering & Computing'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-[#062b42]">
                              {courseCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-[#062b42]">
                              {instCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-[#062b42]">
                              {groupCount}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {isUniAdmin ? (
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => handleOpenAddDept(dept)}
                                  title="Edit department"
                                >
                                  Edit
                                </Button>
                              ) : (
                                <Badge tone="neutral">Read-only</Badge>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredDepartments.length === 0 && (
                        <tr>
                          <td colSpan={isUniAdmin ? 8 : 7} className="p-6">
                            <EmptyState
                              icon={<Building2 className="w-5 h-5" />}
                              title="No departments found"
                              description="Add an academic department or adjust your search query."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Active Daily Time Slots Horizontal Table */}
              <div className="pt-4 border-t border-[#062b42]/10 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-serif-editorial text-lg text-[#062b42]">
                      Active Academic Timings &amp; Breaks ({computedTiming.slots.length} Daily Slots)
                    </h3>
                    <p className="text-xs text-[#062b42]/65">
                      {computedTiming.summaryText} · Working Days: {computedTiming.workingDays.join(', ')}
                    </p>
                  </div>
                  {isUniAdmin && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onNavigate('academic-config')}
                      leftIcon={<Clock className="w-3.5 h-3.5" />}
                    >
                      Configure Academic Timings & Calendar
                    </Button>
                  )}
                </div>

                <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                          <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Slot</th>
                          <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Time Period</th>
                          <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Session Window</th>
                          <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Transition Break</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#062b42]/8">
                        {computedTiming.slots.map(slot => (
                          <tr key={slot.slotNumber} className="hover:bg-[#fcf7f1]">
                            <td className="py-2.5 px-4 font-mono-tabular font-semibold text-[#062b42]">
                              Slot {slot.slotNumber}
                            </td>
                            <td className="py-2.5 px-4 font-mono-tabular text-[#062b42]">
                              {slot.period}
                            </td>
                            <td className="py-2.5 px-4 text-[#062b42]/75">
                              {(slot.startMinutes ?? 540) < 780 ? (
                                <Badge tone="cyan">Morning Session</Badge>
                              ) : (
                                <Badge tone="violet">Afternoon Session</Badge>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono-tabular text-[#062b42]/65">
                              {computedTiming.shortBreakEnabled && computedTiming.shortBreakMinutes > 0
                                ? slot.shortBreak
                                : 'None'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </Card>
        )}

        {/* STEP 1: Classrooms and Laboratories (Compact Horizontal Data Table) */}
        {activeStep === 1 && (
          <Card
            title={`Classrooms and Laboratories (${filteredRooms.length})`}
            subtitle="Teaching rooms, laboratory spaces, capacities, and availability telemetry."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleDownloadTemplate('rooms')}
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                >
                  CSV Template
                </Button>
                {isUniAdmin && (
                  <>
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={filteredRooms.length === 0 || isMutating || isBulkDeleting}
                      onClick={() =>
                        setBulkDeleteTarget({
                          mode: 'all',
                          entity: 'classrooms',
                          label: 'Classrooms & Labs',
                          ids: filteredRooms.map(r => r.id),
                          description:
                            'This will permanently remove all listed lecture classrooms and laboratories not tied to a published timetable.'
                        })
                      }
                      leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                    >
                      Delete All Rows
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => handleOpenAddRoom()}
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                    >
                      Add Classroom / Lab
                    </Button>
                  </>
                )}
              </div>
            }
            footer={
              <div className="flex justify-between">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handlePrev}
                  leftIcon={<ArrowLeft className="w-4 h-4" />}
                >
                  Previous
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleNext}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  Continue to Courses
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              {isUniAdmin &&
                renderSelectionBar(
                  'classrooms',
                  'Classrooms & Labs',
                  filteredRooms.map(r => r.id),
                  'This will permanently remove the selected lecture classrooms and laboratories not tied to a published timetable.'
                )}

              {/* Search & Compact Filters Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <SearchInput
                  size="sm"
                  placeholder="Search rooms..."
                  value={roomSearch}
                  onValueChange={val => {
                    setRoomSearch(val);
                    setRoomPage(1);
                  }}
                  className="w-full sm:max-w-xs"
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: `All Spaces (${store.rooms.length})` },
                      {
                        id: 'lecture',
                        label: `Classrooms (${store.rooms.filter(r => r.type === 'lecture').length})`
                      },
                      {
                        id: 'lab',
                        label: `Laboratories (${store.rooms.filter(r => r.type === 'lab').length})`
                      },
                      {
                        id: 'seminar',
                        label: `Seminar (${store.rooms.filter(r => r.type === 'seminar').length})`
                      }
                    ] as const
                  ).map(f => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setRoomTypeFilter(f.id as 'ALL' | RoomType);
                        setRoomPage(1);
                      }}
                      className={`h-8 px-3.5 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                        roomTypeFilter === f.id
                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] shadow-[0_4px_12px_-6px_rgba(6,43,66,0.45)]'
                          : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/15 hover:border-[#062b42]/35 hover:text-[#062b42]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Compact Horizontal Rooms & Labs Table */}
              {(() => {
                const roomPageItems = filteredRooms.slice((roomPage - 1) * PAGE_SIZE, roomPage * PAGE_SIZE);
                const roomPageIds = roomPageItems.map(r => r.id);
                const allRoomsOnPageSelected =
                  roomPageIds.length > 0 && roomPageIds.every(id => selectedIdSet.has(id));
                const someRoomsOnPageSelected =
                  roomPageIds.some(id => selectedIdSet.has(id)) && !allRoomsOnPageSelected;
                return (
              <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                        {isUniAdmin && (
                          <th className="py-3 pl-4 pr-2 w-10">
                            <Checkbox
                              checked={allRoomsOnPageSelected}
                              indeterminate={someRoomsOnPageSelected}
                              disabled={roomPageIds.length === 0}
                              onChange={() => togglePageSelection(roomPageIds)}
                              ariaLabel="Select all rooms on this page"
                            />
                          </th>
                        )}
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (roomSortKey === 'code') setRoomSortAsc(!roomSortAsc);
                              else {
                                setRoomSortKey('code');
                                setRoomSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Room / Laboratory</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (roomSortKey === 'building') setRoomSortAsc(!roomSortAsc);
                              else {
                                setRoomSortKey('building');
                                setRoomSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Building / Location</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right">
                          <button
                            type="button"
                            onClick={() => {
                              if (roomSortKey === 'capacity') setRoomSortAsc(!roomSortAsc);
                              else {
                                setRoomSortKey('capacity');
                                setRoomSortAsc(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Capacity</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (roomSortKey === 'type') setRoomSortAsc(!roomSortAsc);
                              else {
                                setRoomSortKey('type');
                                setRoomSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Room Type</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Availability Status</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right w-40">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8">
                      {roomPageItems.map(room => {
                          const assignedCount = store.sections.filter(
                            s => s.assignedSlot?.roomId === room.id
                          ).length;
                          const isExpanded = expandedRowId === room.id;
                          const isSelected = selectedIdSet.has(room.id);

                          return (
                            <React.Fragment key={room.id}>
                              <tr
                                className={`transition-colors ${
                                  isSelected ? 'bg-[#fff5f0]/75' : 'hover:bg-[#fcf7f1]'
                                }`}
                              >
                                {isUniAdmin && (
                                  <td className="py-3 pl-4 pr-2">
                                    <Checkbox
                                      checked={isSelected}
                                      onChange={() => toggleRowSelection(room.id)}
                                      ariaLabel={`Select room ${room.code}`}
                                    />
                                  </td>
                                )}
                                <td className="py-3 px-4 font-mono-tabular font-bold text-[#062b42]">
                                  {room.code}
                                </td>
                                <td className="py-3 px-4 text-[#062b42] font-medium">
                                  {room.name}
                                </td>
                                <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-[#062b42]">
                                  {room.capacity} seats
                                </td>
                                <td className="py-3 px-4 capitalize text-[#062b42]/75">
                                  <div>
                                    <Badge tone={room.type === 'lab' ? 'violet' : room.type === 'seminar' ? 'cyan' : 'neutral'}>
                                      {room.type === 'lab'
                                        ? 'Laboratory'
                                        : room.type === 'lecture'
                                        ? 'Classroom / Lecture'
                                        : room.type}
                                    </Badge>
                                  </div>
                                  {room.type === 'lab' && room.assignedLabEngineerId && (
                                    <div className="text-[11px] text-[#062b42]/60 normal-case mt-1">
                                      Eng: {store.instructors.find(i => i.id === room.assignedLabEngineerId)?.name || 'Assigned'}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-4">
                                  <Badge tone={room.isAvailable !== false ? 'success' : 'warning'} dot>
                                    {room.isAvailable !== false ? 'Available' : 'Maintenance'}
                                  </Badge>
                                  <span className="text-[#062b42]/60 font-mono-tabular ml-2">
                                    {assignedCount} {assignedCount === 1 ? 'session' : 'sessions'}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <Button
                                      variant="ghost"
                                      size="xs"
                                      onClick={() =>
                                        setExpandedRowId(isExpanded ? null : room.id)
                                      }
                                    >
                                      {isExpanded ? 'Hide' : 'Details'}
                                    </Button>
                                    {isUniAdmin && (
                                      <Button
                                        variant="ghost"
                                        size="xs"
                                        onClick={() => handleOpenAddRoom(room)}
                                      >
                                        Edit
                                      </Button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr className="bg-[#fcf7f1]">
                                  <td colSpan={isUniAdmin ? 7 : 6} className="py-2.5 px-4 text-xs text-[#062b42]/75">
                                    <span className="font-semibold text-[#062b42]">Equipment &amp; Specs:</span>{' '}
                                    {room.equipment.join(' · ') || 'Standard AV & Whiteboard'} · Accessible:{' '}
                                    {room.isAccessible ? 'Yes' : 'No'}
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      {filteredRooms.length === 0 && (
                        <tr>
                          <td colSpan={isUniAdmin ? 7 : 6} className="p-6">
                            <EmptyState
                              icon={<DoorOpen className="w-5 h-5" />}
                              title="No rooms match your filter"
                              description="Adjust the space filter or search query to view available classrooms and labs."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(roomPage, filteredRooms.length, setRoomPage)}
              </div>
                );
              })()}
            </div>
          </Card>
        )}

        {/* STEP 2: Courses (Compact Horizontal Data Table) */}
        {activeStep === 2 && (
          <Card
            title={`Courses (${filteredCourses.length})`}
            subtitle="Curriculum catalog with 1:1 lecture and 1:3 lab contact-hour ratios."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleDownloadTemplate('courses')}
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                >
                  CSV Template
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={filteredCourses.length === 0 || isMutating || isBulkDeleting}
                  onClick={() =>
                    setBulkDeleteTarget({
                      mode: 'all',
                      entity: 'courses',
                      label: 'Courses',
                      ids: filteredCourses.map(c => c.id),
                      description:
                        'This will permanently remove all listed courses and their linked course section mappings.'
                    })
                  }
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete All Rows
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onNavigate('assignments')}
                  leftIcon={<Users className="w-3.5 h-3.5" />}
                >
                  Course Assignments
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => handleOpenAddCourse()}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Course
                </Button>
              </div>
            }
            footer={
              <div className="flex justify-between">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handlePrev}
                  leftIcon={<ArrowLeft className="w-4 h-4" />}
                >
                  Previous
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleNext}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  Continue to Instructors
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              {renderSelectionBar(
                'courses',
                'Courses',
                filteredCourses.map(c => c.id),
                'This will permanently remove the selected courses and their linked course section mappings.'
              )}

              {/* Search & Compact Filters Bar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <SearchInput
                  size="sm"
                  placeholder="Search courses..."
                  value={courseSearch}
                  onValueChange={val => {
                    setCourseSearch(val);
                    setCoursePage(1);
                  }}
                  className="w-full lg:max-w-xs"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    size="sm"
                    value={courseDeptFilter}
                    disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                    onChange={e => {
                      if (isDeptAdmin && authorizedDeptId) return;
                      setCourseDeptFilter(e.target.value);
                      setCoursePage(1);
                    }}
                    className="w-48"
                  >
                    {!(isDeptAdmin && authorizedDeptId) && <option value="ALL">All Departments</option>}
                    {store.departments
                      .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                      .map(d => (
                        <option key={d.id} value={d.id}>
                          {d.code} — {d.name}
                        </option>
                      ))}
                  </Select>

                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'ALL', label: 'All Types' },
                        { id: 'lecture', label: 'Lectures' },
                        { id: 'extended_lecture', label: 'Extended Lectures' },
                        { id: 'lab', label: 'Labs (3h)' },
                        { id: 'elective', label: 'Electives' }
                      ] as const
                    ).map(t => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setCourseTypeFilter(t.id);
                          setCoursePage(1);
                        }}
                        className={`h-8 px-3.5 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                          courseTypeFilter === t.id
                            ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] shadow-[0_4px_12px_-6px_rgba(6,43,66,0.45)]'
                            : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/15 hover:border-[#062b42]/35 hover:text-[#062b42]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Compact Horizontal Courses Table */}
              {(() => {
                const coursePageItems = filteredCourses.slice((coursePage - 1) * PAGE_SIZE, coursePage * PAGE_SIZE);
                const coursePageIds = coursePageItems.map(c => c.id);
                const allCoursesOnPageSelected =
                  coursePageIds.length > 0 && coursePageIds.every(id => selectedIdSet.has(id));
                const someCoursesOnPageSelected =
                  coursePageIds.some(id => selectedIdSet.has(id)) && !allCoursesOnPageSelected;
                return (
              <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                        <th className="py-3 pl-4 pr-2 w-10">
                          <Checkbox
                            checked={allCoursesOnPageSelected}
                            indeterminate={someCoursesOnPageSelected}
                            disabled={coursePageIds.length === 0}
                            onChange={() => togglePageSelection(coursePageIds)}
                            ariaLabel="Select all courses on this page"
                          />
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (courseSortKey === 'code') setCourseSortAsc(!courseSortAsc);
                              else {
                                setCourseSortKey('code');
                                setCourseSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Course Code &amp; Credits (1:1 Lec / 1:3 Lab)</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Section Staff Assignments</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (courseSortKey === 'sections') setCourseSortAsc(!courseSortAsc);
                              else {
                                setCourseSortKey('sections');
                                setCourseSortAsc(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Sections / Cohorts</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (courseSortKey === 'type') setCourseSortAsc(!courseSortAsc);
                              else {
                                setCourseSortKey('type');
                                setCourseSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Format</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right w-32">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8">
                      {coursePageItems.map(course => {
                          const isSelected = selectedIdSet.has(course.id);
                          const dept = store.departments.find(d => d.id === course.departmentId);
                          const courseSections = store.sections.filter(s => s.courseId === course.id);
                          const lecSectionRows = courseSections.filter(
                            s =>
                              !isLabSession({
                                sessionType: s.sessionType,
                                componentType: s.componentType,
                                spanSlots: s.spanSlots,
                                sectionNumber: s.sectionNumber
                              })
                          );
                          const labSectionRows = courseSections.filter(s =>
                            isLabSession({
                              sessionType: s.sessionType,
                              componentType: s.componentType,
                              spanSlots: s.spanSlots,
                              sectionNumber: s.sectionNumber
                            })
                          );
                          const assignedLecNames = Array.from(
                            new Set(
                              lecSectionRows
                                .map(s => store.instructors.find(i => i.id === s.instructorId)?.name)
                                .filter((name): name is string => Boolean(name))
                            )
                          );
                          const assignedLabNames = Array.from(
                            new Set(
                              labSectionRows
                                .map(s => store.instructors.find(i => i.id === (s.labEngineerId || s.instructorId))?.name)
                                .filter((name): name is string => Boolean(name))
                            )
                          );
                          const primaryGroup =
                            store.studentGroups.find(g => g.id === course.assignedBatchId) ||
                            store.studentGroups.find(g => g.id === courseSections[0]?.studentGroupId);
                          const isExtCourse = course.courseType === 'extended_lecture';
                          const isPureLab =
                            !isExtCourse &&
                            (course.courseType === 'lab' ||
                              course.requiredRoomType === 'lab' ||
                              course.code.endsWith('-L') ||
                              ((course.labCredits ?? 0) > 0 && (course.lectureCredits ?? 0) === 0));
                          const lecCr = isExtCourse
                            ? (course.lectureCredits ?? (course.creditHours || 1))
                            : (course.lectureCredits ??
                              (isPureLab ? 0 : Math.max(0, course.creditHours - (course.labCredits || 0))));
                          const labCr = isExtCourse
                            ? 0
                            : (course.labCredits ??
                              (course.labHours && course.labHours > 0
                                ? Math.max(1, Math.round(course.labHours / 3))
                                : isPureLab
                                  ? course.creditHours || 1
                                  : 0));
                          const canonicalWeeklyHours = isExtCourse
                            ? lecCr * 3
                            : lecCr + labCr * 3;
                          const creditSplitLabel = isExtCourse
                            ? `${lecCr} Ext Lec Cr (${lecCr * 3}h/wk · Classroom)`
                            : lecCr > 0 && labCr > 0
                              ? `${lecCr} Lec + ${labCr} Lab Cr (${lecCr}h + ${labCr * 3}h Lab)`
                              : labCr > 0
                                ? `${labCr} Lab Cr (${labCr * 3}h/wk Lab)`
                                : `${lecCr || course.creditHours} Lec Cr (${canonicalWeeklyHours}h/wk)`;

                          return (
                            <tr
                              key={course.id}
                              className={`transition-colors ${
                                isSelected ? 'bg-[#fff5f0]/75' : 'hover:bg-[#fcf7f1]'
                              }`}
                            >
                              <td className="py-3 pl-4 pr-2">
                                <Checkbox
                                  checked={isSelected}
                                  onChange={() => toggleRowSelection(course.id)}
                                  ariaLabel={`Select course ${course.code}`}
                                />
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-baseline gap-2">
                                  <span className="font-mono-tabular font-bold text-[#062b42] shrink-0">
                                    {course.code}
                                  </span>
                                  <span className="font-semibold text-[#062b42]">
                                    {course.title}
                                  </span>
                                </div>
                                <div className="text-[11px] text-[#062b42]/60 mt-0.5">
                                  {dept?.code || 'DEPT'} · {creditSplitLabel}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-[#062b42]">
                                {assignedLecNames.length > 0 || (labCr > 0 && assignedLabNames.length > 0) ? (
                                  <div className="space-y-0.5">
                                    {assignedLecNames.length > 0 && (
                                      <div className="text-xs text-[#062b42]">
                                        Faculty: {assignedLecNames.slice(0, 2).join(', ')}
                                        {assignedLecNames.length > 2 ? ` +${assignedLecNames.length - 2}` : ''}
                                      </div>
                                    )}
                                    {labCr > 0 && assignedLabNames.length > 0 && (
                                      <div className="text-[11px] text-[#062b42]/65">
                                        Lab Eng: {assignedLabNames.slice(0, 2).join(', ')}
                                        {assignedLabNames.length > 2 ? ` +${assignedLabNames.length - 2}` : ''}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onNavigate('assignments')}
                                    className="text-[11px] font-semibold text-[#062b42]/70 hover:text-[#fd5c2b] underline-offset-2 hover:underline cursor-pointer"
                                  >
                                    Assign per section →
                                  </button>
                                )}
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                                {primaryGroup ? (
                                  <span>
                                    {primaryGroup.semester
                                      ? `Sem ${primaryGroup.semester}`
                                      : `Yr ${primaryGroup.year}`}{' '}
                                    · {primaryGroup.code}
                                    {courseSections.length > 1
                                      ? ` (+${courseSections.length - 1})`
                                      : ''}
                                  </span>
                                ) : (
                                  <span>{courseSections.length} sections</span>
                                )}
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-1.5">
                                  <Badge
                                    tone={
                                      isExtCourse
                                        ? 'navy'
                                        : lecCr > 0 && labCr > 0
                                          ? 'orange'
                                          : isPureLab
                                            ? 'violet'
                                            : 'cyan'
                                    }
                                  >
                                    {isExtCourse
                                      ? 'Extended Lecture (3h/cr)'
                                      : lecCr > 0 && labCr > 0
                                        ? 'Lecture + Lab'
                                        : isPureLab
                                          ? 'Lab (3h/cr)'
                                          : 'Lecture (1h/cr)'}
                                  </Badge>
                                </div>
                                <div className="text-[11px] text-[#062b42]/60 mt-1">
                                  {course.isElective
                                    ? `Elective${course.electivePoolName ? ` · ${course.electivePoolName}` : ''}`
                                    : 'Core Curriculum'}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => handleOpenAddCourse(course)}
                                >
                                  Edit
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      {filteredCourses.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-6">
                            <EmptyState
                              icon={<BookOpen className="w-5 h-5" />}
                              title="No courses match your filter"
                              description="Try adjusting the department selector, format filter, or search text."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(coursePage, filteredCourses.length, setCoursePage)}
              </div>
                );
              })()}
            </div>
          </Card>
        )}

        {/* STEP 3: Instructors (Compact Horizontal Data Table) */}
        {activeStep === 3 && (
          <Card
            title={`Instructors & Lab Engineers (${filteredInstructors.length})`}
            subtitle="Teaching load quotas, subject qualifications, and slot-level availability matrices."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={filteredInstructors.length === 0 || isMutating || isBulkDeleting}
                  onClick={() =>
                    setBulkDeleteTarget({
                      mode: 'all',
                      entity: 'instructors',
                      label: 'Instructors & Lab Engineers',
                      ids: filteredInstructors.map(i => i.id),
                      description:
                        'This will permanently remove all listed faculty and lab engineer profiles not assigned to a published timetable.'
                    })
                  }
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete All Rows
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => handleOpenAddInstructor()}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Instructor
                </Button>
              </div>
            }
            footer={
              <div className="flex justify-between">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handlePrev}
                  leftIcon={<ArrowLeft className="w-4 h-4" />}
                >
                  Previous
                </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => selectStep(8)}
                    rightIcon={<ArrowRight className="w-4 h-4" />}
                  >
                    Continue to Batches &amp; Sections
                  </Button>
              </div>
            }
          >
            <div className="space-y-5">
              {renderSelectionBar(
                'instructors',
                'Instructors & Lab Engineers',
                filteredInstructors.map(i => i.id),
                'This will permanently remove the selected faculty and lab engineer profiles not assigned to a published timetable.'
              )}

              {/* Search & Compact Filters Bar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <SearchInput
                  size="sm"
                  placeholder="Search instructors..."
                  value={instSearch}
                  onValueChange={val => {
                    setInstSearch(val);
                    setInstructorPage(1);
                  }}
                  className="w-full lg:max-w-xs"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    size="sm"
                    value={instDeptFilter}
                    disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                    onChange={e => {
                      if (isDeptAdmin && authorizedDeptId) return;
                      setInstDeptFilter(e.target.value);
                      setInstructorPage(1);
                    }}
                    className="w-48"
                  >
                    {!(isDeptAdmin && authorizedDeptId) && <option value="ALL">All Departments</option>}
                    {store.departments
                      .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                      .map(d => (
                        <option key={d.id} value={d.id}>
                          {d.code} — {d.name}
                        </option>
                      ))}
                  </Select>

                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'ALL', label: 'All Staff' },
                        { id: 'faculty', label: 'Faculty' },
                        { id: 'lab_engineer', label: 'Lab Engineers' }
                      ] as const
                    ).map(r => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setInstRoleFilter(r.id);
                          setInstructorPage(1);
                        }}
                        className={`h-8 px-3.5 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                          instRoleFilter === r.id
                            ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] shadow-[0_4px_12px_-6px_rgba(6,43,66,0.45)]'
                            : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/15 hover:border-[#062b42]/35 hover:text-[#062b42]'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>

                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'ALL', label: 'All Statuses' },
                        { id: 'available', label: 'Available' },
                        { id: 'restricted', label: 'Blocked Slots' }
                      ] as const
                    ).map(st => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setInstStatusFilter(st.id);
                          setInstructorPage(1);
                        }}
                        className={`h-8 px-3.5 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                          instStatusFilter === st.id
                            ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] shadow-[0_4px_12px_-6px_rgba(6,43,66,0.45)]'
                            : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/15 hover:border-[#062b42]/35 hover:text-[#062b42]'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Compact Horizontal Instructors Table */}
              {(() => {
                const instPageItems = filteredInstructors.slice((instructorPage - 1) * PAGE_SIZE, instructorPage * PAGE_SIZE);
                const instPageIds = instPageItems.map(i => i.id);
                const allInstOnPageSelected =
                  instPageIds.length > 0 && instPageIds.every(id => selectedIdSet.has(id));
                const someInstOnPageSelected =
                  instPageIds.some(id => selectedIdSet.has(id)) && !allInstOnPageSelected;
                return (
              <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                        <th className="py-3 pl-4 pr-2 w-10">
                          <Checkbox
                            checked={allInstOnPageSelected}
                            indeterminate={someInstOnPageSelected}
                            disabled={instPageIds.length === 0}
                            onChange={() => togglePageSelection(instPageIds)}
                            ariaLabel="Select all instructors on this page"
                          />
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (instSortKey === 'name') setInstSortAsc(!instSortAsc);
                              else {
                                setInstSortKey('name');
                                setInstSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Staff Name &amp; Role</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (instSortKey === 'dept') setInstSortAsc(!instSortAsc);
                              else {
                                setInstSortKey('dept');
                                setInstSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Dept &amp; Sub-Dept</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Qualified Subjects</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Availability</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right">
                          <button
                            type="button"
                            onClick={() => {
                              if (instSortKey === 'load') setInstSortAsc(!instSortAsc);
                              else {
                                setInstSortKey('load');
                                setInstSortAsc(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Assigned Load</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right w-52">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8">
                      {instPageItems.map(inst => {
                          const isSelected = selectedIdSet.has(inst.id);
                          const dept = store.departments.find(d => d.id === inst.departmentId);
                          const instSections = store.sections.filter(
                            s => s.instructorId === inst.id || s.labEngineerId === inst.id
                          );
                          const assignedHours = instSections.reduce((acc, s) => {
                            if (s.durationMinutes && s.durationMinutes >= 60) {
                              return acc + Math.round((s.durationMinutes / 60) * 10) / 10;
                            }
                            const crs = store.courses.find(c => c.id === s.courseId);
                            const isExt = isExtendedLectureSession({
                              sessionType: s.sessionType,
                              componentType: s.componentType,
                              courseType: crs?.courseType
                            });
                            if (isExt) return acc + 3;
                            const isLab = isLabSession({
                              sessionType: s.sessionType,
                              componentType: s.componentType,
                              spanSlots: s.spanSlots,
                              sectionNumber: s.sectionNumber
                            });
                            return acc + (isLab ? 3 : 1);
                          }, 0);
                          const isLabEng = inst.staffRole === 'lab_engineer';
                          const qualifiedCodes = (inst.qualifiedCourseIds || [])
                            .map(cid => store.courses.find(c => c.id === cid)?.code)
                            .filter(Boolean);

                          return (
                            <tr
                              key={inst.id}
                              className={`transition-colors ${
                                isSelected ? 'bg-[#fff5f0]/75' : 'hover:bg-[#fcf7f1]'
                              }`}
                            >
                              <td className="py-3 pl-4 pr-2">
                                <Checkbox
                                  checked={isSelected}
                                  onChange={() => toggleRowSelection(inst.id)}
                                  ariaLabel={`Select instructor ${inst.name}`}
                                />
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#062b42]">
                                  <span>{inst.name}</span>
                                  <Badge tone={isLabEng ? 'violet' : 'cyan'}>
                                    {isLabEng ? 'Lab Engineer' : 'Faculty'}
                                  </Badge>
                                  {inst.isActive === false && (
                                    <Badge tone="error">Inactive</Badge>
                                  )}
                                </div>
                                <div className="text-[11px] text-[#062b42]/60 mt-0.5">
                                  {inst.staffCode ? `${inst.staffCode} · ` : ''}
                                  {inst.title || (isLabEng ? 'Lab Engineer' : 'Faculty')}
                                  {inst.email && !inst.email.endsWith('@smartgrid.edu') ? ` · ${inst.email}` : ''}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-[#062b42]">
                                <div className="font-mono-tabular font-semibold">
                                  {dept?.code || 'DEPT'}
                                  {inst.subDepartment ? (
                                    <span className="font-sans font-normal text-[#062b42]/70">
                                      {' '}
                                      · {inst.subDepartment}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="text-[11px] text-[#062b42]/60 hidden sm:block">
                                  {dept?.name}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                                {qualifiedCodes.length > 0 ? (
                                  <span>
                                    {qualifiedCodes.slice(0, 3).join(', ')}
                                    {qualifiedCodes.length > 3 ? ` +${qualifiedCodes.length - 3}` : ''}
                                  </span>
                                ) : (
                                  <span className="font-sans text-[#062b42]/55">All dept subjects</span>
                                )}
                              </td>
                              <td className="py-3 px-4">
                                {inst.unavailableSlots.length === 0 ? (
                                  <Badge tone="success" dot>
                                    Available ({(inst.preferredDays || computedTiming.workingDays).join(', ')})
                                  </Badge>
                                ) : (
                                  <div className="space-y-1">
                                    <Badge tone="warning" dot>
                                      {inst.unavailableSlots.length} slot(s) blocked
                                    </Badge>
                                    {inst.preferredDays && inst.preferredDays.length > 0 && (
                                      <div className="text-[10.5px] font-mono-tabular text-[#062b42]/60">
                                        Days: {inst.preferredDays.join(', ')}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right font-mono-tabular">
                                <div>
                                  <span className="font-semibold text-[#062b42]">
                                    {assignedHours} / {inst.maxWeeklyHours} hrs
                                  </span>
                                  <span className="text-[#062b42]/60 ml-1.5">
                                    ({instSections.length} sec)
                                  </span>
                                </div>
                                {instSections.length > 0 && (
                                  <div className="text-[10.5px] text-[#062b42]/60 mt-0.5 truncate max-w-[200px] ml-auto">
                                    {Array.from(
                                      new Set(
                                        instSections.map(s => {
                                          const crsCode = store.courses.find(c => c.id === s.courseId)?.code || 'Course';
                                          const grpObj = store.studentGroups.find(g => g.id === s.studentGroupId);
                                          const secLetter = grpObj?.section || s.sectionNumber;
                                          return grpObj?.batchCode
                                            ? `${crsCode} (${grpObj.batchCode}-${secLetter})`
                                            : `${crsCode} (${secLetter})`;
                                        })
                                      )
                                    )
                                      .slice(0, 2)
                                      .join(', ')}
                                    {instSections.length > 2 ? '…' : ''}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <Button
                                    variant="tertiary"
                                    size="xs"
                                    onClick={() => setSelectedInstructorForGrid(inst)}
                                  >
                                    Availability
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => handleOpenAddInstructor(inst)}
                                  >
                                    Edit
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      {filteredInstructors.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-6">
                            <EmptyState
                              icon={<Users className="w-5 h-5" />}
                              title="No instructors match your filter"
                              description="Update the department, role, or status filters to locate teaching staff."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(instructorPage, filteredInstructors.length, setInstructorPage)}
              </div>
                );
              })()}
            </div>
          </Card>
        )}

        {/* STEP 7: Fields / Programs (Department -> Field/Program) */}
        {activeStep === 7 && (
          <Card
            title={`Academic Fields & Degree Programs (${filteredPrograms.length})`}
            subtitle="Degree programs belonging to departments (e.g. SEECS → BS Computer Science)."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={filteredPrograms.length === 0 || isMutating || isBulkDeleting}
                  onClick={() =>
                    setBulkDeleteTarget({
                      mode: 'all',
                      entity: 'programs',
                      label: 'Fields & Degree Programs',
                      ids: filteredPrograms.map(p => p.id),
                      description:
                        'This will permanently delete all listed academic fields/programs and their associated batch metadata.'
                    })
                  }
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete All Rows
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => handleOpenAddProgram()}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Field / Program
                </Button>
              </div>
            }
            footer={
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => selectStep(8)}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  Continue to Batches
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              {renderSelectionBar(
                'programs',
                'Fields & Degree Programs',
                filteredPrograms.map(p => p.id),
                'This will permanently delete the selected academic fields/programs and their associated batch metadata.'
              )}

              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <SearchInput
                  size="sm"
                  placeholder="Search field or program..."
                  value={progSearch}
                  onValueChange={val => {
                    setProgSearch(val);
                    setProgPage(1);
                  }}
                  className="w-full lg:max-w-xs"
                />
                <Select
                  size="sm"
                  value={progDeptFilter}
                  disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                  onChange={e => {
                    setProgDeptFilter(e.target.value);
                    setProgPage(1);
                  }}
                  className="w-56"
                >
                  {!(isDeptAdmin && authorizedDeptId) && <option value="ALL">All Departments</option>}
                  {store.departments
                    .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                    .map(d => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                </Select>
              </div>

              {(() => {
                const progPageItems = filteredPrograms.slice((progPage - 1) * PAGE_SIZE, progPage * PAGE_SIZE);
                const progPageIds = progPageItems.map(p => p.id);
                const allProgsOnPageSelected =
                  progPageIds.length > 0 && progPageIds.every(id => selectedIdSet.has(id));
                const someProgsOnPageSelected =
                  progPageIds.some(id => selectedIdSet.has(id)) && !allProgsOnPageSelected;
                return (
              <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                        <th className="py-3 pl-4 pr-2 w-10">
                          <Checkbox
                            checked={allProgsOnPageSelected}
                            indeterminate={someProgsOnPageSelected}
                            disabled={progPageIds.length === 0}
                            onChange={() => togglePageSelection(progPageIds)}
                            ariaLabel="Select all fields/programs on this page"
                          />
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] w-28">Code</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Field / Program Name</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Parent Department</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Level &amp; Semesters</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right">Batches</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right w-36">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8">
                      {progPageItems.map(prog => {
                          const dept = store.departments.find(d => d.id === prog.departmentId);
                          const progBatches = (store.academicBatches || []).filter(b => b.programId === prog.id);
                          const isSelected = selectedIdSet.has(prog.id);
                          return (
                            <tr
                              key={prog.id}
                              className={`transition-colors ${
                                isSelected ? 'bg-[#fff5f0]/75' : 'hover:bg-[#fcf7f1]'
                              }`}
                            >
                              <td className="py-3 pl-4 pr-2">
                                <Checkbox
                                  checked={isSelected}
                                  onChange={() => toggleRowSelection(prog.id)}
                                  ariaLabel={`Select program ${prog.code}`}
                                />
                              </td>
                              <td className="py-3 px-4">
                                <Badge tone="navy" className="font-mono-tabular font-bold">
                                  {prog.code}
                                </Badge>
                              </td>
                              <td className="py-3 px-4 font-semibold text-[#062b42]">{prog.name}</td>
                              <td className="py-3 px-4">
                                <span className="font-mono-tabular font-semibold text-[#062b42]">
                                  {dept?.code || 'DEPT'}
                                </span>
                                <span className="text-[#062b42]/65 ml-1.5 hidden sm:inline">
                                  {dept?.name}
                                </span>
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#062b42]/70">
                                {prog.degreeLevel} · {prog.totalSemesters} sem
                              </td>
                              <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-[#062b42]">
                                {progBatches.length}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <Button
                                    variant="tertiary"
                                    size="xs"
                                    onClick={() => {
                                      setBatchDeptFilter(prog.departmentId || 'ALL');
                                      setBatchProgFilter(prog.id);
                                      selectStep(8);
                                    }}
                                  >
                                    Batches
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => handleOpenAddProgram(prog)}
                                  >
                                    Edit
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      {filteredPrograms.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-6">
                            <EmptyState
                              icon={<Layers className="w-5 h-5" />}
                              title="No fields or programs match your filter"
                              description="Create a degree field or program inside a department (e.g. BS Computer Science under SEECS)."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(progPage, filteredPrograms.length, setProgPage)}
              </div>
                );
              })()}
            </div>
          </Card>
        )}

        {/* STEP 8: Dedicated Batch Management (Department -> Field/Program -> Batch) */}
        {activeStep === 8 && (
          <Card
            title={`Academic Batches (${filteredAcademicBatches.length})`}
            subtitle="Distinct intake batches (e.g. 2K25, 2K24) organized by Department and Field / Program."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={filteredAcademicBatches.length === 0 || isMutating || isBulkDeleting}
                  onClick={() =>
                    setBulkDeleteTarget({
                      mode: 'all',
                      entity: 'academicBatches',
                      label: 'Academic Batches',
                      ids: filteredAcademicBatches.map(b => b.id),
                      description:
                        'Batches that still contain sections must have their sections deleted first before removal.'
                    })
                  }
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete All Rows
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => handleOpenAddAcademicBatch()}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Batch
                </Button>
              </div>
            }
            footer={
              <div className="flex justify-between">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => selectStep(7)}
                  leftIcon={<ArrowLeft className="w-4 h-4" />}
                >
                  Fields / Programs
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => selectStep(4)}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  Continue to Sections
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              {renderSelectionBar(
                'academicBatches',
                'Academic Batches',
                filteredAcademicBatches.map(b => b.id),
                'Selected batches that still contain sections must have their sections deleted first before removal.'
              )}

              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <SearchInput
                  size="sm"
                  placeholder="Search batch, field, or department..."
                  value={batchSearch}
                  onValueChange={val => {
                    setBatchSearch(val);
                    setBatchPage(1);
                  }}
                  className="w-full lg:max-w-xs"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    size="sm"
                    value={batchDeptFilter}
                    disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                    onChange={e => {
                      const nextDept = e.target.value;
                      setBatchDeptFilter(nextDept);
                      setBatchProgFilter('ALL');
                      setBatchPage(1);
                    }}
                    className="w-48"
                  >
                    {!(isDeptAdmin && authorizedDeptId) && <option value="ALL">All Departments</option>}
                    {store.departments
                      .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                      .map(d => (
                        <option key={d.id} value={d.id}>
                          {d.code} — {d.name}
                        </option>
                      ))}
                  </Select>

                  <Select
                    size="sm"
                    value={batchProgFilter}
                    onChange={e => {
                      setBatchProgFilter(e.target.value);
                      setBatchPage(1);
                    }}
                    className="w-52"
                  >
                    <option value="ALL">All Fields / Programs</option>
                    {store.programs
                      .filter(p => batchDeptFilter === 'ALL' || p.departmentId === batchDeptFilter)
                      .map(p => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.name}
                        </option>
                      ))}
                  </Select>
                </div>
              </div>

              {(() => {
                const batchPageItems = filteredAcademicBatches.slice((batchPage - 1) * PAGE_SIZE, batchPage * PAGE_SIZE);
                const batchPageIds = batchPageItems.map(b => b.id);
                const allBatchesOnPageSelected =
                  batchPageIds.length > 0 && batchPageIds.every(id => selectedIdSet.has(id));
                const someBatchesOnPageSelected =
                  batchPageIds.some(id => selectedIdSet.has(id)) && !allBatchesOnPageSelected;
                return (
              <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                        <th className="py-3 pl-4 pr-2 w-10">
                          <Checkbox
                            checked={allBatchesOnPageSelected}
                            indeterminate={someBatchesOnPageSelected}
                            disabled={batchPageIds.length === 0}
                            onChange={() => togglePageSelection(batchPageIds)}
                            ariaLabel="Select all batches on this page"
                          />
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Batch Name &amp; Code</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Department</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Field / Program</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Year &amp; Semester</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Belonging Sections</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right w-40">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8">
                      {batchPageItems.map(batch => {
                          const prog = store.programs.find(p => p.id === batch.programId);
                          const dept = store.departments.find(
                            d => d.id === (batch.departmentId || prog?.departmentId)
                          );
                          const childSections = store.studentGroups.filter(
                            g =>
                              g.academicBatchId === batch.id ||
                              (g.programId === batch.programId &&
                                (g.batchCode || g.code.split('-')[0] || '').toUpperCase() ===
                                  batch.batchCode.toUpperCase())
                          );
                          const isSelected = selectedIdSet.has(batch.id);
                          return (
                            <tr
                              key={batch.id}
                              className={`transition-colors ${
                                isSelected ? 'bg-[#fff5f0]/75' : 'hover:bg-[#fcf7f1]'
                              }`}
                            >
                              <td className="py-3 pl-4 pr-2">
                                <Checkbox
                                  checked={isSelected}
                                  onChange={() => toggleRowSelection(batch.id)}
                                  ariaLabel={`Select batch ${batch.batchCode}`}
                                />
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-mono-tabular font-bold text-[#062b42]">
                                  {batch.batchCode}
                                </div>
                                <div className="text-[11px] text-[#062b42]/65">{batch.name}</div>
                              </td>
                              <td className="py-3 px-4">
                                <Badge tone="navy" className="font-mono-tabular font-semibold mr-1.5">
                                  {dept?.code || 'DEPT'}
                                </Badge>
                                <span className="text-[#062b42]/70 hidden md:inline">{dept?.name}</span>
                              </td>
                              <td className="py-3 px-4">
                                <span className="font-semibold text-[#062b42]">{prog?.name || 'Program'}</span>
                                {prog?.code && (
                                  <span className="font-mono-tabular text-[#062b42]/60 ml-1.5">({prog.code})</span>
                                )}
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                                Year {batch.year} · Sem {batch.semester}
                              </td>
                              <td className="py-3 px-4">
                                {childSections.length > 0 ? (
                                  <div className="flex flex-wrap items-center gap-1">
                                    {childSections.slice(0, 4).map(sec => (
                                      <Badge key={sec.id} tone="cyan" className="font-mono-tabular">
                                        Sec {sec.section || sec.code.split('-')[2] || 'A'}
                                      </Badge>
                                    ))}
                                    {childSections.length > 4 && (
                                      <span className="text-[11px] font-mono-tabular text-[#062b42]/60">
                                        +{childSections.length - 4}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[#062b42]/50">No sections yet</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <Button
                                    variant="tertiary"
                                    size="xs"
                                    onClick={() => setInspectingBatch(batch)}
                                  >
                                    Inspect ({childSections.length})
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => handleOpenAddAcademicBatch(batch)}
                                  >
                                    Edit
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      {filteredAcademicBatches.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-6">
                            <EmptyState
                              icon={<Layers className="w-5 h-5" />}
                              title="No batches match your filter"
                              description="Create a distinct intake batch (e.g. 2K25) under a Department and Field / Program."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(batchPage, filteredAcademicBatches.length, setBatchPage)}
              </div>
                );
              })()}
            </div>
          </Card>
        )}

        {/* STEP 4: Dedicated Section Management (Section -> Batch -> Field/Program -> Department) */}
        {activeStep === 4 && (
          <Card
            title={`Academic Sections (${filteredGroups.length})`}
            subtitle="Individual student sections linked to their parent Batch, Field / Program, and Department."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={filteredGroups.length === 0 || isMutating || isBulkDeleting}
                  onClick={() =>
                    setBulkDeleteTarget({
                      mode: 'all',
                      entity: 'batches',
                      label: 'Academic Sections',
                      ids: filteredGroups.map(g => g.id),
                      description:
                        'This will permanently delete all listed student sections and any linked course section mappings.'
                    })
                  }
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete All Rows
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => handleOpenAddGroup()}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Section
                </Button>
              </div>
            }
            footer={
              <div className="flex justify-between">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => selectStep(8)}
                  leftIcon={<ArrowLeft className="w-4 h-4" />}
                >
                  Batches
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleNext}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  Continue to Course Offerings
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              {renderSelectionBar(
                'batches',
                'Academic Sections',
                filteredGroups.map(g => g.id),
                'This will permanently delete the selected student sections and any linked course section mappings.'
              )}

              {/* Search & Cascading Hierarchy Filters */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <SearchInput
                  size="sm"
                  placeholder="Search section, batch, program, or department..."
                  value={groupSearch}
                  onValueChange={val => {
                    setGroupSearch(val);
                    setGroupPage(1);
                  }}
                  className="w-full lg:max-w-xs"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    size="sm"
                    value={groupDeptFilter}
                    disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                    onChange={e => {
                      if (isDeptAdmin && authorizedDeptId) return;
                      setGroupDeptFilter(e.target.value);
                      setGroupProgFilter('ALL');
                      setGroupBatchFilter('ALL');
                      setGroupPage(1);
                    }}
                    className="w-44"
                  >
                    {!(isDeptAdmin && authorizedDeptId) && <option value="ALL">All Departments</option>}
                    {store.departments
                      .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                      .map(d => (
                        <option key={d.id} value={d.id}>
                          {d.code} — {d.name}
                        </option>
                      ))}
                  </Select>

                  <Select
                    size="sm"
                    value={groupProgFilter}
                    onChange={e => {
                      setGroupProgFilter(e.target.value);
                      setGroupBatchFilter('ALL');
                      setGroupPage(1);
                    }}
                    className="w-48"
                  >
                    <option value="ALL">All Fields / Programs</option>
                    {store.programs
                      .filter(p => groupDeptFilter === 'ALL' || p.departmentId === groupDeptFilter)
                      .map(p => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.name}
                        </option>
                      ))}
                  </Select>

                  <Select
                    size="sm"
                    value={groupBatchFilter}
                    onChange={e => {
                      setGroupBatchFilter(e.target.value);
                      setGroupPage(1);
                    }}
                    className="w-40"
                  >
                    <option value="ALL">All Batches</option>
                    {(store.academicBatches || [])
                      .filter(b => {
                        const prog = store.programs.find(p => p.id === b.programId);
                        const dId = b.departmentId || prog?.departmentId;
                        if (groupDeptFilter !== 'ALL' && dId !== groupDeptFilter) return false;
                        if (groupProgFilter !== 'ALL' && b.programId !== groupProgFilter) return false;
                        return true;
                      })
                      .map(b => (
                        <option key={b.id} value={b.id}>
                          Batch {b.batchCode}
                        </option>
                      ))}
                  </Select>

                  <Select
                    size="sm"
                    value={groupYearFilter}
                    onChange={e => {
                      setGroupYearFilter(e.target.value);
                      setGroupPage(1);
                    }}
                    className="w-36"
                  >
                    <option value="ALL">All Years</option>
                    <option value="1">Year 1</option>
                    <option value="2">Year 2</option>
                    <option value="3">Year 3</option>
                    <option value="4">Year 4</option>
                  </Select>
                </div>
              </div>

              {/* Separate Section Management Table */}
              {(() => {
                const groupPageItems = filteredGroups.slice((groupPage - 1) * PAGE_SIZE, groupPage * PAGE_SIZE);
                const groupPageIds = groupPageItems.map(g => g.id);
                const allGroupsOnPageSelected =
                  groupPageIds.length > 0 && groupPageIds.every(id => selectedIdSet.has(id));
                const someGroupsOnPageSelected =
                  groupPageIds.some(id => selectedIdSet.has(id)) && !allGroupsOnPageSelected;
                return (
              <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                        <th className="py-3 pl-4 pr-2 w-10">
                          <Checkbox
                            checked={allGroupsOnPageSelected}
                            indeterminate={someGroupsOnPageSelected}
                            disabled={groupPageIds.length === 0}
                            onChange={() => togglePageSelection(groupPageIds)}
                            ariaLabel="Select all sections on this page"
                          />
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (groupSortKey === 'code') setGroupSortAsc(!groupSortAsc);
                              else {
                                setGroupSortKey('code');
                                setGroupSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Section</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Parent Batch</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Field / Program</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (groupSortKey === 'dept') setGroupSortAsc(!groupSortAsc);
                              else {
                                setGroupSortKey('dept');
                                setGroupSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Department</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              if (groupSortKey === 'semester') setGroupSortAsc(!groupSortAsc);
                              else {
                                setGroupSortKey('semester');
                                setGroupSortAsc(true);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Semester</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right">
                          <button
                            type="button"
                            onClick={() => {
                              if (groupSortKey === 'size') setGroupSortAsc(!groupSortAsc);
                              else {
                                setGroupSortKey('size');
                                setGroupSortAsc(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 hover:text-[#062b42] cursor-pointer"
                          >
                            <span>Students</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right w-44">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8">
                      {groupPageItems.map(grp => {
                          const isSelected = selectedIdSet.has(grp.id);
                          const h = resolveSectionHierarchy(grp);
                          const semLabel = grp.semester
                            ? `Sem ${grp.semester} (Yr ${grp.year})`
                            : `Sem ${Math.max(1, grp.year * 2 - 1)} (Yr ${grp.year})`;
                          const secCount = store.sections.filter(
                            s => s.studentGroupId === grp.id || s.sharedGroupIds?.includes(grp.id)
                          ).length;
                          const enrolledElectives = (grp.sharedCourseIds || [])
                            .map(cid => store.courses.find(c => c.id === cid)?.code)
                            .filter(Boolean);

                          return (
                            <tr
                              key={grp.id}
                              className={`transition-colors ${
                                isSelected ? 'bg-[#fff5f0]/75' : 'hover:bg-[#fcf7f1]'
                              }`}
                            >
                              <td className="py-3 pl-4 pr-2">
                                <Checkbox
                                  checked={isSelected}
                                  onChange={() => toggleRowSelection(grp.id)}
                                  ariaLabel={`Select section ${grp.code}`}
                                />
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-mono-tabular font-bold text-[#062b42]">
                                  Section {h.sectionName}
                                </div>
                                <div className="text-[11px] text-[#062b42]/60">
                                  {grp.name}
                                  {enrolledElectives.length > 0
                                    ? ` · Electives: ${enrolledElectives.join(', ')}`
                                    : ''}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono-tabular font-semibold text-[#062b42]">
                                {h.batchCode || '—'}
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#062b42]">
                                  {h.prog?.name || grp.departmentCode || 'Program'}
                                </div>
                                {h.prog?.code && (
                                  <div className="text-[11px] font-mono-tabular text-[#062b42]/60">
                                    {h.prog.code}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 text-[#062b42]">
                                <Badge tone="navy" className="font-mono-tabular font-semibold mr-1.5">
                                  {h.dept?.code || grp.departmentCode || 'ACAD'}
                                </Badge>
                                <span className="text-[#062b42]/65 hidden xl:inline">
                                  {h.dept?.name}
                                </span>
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-[#062b42]/75">
                                {semLabel}
                              </td>
                              <td className="py-3 px-4 text-right font-mono-tabular">
                                <div>
                                  <span className="font-semibold text-[#062b42]">
                                    {h.enrolledCount}
                                  </span>
                                  <span className="text-[#062b42]/55"> / {grp.size} cap</span>
                                </div>
                                <div className="text-[10.5px] text-[#062b42]/55">
                                  {secCount} course {secCount === 1 ? 'offering' : 'offerings'}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <Button
                                    variant="tertiary"
                                    size="xs"
                                    onClick={() => selectStep(5)}
                                  >
                                    Offerings
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => handleOpenAddGroup(grp)}
                                  >
                                    Edit
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      {filteredGroups.length === 0 && (
                        <tr>
                          <td colSpan={8} className="p-6">
                            <EmptyState
                              icon={<Layers className="w-5 h-5" />}
                              title="No sections match your filter"
                              description="Adjust Department, Field / Program, or Batch filters to view student sections."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(groupPage, filteredGroups.length, setGroupPage)}
              </div>
                );
              })()}

              {/* Registered Students Directory (GET /api/students) */}
              <div className="pt-4 border-t border-[#062b42]/10 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-serif-editorial text-lg text-[#062b42]">
                    Enrolled Student &amp; BR Accounts ({registeredStudents.length})
                  </h3>
                  <span className="text-xs text-[#062b42]/60 font-mono-tabular">
                    {loadingStudents ? 'Loading directory...' : 'Synced from Supabase users'}
                  </span>
                </div>

                {loadingStudents && registeredStudents.length === 0 ? (
                  <TableSkeleton rows={5} columns={5} showToolbar={false} />
                ) : registeredStudents.length > 0 && (
                  <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                    <div className="overflow-x-auto max-h-64">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                          <tr>
                            <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Student Name</th>
                            <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Email</th>
                            <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Reg. Number</th>
                            <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Department · Program · Batch · Section</th>
                            <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Role</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#062b42]/8">
                          {registeredStudents.slice(0, 20).map(st => {
                            const matchedSec = st.batch_id
                              ? store.studentGroups.find(g => g.id === st.batch_id)
                              : undefined;
                            const h = matchedSec ? resolveSectionHierarchy(matchedSec) : null;
                            const stAny = st as unknown as Record<string, unknown>;
                            const deptTxt =
                              (stAny.department_code as string) || h?.dept?.code || '';
                            const progTxt =
                              (stAny.program_name as string) ||
                              (stAny.program_code as string) ||
                              h?.prog?.code ||
                              '';
                            const batchTxt =
                              (stAny.batch_code as string) || h?.batchCode || '';
                            const secTxt =
                              (stAny.section_name as string) || st.section || h?.sectionName || '';
                            const fullHierarchy = [
                              deptTxt,
                              progTxt,
                              batchTxt ? `Batch ${batchTxt}` : '',
                              secTxt ? `Section ${secTxt}` : ''
                            ]
                              .filter(Boolean)
                              .join(' · ');
                            return (
                              <tr key={st.id} className="hover:bg-[#fcf7f1]">
                                <td className="py-2.5 px-4 font-medium text-[#062b42]">{st.name}</td>
                                <td className="py-2.5 px-4 text-[#062b42]/70">{st.email}</td>
                                <td className="py-2.5 px-4 font-mono-tabular text-[#062b42]/75">
                                  {st.registration_number || '—'}
                                </td>
                                <td className="py-2.5 px-4 font-mono-tabular text-[#062b42]/80">
                                  {fullHierarchy || st.section || '—'}
                                </td>
                                <td className="py-2.5 px-4">
                                  <Badge tone={String(st.role).toLowerCase() === 'br' ? 'orange' : 'neutral'} className="uppercase font-mono-tabular">
                                    {st.role}
                                  </Badge>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Card>
        )}

        {/* STEP 5: Course Sections (Compact Horizontal Data Table) */}
        {activeStep === 5 && (
          <Card
            title={`Course Section Mappings (${filteredSections.length})`}
            subtitle="Bind courses, instructors, and degree cohorts into scheduled lecture and 3-hour lab blocks."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={filteredSections.length === 0 || isMutating || isAutoGeneratingSections || isBulkDeleting}
                  onClick={() =>
                    setBulkDeleteTarget({
                      mode: 'all',
                      entity: 'sections',
                      label: 'Course Section Mappings',
                      ids: filteredSections.map(s => s.id),
                      description:
                        'This will permanently delete all listed course section mappings not belonging to a published timetable.'
                    })
                  }
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete All Rows
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={isAutoGeneratingSections}
                  loadingText="Mapping Sections..."
                  disabled={isMutating || isAutoGeneratingSections}
                  onClick={async () => {
                    if (isAutoGeneratingSections) return;
                    const authUser = requireAuthUser();
                    if (!authUser) return;
                    const uniId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();
                    setIsAutoGeneratingSections(true);
                    try {
                      const res = await autoGenerateSectionsBackend(authUser, {
                        universityId: uniId,
                        termId: activeTerm?.id
                      });
                      if (res.createdCount > 0) {
                        await syncWorkspaceFromSupabase(authUser, uniId);
                      }
                      showToast(
                        res.createdCount > 0
                          ? `Auto-generated ${res.createdCount} curriculum sections in Supabase.`
                          : 'All catalog courses already have active sections.'
                      );
                    } catch (err) {
                      showError(err instanceof Error ? err.message : 'Unable to auto-generate sections.');
                    } finally {
                      setIsAutoGeneratingSections(false);
                    }
                  }}
                  leftIcon={<Layers className="w-3.5 h-3.5" />}
                >
                  Auto-Map Missing Sections
                </Button>
              </div>
            }
            footer={
              <div className="flex justify-between">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handlePrev}
                  leftIcon={<ArrowLeft className="w-4 h-4" />}
                >
                  Previous
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => onNavigate('generate')}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  Generate Timetable
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              {/* Quick Section Creator */}
              <form
                onSubmit={handleAddSectionInline}
                className="p-4 rounded-[18px] bg-[#fcf7f1] border border-[#062b42]/12 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#062b42]/75 mb-1">Course</label>
                    <Select
                      size="sm"
                      value={sectionForm.courseId || store.courses[0]?.id || ''}
                      onChange={e => {
                        const cid = e.target.value;
                        const pickedCourse = store.courses.find(c => c.id === cid);
                        const prefersExt = pickedCourse?.courseType === 'extended_lecture';
                        const prefersLab =
                          !prefersExt &&
                          (pickedCourse?.requiredRoomType === 'lab' ||
                            ((pickedCourse?.labCredits ?? 0) > 0 && (pickedCourse?.lectureCredits ?? 0) === 0));
                        setSectionForm({
                          ...sectionForm,
                          courseId: cid,
                          sessionType: prefersExt ? 'Extended Lecture' : prefersLab ? 'Lab' : 'Lecture'
                        });
                      }}
                    >
                      {store.courses.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.code} — {c.title}{c.isElective ? ' (Elective)' : ''}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#062b42]/75 mb-1">Session Type</label>
                    <Select
                      size="sm"
                      value={sectionForm.sessionType}
                      onChange={e =>
                        setSectionForm({
                          ...sectionForm,
                          sessionType: e.target.value as SessionKind
                        })
                      }
                    >
                      <option value="Lecture">Lecture (1h slot · Faculty)</option>
                      <option value="Extended Lecture">Extended Lecture (3h · Classroom)</option>
                      <option value="Lab">Lab (3h continuous · Lab Eng.)</option>
                    </Select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#062b42]/75 mb-1">
                      {sectionForm.sessionType === 'Lab' ? 'Lab Engineer / Staff' : 'Faculty Instructor'}
                    </label>
                    <Select
                      size="sm"
                      value={sectionForm.instructorId || store.instructors[0]?.id || ''}
                      onChange={e => setSectionForm({ ...sectionForm, instructorId: e.target.value })}
                    >
                      {store.instructors.map(i => {
                        const activeCourseId = sectionForm.courseId || store.courses[0]?.id;
                        const isQualified = activeCourseId ? i.qualifiedCourseIds?.includes(activeCourseId) : false;
                        const roleTag = i.staffRole === 'lab_engineer' ? 'Lab Eng.' : 'Faculty';
                        return (
                          <option key={i.id} value={i.id}>
                            {i.name} ({roleTag}{isQualified ? ' · Qualified' : ''})
                          </option>
                        );
                      })}
                    </Select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#062b42]/75 mb-1">Primary Cohort</label>
                    <Select
                      size="sm"
                      value={sectionForm.studentGroupId || store.studentGroups[0]?.id || ''}
                      onChange={e => setSectionForm({ ...sectionForm, studentGroupId: e.target.value })}
                    >
                      {store.studentGroups.map(g => (
                        <option key={g.id} value={g.id}>
                          {g.code} ({g.size} students)
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      fullWidth
                      loading={isAddingSection}
                      loadingText="Adding..."
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                    >
                      Add Section
                    </Button>
                  </div>
                </div>

                {store.studentGroups.length > 1 && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-[#062b42]/75 pt-1">
                    <span className="font-semibold text-[#062b42]/70">
                      Combine additional cohorts (optional, for shared electives):
                    </span>
                    {store.studentGroups
                      .filter(g => g.id !== (sectionForm.studentGroupId || store.studentGroups[0]?.id))
                      .map(g => {
                        const checked = sectionForm.sharedGroupIds.includes(g.id);
                        return (
                          <Checkbox
                            key={g.id}
                            checked={checked}
                            onChange={nextChecked => {
                              setSectionForm(prev => ({
                                ...prev,
                                sharedGroupIds: nextChecked
                                  ? [...prev.sharedGroupIds, g.id]
                                  : prev.sharedGroupIds.filter(id => id !== g.id)
                              }));
                            }}
                            label={<span className="font-mono-tabular text-[11px]">{g.code}</span>}
                          />
                        );
                      })}
                  </div>
                )}
              </form>

              {/* Search & Filter */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <SearchInput
                  size="sm"
                  placeholder="Search by course, instructor, or section code..."
                  value={sectionSearch}
                  onValueChange={val => {
                    setSectionSearch(val);
                    setSectionPage(1);
                  }}
                  className="flex-1 max-w-xs"
                />

                <div className="inline-flex flex-wrap items-center gap-1.5">
                  {(['ALL', 'Lecture', 'Extended Lecture', 'Lab'] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setSectionTypeFilter(t);
                        setSectionPage(1);
                      }}
                      className={`h-8 px-3.5 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                        sectionTypeFilter === t
                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42] shadow-[0_4px_12px_-6px_rgba(6,43,66,0.45)]'
                          : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/15 hover:border-[#062b42]/35 hover:text-[#062b42]'
                      }`}
                    >
                      {t === 'ALL' ? 'All Sessions' : `${t}s`}
                    </button>
                  ))}
                </div>
              </div>

              {renderSelectionBar(
                'sections',
                'Course Section Mappings',
                filteredSections.map(s => s.id),
                'This will permanently delete the selected course section mappings not belonging to a published timetable.'
              )}

              {/* Sections Horizontal Table */}
              {(() => {
                const secPageItems = filteredSections.slice((sectionPage - 1) * PAGE_SIZE, sectionPage * PAGE_SIZE);
                const secPageIds = secPageItems.map(s => s.id);
                const allSecOnPageSelected =
                  secPageIds.length > 0 && secPageIds.every(id => selectedIdSet.has(id));
                const someSecOnPageSelected =
                  secPageIds.some(id => selectedIdSet.has(id)) && !allSecOnPageSelected;
                return (
              <div className="border border-[#062b42]/12 rounded-[18px] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                      <tr>
                        <th className="py-3 pl-4 pr-2 w-10">
                          <Checkbox
                            checked={allSecOnPageSelected}
                            indeterminate={someSecOnPageSelected}
                            disabled={secPageIds.length === 0}
                            onChange={() => togglePageSelection(secPageIds)}
                            ariaLabel="Select all course section mappings on this page"
                          />
                        </th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Course Code &amp; Title</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Assigned Staff</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Batch &amp; Section</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Type</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Assigned Timetable Slot</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#062b42]/8">
                      {secPageItems.map(sec => {
                          const course = store.courses.find(c => c.id === sec.courseId);
                          const inst = store.instructors.find(i => i.id === sec.instructorId);
                          const grp = store.studentGroups.find(g => g.id === sec.studentGroupId);
                          const extraCohortCodes = (sec.sharedGroupIds || [])
                            .map(gid => store.studentGroups.find(g => g.id === gid)?.code)
                            .filter(Boolean);
                          const room = store.rooms.find(r => r.id === sec.assignedSlot?.roomId);
                          const isExt = isExtendedLectureSession({
                            sessionType: sec.sessionType,
                            componentType: sec.componentType,
                            courseType: course?.courseType
                          });
                          const isLab = !isExt && isLabSession({
                            sessionType: sec.sessionType,
                            componentType: sec.componentType,
                            spanSlots: sec.spanSlots,
                            sectionNumber: sec.sectionNumber
                          });
                          const extDurMin = sec.assignedSlot?.durationMinutes || sec.durationMinutes || 180;
                          const isSelected = selectedIdSet.has(sec.id);
                          return (
                            <tr
                              key={sec.id}
                              className={`transition-colors ${
                                isSelected ? 'bg-[#fff5f0]/75' : 'hover:bg-[#fcf7f1]'
                              }`}
                            >
                              <td className="py-2.5 pl-4 pr-2">
                                <Checkbox
                                  checked={isSelected}
                                  onChange={() => toggleRowSelection(sec.id)}
                                  ariaLabel={`Select mapping ${course?.code || sec.id}`}
                                />
                              </td>
                              <td className="py-2.5 px-4 font-semibold text-[#062b42]">
                                <span className="font-mono-tabular font-bold mr-2">
                                  {course?.code}
                                </span>
                                <span>{course?.title}</span>
                                {course?.isElective ? (
                                  <Badge tone="orange" className="ml-2">Elective</Badge>
                                ) : null}
                              </td>
                              <td className="py-2.5 px-4 text-[#062b42]">
                                <div>{inst?.name}</div>
                                <div className="text-[11px] text-[#062b42]/60">
                                  {inst?.staffRole === 'lab_engineer' ? 'Lab Engineer' : 'Faculty'}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 font-mono-tabular text-[#062b42]">
                                {grp?.code}
                                {extraCohortCodes.length > 0 ? (
                                  <span className="text-[#062b42]/65"> + {extraCohortCodes.join(', ')}</span>
                                ) : null}
                              </td>
                              <td className="py-2.5 px-4">
                                <Badge tone={isExt ? 'navy' : isLab ? 'violet' : 'cyan'}>
                                  {isExt
                                    ? `Extended Lecture (${extDurMin}m)`
                                    : isLab
                                      ? 'Lab (3h continuous)'
                                      : 'Lecture (1h)'}
                                </Badge>
                              </td>
                              <td className="py-2.5 px-4 font-mono-tabular text-xs">
                                {sec.assignedSlot ? (
                                  <Badge tone="success" dot>
                                    {sec.assignedSlot.day} · {sec.assignedSlot.timeSlot} ({room?.code || 'Room'})
                                  </Badge>
                                ) : (
                                  <Badge tone="neutral">Pending solver</Badge>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      {filteredSections.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-6">
                            <EmptyState
                              icon={<Calendar className="w-5 h-5" />}
                              title="No course sections match your filter"
                              description="Use the quick section creator above or auto-map curriculum courses."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(sectionPage, filteredSections.length, setSectionPage)}
              </div>
                );
              })()}
            </div>
          </Card>
        )}

        </>
        )}
      </div>

      {/* Contextual Slide-Out Drawer for Creating/Editing Records */}
      {sideDrawerOpen && (
        <div
          className="fixed inset-0 z-[80] flex justify-end bg-[#062b42]/45 backdrop-blur-[3px]"
          onClick={() => !isMutating && setSideDrawerOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white h-full shadow-[-24px_0_64px_-20px_rgba(6,43,66,0.35)] flex flex-col justify-between overflow-hidden border-l border-[#062b42]/14"
          >
            <div className="px-6 pt-5 pb-4 border-b border-[#062b42]/10 bg-[#fcf7f1] flex items-center justify-between gap-4 shrink-0">
              <div>
                <h3 className="font-serif-editorial text-[24px] font-normal text-[#062b42] tracking-[-0.02em]">
                  {editingItem ? 'Edit Record' : 'Add Record'}
                </h3>
                <p className="text-[11.5px] text-[#062b42]/65">
                  Changes synchronize immediately with Supabase institutional storage.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSideDrawerOpen(false)}
                aria-label="Close record drawer"
                className="p-2 rounded-full text-[#062b42]/60 hover:text-[#062b42] hover:bg-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              {validationError && (
                <Alert variant="error" className="mb-4">
                  {validationError}
                </Alert>
              )}

              {activeStep === 0 && (
                <form id="drawerForm" onSubmit={handleSaveDept} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Department Code</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. CS"
                      value={deptForm.code}
                      onChange={e => setDeptForm({ ...deptForm, code: e.target.value })}
                      className="input-field font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Department Name</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Computer Science"
                      value={deptForm.name}
                      onChange={e => setDeptForm({ ...deptForm, name: e.target.value })}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Academic School</label>
                    <input
                      type="text"
                      value={deptForm.school}
                      onChange={e => setDeptForm({ ...deptForm, school: e.target.value })}
                      className="input-field"
                    />
                  </div>

                  {/* Internal Sub-Departments inside this Department (Teachers Only) */}
                  <div className="pt-3 border-t border-[#062b42]/10 space-y-2.5">
                    <label className="block text-xs font-semibold text-[#062b42]">
                      Teacher Sub-Departments / Wings (Staff Only)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="e.g. AI & Data Systems"
                        value={newSubDeptInput}
                        onChange={e => setNewSubDeptInput(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const val = newSubDeptInput.trim();
                            if (val && !deptForm.subDepartments.includes(val)) {
                              setDeptForm(prev => ({
                                ...prev,
                                subDepartments: [...prev.subDepartments, val]
                              }));
                              setNewSubDeptInput('');
                            }
                          }
                        }}
                        className="input-field text-xs flex-1"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          const val = newSubDeptInput.trim();
                          if (val && !deptForm.subDepartments.includes(val)) {
                            setDeptForm(prev => ({
                              ...prev,
                              subDepartments: [...prev.subDepartments, val]
                            }));
                            setNewSubDeptInput('');
                          }
                        }}
                      >
                        Add
                      </Button>
                    </div>
                    {deptForm.subDepartments.length > 0 && (
                      <div className="border border-[#062b42]/12 rounded-2xl divide-y divide-[#062b42]/8 bg-[#fcf7f1]">
                        {deptForm.subDepartments.map(sub => (
                          <div key={sub} className="flex items-center justify-between px-3.5 py-2 text-xs">
                            <span className="font-medium text-[#062b42]">{sub}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setDeptForm(prev => ({
                                  ...prev,
                                  subDepartments: prev.subDepartments.filter(s => s !== sub)
                                }))
                              }
                              className="text-[#062b42]/55 hover:text-[#dc2626] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </form>
              )}

              {activeStep === 1 && (
                <form id="drawerForm" onSubmit={handleSaveRoom} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Room Code</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. ENG-204"
                      value={roomForm.code}
                      onChange={e => setRoomForm({ ...roomForm, code: e.target.value })}
                      className="input-field font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Building / Wing Name</label>
                    <input
                      type="text"
                      required
                      value={roomForm.buildingName}
                      onChange={e => setRoomForm({ ...roomForm, buildingName: e.target.value })}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Seating Capacity</label>
                    <input
                      type="number"
                      required
                      min="1"
                      value={roomForm.capacity}
                      onChange={e => setRoomForm({ ...roomForm, capacity: Number(e.target.value) })}
                      className="input-field font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Space Type</label>
                    <Select
                      size="md"
                      value={roomForm.type}
                      onChange={e => setRoomForm({ ...roomForm, type: e.target.value as RoomType })}
                    >
                      <option value="lecture">Lecture Hall</option>
                      <option value="lab">Laboratory</option>
                      <option value="seminar">Seminar Room</option>
                      <option value="studio">Design Studio</option>
                    </Select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Equipment</label>
                    <input
                      type="text"
                      value={roomForm.equipment}
                      onChange={e => setRoomForm({ ...roomForm, equipment: e.target.value })}
                      className="input-field"
                    />
                  </div>
                  {roomForm.type === 'lab' && (
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Assigned Lab Engineer (Optional)
                      </label>
                      <Select
                        size="md"
                        value={roomForm.assignedLabEngineerId}
                        onChange={e => setRoomForm({ ...roomForm, assignedLabEngineerId: e.target.value })}
                      >
                        <option value="">Any Department Lab Engineer</option>
                        {store.instructors
                          .filter(i => i.staffRole === 'lab_engineer' || i.title.toLowerCase().includes('engineer'))
                          .map(eng => (
                            <option key={eng.id} value={eng.id}>
                              {eng.name} ({eng.title})
                            </option>
                          ))}
                      </Select>
                    </div>
                  )}
                </form>
              )}

              {activeStep === 2 && (
                <form id="drawerForm" onSubmit={handleSaveCourse} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Course Code</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. CS-301"
                      value={courseForm.code}
                      onChange={e => setCourseForm({ ...courseForm, code: e.target.value })}
                      className="input-field font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Course Title</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Algorithms & Data Structures"
                      value={courseForm.title}
                      onChange={e => setCourseForm({ ...courseForm, title: e.target.value })}
                      className="input-field"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Department</label>
                      <Select
                        size="md"
                        value={courseForm.departmentId}
                        disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                        onChange={e =>
                          setCourseForm({ ...courseForm, departmentId: e.target.value, programId: '' })
                        }
                      >
                        {store.departments
                          .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                          .map(d => (
                            <option key={d.id} value={d.id}>
                              {d.code} — {d.name}
                            </option>
                          ))}
                      </Select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Course Type</label>
                      <Select
                        size="md"
                        value={courseForm.courseType}
                        onChange={e => {
                          const nextType = e.target.value as CourseType;
                          setCourseForm(prev => ({
                            ...prev,
                            courseType: nextType,
                            lectureCredits:
                              nextType === 'lab'
                                ? 0
                                : nextType === 'extended_lecture'
                                  ? Math.max(1, prev.lectureCredits || 1)
                                  : Math.max(1, prev.lectureCredits || 3),
                            labCredits:
                              nextType === 'lecture' || nextType === 'extended_lecture'
                                ? 0
                                : Math.max(1, prev.labCredits || 1),
                            requiredRoomType:
                              nextType === 'lab'
                                ? 'lab'
                                : prev.requiredRoomType === 'lab'
                                  ? 'lecture'
                                  : prev.requiredRoomType
                          }));
                        }}
                      >
                        <option value="lecture">Lecture Only (1 CR = 1h/wk)</option>
                        <option value="extended_lecture">Extended Lecture (1 CR = 3h/wk · Classroom)</option>
                        <option value="lab">Laboratory Only (1 CR = 3h/wk)</option>
                        <option value="lecture_lab">Lecture + Laboratory</option>
                      </Select>
                    </div>
                  </div>

                  {/* Academic Program / Field */}
                  {store.programs.some(p => !courseForm.departmentId || p.departmentId === courseForm.departmentId) && (
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Academic Program / Field
                      </label>
                      <Select
                        size="md"
                        value={courseForm.programId}
                        onChange={e => setCourseForm({ ...courseForm, programId: e.target.value })}
                      >
                        <option value="">Select Program / Field...</option>
                        {store.programs
                          .filter(p => !courseForm.departmentId || p.departmentId === courseForm.departmentId)
                          .map(p => (
                            <option key={p.id} value={p.id}>
                              {p.code} — {p.name}
                            </option>
                          ))}
                      </Select>
                    </div>
                  )}

                  {/* Lecture / Extended Lecture Credits & Lab Credits */}
                  <div className="p-3.5 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12 space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#062b42] mb-1">
                          {courseForm.courseType === 'extended_lecture'
                            ? 'Extended Lecture Credits (1 cr = 3h)'
                            : 'Lecture Credits (1 cr = 1h)'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="6"
                          disabled={courseForm.courseType === 'lab'}
                          value={courseForm.courseType === 'lab' ? 0 : courseForm.lectureCredits}
                          onChange={e => {
                            const nextLec = Math.max(0, Number(e.target.value));
                            setCourseForm(prev => ({
                              ...prev,
                              lectureCredits: nextLec,
                              courseType:
                                prev.courseType === 'extended_lecture'
                                  ? 'extended_lecture'
                                  : nextLec > 0 && prev.labCredits > 0
                                    ? 'lecture_lab'
                                    : prev.labCredits > 0
                                      ? 'lab'
                                      : 'lecture'
                            }));
                          }}
                          className="input-field font-mono-tabular bg-white disabled:opacity-50"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#062b42] mb-1">
                          Lab Credits (1 cr = 3h Lab)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="3"
                          disabled={
                            courseForm.courseType === 'lecture' ||
                            courseForm.courseType === 'extended_lecture'
                          }
                          value={
                            courseForm.courseType === 'lecture' ||
                            courseForm.courseType === 'extended_lecture'
                              ? 0
                              : courseForm.labCredits
                          }
                          onChange={e => {
                            const nextLab = Math.max(0, Number(e.target.value));
                            setCourseForm(prev => ({
                              ...prev,
                              labCredits: nextLab,
                              courseType: prev.lectureCredits > 0 && nextLab > 0 ? 'lecture_lab' : nextLab > 0 ? 'lab' : 'lecture'
                            }));
                          }}
                          className="input-field font-mono-tabular bg-white disabled:opacity-50"
                        />
                      </div>
                    </div>
                    <div className="text-[11px] font-mono-tabular text-[#062b42]/70 flex items-center justify-between pt-1 border-t border-[#062b42]/10">
                      <span>
                        Total Credits:{' '}
                        <strong className="text-[#062b42]">
                          {(courseForm.courseType === 'lab' ? 0 : courseForm.lectureCredits) +
                            (courseForm.courseType === 'lecture' ||
                            courseForm.courseType === 'extended_lecture'
                              ? 0
                              : courseForm.labCredits)}{' '}
                          Cr
                        </strong>
                      </span>
                      <span>
                        Weekly Hours:{' '}
                        <strong className="text-[#062b42]">
                          {courseForm.courseType === 'extended_lecture'
                            ? courseForm.lectureCredits * 3
                            : (courseForm.courseType === 'lab' ? 0 : courseForm.lectureCredits) * 1 +
                              (courseForm.courseType === 'lecture' ? 0 : courseForm.labCredits) * 3}
                          h/wk
                        </strong>
                      </span>
                    </div>
                    {courseForm.courseType === 'extended_lecture' && (
                      <div className="text-[11px] text-[#062b42]/75 pt-1 border-t border-[#062b42]/10">
                        University policy: <strong>{computedTiming.extendedLecturePatternLabel}</strong> per credit in a lecture hall (Faculty only, Lab Engineer not required).
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[#062b42]/12 bg-[#f9f0e5]/60 px-3 py-2.5 text-[11px] text-[#062b42]/75">
                    Instructors and lab engineers are assigned per batch &amp; section in{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setSideDrawerOpen(false);
                        onNavigate('assignments');
                      }}
                      className="font-semibold text-[#062b42] underline underline-offset-2 hover:text-[#fd5c2b] cursor-pointer"
                    >
                      Course Assignments
                    </button>
                    .
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Section Override (Optional)
                      </label>
                      <Select
                        size="md"
                        value={courseForm.assignedBatchId}
                        onChange={e => setCourseForm({ ...courseForm, assignedBatchId: e.target.value })}
                      >
                        <option value="">Auto-resolve from Program &amp; Semester</option>
                        {store.studentGroups
                          .filter(g => !courseForm.programId || !g.programId || g.programId === courseForm.programId)
                          .map(g => (
                            <option key={g.id} value={g.id}>
                              {g.code}{g.semester ? ` · Sem ${g.semester}` : ''}
                            </option>
                          ))}
                      </Select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Semester</label>
                      <input
                        type="number"
                        min="1"
                        max="12"
                        value={courseForm.semester}
                        onChange={e =>
                          setCourseForm({ ...courseForm, semester: Math.max(1, Number(e.target.value) || 1) })
                        }
                        className="input-field font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Primary Space
                      </label>
                      <Select
                        size="md"
                        value={courseForm.requiredRoomType}
                        onChange={e => setCourseForm({ ...courseForm, requiredRoomType: e.target.value as RoomType })}
                      >
                        <option value="lecture">Lecture Hall</option>
                        {courseForm.courseType !== 'extended_lecture' && (
                          <option value="lab">Laboratory Only</option>
                        )}
                        <option value="seminar">Seminar Room</option>
                        <option value="studio">Design Studio</option>
                      </Select>
                    </div>
                  </div>

                  {/* Live Batch & Section Auto-Link Preview */}
                  {(() => {
                    if (courseForm.isElective) {
                      return (
                        <div className="rounded-xl border border-[#5300ff]/20 bg-[#dddcff]/25 px-3 py-2 text-[11px] text-[#062b42]/80">
                          Elective subjects are organized in{' '}
                          <span className="font-semibold text-[#062b42]">Course Assignments → Elective Groups</span>{' '}
                          without auto-creating fixed section offerings.
                        </div>
                      );
                    }
                    const deptProgs = store.programs.filter(
                      p => !courseForm.departmentId || p.departmentId === courseForm.departmentId
                    );
                    const effProgId =
                      courseForm.programId || (deptProgs.length === 1 ? deptProgs[0].id : '');
                    const pinnedGroup = courseForm.assignedBatchId
                      ? store.studentGroups.find(g => g.id === courseForm.assignedBatchId)
                      : undefined;
                    if (pinnedGroup) {
                      return (
                        <div className="rounded-xl border border-[#16a34a]/25 bg-[#16a34a]/5 px-3 py-2 text-[11px] text-[#062b42]">
                          Pinned to section <strong className="font-mono-tabular">{pinnedGroup.code}</strong> for staff assignment.
                        </div>
                      );
                    }
                    if (!effProgId && deptProgs.length > 1) {
                      return (
                        <div className="rounded-xl border border-[#d97706]/30 bg-[#d97706]/5 px-3 py-2 text-[11px] text-[#92400e]">
                          Select an Academic Program / Field above to automatically link this course to its batch and sections.
                        </div>
                      );
                    }
                    const semNum = Number(courseForm.semester) || 0;
                    const allBatches = store.academicBatches || [];
                    const matchedBatches = allBatches.filter(
                      b =>
                        (!effProgId || b.programId === effProgId) &&
                        (semNum <= 0 || Number(b.semester) === semNum) &&
                        (!activeTerm?.id || !b.termId || b.termId === activeTerm.id)
                    );
                    const matchedAbIds = new Set(matchedBatches.map(b => b.id));
                    const matchedAbCodes = new Set(matchedBatches.map(b => b.batchCode.toUpperCase()));
                    const matchedSections = store.studentGroups.filter(g => {
                      if (g.academicBatchId && matchedAbIds.size > 0) {
                        return matchedAbIds.has(g.academicBatchId);
                      }
                      const gProg = g.programId || '';
                      if (effProgId && gProg && gProg !== effProgId) return false;
                      const gSem = Number(g.semester || 0);
                      if (semNum > 0 && gSem > 0 && gSem !== semNum) return false;
                      if (matchedAbCodes.size > 0) {
                        const gBatchCode = (g.batchCode || g.code.split('-')[0] || '').toUpperCase();
                        return matchedAbCodes.has(gBatchCode);
                      }
                      return Boolean(effProgId) && semNum > 0 && gSem === semNum;
                    });
                    if (matchedSections.length > 0) {
                      const batchLabel =
                        matchedBatches.map(b => b.batchCode).filter(Boolean).join(', ') || 'Matched Batch';
                      const secNames = matchedSections
                        .map(s => s.section || s.code)
                        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                        .join(', ');
                      return (
                        <div className="rounded-xl border border-[#16a34a]/25 bg-[#16a34a]/5 px-3 py-2 text-[11px] text-[#062b42]">
                          Auto-links to Batch <strong className="font-mono-tabular">{batchLabel}</strong> ·{' '}
                          <strong className="font-mono-tabular">{matchedSections.length}</strong> section
                          {matchedSections.length !== 1 ? 's' : ''} ({secNames}) in Course Assignments.
                        </div>
                      );
                    }
                    if (matchedBatches.length > 0) {
                      return (
                        <div className="rounded-xl border border-[#d97706]/30 bg-[#d97706]/5 px-3 py-2 text-[11px] text-[#92400e]">
                          Batch <strong className="font-mono-tabular">{matchedBatches[0].batchCode}</strong> exists for Semester {semNum}, but no sections have been created yet.
                        </div>
                      );
                    }
                    return (
                      <div className="rounded-xl border border-[#062b42]/15 bg-[#fcf7f1] px-3 py-2 text-[11px] text-[#4a6274]">
                        No batch/sections configured yet for Semester {semNum}. Create the batch &amp; sections in Academic Structure to link automatically.
                      </div>
                    );
                  })()}

                  {courseForm.courseType !== 'lecture' &&
                    courseForm.courseType !== 'extended_lecture' && (
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Lab Scheduling Policy
                      </label>
                      <Select
                        size="md"
                        value={courseForm.labSessionMode}
                        onChange={e =>
                          setCourseForm({ ...courseForm, labSessionMode: e.target.value as LabSessionMode })
                        }
                      >
                        <option value="continuous">Continuous 3h Block (Default Academic Standard)</option>
                        <option value="split_allowed">Allow Split (e.g. 1.5h + 1.5h if campus split enabled)</option>
                      </Select>
                    </div>
                  )}

                  {/* Core vs Elective */}
                  <div className="pt-2 border-t border-[#062b42]/10 space-y-2.5">
                    <Checkbox
                      checked={courseForm.isElective}
                      onChange={checked => setCourseForm({ ...courseForm, isElective: checked })}
                      label="Elective Subject (only scheduled for enrolled student cohorts)"
                    />
                    {courseForm.isElective && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[#062b42]/70 mb-1">
                          Elective Track / Pool Name (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Senior Technical Electives"
                          value={courseForm.electivePoolName}
                          onChange={e => setCourseForm({ ...courseForm, electivePoolName: e.target.value })}
                          className="input-field text-xs"
                        />
                      </div>
                    )}
                  </div>
                </form>
              )}

              {activeStep === 3 && (
                <form id="drawerForm" onSubmit={handleSaveInstructor} className="space-y-4 pt-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Staff Full Name</label>
                    <input
                      type="text"
                      required
                      value={instructorForm.name}
                      onChange={e => setInstructorForm({ ...instructorForm, name: e.target.value })}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Email Address (Optional)</label>
                    <input
                      type="email"
                      placeholder="Optional — e.g. name@university.edu"
                      value={instructorForm.email}
                      onChange={e => setInstructorForm({ ...instructorForm, email: e.target.value })}
                      className="input-field"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Staff Role</label>
                      <Select
                        size="sm"
                        value={instructorForm.staffRole}
                        onChange={e => {
                          const role = e.target.value as StaffRole;
                          setInstructorForm(prev => ({
                            ...prev,
                            staffRole: role,
                            title:
                              role === 'lab_engineer' && prev.title === 'Associate Professor'
                                ? 'Lab Engineer'
                                : role === 'faculty' && prev.title === 'Lab Engineer'
                                  ? 'Lecturer'
                                  : prev.title
                          }));
                        }}
                      >
                        <option value="faculty">Faculty (Lectures)</option>
                        <option value="lab_engineer">Lab Engineer (3h Labs)</option>
                      </Select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Academic Title</label>
                      <input
                        type="text"
                        value={instructorForm.title}
                        onChange={e => setInstructorForm({ ...instructorForm, title: e.target.value })}
                        className="input-field"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Department</label>
                      <Select
                        size="sm"
                        value={instructorForm.departmentId}
                        disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                        onChange={e =>
                          setInstructorForm({ ...instructorForm, departmentId: e.target.value, subDepartment: '' })
                        }
                      >
                        {store.departments
                          .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                          .map(d => (
                            <option key={d.id} value={d.id}>
                              {d.code} — {d.name}
                            </option>
                          ))}
                      </Select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Teacher Sub-Dept (Staff Only)
                      </label>
                      {(() => {
                        const deptSubs =
                          store.departments.find(d => d.id === instructorForm.departmentId)?.subDepartments || [];
                        return deptSubs.length > 0 ? (
                          <Select
                            size="sm"
                            value={instructorForm.subDepartment}
                            onChange={e => setInstructorForm({ ...instructorForm, subDepartment: e.target.value })}
                          >
                            <option value="">General Department</option>
                            {deptSubs.map(sub => (
                              <option key={sub} value={sub}>
                                {sub}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <input
                            type="text"
                            placeholder="e.g. Software Systems"
                            value={instructorForm.subDepartment}
                            onChange={e => setInstructorForm({ ...instructorForm, subDepartment: e.target.value })}
                            className="input-field"
                          />
                        );
                      })()}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Max Weekly Hours</label>
                      <input
                        type="number"
                        min="1"
                        max="50"
                        value={instructorForm.maxWeeklyHours}
                        onChange={e => setInstructorForm({ ...instructorForm, maxWeeklyHours: Number(e.target.value) })}
                        className="input-field font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Staff / Employee Code</label>
                      <input
                        type="text"
                        placeholder="e.g. FAC-104"
                        value={instructorForm.staffCode}
                        onChange={e => setInstructorForm({ ...instructorForm, staffCode: e.target.value })}
                        className="input-field font-mono-tabular"
                      />
                    </div>
                  </div>
                  <div className="pt-1">
                    <Checkbox
                      checked={instructorForm.isActive}
                      onChange={checked => setInstructorForm({ ...instructorForm, isActive: checked })}
                      label="Active staff member (eligible for course & lab assignments)"
                    />
                  </div>

                  {/* Qualified / Eligible Subjects Picker */}
                  <div className="pt-2 border-t border-[#062b42]/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-[#062b42]">
                        Qualified Subjects ({instructorForm.qualifiedCourseIds.length})
                      </label>
                      {instructorForm.qualifiedCourseIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setInstructorForm(prev => ({ ...prev, qualifiedCourseIds: [] }))}
                          className="text-[11px] font-medium text-[#062b42]/60 hover:text-[#ff4a22] cursor-pointer transition-colors"
                        >
                          Clear all
                        </button>
                      )}
                    </div>
                    <div className="max-h-48 overflow-y-auto border border-[#062b42]/14 rounded-2xl divide-y divide-[#062b42]/10 bg-[#fcf7f1]/55">
                      {store.courses
                        .filter(
                          c =>
                            !instructorForm.departmentId ||
                            c.departmentId === instructorForm.departmentId ||
                            instructorForm.qualifiedCourseIds.includes(c.id)
                        )
                        .map(c => {
                          const checked = instructorForm.qualifiedCourseIds.includes(c.id);
                          return (
                            <div
                              key={c.id}
                              className="px-3 py-2 hover:bg-white transition-colors"
                            >
                              <Checkbox
                                checked={checked}
                                onChange={nextChecked => {
                                  setInstructorForm(prev => ({
                                    ...prev,
                                    qualifiedCourseIds: nextChecked
                                      ? [...prev.qualifiedCourseIds, c.id]
                                      : prev.qualifiedCourseIds.filter(id => id !== c.id)
                                  }));
                                }}
                                label={
                                  <span className="flex items-center gap-2 min-w-0 text-xs">
                                    <span className="font-mono-tabular font-semibold text-[#062b42] shrink-0">
                                      {c.code}
                                    </span>
                                    <span className="text-[#062b42]/70 truncate">{c.title}</span>
                                  </span>
                                }
                              />
                            </div>
                          );
                        })}
                      {store.courses.length === 0 && (
                        <div className="p-3 text-[11px] text-[#062b42]/60 text-center">
                          Add courses in Step 2 first to assign qualifications.
                        </div>
                      )}
                    </div>
                  </div>
                </form>
              )}

              {activeStep === 7 && (
                <form id="drawerForm" onSubmit={handleSaveProgram} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Parent Department *
                    </label>
                    <Select
                      size="sm"
                      value={progForm.departmentId}
                      disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                      onChange={e => setProgForm({ ...progForm, departmentId: e.target.value })}
                    >
                      {store.departments
                        .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                        .map(d => (
                          <option key={d.id} value={d.id}>
                            {d.code} — {d.name}
                          </option>
                        ))}
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Field / Program Code *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. BSCS"
                        value={progForm.code}
                        onChange={e => setProgForm({ ...progForm, code: e.target.value.toUpperCase() })}
                        className="input-field font-mono-tabular uppercase"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Degree Level
                      </label>
                      <Select
                        size="sm"
                        value={progForm.degreeLevel}
                        onChange={e =>
                          setProgForm({ ...progForm, degreeLevel: e.target.value as DegreeLevel })
                        }
                      >
                        <option value="Undergraduate">Undergraduate</option>
                        <option value="Graduate">Graduate</option>
                        <option value="Postgraduate">Postgraduate</option>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Field / Program Name *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. BS Computer Science"
                      value={progForm.name}
                      onChange={e => setProgForm({ ...progForm, name: e.target.value })}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Total Semesters
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={progForm.totalSemesters}
                      onChange={e =>
                        setProgForm({ ...progForm, totalSemesters: Number(e.target.value) || 8 })
                      }
                      className="input-field font-mono-tabular"
                    />
                  </div>
                </form>
              )}

              {activeStep === 8 && (
                <form id="drawerForm" onSubmit={handleSaveAcademicBatch} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Department *
                    </label>
                    <Select
                      size="sm"
                      value={batchForm.departmentId}
                      disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                      onChange={e => {
                        const nextDeptId = e.target.value;
                        const firstProg = store.programs.find(p => p.departmentId === nextDeptId);
                        setBatchForm(prev => ({
                          ...prev,
                          departmentId: nextDeptId,
                          programId: firstProg?.id || ''
                        }));
                      }}
                    >
                      {store.departments
                        .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                        .map(d => (
                          <option key={d.id} value={d.id}>
                            {d.code} — {d.name}
                          </option>
                        ))}
                    </Select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Field / Program *
                    </label>
                    <Select
                      size="sm"
                      value={batchForm.programId}
                      onChange={e => setBatchForm({ ...batchForm, programId: e.target.value })}
                    >
                      <option value="">Select Field / Program...</option>
                      {store.programs
                        .filter(p => !batchForm.departmentId || p.departmentId === batchForm.departmentId)
                        .map(p => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name}
                          </option>
                        ))}
                    </Select>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Batch Code *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. 2K25"
                        value={batchForm.batchCode}
                        onChange={e =>
                          setBatchForm({ ...batchForm, batchCode: e.target.value.toUpperCase() })
                        }
                        className="input-field font-mono-tabular uppercase"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Year Level
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="6"
                        value={batchForm.year}
                        onChange={e =>
                          setBatchForm({ ...batchForm, year: Number(e.target.value) || 1 })
                        }
                        className="input-field font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Semester
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="12"
                        value={batchForm.semester}
                        onChange={e =>
                          setBatchForm({ ...batchForm, semester: Number(e.target.value) || 1 })
                        }
                        className="input-field font-mono-tabular"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Display Name (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder={`e.g. Batch ${batchForm.batchCode || '2K25'}`}
                      value={batchForm.name}
                      onChange={e => setBatchForm({ ...batchForm, name: e.target.value })}
                      className="input-field"
                    />
                  </div>
                </form>
              )}

              {activeStep === 4 && (
                <form id="drawerForm" onSubmit={handleSaveGroup} className="space-y-4 pt-2">
                  {/* Cascading Department -> Field / Program -> Batch */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Department *
                      </label>
                      <Select
                        size="sm"
                        value={groupForm.departmentId}
                        disabled={isDeptAdmin && Boolean(authorizedDeptId)}
                        onChange={e => {
                          const nextDeptId = e.target.value;
                          const deptObj = store.departments.find(d => d.id === nextDeptId);
                          const deptProgs = store.programs.filter(p => p.departmentId === nextDeptId);
                          const nextProg = deptProgs[0];
                          const nextBatch = (store.academicBatches || []).find(
                            b => b.programId === nextProg?.id
                          );
                          setGroupForm(prev => ({
                            ...prev,
                            departmentId: nextDeptId,
                            programId: nextProg?.id || '',
                            academicBatchId: nextBatch?.id || '',
                            batchCode: nextBatch?.batchCode || prev.batchCode,
                            departmentCode: nextProg?.code || deptObj?.code || prev.departmentCode
                          }));
                        }}
                      >
                        {store.departments
                          .filter(d => !isDeptAdmin || !authorizedDeptId || d.id === authorizedDeptId)
                          .map(d => (
                            <option key={d.id} value={d.id}>
                              {d.code} — {d.name}
                            </option>
                          ))}
                      </Select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Field / Program *
                      </label>
                      <Select
                        size="sm"
                        value={groupForm.programId}
                        onChange={e => {
                          const nextProgId = e.target.value;
                          const progObj = store.programs.find(p => p.id === nextProgId);
                          const nextBatch = (store.academicBatches || []).find(
                            b => b.programId === nextProgId
                          );
                          setGroupForm(prev => ({
                            ...prev,
                            programId: nextProgId,
                            academicBatchId: nextBatch?.id || '',
                            batchCode: nextBatch?.batchCode || prev.batchCode,
                            departmentCode: progObj?.code || prev.departmentCode
                          }));
                        }}
                      >
                        <option value="">Select Field / Program...</option>
                        {store.programs
                          .filter(p => !groupForm.departmentId || p.departmentId === groupForm.departmentId)
                          .map(p => (
                            <option key={p.id} value={p.id}>
                              {p.code} — {p.name}
                            </option>
                          ))}
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Parent Batch *
                      </label>
                      {(() => {
                        const matchingBatches = (store.academicBatches || []).filter(
                          b =>
                            (!groupForm.programId || b.programId === groupForm.programId) &&
                            (!groupForm.departmentId ||
                              b.departmentId === groupForm.departmentId ||
                              store.programs.find(p => p.id === b.programId)?.departmentId === groupForm.departmentId)
                        );
                        return (
                          <Select
                            size="sm"
                            value={groupForm.academicBatchId}
                            onChange={e => {
                              const nextAbId = e.target.value;
                              const picked = matchingBatches.find(b => b.id === nextAbId);
                              setGroupForm(prev => ({
                                ...prev,
                                academicBatchId: nextAbId,
                                batchCode: picked?.batchCode || prev.batchCode,
                                year: picked?.year || prev.year,
                                semester: picked?.semester || prev.semester
                              }));
                            }}
                          >
                            <option value="">Custom / New Batch Code</option>
                            {matchingBatches.map(b => (
                              <option key={b.id} value={b.id}>
                                {b.batchCode} ({b.name})
                              </option>
                            ))}
                          </Select>
                        );
                      })()}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                        Batch Code (e.g. 2K25)
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="2K25"
                        value={groupForm.batchCode}
                        onChange={e => {
                          const nextBatch = e.target.value.toUpperCase();
                          setGroupForm(prev => ({
                            ...prev,
                            batchCode: nextBatch,
                            academicBatchId:
                              (store.academicBatches || []).find(
                                b =>
                                  b.programId === prev.programId &&
                                  b.batchCode.toUpperCase() === nextBatch
                              )?.id || '',
                            code: editingItem
                              ? `${nextBatch}-${prev.departmentCode}-${prev.section || 'A'}`
                              : prev.code
                          }));
                        }}
                        className="input-field font-mono-tabular uppercase"
                      />
                    </div>
                  </div>

                  {!editingItem ? (
                    <div className="p-3.5 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/14 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-[#062b42]">
                          Sections to Create under Batch (e.g. A, B)
                        </label>
                        <div className="inline-flex items-center gap-1">
                          {['A', 'B', 'C', 'D', 'E', 'F'].map(letter => {
                            const activeList = groupForm.sectionsInput
                              .split(/[,;\s/]+/)
                              .map(s => s.trim().toUpperCase())
                              .filter(Boolean);
                            const isActive = activeList.includes(letter);
                            return (
                              <button
                                key={letter}
                                type="button"
                                onClick={() => {
                                  const next = isActive
                                    ? activeList.filter(x => x !== letter)
                                    : [...activeList, letter].sort();
                                  setGroupForm(prev => ({
                                    ...prev,
                                    sectionsInput: next.join(', ')
                                  }));
                                }}
                                className={`w-6 h-6 rounded-lg text-[11px] font-mono-tabular font-bold border transition-colors cursor-pointer ${
                                  isActive
                                    ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                                    : 'bg-white text-[#062b42]/70 border-[#062b42]/16 hover:border-[#062b42]/40 hover:text-[#062b42]'
                                }`}
                              >
                                {letter}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <input
                        type="text"
                        required
                        placeholder="A, B"
                        value={groupForm.sectionsInput}
                        onChange={e => setGroupForm({ ...groupForm, sectionsInput: e.target.value.toUpperCase() })}
                        className="input-field font-mono-tabular bg-white text-xs uppercase"
                      />
                      <p className="text-[11px] text-[#062b42]/65 font-mono-tabular">
                        Creating:{' '}
                        {(groupForm.sectionsInput || 'A')
                          .split(/[,;\s/]+/)
                          .map(s => s.trim().toUpperCase())
                          .filter(Boolean)
                          .map(sec => `Section ${sec}`)
                          .join(' · ') || '—'}{' '}
                        under Batch {groupForm.batchCode || '2K25'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Section Name *</label>
                        <input
                          type="text"
                          required
                          value={groupForm.section}
                          onChange={e => {
                            const nextSec = e.target.value.toUpperCase();
                            setGroupForm(prev => ({
                              ...prev,
                              section: nextSec,
                              code: `${prev.batchCode}-${prev.departmentCode}-${nextSec || 'A'}`
                            }));
                          }}
                          className="input-field font-mono-tabular uppercase"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Internal Reference Code</label>
                        <input
                          type="text"
                          required
                          value={groupForm.code}
                          onChange={e => setGroupForm({ ...groupForm, code: e.target.value.toUpperCase() })}
                          className="input-field font-mono-tabular uppercase"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Section Label (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Section A"
                      value={groupForm.name}
                      onChange={e => setGroupForm({ ...groupForm, name: e.target.value })}
                      className="input-field"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Semester</label>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        value={groupForm.semester}
                        onChange={e => setGroupForm({ ...groupForm, semester: Number(e.target.value) })}
                        className="input-field font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Year Level</label>
                      <input
                        type="number"
                        min="1"
                        max="6"
                        value={groupForm.year}
                        onChange={e => setGroupForm({ ...groupForm, year: Number(e.target.value) })}
                        className="input-field font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Capacity / Sec</label>
                      <input
                        type="number"
                        min="1"
                        value={groupForm.size}
                        onChange={e => setGroupForm({ ...groupForm, size: Number(e.target.value) })}
                        className="input-field font-mono-tabular"
                      />
                    </div>
                  </div>

                  {/* Student Cohort Elective Enrollment */}
                  <div className="pt-2 border-t border-[#062b42]/10 space-y-2">
                    <label className="block text-xs font-semibold text-[#062b42]">
                      Enrolled Elective Courses ({groupForm.sharedCourseIds.length})
                    </label>
                    <div className="max-h-44 overflow-y-auto border border-[#062b42]/14 rounded-2xl divide-y divide-[#062b42]/10 bg-[#fcf7f1]/55">
                      {(() => {
                        const electiveCourses = store.courses.filter(c => c.isElective);
                        const displayCourses = electiveCourses.length > 0 ? electiveCourses : store.courses;
                        if (displayCourses.length === 0) {
                          return (
                            <div className="p-3 text-[11px] text-[#062b42]/60 text-center">
                              No courses configured yet.
                            </div>
                          );
                        }
                        return displayCourses.map(c => {
                          const checked = groupForm.sharedCourseIds.includes(c.id);
                          return (
                            <div
                              key={c.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-white transition-colors"
                            >
                              <Checkbox
                                checked={checked}
                                onChange={nextChecked => {
                                  setGroupForm(prev => ({
                                    ...prev,
                                    sharedCourseIds: nextChecked
                                      ? [...prev.sharedCourseIds, c.id]
                                      : prev.sharedCourseIds.filter(id => id !== c.id)
                                  }));
                                }}
                                label={
                                  <span className="flex items-center gap-2 min-w-0 text-xs">
                                    <span className="font-mono-tabular font-semibold text-[#062b42] shrink-0">
                                      {c.code}
                                    </span>
                                    <span className="text-[#062b42]/70 truncate">{c.title}</span>
                                  </span>
                                }
                              />
                              <span className="text-[11px] text-[#062b42]/55 shrink-0 font-mono-tabular">
                                {c.isElective ? c.electivePoolName || 'Elective' : 'Course'}
                              </span>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                </form>
              )}
            </div>

            <div className="pt-4 pb-5 px-6 border-t border-[#062b42]/12 flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isMutating}
                onClick={() => setSideDrawerOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="drawerForm"
                variant="primary"
                fillStyle="filled"
                size="sm"
                loading={isMutating}
                loadingText="Saving..."
              >
                Save Changes
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Inspect Batch Sections Modal */}
      <Modal
        open={Boolean(inspectingBatch)}
        onClose={() => setInspectingBatch(null)}
        title={
          inspectingBatch
            ? `Batch ${inspectingBatch.batchCode} · Belonging Sections`
            : 'Batch Sections'
        }
        subtitle={
          inspectingBatch
            ? (() => {
                const prog = store.programs.find(p => p.id === inspectingBatch.programId);
                const dept = store.departments.find(
                  d => d.id === (inspectingBatch.departmentId || prog?.departmentId)
                );
                return [dept?.name, prog?.name].filter(Boolean).join(' · ') || inspectingBatch.name;
              })()
            : undefined
        }
        size="lg"
        footer={
          inspectingBatch && (
            <div className="w-full flex items-center justify-between gap-3">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const target = inspectingBatch;
                  setInspectingBatch(null);
                  setGroupDeptFilter(target.departmentId || 'ALL');
                  setGroupProgFilter(target.programId || 'ALL');
                  setGroupBatchFilter(target.id);
                  selectStep(4);
                }}
              >
                Manage in Sections Tab
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setInspectingBatch(null)}
              >
                Close
              </Button>
            </div>
          )
        }
      >
        {inspectingBatch && (() => {
          const belonging = store.studentGroups.filter(
            g =>
              g.academicBatchId === inspectingBatch.id ||
              (g.programId === inspectingBatch.programId &&
                (g.batchCode || g.code.split('-')[0] || '').toUpperCase() ===
                  inspectingBatch.batchCode.toUpperCase())
          );
          if (belonging.length === 0) {
            return (
              <EmptyState
                icon={<Layers className="w-5 h-5" />}
                title="No sections created in this batch yet"
                description="Open the Sections tab to create Sections A, B, or C under this batch."
              />
            );
          }
          return (
            <div className="border border-[#062b42]/12 rounded-2xl overflow-hidden bg-white">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#f9f0e5]/85 text-[#062b42]/75 border-b border-[#062b42]/12">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Section</th>
                    <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px]">Semester</th>
                    <th className="py-2.5 px-4 font-semibold uppercase tracking-[0.06em] text-[11px] text-right">Enrolled / Capacity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#062b42]/8">
                  {belonging.map(sec => {
                    const h = resolveSectionHierarchy(sec);
                    return (
                      <tr key={sec.id} className="hover:bg-[#fcf7f1]">
                        <td className="py-2.5 px-4 font-mono-tabular font-bold text-[#062b42]">
                          Section {h.sectionName}
                          <span className="font-sans font-normal text-[#062b42]/60 ml-2">
                            {sec.name}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono-tabular text-[#062b42]/75">
                          Sem {sec.semester || sec.year * 2 - 1} (Year {sec.year})
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular">
                          <span className="font-semibold text-[#062b42]">{h.enrolledCount}</span>
                          <span className="text-[#062b42]/60"> / {sec.size} cap</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })()}
      </Modal>

      {/* Faculty Availability Matrix Modal */}
      <Modal
        open={Boolean(selectedInstructorForGrid)}
        onClose={() => {
          if (!isSavingAvailability) setSelectedInstructorForGrid(null);
        }}
        title={
          selectedInstructorForGrid
            ? `Availability & Slots · ${selectedInstructorForGrid.name}`
            : 'Availability Grid'
        }
        subtitle="Toggle available working days or click any time slot cell to mark unavailable blackouts. Changes sync directly with the solver."
        size="lg"
        footer={
          selectedInstructorForGrid && (
            <div className="w-full flex items-center justify-between gap-3">
              <span className="text-xs font-mono-tabular text-[#062b42]/68">
                {selectedInstructorForGrid.unavailableSlots.length} unavailable slots ·{' '}
                {(selectedInstructorForGrid.preferredDays || computedTiming.workingDays).length} active days
              </span>
              <Button
                type="button"
                variant="primary"
                fillStyle="filled"
                size="sm"
                loading={isSavingAvailability}
                loadingText="Saving..."
                onClick={async () => {
                  if (isSavingAvailability) return;
                  const instToSave = selectedInstructorForGrid;
                  if (currentUser?.token && instToSave) {
                    setIsSavingAvailability(true);
                    try {
                      await Promise.all([
                        updateInstructorAvailabilityBackend(
                          currentUser,
                          instToSave.id,
                          instToSave.unavailableSlots || []
                        ),
                        updateInstructorBackend(currentUser, instToSave.id, {
                          preferredDays: instToSave.preferredDays
                        })
                      ]);
                      institutionalStore.updateInstructor(instToSave.id, {
                        unavailableSlots: instToSave.unavailableSlots || [],
                        preferredDays: instToSave.preferredDays
                      });
                      triggerBackgroundWorkspaceSync(currentUser);
                      setSelectedInstructorForGrid(null);
                    } catch (err) {
                      showError(
                        err instanceof Error ? err.message : 'Unable to sync availability changes.'
                      );
                    } finally {
                      setIsSavingAvailability(false);
                    }
                  } else {
                    setSelectedInstructorForGrid(null);
                  }
                }}
              >
                Done
              </Button>
            </div>
          )
        }
      >
        {selectedInstructorForGrid && (
          <div className="space-y-4">
            {/* Available Working Days Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-[#fcf7f1] border border-[#062b42]/12">
              <span className="text-xs font-semibold text-[#062b42]">Available Working Days</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {computedTiming.workingDays.map(day => {
                  const activeDays = selectedInstructorForGrid.preferredDays || computedTiming.workingDays;
                  const isPreferred = activeDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => {
                        const nextDays = isPreferred
                          ? activeDays.filter(d => d !== day)
                          : [...activeDays, day];
                        const safeDays = nextDays.length > 0 ? nextDays : [day];
                        institutionalStore.updateInstructor(selectedInstructorForGrid.id, {
                          preferredDays: safeDays
                        });
                        setSelectedInstructorForGrid({
                          ...selectedInstructorForGrid,
                          preferredDays: safeDays
                        });
                      }}
                      className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                        isPreferred
                          ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                          : 'bg-white text-[#062b42]/65 border-[#062b42]/16 hover:border-[#062b42]/40'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border border-[#062b42]/14 rounded-2xl overflow-hidden bg-white">
              <div className="overflow-x-auto">
                <table className="w-full text-center border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#f9f0e5] border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/68">
                      <th className="py-2.5 px-3 text-left border-r border-[#062b42]/10">Time Slot</th>
                      {computedTiming.workingDays.map(d => (
                        <th key={d} className="py-2.5 px-2 border-r border-[#062b42]/10 last:border-r-0">
                          {d}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#062b42]/10">
                    {computedTiming.slots.map(slotMeta => {
                      const period = slotMeta.period;
                      return (
                        <tr key={period}>
                          <td className="p-2.5 text-left font-mono-tabular text-[#062b42] font-semibold bg-[#fcf7f1] border-r border-[#062b42]/10 whitespace-nowrap">
                            <div>{period}</div>
                            <div className="text-[10px] font-normal text-[#062b42]/55">
                              {slotMeta.session}
                            </div>
                          </td>
                          {computedTiming.workingDays.map(day => {
                            const effective = getEffectiveSlotDisplayForDay(day, period, computedTiming);
                            const isUnavailable = selectedInstructorForGrid.unavailableSlots.some(
                              s => s.day === day && (s.timeSlot === period || s.timeSlot === effective.period)
                            );
                            if (!effective.isOpen) {
                              return (
                                <td
                                  key={day}
                                  className="p-2.5 border-r border-[#062b42]/10 last:border-r-0 bg-[#f9f0e5]/60 text-[#062b42]/50 font-medium"
                                >
                                  {effective.closedReason || 'Break / Closed'}
                                </td>
                              );
                            }
                            return (
                              <td
                                key={day}
                                className="p-0 border-r border-[#062b42]/10 last:border-r-0"
                              >
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const authUser = requireAuthUser();
                                    if (!authUser) return;
                                    const currentSlots = selectedInstructorForGrid.unavailableSlots || [];
                                    const exists = currentSlots.some(
                                      s => s.day === day && s.timeSlot === period
                                    );
                                    const nextSlots = exists
                                      ? currentSlots.filter(s => !(s.day === day && s.timeSlot === period))
                                      : [...currentSlots, { day, timeSlot: period, reason: 'Blocked by Admin' }];
                                    institutionalStore.updateInstructor(selectedInstructorForGrid.id, {
                                      unavailableSlots: nextSlots
                                    });
                                    setSelectedInstructorForGrid({
                                      ...selectedInstructorForGrid,
                                      unavailableSlots: nextSlots
                                    });
                                    try {
                                      await updateInstructorAvailabilityBackend(
                                        authUser,
                                        selectedInstructorForGrid.id,
                                        nextSlots
                                      );
                                    } catch (err) {
                                      showError(
                                        err instanceof Error
                                          ? err.message
                                          : 'Unable to save instructor availability to Supabase.'
                                      );
                                    }
                                  }}
                                  className={`w-full h-full min-h-[44px] px-2 py-2.5 cursor-pointer transition-colors font-semibold flex flex-col items-center justify-center select-none ${
                                    isUnavailable
                                      ? 'bg-[#fef3c7] text-[#92400e] hover:bg-[#fde68a]/80'
                                      : 'bg-[#dcfce7]/75 text-[#14532d] hover:bg-[#dcfce7]'
                                  }`}
                                >
                                  <span>{isUnavailable ? 'Unavailable' : 'Available'}</span>
                                  {day === 'Fri' && effective.isFridaySpecial && (
                                    <span className="text-[10px] font-mono-tabular font-normal opacity-80">
                                      {effective.period}
                                    </span>
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* =========================================================
          BULK DELETE CONFIRMATION MODAL
         ========================================================= */}
      <Modal
        open={Boolean(bulkDeleteTarget)}
        onClose={() => {
          if (!isBulkDeleting) setBulkDeleteTarget(null);
        }}
        title={
          bulkDeleteTarget
            ? bulkDeleteTarget.mode === 'selected'
              ? `Delete ${bulkDeleteTarget.ids.length} Selected ${bulkDeleteTarget.label}?`
              : `Delete All ${bulkDeleteTarget.ids.length} ${bulkDeleteTarget.label}?`
            : 'Confirm Deletion'
        }
        subtitle="Permanent catalog action with published-timetable safeguard"
        size="sm"
        footer={
          <div className="flex items-center justify-end gap-2.5 w-full">
            <Button
              variant="secondary"
              size="sm"
              disabled={isBulkDeleting}
              onClick={() => setBulkDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              fillStyle="filled"
              size="sm"
              loading={isBulkDeleting}
              loadingText="Deleting..."
              leftIcon={<Trash2 className="w-3.5 h-3.5" />}
              onClick={handleConfirmBulkDelete}
            >
              {bulkDeleteTarget?.mode === 'selected'
                ? `Delete Selected (${bulkDeleteTarget?.ids.length || 0})`
                : `Delete All Rows (${bulkDeleteTarget?.ids.length || 0})`}
            </Button>
          </div>
        }
      >
        {bulkDeleteTarget && (
          <div className="space-y-3">
            <Alert variant="error" title="Irreversible Deletion">
              {bulkDeleteTarget.description}
            </Alert>
            <p className="text-xs text-[#062b42]/75 leading-relaxed">
              <strong>{bulkDeleteTarget.ids.length}</strong>{' '}
              {bulkDeleteTarget.mode === 'selected' ? 'selected' : 'listed'} record(s) will be permanently removed from Supabase. Items referenced by an active published timetable will be blocked to protect live schedules.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
};
