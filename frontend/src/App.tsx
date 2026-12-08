import React, { Suspense, lazy, useState, useEffect, useCallback, useRef } from 'react';
import { MotionConfig, AnimatePresence, motion } from 'motion/react';
import { RouteType } from './components/SmartGridNav';
import { PublicLandingPage } from './components/PublicLandingPage';
import { AuthPage } from './components/AuthPage';
import { AuthenticatedLayout } from './components/AuthenticatedLayout';
import { ToastPopupHost, showAppPopup } from './components/ToastPopupHost';
import { AppLoadingScreen, PageSkeleton } from './components/loading';
import { Button, PageHeader } from './components/ui';

const HomeScreen = lazy(() => import('./components/HomeScreen').then(m => ({ default: m.HomeScreen })));
const SetupFlow = lazy(() => import('./components/SetupFlow').then(m => ({ default: m.SetupFlow })));
const CourseAssignmentsWorkspace = lazy(() =>
  import('./components/CourseAssignmentsWorkspace').then(m => ({ default: m.CourseAssignmentsWorkspace }))
);
const GenerateScreen = lazy(() =>
  import('./components/GenerateScreen').then(m => ({ default: m.GenerateScreen }))
);
const TimetableMatrix = lazy(() =>
  import('./components/TimetableMatrix').then(m => ({ default: m.TimetableMatrix }))
);
const FeedbackScreen = lazy(() =>
  import('./components/FeedbackScreen').then(m => ({ default: m.FeedbackScreen }))
);
const AcademicConfigurationPage = lazy(() =>
  import('./components/AcademicConfigurationPage').then(m => ({ default: m.AcademicConfigurationPage }))
);
const SettingsScreen = lazy(() =>
  import('./components/SettingsScreen').then(m => ({ default: m.SettingsScreen }))
);
const StudentVotingPage = lazy(() =>
  import('./components/StudentVotingPage').then(m => ({ default: m.StudentVotingPage }))
);
const StudentDashboardPage = lazy(() =>
  import('./components/StudentDashboardPage').then(m => ({ default: m.StudentDashboardPage }))
);
const BrDashboardPage = lazy(() =>
  import('./components/BrDashboardPage').then(m => ({ default: m.BrDashboardPage }))
);
const AdminVotingManagementPage = lazy(() =>
  import('./components/AdminVotingManagementPage').then(m => ({ default: m.AdminVotingManagementPage }))
);
const FacultyDashboardPage = lazy(() =>
  import('./components/FacultyDashboardPage').then(m => ({ default: m.FacultyDashboardPage }))
);
const AccountProfilePage = lazy(() =>
  import('./components/AccountProfilePage').then(m => ({ default: m.AccountProfilePage }))
);
const ValidationReportsPage = lazy(() =>
  import('./components/ValidationReportsPage').then(m => ({ default: m.ValidationReportsPage }))
);
const UniversityOnboardingModal = lazy(() =>
  import('./components/UniversityOnboardingModal').then(m => ({ default: m.UniversityOnboardingModal }))
);
const SuperAdminDashboardPage = lazy(() =>
  import('./components/SuperAdminDashboardPage').then(m => ({ default: m.SuperAdminDashboardPage }))
);
const UserManagementPage = lazy(() =>
  import('./components/UserManagementPage').then(m => ({ default: m.UserManagementPage }))
);
const DisruptionReschedulingPanel = lazy(() =>
  import('./components/DisruptionReschedulingPanel').then(m => ({ default: m.DisruptionReschedulingPanel }))
);

import {
  AuthenticatedVotingUser,
  verifyBackendSession,
  clearStoredUser,
  markSessionActive,
  isCurrentlySignedOut,
  fetchInstitutionsApi,
  fetchInstitutionWorkspace,
  getCachedWorkspaceSnapshot
} from './services/votingApi';
import {
  getCurrentSupabaseSession,
  signOutSupabase,
  subscribeSupabaseAuthChanges
} from './lib/supabaseClient';
import { institutionalStore } from './data/store';
import {
  getAuthorizedDepartmentId,
  getNormalizedUserRole,
  isDepartmentAdminRole,
  isSuperAdminRole,
  isUniversityAdminRole,
  resolveUserCohort
} from './utils/userTimetableScope';

const VALID_ROUTES: RouteType[] = [
  'home',
  'setup',
  'assignments',
  'generate',
  'rescheduling',
  'timetables',
  'validation-reports',
  'feedback',
  'academic-config',
  'settings',
  'student-dashboard',
  'student-voting',
  'student-preferences',
  'br-dashboard',
  'br-submit',
  'br-submissions',
  'br-results',
  'admin-voting',
  'admin-voting-analytics',
  'admin-br-management',
  'super-admin',
  'admin-users',
  'faculty-dashboard',
  'faculty-preferences',
  'account-settings'
];

const STUDENT_ALLOWED_ROUTES: RouteType[] = [
  'student-dashboard',
  'timetables',
  'student-voting',
  'student-preferences',
  'account-settings'
];

const BR_ALLOWED_ROUTES: RouteType[] = [
  'br-dashboard',
  'br-submit',
  'br-submissions',
  'br-results',
  'timetables',
  'account-settings'
];

const FACULTY_ALLOWED_ROUTES: RouteType[] = [
  'faculty-dashboard',
  'faculty-preferences',
  'timetables',
  'account-settings'
];

const ADMIN_ALLOWED_ROUTES: RouteType[] = [
  'home',
  'setup',
  'assignments',
  'generate',
  'rescheduling',
  'timetables',
  'validation-reports',
  'feedback',
  'academic-config',
  'settings',
  'admin-voting',
  'admin-voting-analytics',
  'admin-br-management',
  'super-admin',
  'admin-users',
  'account-settings'
];

function getNormalizedRole(user: AuthenticatedVotingUser | null): 'student' | 'br' | 'admin' | 'faculty' {
  if (!user) return 'student';
  return getNormalizedUserRole(user);
}

function getDefaultDashboardForUser(user: AuthenticatedVotingUser): RouteType {
  if (isSuperAdminRole(user)) return 'super-admin';
  const role = getNormalizedRole(user);
  if (role === 'admin') return 'home';
  if (role === 'br') return 'br-dashboard';
  if (role === 'faculty') return 'faculty-dashboard';
  return 'student-dashboard';
}

function enforceRoleRoute(route: RouteType, user: AuthenticatedVotingUser | null): RouteType {
  if (!user) return route;
  const role = getNormalizedRole(user);
  if (role === 'student') {
    return STUDENT_ALLOWED_ROUTES.includes(route) ? route : 'student-dashboard';
  }
  if (role === 'br') {
    return BR_ALLOWED_ROUTES.includes(route) ? route : 'br-dashboard';
  }
  if (role === 'faculty') {
    return FACULTY_ALLOWED_ROUTES.includes(route) ? route : 'faculty-dashboard';
  }
  if (!ADMIN_ALLOWED_ROUTES.includes(route)) {
    return getDefaultDashboardForUser(user);
  }
  if (route === 'super-admin' && !isSuperAdminRole(user)) {
    return 'home';
  }
  if (route === 'admin-users' && !isUniversityAdminRole(user)) {
    return 'home';
  }
  if ((route === 'settings' || route === 'academic-config') && isDepartmentAdminRole(user)) {
    return 'home';
  }
  return route;
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<AuthenticatedVotingUser | null>(() => {
    try {
      const saved = sessionStorage.getItem('smartgrid_user');
      const parsed: AuthenticatedVotingUser | null = saved ? JSON.parse(saved) : null;
      if (parsed?.institutionId) {
        institutionalStore.switchInstitution(parsed.institutionId);
        const cachedWs = getCachedWorkspaceSnapshot(parsed.id || parsed.email, parsed.institutionId);
        if (cachedWs) {
          institutionalStore.hydrateFromWorkspacePayload(parsed.institutionId, cachedWs, parsed.id);
        }
      }
      return parsed;
    } catch {
      return null;
    }
  });

  const [showAuthPage, setShowAuthPage] = useState(() => {
    if (typeof window === 'undefined') return false;
    const hash = window.location.hash || '';
    return hash.includes('reset-token=') || hash.includes('type=recovery');
  });
  const [supabaseRecoveryPending, setSupabaseRecoveryPending] = useState(() =>
    typeof window !== 'undefined' ? (window.location.hash || '').includes('type=recovery') : false
  );
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [setupStep, setSetupStep] = useState(0);
  const [isBootstrapping, setIsBootstrapping] = useState<boolean>(() => {
    if (currentUser?.token) {
      // Only show full-screen splash if no cached snapshot exists; otherwise render immediately and refresh in background
      if (currentUser.institutionId) {
        const hasCached = Boolean(
          getCachedWorkspaceSnapshot(currentUser.id || currentUser.email, currentUser.institutionId)
        );
        if (hasCached) return false;
      }
      return false;
    }
    if (typeof window !== 'undefined') {
      const hash = window.location.hash || '';
      const search = window.location.search || '';
      if (hash.includes('access_token=') || search.includes('code=')) {
        return true;
      }
    }
    return false;
  });
  const [bootstrapStatus, setBootstrapStatus] = useState<string>('Verifying session...');
  const [pendingOnboarding, setPendingOnboarding] = useState<{
    institutionId: string;
    institutionName: string;
    institutionCode: string;
    campusName: string;
  } | null>(null);

  // Normalize route strings
  const normalizeRoute = useCallback((r: string): RouteType => {
    if (
      r.startsWith('reset-token=') ||
      r.includes('access_token=') ||
      r.includes('type=recovery') ||
      r.includes('error=')
    ) {
      return 'home';
    }
    if (r === 'portal' || r === 'solutions') return 'home';
    if (r === 'timetable') return 'timetables';
    if (r === 'generator' || r === 'adaptive-engine') return 'generate';
    if (r === 'student-voice') return 'feedback';
    if (r === 'case-studies') return 'settings';
    return VALID_ROUTES.includes(r as RouteType) ? (r as RouteType) : 'home';
  }, []);

  const [currentRoute, setCurrentRoute] = useState<RouteType>(() => {
    const hash = window.location.hash.replace('#', '');
    const normalized = normalizeRoute(hash);
    try {
      const saved = sessionStorage.getItem('smartgrid_user');
      const parsed: AuthenticatedVotingUser | null = saved ? JSON.parse(saved) : null;
      if (parsed) {
        if (!hash || hash.startsWith('reset-token=')) {
          return getDefaultDashboardForUser(parsed);
        }
        return enforceRoleRoute(normalized, parsed);
      }
    } catch {
      // ignore
    }
    return normalized;
  });

  const isAuthenticatedRef = useRef<boolean>(Boolean(currentUser));

  const persistUser = useCallback((user: AuthenticatedVotingUser | null) => {
    if (user) {
      isAuthenticatedRef.current = true;
      markSessionActive(user);
      setCurrentUser(user);
    } else {
      isAuthenticatedRef.current = false;
      clearStoredUser();
      setCurrentUser(null);
    }
  }, []);

  // Safe background sync that NEVER resurrects a signed-out session and avoids redundant re-renders
  const handleSyncAuthenticatedUser = useCallback((user: AuthenticatedVotingUser) => {
    if (!isAuthenticatedRef.current || isCurrentlySignedOut()) {
      return;
    }
    try {
      sessionStorage.setItem('smartgrid_user', JSON.stringify(user));
    } catch {
      // Ignore storage errors
    }
    setCurrentUser(prev => {
      if (!prev || !isAuthenticatedRef.current || isCurrentlySignedOut()) {
        return null;
      }
      const unchanged =
        prev.id === user.id &&
        prev.email === user.email &&
        prev.name === user.name &&
        prev.role === user.role &&
        prev.systemRole === user.systemRole &&
        prev.institutionId === user.institutionId &&
        prev.departmentId === user.departmentId &&
        prev.institutionActive === user.institutionActive &&
        prev.onboardingCompleted === user.onboardingCompleted &&
        prev.batchId === user.batchId &&
        prev.batchCode === user.batchCode &&
        prev.section === user.section &&
        prev.registrationNumber === user.registrationNumber &&
        prev.brGenderRole === user.brGenderRole;
      return unchanged ? prev : user;
    });
  }, []);

  // Synchronize user's batch/cohort with the timetable viewer
  const syncUserCohortInStore = useCallback((user: AuthenticatedVotingUser | null) => {
    if (!user?.batchCode) return;
    const state = institutionalStore.get();
    const matchedGroup = resolveUserCohort(user, state.studentGroups);
    if (matchedGroup) {
      institutionalStore.setSelectedClassGroupId(matchedGroup.id);
    }
  }, []);

  // Hydrate institution list + full relational Supabase workspace cleanly (stale-while-revalidate + parallel)
  const hydrateBackendWorkspace = useCallback(async (user: AuthenticatedVotingUser | null) => {
    const instId = user?.institutionId || institutionalStore.getCurrentInstitutionId();
    const cachedSnapshot =
      user?.token && instId
        ? getCachedWorkspaceSnapshot(user.id || user.email, instId)
        : null;
    const alreadyHydratedForInst =
      Boolean(instId) && institutionalStore.getWorkspaceLoadState().hydratedInstitutionId === instId;

    if (cachedSnapshot && !alreadyHydratedForInst && instId) {
      institutionalStore.hydrateFromWorkspacePayload(instId, cachedSnapshot, user?.id);
    } else if (!alreadyHydratedForInst) {
      institutionalStore.setWorkspaceLoadState({ isLoading: true, error: null });
    }

    try {
      const [remoteInsts, workspace] = await Promise.all([
        fetchInstitutionsApi(user?.token),
        user?.token && instId ? fetchInstitutionWorkspace(user, instId) : Promise.resolve(null)
      ]);
      if (remoteInsts.length > 0) {
        institutionalStore.registerRemoteInstitutions(
          remoteInsts.map(r => ({
            ...r,
            campusName: r.campusName || 'Main Campus'
          })),
          Boolean(user?.token)
        );
      }
      if (workspace && instId) {
        institutionalStore.hydrateFromWorkspacePayload(instId, workspace, user?.id);
      } else {
        institutionalStore.setWorkspaceLoadState({ isLoading: false, error: null });
      }
    } catch (err: any) {
      const errMessage = err?.message || 'Unable to load institutional workspace from Supabase.';
      institutionalStore.setWorkspaceLoadState({ isLoading: false, error: errMessage });
      if (user?.token) {
        showAppPopup({
          variant: 'error',
          title: 'Workspace Sync Failed',
          message: errMessage
        });
      }
    }
    if (user) {
      syncUserCohortInStore(user);
    }
  }, [syncUserCohortInStore]);

  // Verify stored token or active Supabase Auth session against backend on initial mount
  useEffect(() => {
    let cancelled = false;

    const restoreSession = async () => {
      const hash = typeof window !== 'undefined' ? window.location.hash || '' : '';
      if (hash.includes('type=recovery')) {
        setSupabaseRecoveryPending(true);
        setShowAuthPage(true);
        setIsBootstrapping(false);
        return;
      }

      setBootstrapStatus('Verifying session...');
      const supaSession = await getCurrentSupabaseSession().catch(() => null);
      if (cancelled || isCurrentlySignedOut()) return;

      const candidateToken = supaSession?.access_token || currentUser?.token || '';
      if (!candidateToken) {
        if (currentUser) {
          persistUser(null);
        }
        setIsBootstrapping(false);
        return;
      }

      // Run session verification and workspace hydration in parallel when user/institution is already known
      const preHydratePromise =
        currentUser?.institutionId
          ? hydrateBackendWorkspace({ ...currentUser, token: candidateToken })
          : Promise.resolve();

      const [verifiedUser] = await Promise.all([
        verifyBackendSession(candidateToken),
        preHydratePromise
      ]);
      if (cancelled || isCurrentlySignedOut()) return;

      if (!verifiedUser) {
        persistUser(null);
        institutionalStore.resetWorkspaceSession();
        setShowAuthPage(false);
        if (window.location.hash && !window.location.hash.includes('reset-token=')) {
          window.location.hash = '';
        }
      } else {
        const needsRehydrate =
          !currentUser?.institutionId ||
          verifiedUser.institutionId !== currentUser.institutionId ||
          verifiedUser.id !== currentUser.id;
        if (verifiedUser.institutionId) {
          institutionalStore.switchInstitution(verifiedUser.institutionId);
        }
        persistUser(verifiedUser);
        syncUserCohortInStore(verifiedUser);
        setShowAuthPage(false);
        setCurrentRoute(prev => {
          const safeRoute = enforceRoleRoute(prev, verifiedUser);
          if (safeRoute !== prev) {
            window.location.hash = safeRoute;
          }
          return safeRoute;
        });
        if (needsRehydrate) {
          setBootstrapStatus('Loading university workspace...');
          await hydrateBackendWorkspace(verifiedUser);
        }
      }
    };

    void restoreSession().finally(() => {
      if (!cancelled) {
        setIsBootstrapping(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribe to Supabase Auth state changes (email confirmation sign-in, token refresh, recovery, sign-out)
  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};

    void subscribeSupabaseAuthChanges(async (event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setSupabaseRecoveryPending(true);
        setShowAuthPage(true);
        return;
      }
      if (event === 'SIGNED_OUT') {
        if (isAuthenticatedRef.current) {
          isAuthenticatedRef.current = false;
          clearStoredUser();
          institutionalStore.resetWorkspaceSession();
          setCurrentUser(null);
          setShowAuthPage(false);
        }
        return;
      }
      if (event === 'TOKEN_REFRESHED' && session?.access_token && isAuthenticatedRef.current) {
        setCurrentUser(prev => {
          if (!prev) return prev;
          const updated = { ...prev, token: session.access_token };
          try {
            sessionStorage.setItem('smartgrid_user', JSON.stringify(updated));
          } catch {
            // ignore storage errors
          }
          return updated;
        });
        return;
      }
      if (
        event === 'SIGNED_IN' &&
        session?.access_token &&
        !isAuthenticatedRef.current &&
        !isCurrentlySignedOut()
      ) {
        const hash = typeof window !== 'undefined' ? window.location.hash || '' : '';
        if (hash.includes('type=recovery')) {
          setSupabaseRecoveryPending(true);
          setShowAuthPage(true);
          return;
        }
        const verifiedUser = await verifyBackendSession(session.access_token);
        if (!active || !verifiedUser || isAuthenticatedRef.current || isCurrentlySignedOut()) {
          return;
        }
        if (verifiedUser.institutionId) {
          institutionalStore.switchInstitution(verifiedUser.institutionId);
        }
        persistUser(verifiedUser);
        syncUserCohortInStore(verifiedUser);
        setShowAuthPage(false);
        const targetRoute = getDefaultDashboardForUser(verifiedUser);
        setCurrentRoute(targetRoute);
        window.location.hash = targetRoute;
        void hydrateBackendWorkspace(verifiedUser);
      }
    }).then(unsub => {
      if (active) {
        unsubscribe = unsub;
      } else {
        unsub();
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [hydrateBackendWorkspace, persistUser, syncUserCohortInStore]);

  // Enforce role-based route protection on hash change or user role change
  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.replace('#', '');
      if (hash.startsWith('reset-token=')) {
        if (!currentUser) {
          setShowAuthPage(true);
        }
        return;
      }
      const normalized = normalizeRoute(hash);
      if (currentUser) {
        const safeRoute = enforceRoleRoute(normalized, currentUser);
        setCurrentRoute(safeRoute);
        if (safeRoute !== normalized) {
          window.location.hash = safeRoute;
        }
      } else {
        setCurrentRoute(normalized);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [currentUser, normalizeRoute]);

  const handleOpenAuth = (mode: 'signin' | 'signup' = 'signin') => {
    setAuthMode(mode);
    setShowAuthPage(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLogin = (
    user: AuthenticatedVotingUser,
    options?: {
      launchOnboardingModal?: boolean;
      institutionId?: string;
      institutionName?: string;
      institutionCode?: string;
      campusName?: string;
    }
  ) => {
    if (!user || typeof user !== 'object') {
      throw new Error('Authentication failed: no valid user session was returned.');
    }
    const resolvedInstId = user.institutionId || options?.institutionId || '';
    const normalizedUser =
      resolvedInstId && !user.institutionId ? { ...user, institutionId: resolvedInstId } : user;
    if (normalizedUser.institutionId) {
      institutionalStore.switchInstitution(normalizedUser.institutionId);
    }
    persistUser(normalizedUser);
    syncUserCohortInStore(normalizedUser);
    void hydrateBackendWorkspace(normalizedUser);
    setShowAuthPage(false);
    if (options?.launchOnboardingModal && options.institutionId) {
      setPendingOnboarding({
        institutionId: options.institutionId,
        institutionName: options.institutionName || user.institution || '',
        institutionCode: options.institutionCode || 'UNIV',
        campusName: options.campusName || 'Main Campus'
      });
    }
    const initialRoute = getDefaultDashboardForUser(user);
    setCurrentRoute(initialRoute);
    window.location.hash = initialRoute;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSwitchUser = (user: AuthenticatedVotingUser) => {
    if (user.institutionId) {
      institutionalStore.switchInstitution(user.institutionId);
    }
    persistUser(user);
    syncUserCohortInStore(user);
    void hydrateBackendWorkspace(user);
    const safeRoute = enforceRoleRoute(currentRoute, user);
    setCurrentRoute(safeRoute);
    window.location.hash = safeRoute;
  };

  const handleSignOut = () => {
    isAuthenticatedRef.current = false;
    clearStoredUser();
    void signOutSupabase();
    institutionalStore.resetWorkspaceSession();
    setCurrentUser(null);
    setSupabaseRecoveryPending(false);
    setShowAuthPage(false);
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNavigate = (route: RouteType) => {
    const normalized = normalizeRoute(route);
    const safeRoute = currentUser ? enforceRoleRoute(normalized, currentUser) : normalized;
    setCurrentRoute(safeRoute);
    window.location.hash = safeRoute;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenSetupStep = (stepIdx: number) => {
    if (getNormalizedRole(currentUser) !== 'admin') {
      handleNavigate(getDefaultDashboardForUser(currentUser!));
      return;
    }
    setSetupStep(stepIdx);
    handleNavigate('setup');
  };

  const handleSwitchUniversityWorkspace = (instId: string) => {
    if (!currentUser || !instId) return;
    institutionalStore.switchInstitution(instId);
    const updatedUser: AuthenticatedVotingUser = {
      ...currentUser,
      institutionId: instId
    };
    persistUser(updatedUser);
    void hydrateBackendWorkspace(updatedUser);
    handleNavigate('home');
  };

  const handleOpenOnboardingForInstitution = (instId: string) => {
    if (!instId) return;
    institutionalStore.switchInstitution(instId);
    const matched = institutionalStore.getAvailableInstitutions().find(i => i.id === instId);
    setPendingOnboarding({
      institutionId: instId,
      institutionName: matched?.name || 'University Workspace',
      institutionCode: matched?.code || 'UNIV',
      campusName: matched?.campusName || 'Main Campus'
    });
  };

  // 0. Branded Initial App Loading Screen while resolving auth, role, and initial workspace
  if (isBootstrapping) {
    return (
      <MotionConfig reducedMotion="user">
        <AnimatePresence mode="wait">
          <AppLoadingScreen statusLabel={bootstrapStatus} />
        </AnimatePresence>
        <ToastPopupHost />
      </MotionConfig>
    );
  }

  // 1. If user is NOT logged in:
  if (!currentUser) {
    return (
      <MotionConfig reducedMotion="user">
        <AnimatePresence mode="wait" initial={false}>
          {showAuthPage ? (
            <motion.div
              key="auth-view"
              initial={{ opacity: 0, y: 10, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.99 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              <AuthPage
                initialMode={authMode}
                initialSupabaseRecovery={supabaseRecoveryPending}
                onLogin={(user, options) => {
                  setSupabaseRecoveryPending(false);
                  handleLogin(user, options);
                }}
                onCancel={() => {
                  setSupabaseRecoveryPending(false);
                  setShowAuthPage(false);
                }}
              />
            </motion.div>
          ) : (
            <motion.div
              key="landing-view"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              <PublicLandingPage onOpenAuth={handleOpenAuth} />
            </motion.div>
          )}
        </AnimatePresence>
        <ToastPopupHost />
      </MotionConfig>
    );
  }

  const normalizedRole = getNormalizedRole(currentUser);
  const isAdmin = normalizedRole === 'admin';
  const isBr = normalizedRole === 'br';
  const isStudent = normalizedRole === 'student';
  const isFaculty = normalizedRole === 'faculty';

  // Ensure active route is strictly permitted for current user's verified role
  const effectiveRoute = enforceRoleRoute(currentRoute, currentUser);

  // 2. Authenticated App Workspace with Role-Isolated Dashboards & Navigation
  return (
    <MotionConfig reducedMotion="user">
    <AuthenticatedLayout
      activeRoute={effectiveRoute}
      setupStep={setupStep}
      onNavigate={handleNavigate}
      onOpenSetupStep={handleOpenSetupStep}
      onSignOut={handleSignOut}
      onOpenAuth={handleOpenAuth}
      currentUser={currentUser}
      onSwitchUser={handleSwitchUser}
      onRetryWorkspaceSync={() => {
        if (currentUser) void hydrateBackendWorkspace(currentUser);
      }}
      onOnboardingCompleted={newInstId => {
        if (currentUser?.token) {
          void verifyBackendSession(currentUser.token).then(u => {
            if (u) handleSyncAuthenticatedUser(u);
          });
          void hydrateBackendWorkspace({ ...currentUser, institutionId: newInstId });
        }
      }}
    >
      <Suspense fallback={<PageSkeleton />}>
      {/* =========================================================
          SUPER ADMIN CONSOLE & MULTI-UNIVERSITY WORKSPACE MANAGEMENT
         ========================================================= */}
      {isSuperAdminRole(currentUser) && effectiveRoute === 'super-admin' && (
        <SuperAdminDashboardPage
          currentUser={currentUser}
          activeInstitutionId={institutionalStore.getCurrentInstitutionId()}
          onSwitchWorkspace={handleSwitchUniversityWorkspace}
          onOpenOnboarding={handleOpenOnboardingForInstitution}
        />
      )}

      {isUniversityAdminRole(currentUser) && effectiveRoute === 'admin-users' && (
        <UserManagementPage currentUser={currentUser} />
      )}

      {/* =========================================================
          ADMIN-ONLY PAGES (Strictly Blocked for Students & BRs)
         ========================================================= */}
      {isAdmin && effectiveRoute === 'home' && (
        <HomeScreen
          onNavigate={handleNavigate}
          onOpenSetupStep={handleOpenSetupStep}
          currentUser={currentUser}
        />
      )}

      {isAdmin && effectiveRoute === 'setup' && (
        <SetupFlow
          initialStep={setupStep}
          onStepChange={setSetupStep}
          onNavigate={handleNavigate}
          currentUser={currentUser}
        />
      )}

      {isAdmin && effectiveRoute === 'assignments' && (
        <CourseAssignmentsWorkspace
          currentUser={currentUser}
          onNavigate={handleNavigate}
        />
      )}

      {isAdmin && effectiveRoute === 'generate' && (
        <GenerateScreen onNavigate={handleNavigate} currentUser={currentUser} />
      )}

      {isAdmin && effectiveRoute === 'rescheduling' && (
        <div className="space-y-6">
          <PageHeader
            title="Disruption Rescheduling"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => handleNavigate('timetables')}>
                  Timetable Matrix
                </Button>
                <Button variant="secondary" size="sm" onClick={() => handleNavigate('validation-reports')}>
                  Validation Reports
                </Button>
              </div>
            }
          />
          <DisruptionReschedulingPanel
            currentUser={currentUser}
            selectedDeptId={
              isDepartmentAdminRole(currentUser) && getAuthorizedDepartmentId(currentUser)
                ? getAuthorizedDepartmentId(currentUser)
                : 'ALL'
            }
            onApprovedRefresh={() => {
              if (currentUser) void hydrateBackendWorkspace(currentUser);
            }}
          />
        </div>
      )}

      {isAdmin && effectiveRoute === 'validation-reports' && (
        <ValidationReportsPage currentUser={currentUser} onNavigate={handleNavigate} />
      )}

      {isAdmin && effectiveRoute === 'feedback' && (
        <FeedbackScreen onNavigate={handleNavigate} currentUser={currentUser} />
      )}

      {isUniversityAdminRole(currentUser) && effectiveRoute === 'academic-config' && (
        <AcademicConfigurationPage
          onNavigate={handleNavigate}
          currentUser={currentUser}
          onSwitchUser={handleSwitchUser}
        />
      )}

      {isUniversityAdminRole(currentUser) && effectiveRoute === 'settings' && (
        <SettingsScreen
          onNavigate={handleNavigate}
          currentUser={currentUser}
          onSwitchUser={handleSwitchUser}
        />
      )}

      {isAdmin &&
        (effectiveRoute === 'admin-voting' ||
          effectiveRoute === 'admin-voting-analytics' ||
          effectiveRoute === 'admin-br-management') && (
          <AdminVotingManagementPage
            currentUser={currentUser}
            initialSubView={
              effectiveRoute === 'admin-br-management'
                ? 'br-management'
                : effectiveRoute === 'admin-voting-analytics'
                ? 'analytics'
                : 'voting'
            }
            onSwitchUser={handleSwitchUser}
          />
        )}

      {/* =========================================================
          STUDENT-ONLY DASHBOARD, VOTING & PREFERENCES
         ========================================================= */}
      {isStudent &&
        (effectiveRoute === 'student-dashboard' || effectiveRoute === 'student-preferences') && (
          <StudentDashboardPage
            currentUser={currentUser}
            subView={effectiveRoute === 'student-preferences' ? 'preferences' : 'dashboard'}
            onNavigate={handleNavigate}
            onUserSynced={handleSyncAuthenticatedUser}
          />
        )}

      {isStudent && effectiveRoute === 'student-voting' && (
        <StudentVotingPage currentUser={currentUser} onUserSynced={handleSyncAuthenticatedUser} />
      )}

      {/* =========================================================
          BATCH REPRESENTATIVE (BR) DASHBOARD, SUBMIT, SUBMISSIONS & RESULTS
         ========================================================= */}
      {isBr &&
        (effectiveRoute === 'br-dashboard' ||
          effectiveRoute === 'br-submit' ||
          effectiveRoute === 'br-submissions' ||
          effectiveRoute === 'br-results') && (
          <BrDashboardPage
            currentUser={currentUser}
            initialSubView={
              effectiveRoute === 'br-submit'
                ? 'submit'
                : effectiveRoute === 'br-submissions'
                ? 'submissions'
                : effectiveRoute === 'br-results'
                ? 'results'
                : 'dashboard'
            }
            onUserSynced={handleSyncAuthenticatedUser}
          />
        )}

      {/* =========================================================
          FACULTY-ONLY DASHBOARD & AVAILABILITY PREFERENCES
         ========================================================= */}
      {isFaculty &&
        (effectiveRoute === 'faculty-dashboard' || effectiveRoute === 'faculty-preferences') && (
          <FacultyDashboardPage
            currentUser={currentUser}
            subView={effectiveRoute === 'faculty-preferences' ? 'preferences' : 'dashboard'}
            onNavigate={handleNavigate}
            onUserSynced={handleSyncAuthenticatedUser}
          />
        )}

      {/* =========================================================
          SHARED ROLE-SCOPED PAGES: TIMETABLES & ACCOUNT PROFILE
         ========================================================= */}
      {effectiveRoute === 'timetables' && (
        <TimetableMatrix
          onNavigate={handleNavigate}
          currentUser={currentUser}
          onSignOut={handleSignOut}
          hideNav={true}
        />
      )}

      {effectiveRoute === 'account-settings' && (
        <AccountProfilePage
          currentUser={currentUser}
          onUserUpdated={handleSyncAuthenticatedUser}
          onSignOut={handleSignOut}
        />
      )}

      {pendingOnboarding && isAdmin && (
        <UniversityOnboardingModal
          existingInstitutionId={pendingOnboarding.institutionId}
          initialName={pendingOnboarding.institutionName}
          initialCode={pendingOnboarding.institutionCode}
          initialCampusName={pendingOnboarding.campusName}
          initialRegistrarName={currentUser.name}
          initialRegistrarEmail={currentUser.email}
          onClose={() => setPendingOnboarding(null)}
          onCompleted={newInstId => {
            institutionalStore.switchInstitution(newInstId);
            setPendingOnboarding(null);
            if (currentUser) {
              if (currentUser.token) {
                void verifyBackendSession(currentUser.token).then(u => {
                  if (u) handleSyncAuthenticatedUser(u);
                });
              }
              void hydrateBackendWorkspace({ ...currentUser, institutionId: newInstId });
            }
          }}
        />
      )}
      </Suspense>
    </AuthenticatedLayout>
    <ToastPopupHost />
    </MotionConfig>
  );
}
