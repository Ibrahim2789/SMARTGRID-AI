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
  Sliders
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
import { DashboardSkeleton, InlineButtonLoader } from './loading';

const APPLE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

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
  const isSuperAdmin = isSuperAdminRole(currentUser);
  const isAdmin = isUniversityAdminRole(currentUser);
  const isCatalogManager = isCatalogManagerRole(currentUser);
  const isDeptAdmin = isDepartmentAdminRole(currentUser);
  const authorizedDeptId = getAuthorizedDepartmentId(currentUser);
  const authorizedDept = store.departments.find(d => d.id === authorizedDeptId);

  const [isQuickSolving, setIsQuickSolving] = useState(false);
  const isQuickSolvingRef = useRef(false);
  const [onboardingStatus, setOnboardingStatus] = useState<InstitutionOnboardingStatusDTO | null>(null);
  const [showOnboardingModal, setShowOnboardingModal] = useState(false);

  const activeInstId = store.institutionProfile?.id || currentUser.institutionId || institutionalStore.getCurrentInstitutionId();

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

  const completionPct =
    hasGeneratedTimetable && scopedSections.length > 0
      ? Math.round((scheduledSections.length / scopedSections.length) * 100)
      : 0;

  const labHoursLabel = (activeTiming.labDurationMinutes / 60).toFixed(
    activeTiming.labDurationMinutes % 60 === 0 ? 0 : 1
  );

  // Format greeting name cleanly without trailing dot collisions (never "Dr..")
  const displayGreetingName = currentUser.name
    .replace(/\s*\(.*\)$/, '')
    .trim()
    .replace(/\.$/, '');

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
    const runTitle = isDeptAdmin && authorizedDeptId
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

      if ((apiRes.entries && apiRes.entries.length > 0) || (apiRes.assignments && Object.keys(apiRes.assignments).length > 0)) {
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

  return (
    <div className="space-y-8">
      {isCatalogManager && store.institutionProfile?.onboardingCompleted === false && (
        <section className="p-4 sm:p-5 rounded-2xl bg-[#FFF8E6] border border-[#E8D36B] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#171717]">
              <Sliders className="w-4 h-4 text-[#856404]" />
              <span>
                University Onboarding Incomplete
                {onboardingStatus
                  ? ` · ${Math.round((onboardingStatus.completedStepsCount / Math.max(1, onboardingStatus.totalSteps)) * 100)}% Complete`
                  : ''}
              </span>
            </div>
            <p className="text-xs text-[#57564F]">
              Complete the 10-stage university onboarding checklist to unlock timetable optimization and publishing.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowOnboardingModal(true)}
            className="btn-primary h-9 px-4 text-xs shrink-0"
          >
            <span>Resume Onboarding Setup</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* 1. HERO WORKSPACE PANEL */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.32, ease: APPLE_EASE }}
        className="sf-card-white bg-white border border-[#E4E2DA] rounded-2xl p-6 sm:p-8 relative overflow-hidden"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-4">
            {isDeptAdmin && authorizedDept && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-[11px] font-semibold text-[#171717]">
                <Layers className="w-3.5 h-3.5" />
                <span>Department Scope: {authorizedDept.code} — {authorizedDept.name}</span>
              </div>
            )}

            <h1 className="font-serif-editorial text-3xl sm:text-4xl leading-[1.12] text-[#171717] tracking-tight">
              Welcome back, {displayGreetingName}.
            </h1>

            <p className="text-[#57564F] text-sm max-w-xl leading-relaxed">
              {scopedDepartments.length} {scopedDepartments.length === 1 ? 'department' : 'departments'} · {scopedGroups.length} sections · {activeTiming.operatingHoursLabel}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => onNavigate('super-admin')}
                  className="btn-secondary h-10 px-4 text-xs sm:text-sm"
                >
                  <Building2 className="w-4 h-4" />
                  <span>Super Admin Console</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleQuickGenerate}
                disabled={isQuickSolving}
                className="btn-primary h-10 px-5 text-xs sm:text-sm disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <InlineButtonLoader loading={isQuickSolving} loadingText="Generating Timetable...">
                  <Sparkles className="w-4 h-4" />
                  <span>{isDeptAdmin ? 'Generate Department Schedule' : 'Generate Timetable'}</span>
                </InlineButtonLoader>
              </button>

              <button
                onClick={() => onNavigate('assignments')}
                className="btn-secondary h-10 px-4 text-xs sm:text-sm"
              >
                <UserCheck className="w-4 h-4" />
                <span>Course Assignments</span>
              </button>

              <button
                onClick={() => onNavigate('timetables')}
                className="btn-secondary h-10 px-4 text-xs sm:text-sm"
              >
                <Calendar className="w-4 h-4" />
                <span>Timetable Matrix</span>
              </button>

              <button
                onClick={() => onNavigate('validation-reports')}
                className="btn-secondary h-10 px-4 text-xs sm:text-sm"
              >
                <FileCheck2 className="w-4 h-4" />
                <span>Validation &amp; Reports</span>
              </button>
            </div>
          </div>

          {/* Right: Hairline-Integrated Live Schedule Summary */}
          <div className="lg:col-span-5 lg:border-l border-t lg:border-t-0 border-[#E4E2DA] pt-6 lg:pt-0 lg:pl-8 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                Active Schedule Status
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#171717]">
                {!hasGeneratedTimetable ? (
                  <>
                    <Clock className="w-3.5 h-3.5 text-[#77766F]" />
                    <span className="text-[#57564F]">Not Generated Yet</span>
                  </>
                ) : unscheduledSections.length === 0 ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#1B5E20]" />
                    <span>Conflict-Free</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-[#8B1E1E]" />
                    <span>{unscheduledSections.length} Unassigned</span>
                  </>
                )}
              </span>
            </div>

            <div className="grid grid-cols-2 divide-x divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl bg-[#F7F6EF]/40">
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-[#77766F]">Sections Placed</div>
                <div className="font-serif-editorial text-2xl text-[#171717] mt-0.5 font-mono-tabular">
                  {scheduledSections.length}{' '}
                  <span className="text-xs font-sans text-[#77766F]">/ {scopedSections.length}</span>
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-[#77766F]">Sessions</div>
                <div className="font-serif-editorial text-2xl text-[#171717] mt-0.5 font-mono-tabular">
                  {lectureSectionsCount}L · {labSectionsCount}Lab
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-medium text-[#171717]">
                <span>Coverage</span>
                <span className="font-mono-tabular font-semibold">{completionPct}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#E4E2DA] overflow-hidden">
                <div
                  className="h-full bg-[#171717] transition-all duration-500"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
            </div>

            <div className="pt-1 flex items-center justify-between text-[11.5px] text-[#77766F]">
              <span className="font-mono-tabular">
                {activeTiming.periodLengthMinutes}m lectures · {labHoursLabel}h labs
                {activeTiming.middayBreak.enabled
                  ? ` · ${activeTiming.middayBreak.timeRangeLabel} Break`
                  : ''}
              </span>
              {isAdmin ? (
                <button
                  onClick={() => onNavigate('academic-config')}
                  className="text-[#171717] font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Timing Rules</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              ) : (
                <button
                  onClick={() => onNavigate('generate')}
                  className="text-[#171717] font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Solver Options</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.section>

      {/* 2. CORE WORKFLOWS */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, delay: 0.05, ease: APPLE_EASE }}
        className="space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif-editorial text-2xl text-[#171717]">Core Workflows</h2>
          <button
            onClick={() => onNavigate('validation-reports')}
            className="text-xs font-semibold text-[#171717] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Open Validation Audit History</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <motion.div
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={() => onNavigate('setup')}
            className="sf-pastel-cyan rounded-2xl p-5 flex flex-col justify-between cursor-pointer hover:shadow-md transition-shadow group"
          >
            <div className="space-y-3">
              <div className="w-9 h-9 rounded-xl bg-[#171717] text-white flex items-center justify-center">
                <Database className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  Academic Data
                </h3>
                <p className="text-xs text-[#171717]/75 mt-1 font-mono-tabular">
                  {scopedDepartments.length} depts · {store.rooms.length} rooms · {scopedCourses.length} courses
                </p>
              </div>
            </div>
            <div className="pt-3 mt-3 flex items-center justify-between text-xs font-semibold text-[#171717]">
              <span>Manage Data</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </motion.div>

          <motion.div
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={() => onNavigate(isAdmin ? 'academic-config' : 'assignments')}
            className="sf-pastel-lavender rounded-2xl p-5 flex flex-col justify-between cursor-pointer hover:shadow-md transition-shadow group"
          >
            <div className="space-y-3">
              <div className="w-9 h-9 rounded-xl bg-[#171717] text-white flex items-center justify-center">
                {isAdmin ? <Clock className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
              </div>
              <div>
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  {isAdmin ? 'Academic Config' : 'Course Assignments'}
                </h3>
                <p className="text-xs text-[#171717]/75 mt-1 font-mono-tabular">
                  {isAdmin
                    ? `${activeTiming.operatingHoursLabel} · ${activeTiming.periodLengthMinutes}m slots`
                    : `${scopedSections.length} department offerings`}
                </p>
              </div>
            </div>
            <div className="pt-3 mt-3 flex items-center justify-between text-xs font-semibold text-[#171717]">
              <span>{isAdmin ? 'Configure' : 'Assign Staff'}</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </motion.div>

          <motion.div
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={() => onNavigate('generate')}
            className="sf-pastel-mint rounded-2xl p-5 flex flex-col justify-between cursor-pointer hover:shadow-md transition-shadow group"
          >
            <div className="space-y-3">
              <div className="w-9 h-9 rounded-xl bg-[#171717] text-white flex items-center justify-center">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  Generate Schedule
                </h3>
              </div>
            </div>
            <div className="pt-3 mt-3 flex items-center justify-between text-xs font-semibold text-[#171717]">
              <span>Generate Timetable</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </motion.div>

          <motion.div
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={() => onNavigate('timetables')}
            className="sf-pastel-lime rounded-2xl p-5 flex flex-col justify-between cursor-pointer hover:shadow-md transition-shadow group"
          >
            <div className="space-y-3">
              <div className="w-9 h-9 rounded-xl bg-[#171717] text-white flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  Timetables &amp; Export
                </h3>
              </div>
            </div>
            <div className="pt-3 mt-3 flex items-center justify-between text-xs font-semibold text-[#171717]">
              <span>View Timetable</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </motion.div>
        </div>
      </motion.section>

      {/* 3. UNIVERSITY DATASET INVENTORY */}
      <section className="sf-card-white overflow-hidden">
        <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E4E2DA]">
          <h3 className="font-serif-editorial text-xl text-[#171717]">
            Dataset Inventory
          </h3>
          <button
            onClick={() => onNavigate('setup')}
            className="btn-secondary text-xs h-8 px-3.5 shrink-0"
          >
            Manage Data
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                <th className="py-2.5 px-6">Category</th>
                <th className="py-2.5 px-4">Records</th>
                <th className="py-2.5 px-4">Breakdown</th>
                <th className="py-2.5 px-6 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E2DA] text-xs">
              {[
                {
                  label: 'Departments & Semesters',
                  count: scopedDepartments.length,
                  unit: 'Departments',
                  sub: `${store.terms.filter(t => t.status === 'active').length} Active (${activeTerm?.name || 'Fall 2026'})`,
                  icon: Layers,
                  step: isDeptAdmin ? 2 : 0
                },
                {
                  label: 'Classrooms & Laboratories',
                  count: store.rooms.length,
                  unit: 'Facilities',
                  sub: `${store.rooms.filter(r => r.type === 'lecture').length} Lecture Rooms · ${store.rooms.filter(r => r.type === 'lab').length} Labs`,
                  icon: DoorOpen,
                  step: 1
                },
                {
                  label: 'Academic Courses',
                  count: scopedCourses.length,
                  unit: 'Courses',
                  sub: `${scopedCourses.filter(c => c.requiredRoomType === 'lab').length} Lab-Integrated · ${scopedCourses.filter(c => c.requiredRoomType !== 'lab').length} Theory`,
                  icon: BookOpen,
                  step: 2
                },
                {
                  label: 'Faculty & Instructors',
                  count: scopedInstructors.length,
                  unit: 'Instructors',
                  sub: `${scopedDepartments.length} departments`,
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
                  count: scopedSections.filter(s =>
                    s.sessionType === 'Lab'
                      ? Boolean(s.labEngineerId || s.instructorId)
                      : Boolean(s.instructorId)
                  ).length,
                  unit: `of ${scopedSections.length} Ready`,
                  sub: `${scopedSections.filter(s =>
                    s.sessionType === 'Lab' ? !(s.labEngineerId || s.instructorId) : !s.instructorId
                  ).length} Unassigned Offerings`,
                  icon: UserCheck,
                  route: 'assignments' as RouteType,
                  step: 5
                }
              ].map(item => {
                const Icon = item.icon;
                return (
                  <tr
                    key={item.label}
                    onClick={() =>
                      'route' in item && item.route
                        ? onNavigate(item.route)
                        : onOpenSetupStep(item.step)
                    }
                    className="hover:bg-[#F7F6EF]/70 transition-colors cursor-pointer group"
                  >
                    <td className="py-3 px-6">
                      <div className="flex items-center gap-2.5">
                        <Icon className="w-4 h-4 text-[#77766F] group-hover:text-[#171717] shrink-0" />
                        <span className="font-semibold text-[#171717] group-hover:underline">
                          {item.label}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular">
                      <span className="text-sm font-bold text-[#171717] mr-1.5">
                        {item.count}
                      </span>
                      <span className="text-[11px] text-[#77766F]">{item.unit}</span>
                    </td>
                    <td className="py-3 px-4 text-[#57564F]">{item.sub}</td>
                    <td className="py-3 px-6 text-right">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#171717] group-hover:translate-x-0.5 transition-transform">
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
      </section>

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

