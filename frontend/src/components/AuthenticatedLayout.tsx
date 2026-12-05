import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RouteType } from './SmartGridNav';
import { SmartGridLogo } from './SmartGridLogo';
import {
  Home,
  Calendar,
  Sparkles,
  BookOpen,
  Sliders,
  BarChart3,
  Settings,
  LogOut,
  ChevronDown,
  Menu,
  X,
  Users,
  DoorOpen,
  GraduationCap,
  Clock,
  UserCheck,
  Bell,
  HelpCircle,
  Info,
  History,
  RotateCcw,
  Vote,
  FileCheck2,
  ShieldCheck,
  User,
  Upload,
  Check,
  Loader2,
  Building2
} from 'lucide-react';
import { useInstitutionalData, institutionalStore, useWorkspaceLoadState } from '../data/store';
import { computeAcademicScheduleConfig } from '../types/institutional';
import {
  getAuthorizedDepartmentId,
  getNormalizedUserRole,
  isCatalogManagerRole,
  isDepartmentAdminRole,
  isManagerRole,
  isSuperAdminRole,
  isUniversityAdminRole
} from '../utils/userTimetableScope';
import {
  AuthenticatedVotingUser,
  fetchNotificationsBackend,
  markNotificationReadBackend,
  fetchInstitutionsApi,
  updateSemesterBackend,
  resetInstitutionWorkspaceBackend
} from '../services/votingApi';
import { UniversityOnboardingModal } from './UniversityOnboardingModal';
import { DataImportWizard } from './DataImportWizard';
import { GlobalSearch } from './GlobalSearch';
import { showAppPopup } from './ToastPopupHost';
import { InlineButtonLoader } from './loading';
import { Breadcrumbs, Button, FlowerMark, StatusCard } from './ui';

interface AuthenticatedLayoutProps {
  activeRoute: RouteType;
  setupStep?: number;
  onNavigate: (route: RouteType) => void;
  onOpenSetupStep?: (stepIdx: number) => void;
  onSignOut: () => void;
  onOpenAuth?: (mode?: 'signin' | 'signup') => void;
  currentUser: AuthenticatedVotingUser;
  onSwitchUser?: (user: AuthenticatedVotingUser) => void;
  onRetryWorkspaceSync?: () => void;
  onOnboardingCompleted?: (institutionId: string) => void;
  children: React.ReactNode;
}

type UtilityPanelType = 'notifications' | 'help' | 'info' | 'profile' | null;
type InsightSubView = 'analytics' | 'history';

export const AuthenticatedLayout: React.FC<AuthenticatedLayoutProps> = ({
  activeRoute,
  setupStep = 0,
  onNavigate,
  onOpenSetupStep,
  onSignOut,
  currentUser,
  onRetryWorkspaceSync,
  onOnboardingCompleted,
  children
}) => {
  const storeSnapshot = useInstitutionalData();
  const workspaceLoadState = useWorkspaceLoadState();
  const [togglingTermId, setTogglingTermId] = useState<string | null>(null);
  const [isResettingWorkspace, setIsResettingWorkspace] = useState(false);
  const activeTiming = computeAcademicScheduleConfig(storeSnapshot.timeStructure);
  const mainScrollRef = useRef<HTMLDivElement>(null);

  const isSuperAdmin = isSuperAdminRole(currentUser);
  const isUniversityAdmin = isUniversityAdminRole(currentUser);
  const isCatalogManager = isCatalogManagerRole(currentUser);
  const isDeptAdmin = isDepartmentAdminRole(currentUser);
  const isAdminRole = isManagerRole(currentUser);
  const normalizedRole = getNormalizedUserRole(currentUser);
  const isBrRole = normalizedRole === 'br';
  const isStudentRole = normalizedRole === 'student';
  const isFacultyRole = normalizedRole === 'faculty';
  const authorizedDeptId = getAuthorizedDepartmentId(currentUser);
  const authorizedDept = storeSnapshot.departments.find(d => d.id === authorizedDeptId);

  const homeRouteForRole: RouteType = isSuperAdmin
    ? 'super-admin'
    : isStudentRole
    ? 'student-dashboard'
    : isBrRole
    ? 'br-dashboard'
    : isFacultyRole
    ? 'faculty-dashboard'
    : 'home';

  const [secondaryOpen, setSecondaryOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('smartgrid_sidebar_collapsed');
      if (saved !== null) {
        return saved !== 'true';
      }
      if (typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerWidth < 1024) {
        return false;
      }
      return true;
    } catch {
      return true;
    }
  });

  const handleToggleSidebar = () => {
    setSecondaryOpen(prev => {
      const next = !prev;
      try {
        localStorage.setItem('smartgrid_sidebar_collapsed', String(!next));
      } catch {}
      return next;
    });
  };

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [termDropdownOpen, setTermDropdownOpen] = useState(false);
  const [activeUtilityPanel, setActiveUtilityPanel] = useState<UtilityPanelType>(null);
  const [activeInsightSubView, setActiveInsightSubView] = useState<InsightSubView>(() => {
    try {
      const saved = sessionStorage.getItem('smartgrid_insight_tab');
      if (saved === 'analytics' || saved === 'history') {
        return saved;
      }
      if (saved === 'optimization') {
        return 'history';
      }
    } catch {}
    return 'analytics';
  });

  useEffect(() => {
    const handleInsightEvent = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail === 'analytics' || custom.detail === 'history') {
        setActiveInsightSubView(custom.detail);
        if (mainScrollRef.current) {
          mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } else if (custom.detail === 'optimization') {
        setActiveInsightSubView('history');
        if (mainScrollRef.current) {
          mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    };
    window.addEventListener('smartgrid:insight-tab', handleInsightEvent);
    return () => window.removeEventListener('smartgrid:insight-tab', handleInsightEvent);
  }, []);

  const [showOnboardingModal, setShowOnboardingModal] = useState(false);
  const [showImportWizard, setShowImportWizard] = useState(false);

  const currentInstitutionId =
    currentUser.institutionId || institutionalStore.getCurrentInstitutionId();

  interface UiNotificationItem {
    id: string;
    title: string;
    detail: string;
    time: string;
    unread: boolean;
    fromBackend?: boolean;
  }

  const [notifications, setNotifications] = useState<UiNotificationItem[]>([]);

  const loadNotifications = React.useCallback(async () => {
    if (!currentUser?.token) return;
    try {
      const rows = await fetchNotificationsBackend(currentUser);
      if (Array.isArray(rows) && rows.length > 0) {
        setNotifications(
          rows.map(r => ({
            id: r.id,
            title: r.title,
            detail: r.message,
            time: r.created_at ? new Date(r.created_at).toLocaleDateString() : 'Recent',
            unread: !r.is_read,
            fromBackend: true
          }))
        );
      }
    } catch {
      // Keep current notification state if backend is offline
    }
  }, [currentUser]);

  useEffect(() => {
    void loadNotifications();
    fetchInstitutionsApi(currentUser?.token)
      .then(list => {
        if (list.length > 0) {
          institutionalStore.registerRemoteInstitutions(list, Boolean(currentUser?.token));
        }
      })
      .catch(() => {});
  }, [loadNotifications, currentUser?.token]);

  useEffect(() => {
    if (activeUtilityPanel === 'notifications') {
      void loadNotifications();
    }
  }, [activeUtilityPanel, loadNotifications]);

  const handleMarkNotificationRead = (notifId: string, fromBackend?: boolean) => {
    setNotifications(prev =>
      prev.map(n => (n.id === notifId ? { ...n, unread: false } : n))
    );
    if (fromBackend && currentUser?.token) {
      void markNotificationReadBackend(currentUser, notifId).catch(() => {});
    }
  };

  const handleMarkAllNotificationsRead = () => {
    const backendUnread = notifications.filter(n => n.unread && n.fromBackend);
    setNotifications(prev => prev.map(n => ({ ...n, unread: false })));
    if (currentUser?.token) {
      backendUnread.forEach(n => {
        void markNotificationReadBackend(currentUser, n.id).catch(() => {});
      });
    }
  };

  const unreadCount = notifications.filter(n => n.unread).length;

  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeRoute, setupStep, activeInsightSubView]);

  const activeTermsList = storeSnapshot.terms.filter(t => t.status === 'active');
  const activeTermObj = activeTermsList[0] || storeSnapshot.terms[0];
  const activeTerm =
    activeTermsList.length > 0
      ? activeTermsList.map(t => t.name).join(' + ')
      : activeTermObj?.name || 'Configured Semester';
  const institutionName =
    storeSnapshot.institutionProfile?.name || currentUser.institution || 'University Workspace';

  const handleToggleTermActive = async (termId: string) => {
    if (!isUniversityAdmin || togglingTermId) return;
    const term = storeSnapshot.terms.find(t => t.id === termId);
    const nextStatus = term?.status === 'active' ? 'draft' : 'active';
    if (!currentUser?.token) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to update academic terms in Supabase.',
        variant: 'error'
      });
      return;
    }
    setTogglingTermId(termId);
    try {
      await updateSemesterBackend(currentUser, termId, {
        status: nextStatus,
        isActive: nextStatus === 'active'
      });
      institutionalStore.toggleTermActiveStatus(termId);
    } catch (err: any) {
      showAppPopup({
        title: 'Term Update Failed',
        message: err?.message || 'Unable to update semester status in Supabase.',
        variant: 'error'
      });
    } finally {
      setTogglingTermId(null);
    }
  };

  const scheduledCount = storeSnapshot.sections.filter(s => Boolean(s.assignedSlot)).length;
  const totalSections = storeSnapshot.sections.length;

  const openSetup = (stepIdx: number) => {
    if (!isAdminRole) return;
    setActiveUtilityPanel(null);
    if (onOpenSetupStep) {
      onOpenSetupStep(stepIdx);
    } else {
      onNavigate('setup');
    }
    setMobileDrawerOpen(false);
  };

  const openInsightSection = (subView: InsightSubView, _elementId?: string) => {
    if (!isAdminRole) return;
    setActiveUtilityPanel(null);
    setActiveInsightSubView(subView);
    try {
      sessionStorage.setItem('smartgrid_insight_tab', subView);
      window.dispatchEvent(new CustomEvent('smartgrid:insight-tab', { detail: subView }));
    } catch {}
    onNavigate('feedback');
    setMobileDrawerOpen(false);
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // =========================================================
  // DYNAMIC ROLE-BASED NAVIGATION GROUPS
  // Strictly separate menus for Students, BRs, and Admins
  // One main feature = one sidebar destination (no duplicate internal tabs)
  // =========================================================
  type NavGroupItem = {
    id: string;
    code: string;
    heading: string;
    items: Array<{
      id: string;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      meta?: string;
      metaAccent?: boolean;
      isActive: boolean;
      onClick: () => void;
    }>;
  };

  const studentNavigationGroups: NavGroupItem[] = [
    {
      id: 'group-student-workspace',
      code: '01',
      heading: 'STUDENT WORKSPACE',
      items: [
        {
          id: 'nav-student-dashboard',
          label: 'Student Dashboard',
          icon: Home,
          isActive: activeRoute === 'student-dashboard',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('student-dashboard');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-student-timetable',
          label: 'My Timetable',
          icon: Calendar,
          meta:
            currentUser.batchCode && currentUser.section
              ? `${currentUser.batchCode} · ${currentUser.section.replace(/section\s*/i, '').trim()}`
              : currentUser.batchCode || 'Schedule',
          metaAccent: true,
          isActive: activeRoute === 'timetables',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('timetables');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-student-voting',
          label: 'Student Voting',
          icon: Vote,
          meta: 'Polls',
          metaAccent: true,
          isActive: activeRoute === 'student-voting',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('student-voting');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-student-preferences',
          label: 'My Preferences',
          icon: Sliders,
          isActive: activeRoute === 'student-preferences',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('student-preferences');
            setMobileDrawerOpen(false);
          }
        }
      ]
    },
    {
      id: 'group-student-account',
      code: '02',
      heading: 'ACCOUNT',
      items: [
        {
          id: 'nav-account-settings',
          label: 'Account Profile',
          icon: User,
          isActive: activeRoute === 'account-settings',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('account-settings');
            setMobileDrawerOpen(false);
          }
        }
      ]
    }
  ];

  const brNavigationGroups: NavGroupItem[] = [
    {
      id: 'group-br-workspace',
      code: '01',
      heading: 'REPRESENTATIVE WORKSPACE',
      items: [
        {
          id: 'nav-br-dashboard',
          label: 'BR Workspace',
          icon: Home,
          meta: currentUser.batchCode || 'BR',
          metaAccent: true,
          isActive:
            activeRoute === 'br-dashboard' ||
            activeRoute === 'br-submit' ||
            activeRoute === 'br-submissions' ||
            activeRoute === 'br-results',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('br-dashboard');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-br-timetable',
          label: 'Batch Timetable',
          icon: Calendar,
          meta: currentUser.batchCode || 'Grid',
          isActive: activeRoute === 'timetables',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('timetables');
            setMobileDrawerOpen(false);
          }
        }
      ]
    },
    {
      id: 'group-br-account',
      code: '02',
      heading: 'ACCOUNT',
      items: [
        {
          id: 'nav-br-account',
          label: 'Account Profile',
          icon: User,
          isActive: activeRoute === 'account-settings',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('account-settings');
            setMobileDrawerOpen(false);
          }
        }
      ]
    }
  ];

  const adminNavigationGroups: NavGroupItem[] = [
    {
      id: 'group-workspace',
      code: '01',
      heading: 'WORKSPACE',
      items: [
        ...(isSuperAdmin
          ? [
              {
                id: 'nav-super-admin',
                label: 'Super Admin Console',
                icon: Building2,
                meta: 'Platform',
                metaAccent: true,
                isActive: activeRoute === 'super-admin',
                onClick: () => {
                  setActiveUtilityPanel(null);
                  onNavigate('super-admin');
                  setMobileDrawerOpen(false);
                }
              }
            ]
          : []),
        {
          id: 'nav-dashboard',
          label: 'Dashboard',
          icon: Home,
          isActive: activeRoute === 'home',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('home');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-generate',
          label: 'Generate Schedule',
          icon: Sparkles,
          isActive: activeRoute === 'generate',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('generate');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-timetable',
          label: 'My Timetable',
          icon: Calendar,
          meta: `${scheduledCount}/${totalSections}`,
          metaAccent: true,
          isActive: activeRoute === 'timetables',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('timetables');
            setMobileDrawerOpen(false);
          }
        }
      ]
    },
    {
      id: 'group-academic',
      code: '02',
      heading: 'ACADEMIC MANAGEMENT',
      items: [
        ...(isCatalogManager
          ? [
              {
                id: 'nav-rooms',
                label: 'Rooms & Laboratories',
                icon: DoorOpen,
                meta: String(storeSnapshot.rooms.length),
                isActive: activeRoute === 'setup' && setupStep === 1,
                onClick: () => openSetup(1)
              }
            ]
          : []),
        {
          id: 'nav-classes-sections',
          label: 'Classes & Sections',
          icon: GraduationCap,
          meta: String(storeSnapshot.studentGroups.length),
          isActive:
            activeRoute === 'setup' &&
            (setupStep === 4 || setupStep === 5 || setupStep === 0),
          onClick: () => openSetup(4)
        },
        {
          id: 'nav-instructors',
          label: 'Instructors',
          icon: Users,
          meta: String(storeSnapshot.instructors.length),
          isActive:
            activeRoute === 'setup' && (setupStep === 3 || setupStep === 6),
          onClick: () => openSetup(3)
        },
        {
          id: 'nav-courses',
          label: 'Courses',
          icon: BookOpen,
          meta: String(storeSnapshot.courses.length),
          isActive: activeRoute === 'setup' && setupStep === 2,
          onClick: () => openSetup(2)
        },
        {
          id: 'nav-course-assignments',
          label: 'Course Assignments',
          icon: UserCheck,
          meta: `${storeSnapshot.sections.filter(s => !s.instructorId && !(s.sessionType === 'Lab' && s.labEngineerId)).length || 'Ready'}`,
          metaAccent: storeSnapshot.sections.some(s => !s.instructorId && !(s.sessionType === 'Lab' && s.labEngineerId)),
          isActive: activeRoute === 'assignments',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('assignments');
            setMobileDrawerOpen(false);
          }
        }
      ]
    },
    {
      id: 'group-analytics',
      code: '03',
      heading: 'ANALYTICS & OPTIMIZATION',
      items: [
        {
          id: 'nav-analytics',
          label: 'Schedule Analytics',
          icon: BarChart3,
          isActive: activeRoute === 'feedback' && activeInsightSubView === 'analytics',
          onClick: () => openInsightSection('analytics', 'insights-analytics')
        },
        {
          id: 'nav-validation-reports',
          label: 'Validation & Reports',
          icon: FileCheck2,
          meta: 'Audit',
          metaAccent: true,
          isActive: activeRoute === 'validation-reports',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('validation-reports');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-history',
          label: 'Schedule History',
          icon: History,
          meta: String(storeSnapshot.scenarios.length),
          isActive: activeRoute === 'feedback' && activeInsightSubView === 'history',
          onClick: () => openInsightSection('history', 'insights-history')
        }
      ]
    },
    {
      id: 'group-administration',
      code: '04',
      heading: 'ADMINISTRATION',
      items: [
        {
          id: 'nav-admin-voting',
          label: 'Voting Management',
          icon: Vote,
          meta: 'Polls',
          metaAccent: true,
          isActive:
            activeRoute === 'admin-voting' ||
            activeRoute === 'admin-voting-analytics',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('admin-voting');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-admin-br-management',
          label: 'Batch Representatives',
          icon: ShieldCheck,
          meta: '2/Batch',
          isActive: activeRoute === 'admin-br-management',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('admin-br-management');
            setMobileDrawerOpen(false);
          }
        },
        ...(isUniversityAdmin
          ? [
              {
                id: 'nav-admin-users',
                label: 'Users & Roles',
                icon: Users,
                meta: 'RBAC',
                metaAccent: true,
                isActive: activeRoute === 'admin-users',
                onClick: () => {
                  setActiveUtilityPanel(null);
                  onNavigate('admin-users');
                  setMobileDrawerOpen(false);
                }
              },
              {
                id: 'nav-academic-config',
                label: 'Academic Configuration',
                icon: Clock,
                meta: `${activeTiming.periodLengthMinutes}m`,
                metaAccent: true,
                isActive: activeRoute === 'academic-config',
                onClick: () => {
                  setActiveUtilityPanel(null);
                  onNavigate('academic-config');
                  setMobileDrawerOpen(false);
                }
              },
              {
                id: 'nav-settings',
                label: 'Workspace Settings',
                icon: Settings,
                isActive: activeRoute === 'settings',
                onClick: () => {
                  setActiveUtilityPanel(null);
                  onNavigate('settings');
                  setMobileDrawerOpen(false);
                }
              }
            ]
          : [])
      ]
    }
  ];

  const facultyNavigationGroups: NavGroupItem[] = [
    {
      id: 'group-faculty-workspace',
      code: '01',
      heading: 'FACULTY WORKSPACE',
      items: [
        {
          id: 'nav-faculty-dashboard',
          label: 'My Teaching Schedule',
          icon: Calendar,
          meta: 'Personal',
          metaAccent: true,
          isActive: activeRoute === 'faculty-dashboard',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('faculty-dashboard');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-faculty-matrix',
          label: 'My Weekly Timetable',
          icon: BookOpen,
          meta: 'Grid',
          isActive: activeRoute === 'timetables',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('timetables');
            setMobileDrawerOpen(false);
          }
        },
        {
          id: 'nav-faculty-preferences',
          label: 'Availability & Blocks',
          icon: Clock,
          isActive: activeRoute === 'faculty-preferences',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('faculty-preferences');
            setMobileDrawerOpen(false);
          }
        }
      ]
    },
    {
      id: 'group-faculty-account',
      code: '02',
      heading: 'ACCOUNT',
      items: [
        {
          id: 'nav-faculty-profile',
          label: 'Faculty Profile',
          icon: User,
          isActive: activeRoute === 'account-settings',
          onClick: () => {
            setActiveUtilityPanel(null);
            onNavigate('account-settings');
            setMobileDrawerOpen(false);
          }
        }
      ]
    }
  ];

  const navigationGroups = isStudentRole
    ? studentNavigationGroups
    : isBrRole
    ? brNavigationGroups
    : isFacultyRole
    ? facultyNavigationGroups
    : adminNavigationGroups;

  const [isSidebarHovered, setIsSidebarHovered] = useState(false);
  const hoverTimeoutRef = useRef<number | null>(null);
  // When opening the web app, the right sidebar options are collapsed except the first one (01. Workspace)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => ({
    'group-academic': true,
    'group-analytics': true,
    'group-administration': true,
    'group-insights': true,
    'group-community': true,
    'group-system': true,
    'group-student-account': true,
    'group-br-voting': true,
    'group-br-account': true,
    'group-faculty-workload': true,
    'group-faculty-account': true
  }));

  useEffect(() => {
    if (activeRoute === 'validation-reports' || activeRoute === 'feedback') {
      setCollapsedGroups(prev => (prev['group-analytics'] === false ? prev : { ...prev, 'group-analytics': false }));
    }
  }, [activeRoute]);

  const handleSidebarMouseEnter = () => {
    if (hoverTimeoutRef.current !== null) {
      window.clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    setIsSidebarHovered(true);
  };

  const handleSidebarMouseLeave = () => {
    if (hoverTimeoutRef.current !== null) {
      window.clearTimeout(hoverTimeoutRef.current);
    }
    hoverTimeoutRef.current = window.setTimeout(() => {
      setIsSidebarHovered(false);
    }, 120);
  };

  useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current !== null) {
        window.clearTimeout(hoverTimeoutRef.current);
      }
    };
  }, []);

  const toggleGroupCollapse = (groupId: string) => {
    setCollapsedGroups(prev => {
      const isCurrentlyCollapsed = prev[groupId] ?? true;
      return {
        ...prev,
        [groupId]: !isCurrentlyCollapsed
      };
    });
  };

  const isRightSidebarExpanded = secondaryOpen || isSidebarHovered;

  const toggleUtilityPanel = (panel: Exclude<UtilityPanelType, null>) => {
    setActiveUtilityPanel(prev => (prev === panel ? null : panel));
  };

  const activeRouteLabel = React.useMemo(() => {
    switch (activeRoute) {
      case 'home':
        return 'Dashboard';
      case 'super-admin':
        return 'Super Admin Console';
      case 'setup':
        if (setupStep === 1) return 'Rooms & Laboratories';
        if (setupStep === 2) return 'Courses';
        if (setupStep === 3 || setupStep === 6) return 'Instructors';
        return 'Classes & Sections';
      case 'assignments':
        return 'Course Assignments';
      case 'generate':
        return 'Generate Schedule';
      case 'timetables':
        return isAdminRole ? 'Timetable Matrix' : isBrRole ? 'Batch Timetable' : 'My Timetable';
      case 'validation-reports':
        return 'Validation & Reports';
      case 'feedback':
        return activeInsightSubView === 'history' ? 'Schedule History' : 'Schedule Analytics';
      case 'admin-voting':
      case 'admin-voting-analytics':
        return 'Voting Management';
      case 'admin-br-management':
        return 'Batch Representatives';
      case 'admin-users':
        return 'Users & Roles';
      case 'academic-config':
        return 'Academic Configuration';
      case 'settings':
        return 'Workspace Settings';
      case 'student-dashboard':
        return 'Student Dashboard';
      case 'student-voting':
        return 'Student Voting';
      case 'student-preferences':
        return 'My Preferences';
      case 'br-dashboard':
      case 'br-submit':
      case 'br-submissions':
      case 'br-results':
        return 'BR Workspace';
      case 'faculty-dashboard':
        return 'My Teaching Schedule';
      case 'faculty-preferences':
        return 'Availability & Blocks';
      case 'account-settings':
        return isFacultyRole ? 'Faculty Profile' : 'Account Profile';
      default:
        return 'Workspace';
    }
  }, [activeRoute, setupStep, activeInsightSubView, isAdminRole, isBrRole, isFacultyRole]);

  return (
    <div className="h-screen w-full overflow-hidden flex bg-[#f9f0e5] text-[#062b42]">
      {/* =========================================================
           1. LEFT COLUMN (72px, Fixed 100vh):
              Personal Utilities & Account (Hover opens Right Sidebar)
          ========================================================= */}
      <aside
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
        className="fixed inset-y-0 left-0 z-40 hidden md:flex flex-col items-center justify-between w-[72px] h-screen bg-[#062b42] text-[#f9f0e5] py-3.5 shrink-0 select-none border-r border-white/10"
        aria-label="Personal utilities and account controls"
      >
        <div className="flex flex-col items-center gap-3 w-full px-2">
          <button
            type="button"
            onClick={() => {
              setActiveUtilityPanel(null);
              onNavigate(homeRouteForRole);
            }}
            title={institutionName}
            aria-label="Dashboard"
            className="rounded-xl transition-transform hover:scale-105 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c9fcff]"
          >
            <SmartGridLogo variant="icon" theme="dark" size="md" />
          </button>

          <div className="w-7 h-[1px] bg-white/12" />

          <div className="flex flex-col items-center gap-2 w-full">
            <button
              onClick={() => toggleUtilityPanel('notifications')}
              title="Notifications"
              aria-label="Notifications"
              className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                activeUtilityPanel === 'notifications'
                  ? 'bg-[#09334d] text-[#c9fcff] ring-1 ring-white/18'
                  : 'text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/10'
              }`}
            >
              <Bell className="w-[18px] h-[18px]" />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#ff4a22] ring-2 ring-[#062b42]" />
              )}
            </button>

            <button
              onClick={() => toggleUtilityPanel('help')}
              title="Help & University Scheduling Guide"
              aria-label="Help and support"
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                activeUtilityPanel === 'help'
                  ? 'bg-[#09334d] text-[#c9fcff] ring-1 ring-white/18'
                  : 'text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/10'
              }`}
            >
              <HelpCircle className="w-[18px] h-[18px]" />
            </button>

            <button
              onClick={() => toggleUtilityPanel('info')}
              title="Application Information"
              aria-label="Application information"
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                activeUtilityPanel === 'info'
                  ? 'bg-[#09334d] text-[#c9fcff] ring-1 ring-white/18'
                  : 'text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/10'
              }`}
            >
              <Info className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>

        {/* Bottom: Settings, User Profile/Avatar, Single Logout Button */}
        <div className="flex flex-col items-center gap-2.5 w-full px-2">
          <div className="w-7 h-[1px] bg-white/12" />

          <button
            onClick={() => {
              setActiveUtilityPanel(null);
              onNavigate(isUniversityAdmin ? 'academic-config' : 'account-settings');
            }}
            title={isUniversityAdmin ? 'Academic Configuration' : 'Account & Profile Settings'}
            aria-label="Settings"
            className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              activeRoute === 'academic-config' || activeRoute === 'account-settings'
                ? 'bg-[#09334d] text-[#c9fcff] ring-1 ring-white/18'
                : 'text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/10'
            }`}
          >
            <Settings className="w-[18px] h-[18px]" />
          </button>

          <button
            onClick={() => toggleUtilityPanel('profile')}
            title={`Account Profile: ${currentUser.name} (${currentUser.role})`}
            aria-label="User profile"
            className={`w-9 h-9 rounded-full bg-[#dddcff] text-[#062b42] font-bold text-xs flex items-center justify-center cursor-pointer border transition-all ${
              activeUtilityPanel === 'profile'
                ? 'border-[#c9fcff] ring-2 ring-[#ff4a22]/60'
                : 'border-white/25 hover:border-[#ff4a22]'
            }`}
          >
            {currentUser.name
              .split(' ')
              .map(n => n[0])
              .join('')
              .slice(0, 2)}
          </button>

          <button
            onClick={onSignOut}
            title="Log Out"
            aria-label="Log out"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#f9f0e5]/65 hover:text-[#ff9cdd] hover:bg-white/10 transition-colors cursor-pointer"
          >
            <LogOut className="w-[16px] h-[16px]" />
          </button>
        </div>
      </aside>

      {/* =========================================================
           UTILITY POPOVERS (Anchored to the 72px Personal Rail)
          ========================================================= */}
      <AnimatePresence>
        {activeUtilityPanel && (
          <motion.div
            key="utility-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 z-50 hidden md:block"
            onClick={() => setActiveUtilityPanel(null)}
          >
            <motion.div
              key={activeUtilityPanel}
              initial={{ opacity: 0, scale: 0.96, x: -8 }}
              animate={{ opacity: 1, scale: 1, x: 0 }}
              exit={{ opacity: 0, scale: 0.96, x: -6 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32, mass: 0.8 }}
              onClick={e => e.stopPropagation()}
              className="fixed left-[82px] w-80 bg-[#062b42] text-[#f9f0e5] border border-white/15 rounded-2xl shadow-[0_24px_60px_-15px_rgba(6,43,66,0.48)] p-4 z-50"
              style={{
                top: activeUtilityPanel === 'profile' ? 'auto' : '64px',
                bottom: activeUtilityPanel === 'profile' ? '24px' : 'auto'
              }}
            >
            {activeUtilityPanel === 'notifications' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-white/12 pb-2.5">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-[#c9fcff]" />
                    <span className="text-xs font-semibold text-[#f9f0e5]">Notifications</span>
                  </div>
                  {notifications.some(n => n.unread) && (
                    <button
                      onClick={handleMarkAllNotificationsRead}
                      className="text-[11px] text-[#c9fcff] hover:underline cursor-pointer"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {notifications.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#f9f0e5]/55">
                      No notifications
                    </div>
                  ) : (
                    notifications.map(n => (
                      <div
                        key={n.id}
                        onClick={() => handleMarkNotificationRead(n.id, n.fromBackend)}
                        className={`p-2.5 rounded-xl border text-xs space-y-1 transition-colors cursor-pointer ${
                          n.unread
                            ? 'bg-[#09334d] border-white/15 hover:border-[#ff4a22]/50'
                            : 'bg-[#09334d]/50 border-white/8 opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between font-medium text-[#f9f0e5] gap-2">
                          <span className="truncate">{n.title}</span>
                          <span className="text-[10px] text-[#c9fcff]/75 shrink-0">{n.time}</span>
                        </div>
                        <p className="text-[11px] text-[#f9f0e5]/75 leading-relaxed">{n.detail}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeUtilityPanel === 'help' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-white/12 pb-2.5">
                  <div className="flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-[#ff4a22]" />
                    <span className="text-xs font-semibold text-[#f9f0e5]">
                      University Scheduling Guide
                    </span>
                  </div>
                  <button
                    onClick={() => setActiveUtilityPanel(null)}
                    className="text-[#f9f0e5]/55 hover:text-[#f9f0e5] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="space-y-2 text-[11.5px] text-[#f9f0e5]/85">
                  <div className="p-2.5 rounded-xl bg-[#09334d] border border-white/12">
                    <div className="font-semibold text-[#f9f0e5] mb-0.5">
                      Operating Hours ({activeTiming.operatingHoursLabel})
                    </div>
                    <p className="text-[11px] text-[#f9f0e5]/70">
                      {activeTiming.slots.length} daily slots across {activeTiming.workingDays.join('–')}.
                      {activeTiming.middayBreak.enabled
                        ? ` Protected Midday Break: ${activeTiming.middayBreak.fullRangeLabel}.`
                        : ' Continuous daytime scheduling.'}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#09334d] border border-white/12">
                    <div className="font-semibold text-[#f9f0e5] mb-0.5">
                      {activeTiming.periodLengthMinutes}m Lectures &amp; {activeTiming.labDurationMinutes}m Labs
                    </div>
                    <p className="text-[11px] text-[#f9f0e5]/70">
                      Lectures: {activeTiming.periodLengthMinutes} mins · Labs: {activeTiming.labSpanSlots} continuous slots
                    </p>
                  </div>
                </div>
              </div>
            )}

            {activeUtilityPanel === 'info' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-white/12 pb-2.5">
                  <div className="flex items-center gap-2">
                    <Info className="w-4 h-4 text-[#dddcff]" />
                    <span className="text-xs font-semibold text-[#f9f0e5]">Workspace Overview</span>
                  </div>
                </div>
                <div className="grid grid-cols-2 divide-x divide-white/12 border border-white/12 bg-[#09334d] rounded-xl text-xs">
                  <div className="p-2.5">
                    <div className="text-[10px] text-[#f9f0e5]/60">Courses</div>
                    <div className="font-semibold text-[#f9f0e5] text-sm mt-0.5 font-mono-tabular">
                      {storeSnapshot.courses.length}
                    </div>
                  </div>
                  <div className="p-2.5">
                    <div className="text-[10px] text-[#f9f0e5]/60">Scheduled</div>
                    <div className="font-semibold text-[#c9fcff] text-sm mt-0.5 font-mono-tabular">
                      {scheduledCount} / {totalSections}
                    </div>
                  </div>
                </div>
                {isUniversityAdmin && (
                  <button
                    type="button"
                    disabled={isResettingWorkspace}
                    onClick={async () => {
                      if (isResettingWorkspace) return;
                      if (!currentUser?.token) {
                        showAppPopup({
                          title: 'Authentication Required',
                          message: 'Please sign in to reset the workspace in Supabase.',
                          variant: 'error'
                        });
                        return;
                      }
                      setIsResettingWorkspace(true);
                      try {
                        const res = await resetInstitutionWorkspaceBackend(
                          currentUser,
                          currentInstitutionId
                        );
                        institutionalStore.hydrateFromWorkspacePayload(
                          currentInstitutionId,
                          res.workspace,
                          currentUser.id
                        );
                        setActiveUtilityPanel(null);
                        showAppPopup({
                          title: 'Workspace Reset',
                          message: 'Institution workspace has been reset in Supabase.',
                          variant: 'success'
                        });
                      } catch (err: any) {
                        showAppPopup({
                          title: 'Reset Failed',
                          message: err?.message || 'Unable to reset workspace in Supabase.',
                          variant: 'error'
                        });
                      } finally {
                        setIsResettingWorkspace(false);
                      }
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-2 rounded-full bg-[#09334d] hover:bg-[#ff4a22] disabled:opacity-60 text-xs font-medium text-[#f9f0e5] border border-white/15 hover:border-[#ff4a22] transition-colors cursor-pointer"
                  >
                    <InlineButtonLoader loading={isResettingWorkspace} loadingText="Resetting...">
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Workspace</span>
                    </InlineButtonLoader>
                  </button>
                )}
              </div>
            )}

            {activeUtilityPanel === 'profile' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2.5 pb-2.5 border-b border-white/12">
                  <div className="w-9 h-9 rounded-full bg-[#dddcff] text-[#062b42] font-bold text-xs flex items-center justify-center shrink-0">
                    {currentUser.name
                      .split(' ')
                      .map(n => n[0])
                      .join('')
                      .slice(0, 2)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#f9f0e5] truncate">
                      {currentUser.name}
                    </div>
                    <div className="text-[11px] text-[#f9f0e5]/65 truncate">{currentUser.email}</div>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-[#09334d] border border-white/12 text-xs space-y-1">
                  <div className="text-[10px] text-[#f9f0e5]/60">Verified Backend Role</div>
                  <div className="font-semibold text-[#f9f0e5] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#c9fcff]" />
                    <span>
                      {isBrRole
                        ? `Batch Representative (${
                            currentUser.brGenderRole === 'female' ? 'Female BR' : 'Male BR'
                          })`
                        : currentUser.role}
                    </span>
                  </div>
                  {currentUser.batchCode && (
                    <div className="text-[11px] text-[#c9fcff]">
                      Cohort: {currentUser.batchCode}
                      {currentUser.section ? ` · ${currentUser.section}` : ''}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-white/12 flex items-center justify-between gap-2">
                  <button
                    onClick={() => {
                      setActiveUtilityPanel(null);
                      onNavigate('account-settings');
                    }}
                    className="w-full py-2 px-3 rounded-full bg-[#ff4a22] hover:bg-[#ff623f] text-xs font-semibold text-[#f9f0e5] transition-colors cursor-pointer"
                  >
                    Account Settings
                  </button>
                </div>
              </div>
            )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =========================================================
           2. RIGHT COLUMN (Fixed 100vh):
              Role-Specific Navigation Menu
              - Smoothly opens when hovering Left Sidebar or when expanded
              - Completely collapses (no icons) when collapsed
              - No web app name on the right sidebar
              - All option groups collapsible except the first one
          ========================================================= */}
      <aside
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
        className={`fixed inset-y-0 left-[72px] z-30 hidden md:flex flex-col h-screen bg-[#09334d] text-[#f9f0e5] shrink-0 select-none transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden ${
          isRightSidebarExpanded
            ? 'w-[256px] opacity-100 border-r border-[#062b42] shadow-[16px_0_40px_-20px_rgba(6,43,66,0.35)]'
            : 'w-0 opacity-0 pointer-events-none border-r-0'
        }`}
        aria-label="Main application navigation"
        aria-hidden={!isRightSidebarExpanded}
      >
        {isRightSidebarExpanded && (
          <div className="w-[256px] h-screen flex flex-col justify-between overflow-hidden">
            {/* Context & Term Selector Header (No Web App Name, No Collapse Icon) */}
            <div className="px-3 py-3 border-b border-white/10 relative flex flex-col gap-2 shrink-0">
              <button
                onClick={() => {
                  if (isUniversityAdmin) setTermDropdownOpen(prev => !prev);
                }}
                title={`${institutionName} · ${activeTerm}`}
                className="w-full min-w-0 flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl bg-[#062b42]/75 hover:bg-[#062b42] border border-white/10 transition-colors text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#c9fcff]/75 truncate leading-tight flex items-center gap-1.5">
                    <span className="truncate">
                      {isStudentRole
                        ? `STUDENT · ${currentUser.batchCode || 'COHORT'}`
                        : isBrRole
                        ? `BR · ${currentUser.batchCode || 'COHORT'}`
                        : isFacultyRole
                        ? `FACULTY · TEACHING`
                        : isDeptAdmin && authorizedDept
                        ? `${authorizedDept.code} · DEPT ADMIN`
                        : institutionName}
                    </span>
                  </div>
                  <div className="text-[11.5px] font-semibold text-[#f9f0e5] flex items-center gap-1.5 leading-tight mt-0.5">
                    <span className="truncate">{activeTerm}</span>
                  </div>
                </div>
                {isUniversityAdmin && <ChevronDown className="w-3.5 h-3.5 text-[#c9fcff]/75 shrink-0" />}
              </button>

              <AnimatePresence>
                {isUniversityAdmin && termDropdownOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.97 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute left-2.5 right-2.5 top-[58px] bg-[#062b42] border border-white/15 rounded-xl p-2 shadow-2xl z-50 space-y-1 max-h-[320px] overflow-y-auto origin-top"
                  >
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#f9f0e5]/55">
                      Academic Semesters
                    </div>
                    {storeSnapshot.terms.length === 0 ? (
                      <div className="px-2 py-2 text-[11px] text-[#f9f0e5]/60">
                        No semesters configured
                      </div>
                    ) : (
                      storeSnapshot.terms.map(term => {
                        const isTermActive = term.status === 'active';
                        const isToggling = togglingTermId === term.id;
                        return (
                          <button
                            key={term.id}
                            disabled={Boolean(togglingTermId)}
                            onClick={() => handleToggleTermActive(term.id)}
                            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors disabled:opacity-60 ${
                              isTermActive
                                ? 'bg-white/14 text-[#f9f0e5]'
                                : 'text-[#f9f0e5]/75 hover:bg-white/8 hover:text-[#f9f0e5]'
                            }`}
                          >
                            <span className="text-[11.5px] truncate text-left pr-2">
                              {term.name}
                            </span>
                            {isToggling ? (
                              <Loader2 className="w-3.5 h-3.5 text-[#c9fcff] animate-spin shrink-0" />
                            ) : isTermActive ? (
                              <Check className="w-3.5 h-3.5 text-[#ff4a22] shrink-0" />
                            ) : null}
                          </button>
                        );
                      })
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Dynamic Role Navigation Groups (First group fixed open; all other groups collapsible) */}
            <nav
              className="flex-1 flex flex-col justify-start gap-4 px-2.5 py-3 overflow-y-auto"
              aria-label="Workspace navigation hierarchy"
            >
              {navigationGroups.map((group, groupIdx) => {
                const isCollapsible = groupIdx > 0;
                const isGroupCollapsed = isCollapsible && (collapsedGroups[group.id] ?? true);

                return (
                  <div key={group.id} className="space-y-1">
                    {isCollapsible ? (
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapse(group.id)}
                        aria-expanded={!isGroupCollapsed}
                        className="w-full px-2.5 py-1 rounded-md flex items-center justify-between gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#f9f0e5]/55 hover:text-[#f9f0e5] hover:bg-white/[0.06] transition-colors select-none cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <span className="font-mono-tabular text-[#ff4a22]/85">{group.code}.</span>
                          <span className="truncate">{group.heading}</span>
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-[#f9f0e5]/55 shrink-0 transition-transform duration-200 ${
                            isGroupCollapsed ? '-rotate-90' : 'rotate-0'
                          }`}
                        />
                      </button>
                    ) : (
                      <div className="px-2.5 py-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#f9f0e5]/55 select-none">
                        <span className="font-mono-tabular text-[#ff4a22]/85">{group.code}.</span>
                        <span>{group.heading}</span>
                      </div>
                    )}

                    <AnimatePresence initial={false}>
                      {!isGroupCollapsed && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                          className="space-y-0.5 overflow-hidden"
                        >
                          {group.items.map(item => {
                            const Icon = item.icon;
                            return (
                              <button
                                key={item.id}
                                onClick={item.onClick}
                                title={`${item.label}${item.meta ? ` (${item.meta})` : ''} · ${group.heading}`}
                                aria-current={item.isActive ? 'page' : undefined}
                                className={`group relative w-full h-[31px] flex items-center justify-between gap-2 px-2.5 rounded-lg text-[12.5px] leading-none transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer active:scale-[0.985] ${
                                  item.isActive
                                    ? 'bg-white/[0.14] text-[#f9f0e5] font-medium shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]'
                                    : 'text-[#f9f0e5]/74 hover:bg-white/[0.07] hover:text-[#f9f0e5] font-normal'
                                }`}
                              >
                                {item.isActive && (
                                  <motion.span
                                    layoutId="sidebar-active-bar"
                                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                                    className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[#ff4a22]"
                                    aria-hidden="true"
                                  />
                                )}

                                <span className="flex items-center gap-2.5 min-w-0">
                                  <Icon
                                    className={`w-[15px] h-[15px] shrink-0 transition-colors duration-200 ${
                                      item.isActive
                                        ? 'text-[#c9fcff]'
                                        : 'text-[#f9f0e5]/55 group-hover:text-[#f9f0e5]'
                                    }`}
                                  />
                                  <span className="truncate">{item.label}</span>
                                </span>

                                {item.meta && (
                                  <span
                                    className={`text-[10.5px] font-mono-tabular shrink-0 ${
                                      item.isActive
                                        ? 'text-[#c9fcff] font-medium'
                                        : item.metaAccent
                                        ? 'text-[#f9f0e5]/75'
                                        : 'text-[#f9f0e5]/50 group-hover:text-[#f9f0e5]/75'
                                    }`}
                                  >
                                    {item.meta}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </nav>

            {/* Bottom Logged-In User Summary (No Duplicate Logout Button) */}
            <div className="px-3 py-2.5 border-t border-white/10 bg-[#062b42]/45 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-[#f9f0e5] truncate">{currentUser.name}</div>
                <div className="text-[11px] text-[#c9fcff]/75 truncate">
                  {isBrRole
                    ? `${currentUser.brGenderRole === 'female' ? 'Female' : 'Male'} BR · ${
                        currentUser.batchCode || ''
                      }`
                    : isStudentRole
                    ? `Student · ${currentUser.batchCode || ''}`
                    : isFacultyRole
                    ? 'Faculty · Instructor'
                    : currentUser.role}
                </div>
              </div>
            </div>
          </div>
        )}
      </aside>

      {/* =========================================================
           3. CENTRAL CONTENT AREA + MAIN BACKGROUND SIDEBAR TOGGLE
          ========================================================= */}
      <div
        ref={mainScrollRef}
        className={`flex-1 min-w-0 h-screen overflow-y-auto overflow-x-hidden flex flex-col bg-[#f9f0e5] transition-[margin-left] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isRightSidebarExpanded ? 'md:ml-[328px]' : 'md:ml-[72px]'
        }`}
      >
        {/* Mobile Sticky Header */}
        <header className="md:hidden sticky top-0 z-30 h-14 px-4 bg-[#062b42] text-[#f9f0e5] border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setMobileDrawerOpen(true)}
              className="p-1.5 rounded-full text-[#f9f0e5]/75 hover:text-[#f9f0e5] hover:bg-white/10 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <SmartGridLogo variant="primary" theme="dark" size="xs" />
          </div>
          <div className="flex items-center gap-2">
            {isAdminRole && (
              <GlobalSearch
                onNavigate={onNavigate}
                onOpenSetupStep={openSetup}
                variant="compact"
              />
            )}
            {isAdminRole ? (
              <Button
                variant="primary"
                fillStyle="filled"
                size="xs"
                onClick={() => onNavigate('generate')}
              >
                Generate
              </Button>
            ) : (
              <Button
                variant="secondary"
                fillStyle="outline"
                size="xs"
                onClick={onSignOut}
              >
                Logout
              </Button>
            )}
          </div>
        </header>

        {/* Mobile Slide-Over Drawer */}
        <AnimatePresence>
          {mobileDrawerOpen && (
            <div className="md:hidden fixed inset-0 z-50 flex">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="fixed inset-0 bg-[#062b42]/55 backdrop-blur-xs"
                onClick={() => setMobileDrawerOpen(false)}
              />
              <motion.div
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ type: 'spring', stiffness: 360, damping: 36 }}
                className="relative w-72 max-w-[85vw] bg-[#09334d] text-[#f9f0e5] h-full flex flex-col justify-between p-4 z-10 overflow-y-auto shadow-2xl border-r border-white/10"
              >
              <div className="space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-white/12">
                  <div className="text-xs font-semibold text-[#f9f0e5]">
                    {institutionName} · {activeTerm}
                  </div>
                  <button
                    onClick={() => setMobileDrawerOpen(false)}
                    className="p-1 text-[#f9f0e5]/65 hover:text-[#f9f0e5] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {navigationGroups.map((group, groupIdx) => {
                  const isCollapsible = groupIdx > 0;
                  const isGroupCollapsed = isCollapsible && (collapsedGroups[group.id] ?? true);
                  return (
                    <div key={group.id} className="space-y-1">
                      {isCollapsible ? (
                        <button
                          type="button"
                          onClick={() => toggleGroupCollapse(group.id)}
                          className="w-full px-2.5 py-1 flex items-center justify-between gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#f9f0e5]/55 cursor-pointer"
                        >
                          <span className="flex items-center gap-1.5">
                            <span className="font-mono-tabular text-[#ff4a22]/85">{group.code}.</span>
                            <span>{group.heading}</span>
                          </span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform duration-200 ${
                              isGroupCollapsed ? '-rotate-90' : 'rotate-0'
                            }`}
                          />
                        </button>
                      ) : (
                        <div className="px-2.5 py-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#f9f0e5]/55">
                          <span className="font-mono-tabular text-[#ff4a22]/85">{group.code}.</span>
                          <span>{group.heading}</span>
                        </div>
                      )}
                      {!isGroupCollapsed && (
                        <div className="space-y-0.5">
                          {group.items.map(item => {
                            const Icon = item.icon;
                            return (
                              <button
                                key={item.id}
                                onClick={item.onClick}
                                className={`relative w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs cursor-pointer ${
                                  item.isActive
                                    ? 'bg-white/[0.14] text-[#f9f0e5] font-medium'
                                    : 'text-[#f9f0e5]/75 hover:bg-white/[0.07] hover:text-[#f9f0e5]'
                                }`}
                              >
                                {item.isActive && (
                                  <span
                                    className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[#ff4a22]"
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="flex items-center gap-2.5">
                                  <Icon
                                    className={`w-4 h-4 ${
                                      item.isActive ? 'text-[#c9fcff]' : 'text-[#f9f0e5]/60'
                                    }`}
                                  />
                                  <span>{item.label}</span>
                                </span>
                                {item.meta && (
                                  <span
                                    className={`text-[10.5px] font-mono-tabular ${
                                      item.isActive ? 'text-[#c9fcff]' : 'text-[#f9f0e5]/55'
                                    }`}
                                  >
                                    {item.meta}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 mt-4 border-t border-white/12 flex items-center justify-between gap-2">
                <div className="text-xs min-w-0">
                  <div className="font-medium text-[#f9f0e5] truncate">{currentUser.name}</div>
                  <div className="text-[#c9fcff]/80 flex items-center gap-1 truncate">
                    <UserCheck className="w-3 h-3 text-[#ff4a22] shrink-0" />
                    <span className="truncate">{currentUser.role}</span>
                  </div>
                </div>
                <Button variant="primary" fillStyle="outline" size="xs" onClick={onSignOut}>
                  Sign out
                </Button>
              </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Main Background Top Bar with Collapse Sidebar Icon, Breadcrumbs, Global Search, and Onboard/Import Actions */}
        <div className="hidden md:flex items-center justify-between gap-4 px-6 sm:px-10 pt-4 pb-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleToggleSidebar}
              title={secondaryOpen ? 'Collapse sidebar' : 'Pin sidebar open'}
              aria-label={secondaryOpen ? 'Collapse sidebar' : 'Pin sidebar open'}
              className="w-9.5 h-9.5 rounded-full bg-white/90 hover:bg-white border border-[#062b42]/16 hover:border-[#ff4a22] text-[#062b42] flex items-center justify-center transition-all cursor-pointer shadow-[0_2px_10px_rgba(6,43,66,0.06)] shrink-0"
            >
              {/* Sidebar Split-Panel Collapse Icon */}
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="4" />
                <line x1="9.5" y1="3" x2="9.5" y2="21" />
                <line x1="6" y1="8" x2="7.2" y2="8" />
                <line x1="6" y1="12" x2="7.2" y2="12" />
              </svg>
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#062b42] truncate">
                <FlowerMark className="w-3 h-3 shrink-0" color="#ff4a22" />
                <span className="truncate">{institutionName}</span>
              </span>
              {isDeptAdmin && authorizedDept && (
                <span className="px-2 py-0.5 rounded-md bg-[#dddcff]/65 border border-[#5300ff]/18 text-[10.5px] font-mono-tabular font-semibold text-[#5300ff] shrink-0">
                  {authorizedDept.code}
                </span>
              )}
              <span className="text-[#062b42]/25 select-none hidden xl:inline">/</span>
              <Breadcrumbs
                className="hidden xl:flex"
                items={[{ label: activeRouteLabel }]}
              />
            </div>
          </div>

          {/* Global Workspace Search Component */}
          {isAdminRole && (
            <div className="flex-1 max-w-md mx-auto flex justify-center w-full">
              <GlobalSearch onNavigate={onNavigate} onOpenSetupStep={openSetup} />
            </div>
          )}

          {isAdminRole && (
            <div className="flex items-center gap-2 shrink-0">
              {isSuperAdmin && activeRoute !== 'super-admin' && (
                <Button
                  variant="secondary"
                  fillStyle="filled"
                  size="sm"
                  leftIcon={<Building2 className="w-3.5 h-3.5 text-[#c9fcff]" />}
                  onClick={() => onNavigate('super-admin')}
                >
                  Super Admin Console
                </Button>
              )}
              {isCatalogManager && !isDeptAdmin && (
                <Button
                  variant="secondary"
                  fillStyle="outline"
                  size="sm"
                  leftIcon={<Upload className="w-3.5 h-3.5" />}
                  onClick={() => setShowImportWizard(true)}
                  title="Universal CSV & Excel Data Importer"
                >
                  Import Data
                </Button>
              )}
            </div>
          )}
        </div>

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-6 sm:px-10 lg:px-12 py-6 lg:py-8">
          {isCatalogManager &&
            storeSnapshot.institutionProfile?.onboardingCompleted === false &&
            activeRoute !== 'super-admin' &&
            activeRoute !== 'home' && (
              <div className="mb-5">
                <StatusCard
                  status="warning"
                  title="University setup incomplete"
                  description="Finish the 10-stage onboarding workflow to unlock optimization and publishing."
                  action={
                    <Button
                      variant="primary"
                      fillStyle="outline"
                      size="xs"
                      onClick={() => setShowOnboardingModal(true)}
                    >
                      Resume Setup
                    </Button>
                  }
                />
              </div>
            )}
          {workspaceLoadState.error && !workspaceLoadState.isLoading && (
            <div className="mb-5">
              <StatusCard
                status="error"
                title="Workspace sync failed"
                description={workspaceLoadState.error}
                action={
                  onRetryWorkspaceSync ? (
                    <Button
                      variant="destructive"
                      fillStyle="outline"
                      size="xs"
                      onClick={onRetryWorkspaceSync}
                    >
                      Retry Sync
                    </Button>
                  ) : undefined
                }
              />
            </div>
          )}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${activeRoute}-${activeRoute === 'setup' ? setupStep : activeRoute === 'feedback' ? activeInsightSubView : 'base'}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {showOnboardingModal && (
        <UniversityOnboardingModal
          existingInstitutionId={currentInstitutionId}
          initialName={institutionName}
          initialRegistrarName={currentUser.name}
          initialRegistrarEmail={currentUser.email}
          onClose={() => setShowOnboardingModal(false)}
          onCompleted={newInstId => {
            setShowOnboardingModal(false);
            institutionalStore.switchInstitution(newInstId);
            onOnboardingCompleted?.(newInstId);
            onRetryWorkspaceSync?.();
          }}
        />
      )}

      {showImportWizard && (
        <DataImportWizard
          onClose={() => setShowImportWizard(false)}
          onSuccess={() => {
            setShowImportWizard(false);
          }}
        />
      )}
    </div>
  );
};
