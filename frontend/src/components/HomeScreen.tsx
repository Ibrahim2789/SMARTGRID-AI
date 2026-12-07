import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { RouteType } from './SmartGridNav';
import {
  useInstitutionalData,
  institutionalStore,
  useWorkspaceLoadState,
  doesCourseMatchDepartment,
  doesGroupMatchDepartment
} from '../data/store';
import { computeAcademicScheduleConfig } from '../types/institutional';
import {
  getAuthorizedDepartmentId,
  getDetailedSystemRole,
  isCatalogManagerRole,
  isDepartmentAdminRole,
  isSuperAdminRole,
  isUniversityAdminRole
} from '../utils/userTimetableScope';
import {
  Sparkles,
  Calendar,
  Database,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  Clock,
  Users,
  BookOpen,
  DoorOpen,
  Layers,
  GraduationCap,
  FlaskConical,
  UserCheck,
  FileCheck2,
  Building2,
  Sliders,
  RefreshCw,
  ShieldCheck,
  Vote
} from 'lucide-react';
import {
  AuthenticatedVotingUser,
  InstitutionOnboardingStatusDTO,
  fetchInstitutionOnboardingApi,
  solveOptimizationApi,
  fetchInstitutionWorkspace
} from '../services/votingApi';
import { UniversityOnboardingModal } from './UniversityOnboardingModal';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton } from './loading';
import {
  Badge,
  Card,
  MetricCard,
  ProgressBar,
  StatusCard,
  Button,
  FlowerMark
} from './ui';

const EDITORIAL_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface HomeScreenProps {
  onNavigate: (route: RouteType) => void;
  onOpenSetupStep: (stepIndex: number) => void;
  currentUser: AuthenticatedVotingUser;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onNavigate,
  onOpenSetupStep,
  currentUser
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const activeTiming = computeAcademicScheduleConfig(store.timeStructure);
  const detailedRole = getDetailedSystemRole(currentUser);
  const isSuperAdmin = isSuperAdminRole(currentUser);
  const isAdmin = isUniversityAdminRole(currentUser);
  const isCatalogManager = isCatalogManagerRole(currentUser);
  const isDeptAdmin = isDepartmentAdminRole(currentUser);
  const isTimetableManager = detailedRole === 'timetable_manager';
  const authorizedDeptId = getAuthorizedDepartmentId(currentUser);
  const authorizedDept = store.departments.find(d => d.id === authorizedDeptId);

  const [isQuickSolving, setIsQuickSolving] = useState(false);
  const isQuickSolvingRef = useRef(false);
  const [onboardingStatus, setOnboardingStatus] = useState<InstitutionOnboardingStatusDTO | null>(null);
  const [showOnboardingModal, setShowOnboardingModal] = useState(false);

  const activeInstId =
    store.institutionProfile?.id ||
    currentUser.institutionId ||
    institutionalStore.getCurrentInstitutionId();

  React.useEffect(() => {
    if (!currentUser?.token || !isCatalogManager || !activeInstId) return;
    if (store.institutionProfile?.onboardingCompleted !== false) {
      setOnboardingStatus(null);
      return;
    }
    let cancelled = false;
    fetchInstitutionOnboardingApi(currentUser, activeInstId)
      .then(res => {
        if (!cancelled) setOnboardingStatus(res.onboarding);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentUser, isCatalogManager, activeInstId, store.institutionProfile?.onboardingCompleted]);

  const scopedDepartments =
    isDeptAdmin && authorizedDeptId
      ? store.departments.filter(d => d.id === authorizedDeptId)
      : store.departments;
  const scopedGroups =
    isDeptAdmin && authorizedDeptId
      ? store.studentGroups.filter(g =>
          doesGroupMatchDepartment(g, authorizedDeptId, store.programs, store.departments)
        )
      : store.studentGroups;
  const scopedCourses =
    isDeptAdmin && authorizedDeptId
      ? store.courses.filter(c => doesCourseMatchDepartment(c, authorizedDeptId, store.departments))
      : store.courses;
  const scopedInstructors =
    isDeptAdmin && authorizedDeptId
      ? store.instructors.filter(i => i.departmentId === authorizedDeptId)
      : store.instructors;
  const scopedGroupIds = new Set(scopedGroups.map(g => g.id));
  const scopedSections =
    isDeptAdmin && authorizedDeptId
      ? store.sections.filter(
          s =>
            scopedGroupIds.has(s.studentGroupId) ||
            (s.sharedGroupIds || []).some(gid => scopedGroupIds.has(gid))
        )
      : store.sections;

  const activeTerm = store.terms.find(t => t.status === 'active') || store.terms[0];
  const scheduledSections = scopedSections.filter(s => s.assignedSlot);
  const unscheduledSections = scopedSections.filter(s => !s.assignedSlot);
  const hasGeneratedTimetable = store.scenarios.length > 0 || scheduledSections.length > 0;
  const labSectionsCount = scopedSections.filter(s => s.sessionType === 'Lab').length;
  const lectureSectionsCount = scopedSections.filter(s => s.sessionType !== 'Lab').length;

  const assignedStaffCount = scopedSections.filter(s =>
    s.sessionType === 'Lab' ? Boolean(s.labEngineerId || s.instructorId) : Boolean(s.instructorId)
  ).length;
  const unassignedStaffCount = Math.max(0, scopedSections.length - assignedStaffCount);
  const staffReadinessPct =
    scopedSections.length > 0 ? Math.round((assignedStaffCount / scopedSections.length) * 100) : 0;

  const completionPct =
    hasGeneratedTimetable && scopedSections.length > 0
      ? Math.round((scheduledSections.length / scopedSections.length) * 100)
      : 0;

  const publishedScenario = store.scenarios.find(s => s.status === 'published');
  const latestScenario = store.scenarios[0];
  const lectureRoomsCount = store.rooms.filter(r => r.type === 'lecture').length;
  const labRoomsCount = store.rooms.filter(r => r.type === 'lab').length;

  const labHoursLabel = (activeTiming.labDurationMinutes / 60).toFixed(
    activeTiming.labDurationMinutes % 60 === 0 ? 0 : 1
  );

  // Format greeting name cleanly without trailing dot collisions
  const displayGreetingName = currentUser.name
    .replace(/\s*\(.*\)$/, '')
    .trim()
    .replace(/\.$/, '');

  const heroKickerLabel = isDeptAdmin
    ? `Department Workspace · ${authorizedDept ? `${authorizedDept.code} — ${authorizedDept.name}` : 'Scoped View'}`
    : isTimetableManager
    ? `Scheduling Operations Cockpit · ${activeTerm?.name || 'Active Term'}`
    : `${store.institutionProfile?.name || 'University Administration'} · ${activeTerm?.name || 'Active Term'}`;

  const handleQuickGenerate = async () => {
    if (isQuickSolvingRef.current) return;
    if (!currentUser?.token) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in with an administrator account to run timetable optimization.',
        variant: 'error'
      });
      return;
    }

    isQuickSolvingRef.current = true;
    setIsQuickSolving(true);
    const instId = store.institutionProfile?.id || institutionalStore.getCurrentInstitutionId();
    const runTitle =
      isDeptAdmin && authorizedDeptId
        ? `${activeTerm?.name || 'Active Term'} — ${authorizedDept?.code || 'Department'} Schedule`
        : `${activeTerm?.name || 'Active Term'} — Full University Schedule`;
    try {
      const apiRes = await solveOptimizationApi(
        {
          universityId: instId,
          versionName: runTitle,
          algorithm: 'hybrid_dsatur_ga_sa',
          forceRescheduleAll: true,
          scope: {
            mode: isDeptAdmin && authorizedDeptId ? 'department_wise' : 'whole_university',
            ...(isDeptAdmin && authorizedDeptId ? { departmentId: authorizedDeptId } : {}),
            termIds: activeTerm?.id ? [activeTerm.id] : [],
            primaryTermId: activeTerm?.id || undefined
          },
          timeStructure: store.timeStructure as unknown as Record<string, unknown>
        },
        currentUser
      );

      if (
        (apiRes.entries && apiRes.entries.length > 0) ||
        (apiRes.assignments && Object.keys(apiRes.assignments).length > 0)
      ) {
        const resolvedTermId =
          typeof apiRes.scope?.primaryTermId === 'string' && apiRes.scope.primaryTermId
            ? apiRes.scope.primaryTermId
            : activeTerm?.id;
        institutionalStore.applyBackendOptimizationResult({
          assignments: apiRes.assignments || {},
          entries: apiRes.entries,
          strategyName: runTitle,
          algorithm: 'hybrid_dsatur_ga_sa',
          versionId: apiRes.timetableVersionId,
          termId: resolvedTermId,
          fitness: {
            totalScore: apiRes.metrics.totalScore,
            studentSatisfaction: apiRes.metrics.studentSatisfaction,
            instructorSatisfaction: apiRes.metrics.instructorSatisfaction,
            roomUtilization: apiRes.metrics.roomUtilization,
            fairnessScore: apiRes.metrics.fairnessScore
          },
          conflictCount: apiRes.metrics.conflictCount
        });
      }

      const workspace = await fetchInstitutionWorkspace(currentUser, instId);
      institutionalStore.hydrateFromWorkspacePayload(instId, workspace, currentUser.id);
      isQuickSolvingRef.current = false;
      setIsQuickSolving(false);
      onNavigate('timetables');
    } catch (err: any) {
      isQuickSolvingRef.current = false;
      setIsQuickSolving(false);
      showAppPopup({
        title: 'Optimization Failed',
        message: err?.message || 'Unable to generate and persist timetable in Supabase.',
        variant: 'error'
      });
    }
  };

  if (workspaceLoad.isLoading && store.courses.length === 0 && store.departments.length === 0) {
    return <DashboardSkeleton />;
  }

  const inventoryRows = [
    ...(!isDeptAdmin
      ? [
          {
            label: 'Departments & Semesters',
            count: scopedDepartments.length,
            unit: 'Departments',
            sub: `${store.terms.filter(t => t.status === 'active').length} Active (${activeTerm?.name || 'Fall 2026'})`,
            icon: Layers,
            step: 0
          },
          {
            label: 'Classrooms & Laboratories',
            count: store.rooms.length,
            unit: 'Facilities',
            sub: `${lectureRoomsCount} Lecture Rooms · ${labRoomsCount} Labs`,
            icon: DoorOpen,
            step: 1
          }
        ]
      : []),
    {
      label: isDeptAdmin ? `${authorizedDept?.code || 'Department'} Academic Courses` : 'Academic Courses',
      count: scopedCourses.length,
      unit: 'Courses',
      sub: `${scopedCourses.filter(c => c.requiredRoomType === 'lab').length} Lab-Integrated · ${scopedCourses.filter(c => c.requiredRoomType !== 'lab').length} Theory`,
      icon: BookOpen,
      step: 2
    },
    {
      label: isDeptAdmin ? 'Department Faculty & Instructors' : 'Faculty & Instructors',
      count: scopedInstructors.length,
      unit: 'Instructors',
      sub: `${scopedDepartments.length} ${scopedDepartments.length === 1 ? 'department' : 'departments'}`,
      icon: Users,
      step: 3
    },
    {
      label: 'Batches & Student Sections',
      count: scopedGroups.length,
      unit: 'Sections',
      sub: `${Array.from(new Set(scopedGroups.map(g => g.batchCode || g.code.split('-')[0]))).length} Active Cohorts`,
      icon: GraduationCap,
      step: 4
    },
    {
      label: 'Course Section Mappings',
      count: scopedSections.length,
      unit: 'Sessions',
      sub: `${lectureSectionsCount} Lectures (${activeTiming.periodLengthMinutes}m) · ${labSectionsCount} Labs (${labHoursLabel}h)`,
      icon: FlaskConical,
      step: 5
    },
    {
      label: 'Course Staff & Lab Allocations',
      count: assignedStaffCount,
      unit: `of ${scopedSections.length} Ready`,
      sub: `${unassignedStaffCount} Unassigned Offerings`,
      icon: UserCheck,
      route: 'assignments' as RouteType,
      step: 5
    }
  ];

  const workflowCards = isDeptAdmin
    ? [
        {
          index: '01',
          title: 'Courses & Cohorts',
          meta: `${scopedCourses.length} courses · ${scopedGroups.length} sections`,
          cta: 'Manage Department Data',
          icon: Database,
          tone: 'bg-[#c9fcff] text-[#062b42] border-[#062b42]/12',
          badgeBg: 'bg-[#062b42] text-[#f9f0e5]',
          onClick: () => onOpenSetupStep(2)
        },
        {
          index: '02',
          title: 'Course Assignments',
          meta: `${assignedStaffCount}/${scopedSections.length} staffed`,
          cta: 'Assign Faculty & Labs',
          icon: UserCheck,
          tone: 'bg-[#dddcff] text-[#062b42] border-[#5300ff]/18',
          badgeBg: 'bg-[#5300ff] text-[#f9f0e5]',
          onClick: () => onNavigate('assignments')
        },
        {
          index: '03',
          title: 'Department Schedule',
          meta: `${unscheduledSections.length === 0 && hasGeneratedTimetable ? 'All placed' : `${scopedSections.length} offerings queued`}`,
          cta: 'Open Solver Studio',
          icon: Sparkles,
          tone: 'bg-[#fcf7f1] text-[#062b42] border-[#062b42]/14',
          badgeBg: 'bg-[#ff4a22] text-[#f9f0e5]',
          onClick: () => onNavigate('generate')
        },
        {
          index: '04',
          title: 'Timetable & Reports',
          meta: `${scheduledSections.length} sessions active`,
          cta: 'Inspect Matrix',
          icon: Calendar,
          tone: 'bg-[#ffe8f4] text-[#062b42] border-[#062b42]/12',
          badgeBg: 'bg-[#062b42] text-[#c9fcff]',
          onClick: () => onNavigate('timetables')
        }
      ]
    : [
        {
          index: '01',
          title: 'Academic Data',
          meta: `${scopedDepartments.length} depts · ${store.rooms.length} rooms · ${scopedCourses.length} courses`,
          cta: 'Manage Catalog',
          icon: Database,
          tone: 'bg-[#c9fcff] text-[#062b42] border-[#062b42]/12',
          badgeBg: 'bg-[#062b42] text-[#f9f0e5]',
          onClick: () => onNavigate('setup')
        },
        {
          index: '02',
          title: isAdmin ? 'Academic Config' : 'Course Assignments',
          meta: isAdmin
            ? `${activeTiming.operatingHoursLabel} · ${activeTiming.periodLengthMinutes}m slots`
            : `${assignedStaffCount}/${scopedSections.length} offerings assigned`,
          cta: isAdmin ? 'Configure Timing' : 'Assign Staff',
          icon: isAdmin ? Clock : UserCheck,
          tone: 'bg-[#dddcff] text-[#062b42] border-[#5300ff]/18',
          badgeBg: 'bg-[#5300ff] text-[#f9f0e5]',
          onClick: () => onNavigate(isAdmin ? 'academic-config' : 'assignments')
        },
        {
          index: '03',
          title: 'Generate Schedule',
          meta: `${scopedSections.length} offerings · Hybrid DSATUR + GA/SA`,
          cta: 'Launch Optimizer',
          icon: Sparkles,
          tone: 'bg-[#fcf7f1] text-[#062b42] border-[#062b42]/14',
          badgeBg: 'bg-[#ff4a22] text-[#f9f0e5]',
          onClick: () => onNavigate('generate')
        },
        {
          index: '04',
          title: 'Timetables & Export',
          meta: publishedScenario ? 'Published schedule live' : 'Draft inspection & XLSX/PDF',
          cta: 'View Matrix',
          icon: Calendar,
          tone: 'bg-[#ffe8f4] text-[#062b42] border-[#062b42]/12',
          badgeBg: 'bg-[#062b42] text-[#c9fcff]',
          onClick: () => onNavigate('timetables')
        }
      ];

  return (
    <div className="space-y-8">
      {/* Onboarding Incomplete Gate */}
      {isCatalogManager && store.institutionProfile?.onboardingCompleted === false && (
        <StatusCard
          status="warning"
          title={`University Onboarding Incomplete${
            onboardingStatus
              ? ` · ${Math.round((onboardingStatus.completedStepsCount / Math.max(1, onboardingStatus.totalSteps)) * 100)}% Complete`
              : ''
          }`}
          description="Complete the 10-stage university onboarding checklist to unlock full optimization and publishing workflows."
          action={
            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={() => setShowOnboardingModal(true)}
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
            >
              Resume Onboarding Setup
            </Button>
          }
        />
      )}

      {/* 1. ARCHITECTURAL HERO COMMAND PANEL */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: EDITORIAL_EASE }}
        className="bg-white border border-[#062b42]/14 rounded-[26px] shadow-[0_14px_40px_-22px_rgba(6,43,66,0.18)] overflow-hidden"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          {/* Left Command Canvas */}
          <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3.5">
              <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-[#ff4a22]">
                <FlowerMark className="w-3.5 h-3.5" color="#ff4a22" />
                <span>{heroKickerLabel}</span>
              </div>

              <h1 className="font-serif-editorial text-3xl sm:text-[40px] leading-[1.08] text-[#062b42] tracking-[-0.025em]">
                Welcome back, {displayGreetingName}.
              </h1>

              <p className="text-[#062b42]/74 text-sm max-w-xl leading-relaxed font-mono-tabular">
                {scopedDepartments.length} {scopedDepartments.length === 1 ? 'department' : 'departments'} ·{' '}
                {scopedGroups.length} student cohorts · {activeTiming.operatingHoursLabel}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              {isSuperAdmin && (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => onNavigate('super-admin')}
                  leftIcon={<Building2 className="w-4 h-4" />}
                >
                  Super Admin Console
                </Button>
              )}

              <Button
                variant="primary"
                fillStyle="filled"
                size="md"
                loading={isQuickSolving}
                loadingText="Generating Timetable..."
                onClick={handleQuickGenerate}
                leftIcon={<Sparkles className="w-4 h-4" />}
              >
                {isDeptAdmin ? 'Generate Department Schedule' : 'Generate Timetable'}
              </Button>

              <Button
                variant="secondary"
                size="md"
                onClick={() => onNavigate('assignments')}
                leftIcon={<UserCheck className="w-4 h-4" />}
              >
                Course Assignments
              </Button>

              <Button
                variant="secondary"
                size="md"
                onClick={() => onNavigate('timetables')}
                leftIcon={<Calendar className="w-4 h-4" />}
              >
                Timetable Matrix
              </Button>

              <Button
                variant="secondary"
                size="md"
                onClick={() => onNavigate('validation-reports')}
                leftIcon={<FileCheck2 className="w-4 h-4" />}
              >
                Validation &amp; Reports
              </Button>
            </div>
          </div>

          {/* Right Deep-Navy Live Schedule Telemetry Column */}
          <div className="lg:col-span-5 bg-[#062b42] text-[#f9f0e5] p-6 sm:p-8 flex flex-col justify-between gap-5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#c9fcff]/85">
                Active Schedule Status
              </span>

              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                {!hasGeneratedTimetable ? (
                  <>
                    <Clock className="w-3.5 h-3.5 text-[#f9f0e5]/65" />
                    <span className="text-[#f9f0e5]/85">Not Generated Yet</span>
                  </>
                ) : unscheduledSections.length === 0 ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#4ade80]" />
                    <span className="text-[#dcfce7]">Conflict-Free</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-[#fbbf24]" />
                    <span className="text-[#fef3c7]">{unscheduledSections.length} Unassigned</span>
                  </>
                )}
              </span>
            </div>

            <div className="grid grid-cols-2 border border-white/15 rounded-2xl bg-[#09334d]/85 divide-x divide-white/12 overflow-hidden">
              <div className="p-4">
                <div className="text-[11px] font-medium text-[#f9f0e5]/68">Sections Placed</div>
                <div className="font-serif-editorial text-[19px] sm:text-[26px] text-[#f9f0e5] mt-1 font-mono-tabular whitespace-nowrap">
                  {scheduledSections.length}{' '}
                  <span className="text-xs font-sans text-[#f9f0e5]/60">/ {scopedSections.length}</span>
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] font-medium text-[#f9f0e5]/68">Session Split</div>
                <div className="font-serif-editorial text-[19px] sm:text-[26px] text-[#f9f0e5] mt-1 font-mono-tabular whitespace-nowrap">
                  {lectureSectionsCount}L · {labSectionsCount}Lab
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-xs font-medium text-[#f9f0e5]/90">
                <span>Schedule Coverage</span>
                <span className="font-mono-tabular font-semibold text-[#c9fcff]">
                  {completionPct}%
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#ff4a22] transition-all duration-500"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-white/12 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#f9f0e5]/72">
              <span className="font-mono-tabular">
                {activeTiming.periodLengthMinutes}m lectures · {labHoursLabel}h labs
                {activeTiming.middayBreak.enabled
                  ? ` · ${activeTiming.middayBreak.timeRangeLabel} Break`
                  : ''}
              </span>

              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => onNavigate('academic-config')}
                  className="text-[#c9fcff] font-semibold hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <span>Timing Rules</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('generate')}
                  className="text-[#c9fcff] font-semibold hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <span>Solver Options</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.section>

      {/* 2. QUANTITATIVE KPI STRIP */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Schedule Coverage"
          value={`${completionPct}%`}
          sublabel={`${scheduledSections.length} of ${scopedSections.length} sessions placed`}
          trend={{
            label:
              unscheduledSections.length === 0 && hasGeneratedTimetable
                ? 'Complete'
                : `${unscheduledSections.length} Remaining`,
            direction: unscheduledSections.length === 0 && hasGeneratedTimetable ? 'up' : 'neutral'
          }}
          icon={<Calendar className="w-4 h-4" />}
          accentTone="orange"
        />

        <MetricCard
          label="Staff Allocation"
          value={`${staffReadinessPct}%`}
          sublabel={`${assignedStaffCount} of ${scopedSections.length} offerings staffed`}
          trend={{
            label: unassignedStaffCount === 0 ? 'All Staffed' : `${unassignedStaffCount} Unassigned`,
            direction: unassignedStaffCount === 0 ? 'up' : 'down'
          }}
          icon={<UserCheck className="w-4 h-4" />}
          accentTone="violet"
        />

        <MetricCard
          label={isDeptAdmin ? 'Department Cohorts' : 'Campus Facilities'}
          value={isDeptAdmin ? scopedGroups.length : store.rooms.length}
          sublabel={
            isDeptAdmin
              ? `${scopedInstructors.length} faculty · ${scopedCourses.length} courses`
              : `${lectureRoomsCount} lecture rooms · ${labRoomsCount} labs`
          }
          icon={isDeptAdmin ? <GraduationCap className="w-4 h-4" /> : <DoorOpen className="w-4 h-4" />}
          accentTone="cyan"
        />

        <MetricCard
          label="Schedule Versions"
          value={store.scenarios.length}
          sublabel={
            publishedScenario
              ? `Published: ${publishedScenario.name}`
              : latestScenario
              ? `Latest Draft: ${latestScenario.name}`
              : 'No generated runs yet'
          }
          trend={
            publishedScenario
              ? { label: 'Published Live', direction: 'up' }
              : latestScenario
              ? { label: 'Draft Only', direction: 'neutral' }
              : undefined
          }
          icon={<ShieldCheck className="w-4 h-4" />}
          accentTone="navy"
        />
      </section>

      {/* 3. TIMETABLE MANAGER OPERATIONAL PIPELINE (Distinct Role Experience) */}
      {isTimetableManager && (
        <Card
          title="Scheduling Operations Pipeline"
          subtitle="Four-stage operational sequence from staff verification to published university timetable"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('rescheduling')}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Disruption Repair Queue
            </Button>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {[
              {
                step: '01',
                title: 'Staff & Offering Audit',
                detail: `${assignedStaffCount}/${scopedSections.length} offerings staffed`,
                status: unassignedStaffCount === 0 ? 'Ready' : `${unassignedStaffCount} Pending`,
                tone: unassignedStaffCount === 0 ? ('success' as const) : ('warning' as const),
                actionLabel: 'Review Assignments',
                onClick: () => onNavigate('assignments')
              },
              {
                step: '02',
                title: 'Optimization Engine',
                detail: `${activeTerm?.name || 'Active Term'} · ${scopedGroups.length} cohorts`,
                status: hasGeneratedTimetable ? 'Run Available' : 'Queued',
                tone: hasGeneratedTimetable ? ('violet' as const) : ('neutral' as const),
                actionLabel: 'Configure & Solve',
                onClick: () => onNavigate('generate')
              },
              {
                step: '03',
                title: 'Clash & Disruption Repair',
                detail: `${latestScenario?.metrics?.clashCount ?? 0} hard conflicts flagged`,
                status: (latestScenario?.metrics?.clashCount ?? 0) === 0 ? 'Clear' : 'Needs Repair',
                tone: (latestScenario?.metrics?.clashCount ?? 0) === 0 ? ('success' as const) : ('error' as const),
                actionLabel: 'Repair Queue',
                onClick: () => onNavigate('rescheduling')
              },
              {
                step: '04',
                title: 'Validation & Publish',
                detail: publishedScenario ? publishedScenario.name : 'Pending publication gate',
                status: publishedScenario ? 'Published' : 'Draft Stage',
                tone: publishedScenario ? ('success' as const) : ('orange' as const),
                actionLabel: 'Open Audit Report',
                onClick: () => onNavigate('validation-reports')
              }
            ].map(stage => (
              <button
                key={stage.step}
                type="button"
                onClick={stage.onClick}
                className="text-left p-4 rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1]/75 hover:bg-white hover:border-[#062b42]/28 transition-all cursor-pointer flex flex-col justify-between gap-4 group"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] font-bold text-[#ff4a22]">
                      Stage {stage.step}
                    </span>
                    <Badge tone={stage.tone}>{stage.status}</Badge>
                  </div>
                  <div className="font-serif-editorial text-[19px] text-[#062b42] leading-snug">
                    {stage.title}
                  </div>
                  <p className="text-[12px] text-[#062b42]/70 font-mono-tabular">{stage.detail}</p>
                </div>

                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#062b42] group-hover:text-[#ff4a22] transition-colors">
                  <span>{stage.actionLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* 4. CORE WORKFLOWS */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, delay: 0.05, ease: EDITORIAL_EASE }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif-editorial text-2xl text-[#062b42]">
              {isDeptAdmin ? 'Department Workflows' : 'Core Workflows'}
            </h2>
            <p className="text-xs text-[#062b42]/68 mt-0.5">
              Direct workspaces for data curation, assignment staffing, solver execution, and publishing
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onNavigate('admin-users')}
                  leftIcon={<Users className="w-3.5 h-3.5" />}
                >
                  Users &amp; Roles
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onNavigate('admin-voting')}
                  leftIcon={<Vote className="w-3.5 h-3.5" />}
                >
                  Polls &amp; Governance
                </Button>
              </>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('validation-reports')}
              leftIcon={<FileCheck2 className="w-3.5 h-3.5" />}
            >
              Validation Audit History
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {workflowCards.map(card => {
            const Icon = card.icon;
            return (
              <motion.button
                key={card.title}
                type="button"
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.985 }}
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                onClick={card.onClick}
                className={`text-left rounded-[22px] border p-5 flex flex-col justify-between gap-5 cursor-pointer hover:shadow-[0_14px_32px_-16px_rgba(6,43,66,0.22)] transition-shadow group ${card.tone}`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div
                      className={`w-10 h-10 rounded-2xl flex items-center justify-center ${card.badgeBg}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="font-mono-tabular text-[11px] font-semibold opacity-55">
                      {card.index}
                    </span>
                  </div>
                  <div>
                    <h3 className="font-serif-editorial text-xl text-[#062b42] leading-snug">
                      {card.title}
                    </h3>
                    <p className="text-xs text-[#062b42]/74 mt-1 font-mono-tabular">{card.meta}</p>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#062b42]/10 flex items-center justify-between text-xs font-semibold text-[#062b42]">
                  <span>{card.cta}</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </motion.button>
            );
          })}
        </div>
      </motion.section>

      {/* 5. INSTITUTIONAL / DEPARTMENT DATASET INVENTORY */}
      <Card
        title={isDeptAdmin ? `${authorizedDept?.code || 'Department'} Dataset Inventory` : 'Dataset Inventory'}
        subtitle="Click any dataset category to inspect or update records before generating timetables"
        padding="none"
        action={
          <div className="flex items-center gap-2">
            <ProgressBar
              value={staffReadinessPct}
              tone="orange"
              size="sm"
              className="hidden sm:block w-28"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('setup')}
            >
              Manage Data
            </Button>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/68">
                <th className="py-3 px-6">Category</th>
                <th className="py-3 px-4">Records</th>
                <th className="py-3 px-4">Breakdown</th>
                <th className="py-3 px-6 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#062b42]/8 text-xs">
              {inventoryRows.map(item => {
                const Icon = item.icon;
                return (
                  <tr
                    key={item.label}
                    onClick={() =>
                      'route' in item && item.route
                        ? onNavigate(item.route)
                        : onOpenSetupStep(item.step)
                    }
                    className="bg-white hover:bg-[#fcf7f1] transition-colors cursor-pointer group"
                  >
                    <td className="py-3.5 px-6">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-xl bg-[#f9f0e5] border border-[#062b42]/10 flex items-center justify-center text-[#062b42] group-hover:bg-[#062b42] group-hover:text-[#f9f0e5] transition-colors shrink-0">
                          <Icon className="w-4 h-4" />
                        </div>
                        <span className="font-semibold text-[#062b42] text-[13px]">
                          {item.label}
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular">
                      <span className="text-sm font-bold text-[#062b42] mr-1.5">
                        {item.count}
                      </span>
                      <span className="text-[11px] text-[#062b42]/60">{item.unit}</span>
                    </td>
                    <td className="py-3.5 px-4 text-[#062b42]/74">{item.sub}</td>
                    <td className="py-3.5 px-6 text-right">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#062b42] group-hover:text-[#ff4a22] group-hover:translate-x-0.5 transition-all">
                        <span>{'route' in item && item.route ? 'Assign' : 'Manage'}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {showOnboardingModal && (
        <UniversityOnboardingModal
          existingInstitutionId={activeInstId}
          initialName={store.institutionProfile?.name || currentUser.institution || ''}
          initialCode={store.institutionProfile?.campusCode || ''}
          initialRegistrarName={currentUser.name}
          initialRegistrarEmail={currentUser.email}
          onClose={() => setShowOnboardingModal(false)}
          onCompleted={newInstId => {
            setShowOnboardingModal(false);
            institutionalStore.switchInstitution(newInstId);
            void fetchInstitutionWorkspace(currentUser, newInstId).then(ws => {
              institutionalStore.hydrateFromWorkspacePayload(newInstId, ws, currentUser.id);
            });
          }}
        />
      )}
    </div>
  );
};
