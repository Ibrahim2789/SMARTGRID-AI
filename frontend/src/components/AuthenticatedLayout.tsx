import React, { useState, useEffect, useRef, useMemo } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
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
  Building2,
  PanelLeftClose,
  PanelLeftOpen,
  Wrench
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
import { Breadcrumbs, Button, FlowerMark, StatusCard, Tooltip, sgPopoverVariants } from './ui';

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

type UtilityPanelType = 'help' | 'info' | null;
type TopPopoverType = 'notifications' | 'profile' | null;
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
  const shouldReduceMotion = useReducedMotion();
  const storeSnapshot = useInstitutionalData();
  const workspaceLoadState = useWorkspaceLoadState();
  const [togglingTermId, setTogglingTermId] = useState<string | null>(null);
  const [isResettingWorkspace, setIsResettingWorkspace] = useState(false);
  const activeTiming = computeAcademicScheduleConfig(storeSnapshot.timeStructure);
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const topPopoversRef = useRef<HTMLDivElement>(null);
  const sidebarPopoversRef = useRef<HTMLDivElement>(null);
  const termSelectorRef = useRef<HTMLDivElement>(null);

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

  const [sidebarExpanded, setSidebarExpanded] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('smartgrid_sidebar_collapsed');
      if (saved !== null) {
        return saved !== 'true';
      }
      if (typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerWidth < 1080) {
        return false;
      }
      return true;
    } catch {
      return true;
    }
  });

  const handleToggleSidebar = () => {
    setSidebarExpanded(prev => {
      const next = !prev;
      try {
        localStorage.setItem('smartgrid_sidebar_collapsed', String(!next));
      } catch {}
      return next;
    });
    setTermDropdownOpen(false);
    setActiveUtilityPanel(null);
  };

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [termDropdownOpen, setTermDropdownOpen] = useState(false);
  const [activeUtilityPanel, setActiveUtilityPanel] = useState<UtilityPanelType>(null);
  const [activeTopPopover, setActiveTopPopover] = useState<TopPopoverType>(null);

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

  // Dismiss popovers and mobile drawer cleanly on outside click or Escape
  useEffect(() => {
    if (!activeTopPopover && !activeUtilityPanel && !termDropdownOpen && !mobileDrawerOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        activeTopPopover &&
        topPopoversRef.current &&
        !topPopoversRef.current.contains(target)
      ) {
        setActiveTopPopover(null);
      }
      if (
        activeUtilityPanel &&
        sidebarPopoversRef.current &&
        !sidebarPopoversRef.current.contains(target)
      ) {
        setActiveUtilityPanel(null);
      }
      if (
        termDropdownOpen &&
        termSelectorRef.current &&
        !termSelectorRef.current.contains(target)
      ) {
        setTermDropdownOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveTopPopover(null);
        setActiveUtilityPanel(null);
        setTermDropdownOpen(false);
        setMobileDrawerOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeTopPopover, activeUtilityPanel, termDropdownOpen, mobileDrawerOpen]);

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
    if (activeTopPopover === 'notifications') {
      void loadNotifications();
    }
  }, [activeTopPopover, loadNotifications]);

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

  const closeAllChromeMenus = () => {
    setActiveUtilityPanel(null);
    setActiveTopPopover(null);
    setTermDropdownOpen(false);
    setMobileDrawerOpen(false);
  };

  const openSetup = (stepIdx: number) => {
    if (!isAdminRole) return;
    closeAllChromeMenus();
    if (onOpenSetupStep) {
      onOpenSetupStep(stepIdx);
    } else {
      onNavigate('setup');
    }
  };

  const openInsightSection = (subView: InsightSubView) => {
    if (!isAdminRole) return;
    closeAllChromeMenus();
    setActiveInsightSubView(subView);
    try {
      sessionStorage.setItem('smartgrid_insight_tab', subView);
      window.dispatchEvent(new CustomEvent('smartgrid:insight-tab', { detail: subView }));
    } catch {}
    onNavigate('feedback');
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // =========================================================
  // DYNAMIC ROLE-BASED NAVIGATION GROUPS
  // Strictly separate menus for Students, BRs, Faculty, and Admins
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
            closeAllChromeMenus();
            onNavigate('student-dashboard');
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
            closeAllChromeMenus();
            onNavigate('timetables');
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
            closeAllChromeMenus();
            onNavigate('student-voting');
          }
        },
        {
          id: 'nav-student-preferences',
          label: 'My Preferences',
          icon: Sliders,
          isActive: activeRoute === 'student-preferences',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('student-preferences');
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
            closeAllChromeMenus();
            onNavigate('account-settings');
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
            closeAllChromeMenus();
            onNavigate('br-dashboard');
          }
        },
        {
          id: 'nav-br-timetable',
          label: 'Batch Timetable',
          icon: Calendar,
          meta: currentUser.batchCode || 'Grid',
          isActive: activeRoute === 'timetables',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('timetables');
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
            closeAllChromeMenus();
            onNavigate('account-settings');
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
                  closeAllChromeMenus();
                  onNavigate('super-admin');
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
            closeAllChromeMenus();
            onNavigate('home');
          }
        },
        {
          id: 'nav-generate',
          label: 'Generate Schedule',
          icon: Sparkles,
          isActive: activeRoute === 'generate',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('generate');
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
            closeAllChromeMenus();
            onNavigate('timetables');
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
          meta: `${
            storeSnapshot.sections.filter(
              s => !s.instructorId && !(s.sessionType === 'Lab' && s.labEngineerId)
            ).length || 'Ready'
          }`,
          metaAccent: storeSnapshot.sections.some(
            s => !s.instructorId && !(s.sessionType === 'Lab' && s.labEngineerId)
          ),
          isActive: activeRoute === 'assignments',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('assignments');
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
          onClick: () => openInsightSection('analytics')
        },
        {
          id: 'nav-validation-reports',
          label: 'Validation & Reports',
          icon: FileCheck2,
          meta: 'Audit',
          metaAccent: true,
          isActive: activeRoute === 'validation-reports',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('validation-reports');
          }
        },
        {
          id: 'nav-rescheduling',
          label: 'Disruption Repair',
          icon: Wrench,
          meta: 'Tabu',
          isActive: activeRoute === 'rescheduling',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('rescheduling');
          }
        },
        {
          id: 'nav-history',
          label: 'Schedule History',
          icon: History,
          meta: String(storeSnapshot.scenarios.length),
          isActive: activeRoute === 'feedback' && activeInsightSubView === 'history',
          onClick: () => openInsightSection('history')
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
            closeAllChromeMenus();
            onNavigate('admin-voting');
          }
        },
        {
          id: 'nav-admin-br-management',
          label: 'Batch Representatives',
          icon: ShieldCheck,
          meta: '2/Batch',
          isActive: activeRoute === 'admin-br-management',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('admin-br-management');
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
                  closeAllChromeMenus();
                  onNavigate('admin-users');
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
                  closeAllChromeMenus();
                  onNavigate('academic-config');
                }
              },
              {
                id: 'nav-settings',
                label: 'Workspace Settings',
                icon: Settings,
                isActive: activeRoute === 'settings',
                onClick: () => {
                  closeAllChromeMenus();
                  onNavigate('settings');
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
            closeAllChromeMenus();
            onNavigate('faculty-dashboard');
          }
        },
        {
          id: 'nav-faculty-matrix',
          label: 'My Weekly Timetable',
          icon: BookOpen,
          meta: 'Grid',
          isActive: activeRoute === 'timetables',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('timetables');
          }
        },
        {
          id: 'nav-faculty-preferences',
          label: 'Availability & Blocks',
          icon: Clock,
          isActive: activeRoute === 'faculty-preferences',
          onClick: () => {
            closeAllChromeMenus();
            onNavigate('faculty-preferences');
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
            closeAllChromeMenus();
            onNavigate('account-settings');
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

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => ({
    'group-academic': true,
    'group-analytics': true,
    'group-administration': true,
    'group-student-account': true,
    'group-br-account': true,
    'group-faculty-account': true
  }));

  // Ensure the group containing the active route automatically expands
  useEffect(() => {
    const activeGroup = navigationGroups.find(g => g.items.some(i => i.isActive));
    if (activeGroup && collapsedGroups[activeGroup.id]) {
      setCollapsedGroups(prev => ({ ...prev, [activeGroup.id]: false }));
    }
  }, [activeRoute, setupStep, activeInsightSubView]);

  const toggleGroupCollapse = (groupId: string) => {
    setCollapsedGroups(prev => {
      const isCurrentlyCollapsed = prev[groupId] ?? true;
      return {
        ...prev,
        [groupId]: !isCurrentlyCollapsed
      };
    });
  };

  const toggleUtilityPanel = (panel: Exclude<UtilityPanelType, null>) => {
    setActiveTopPopover(null);
    setActiveUtilityPanel(prev => (prev === panel ? null : panel));
  };

  const toggleTopPopover = (popover: Exclude<TopPopoverType, null>) => {
    setActiveUtilityPanel(null);
    setActiveTopPopover(prev => (prev === popover ? null : popover));
  };

  const userInitials = useMemo(
    () =>
      currentUser.name
        .split(' ')
        .filter(Boolean)
        .map(n => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase() || 'SG',
    [currentUser.name]
  );

  const roleWorkspaceBadge = useMemo(() => {
    if (isSuperAdmin) return 'Super Admin';
    if (isStudentRole) return `Student · ${currentUser.batchCode || 'Cohort'}`;
    if (isBrRole) return `BR · ${currentUser.batchCode || 'Cohort'}`;
    if (isFacultyRole) return 'Faculty Studio';
    if (isDeptAdmin && authorizedDept) return `${authorizedDept.code} · Dept Admin`;
    if (isUniversityAdmin) return 'University Admin';
    return currentUser.role || 'Workspace';
  }, [
    isSuperAdmin,
    isStudentRole,
    isBrRole,
    isFacultyRole,
    isDeptAdmin,
    authorizedDept,
    isUniversityAdmin,
    currentUser.batchCode,
    currentUser.role
  ]);

  const activeRouteLabel = useMemo(() => {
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
      case 'rescheduling':
        return 'Disruption Rescheduling';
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

  const flattenedCollapsedItems = useMemo(
    () =>
      navigationGroups.flatMap((group, gIdx) =>
        group.items.map((item, iIdx) => ({
          ...item,
          groupHeading: group.heading,
          startsNewGroup: gIdx > 0 && iIdx === 0
        }))
      ),
    [navigationGroups]
  );

  return (
    <div className="h-screen w-full overflow-hidden flex bg-[#f9f0e5] text-[#062b42]">
      {/* =========================================================
           1. UNIFIED COLLAPSIBLE SIDEBAR (Desktop & Tablet md+)
              Single cohesive Deep Navy (#062b42) architectural spine
          ========================================================= */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 hidden md:flex flex-col h-screen bg-[#062b42] text-[#f9f0e5] border-r border-white/10 select-none transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          sidebarExpanded ? 'w-[268px]' : 'w-[76px]'
        }`}
        aria-label="Primary application sidebar"
      >
        {/* Top Brand & Collapse Toggle Lockup */}
        <div
          className={`h-16 px-3.5 border-b border-white/10 flex items-center shrink-0 ${
            sidebarExpanded ? 'justify-between gap-2' : 'justify-center'
          }`}
        >
          {sidebarExpanded ? (
            <>
              <button
                type="button"
                onClick={() => {
                  closeAllChromeMenus();
                  onNavigate(homeRouteForRole);
                }}
                title={institutionName}
                aria-label="Return to workspace home"
                className="min-w-0 rounded-xl py-1 px-1 hover:bg-white/[0.05] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c9fcff]"
              >
                <SmartGridLogo variant="primary" theme="dark" size="xs" />
              </button>

              <button
                type="button"
                onClick={handleToggleSidebar}
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
                className="w-8 h-8 rounded-lg text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </>
          ) : (
            <Tooltip content={`${institutionName} · Home`} side="right">
              <button
                type="button"
                onClick={() => {
                  closeAllChromeMenus();
                  onNavigate(homeRouteForRole);
                }}
                aria-label="Return to workspace home"
                className="w-10 h-10 rounded-xl bg-[#09334d] hover:bg-[#0d4163] border border-white/12 flex items-center justify-center transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c9fcff]"
              >
                <SmartGridLogo variant="icon" theme="dark" size="xs" />
              </button>
            </Tooltip>
          )}
        </div>

        {/* Workspace Identity & Active Academic Term Selector */}
        {sidebarExpanded ? (
          <div ref={termSelectorRef} className="px-3 pt-3 pb-2 relative shrink-0">
            <button
              type="button"
              onClick={() => {
                if (isUniversityAdmin) setTermDropdownOpen(prev => !prev);
              }}
              title={`${institutionName} · ${activeTerm}`}
              aria-expanded={isUniversityAdmin ? termDropdownOpen : undefined}
              className={`w-full rounded-xl bg-[#09334d] border border-white/12 px-3 py-2.5 text-left transition-all ${
                isUniversityAdmin
                  ? 'hover:bg-[#0d4163] hover:border-white/22 cursor-pointer'
                  : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#c9fcff]/85 truncate">
                  <FlowerMark className="w-2.5 h-2.5 shrink-0" color="#ff4a22" />
                  <span className="truncate">{roleWorkspaceBadge}</span>
                </span>
                {isUniversityAdmin && (
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#c9fcff]/75 shrink-0 transition-transform duration-200 ${
                      termDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                )}
              </div>

              <div className="mt-1 text-[12.5px] font-semibold text-[#f9f0e5] truncate leading-snug">
                {institutionName}
              </div>

              <div className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#062b42]/80 border border-white/10 text-[11px] font-mono-tabular text-[#c9fcff]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#ff4a22]" />
                <span className="truncate">{activeTerm}</span>
              </div>
            </button>

            <AnimatePresence>
              {isUniversityAdmin && termDropdownOpen && (
                <motion.div
                  variants={shouldReduceMotion ? undefined : sgPopoverVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="absolute left-3 right-3 top-full mt-1.5 bg-[#09334d] border border-white/18 rounded-xl p-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.5)] z-50 space-y-1 max-h-[300px] overflow-y-auto"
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
                          type="button"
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
        ) : (
          <div className="py-2.5 flex justify-center border-b border-white/10 shrink-0">
            <Tooltip content="Expand sidebar" side="right">
              <button
                type="button"
                onClick={handleToggleSidebar}
                aria-label="Expand navigation sidebar"
                className="w-9 h-9 rounded-lg text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </Tooltip>
          </div>
        )}

        {/* Primary Role-Based Navigation Tree */}
        {sidebarExpanded ? (
          <nav
            className="flex-1 flex flex-col justify-start gap-3.5 px-3 py-3 overflow-y-auto"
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
                      className="w-full px-2.5 py-1 rounded-md flex items-center justify-between gap-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#f9f0e5]/50 hover:text-[#f9f0e5]/90 hover:bg-white/[0.05] transition-colors select-none cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <span className="font-mono-tabular text-[#ff4a22]">{group.code}</span>
                        <span className="truncate">{group.heading}</span>
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-[#f9f0e5]/45 shrink-0 transition-transform duration-200 ${
                          isGroupCollapsed ? '-rotate-90' : 'rotate-0'
                        }`}
                      />
                    </button>
                  ) : (
                    <div className="px-2.5 py-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#f9f0e5]/50 select-none">
                      <span className="font-mono-tabular text-[#ff4a22]">{group.code}</span>
                      <span>{group.heading}</span>
                    </div>
                  )}

                  <AnimatePresence initial={false}>
                    {!isGroupCollapsed && (
                      <motion.div
                        initial={shouldReduceMotion ? false : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={shouldReduceMotion ? undefined : { opacity: 0, height: 0 }}
                        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                        className="space-y-0.5 overflow-hidden"
                      >
                        {group.items.map(item => {
                          const Icon = item.icon;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={item.onClick}
                              title={`${item.label}${item.meta ? ` (${item.meta})` : ''}`}
                              aria-current={item.isActive ? 'page' : undefined}
                              className={`group relative w-full h-9 flex items-center justify-between gap-2 px-3 rounded-xl text-[13px] leading-none transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer active:scale-[0.985] ${
                                item.isActive
                                  ? 'bg-white/[0.12] text-[#f9f0e5] font-semibold shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]'
                                  : 'text-[#f9f0e5]/74 hover:bg-white/[0.06] hover:text-[#f9f0e5] font-normal'
                              }`}
                            >
                              {item.isActive && (
                                <motion.span
                                  layoutId={
                                    shouldReduceMotion ? undefined : 'sg-sidebar-active-indicator'
                                  }
                                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                                  className="absolute left-0 top-1.5 bottom-1.5 w-[3.5px] rounded-r-full bg-[#ff4a22]"
                                  aria-hidden="true"
                                />
                              )}

                              <span className="flex items-center gap-2.5 min-w-0">
                                <Icon
                                  className={`w-[15.5px] h-[15.5px] shrink-0 transition-transform duration-200 group-hover:translate-x-[1px] ${
                                    item.isActive
                                      ? 'text-[#c9fcff]'
                                      : 'text-[#f9f0e5]/55 group-hover:text-[#f9f0e5]'
                                  }`}
                                />
                                <span className="truncate">{item.label}</span>
                              </span>

                              {item.meta && (
                                <span
                                  className={`text-[10.5px] font-mono-tabular px-1.5 py-0.5 rounded-md shrink-0 ${
                                    item.isActive
                                      ? 'bg-[#ff4a22]/22 text-[#c9fcff] font-medium'
                                      : item.metaAccent
                                      ? 'text-[#f9f0e5]/75'
                                      : 'text-[#f9f0e5]/50 group-hover:text-[#f9f0e5]/80'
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
        ) : (
          <nav
            className="flex-1 flex flex-col items-center gap-1.5 py-3 px-2 overflow-y-auto"
            aria-label="Collapsed workspace navigation"
          >
            {flattenedCollapsedItems.map(item => {
              const Icon = item.icon;
              return (
                <React.Fragment key={item.id}>
                  {item.startsNewGroup && (
                    <div className="w-6 h-[1px] bg-white/10 my-1 shrink-0" />
                  )}
                  <Tooltip content={item.label} side="right">
                    <button
                      type="button"
                      onClick={item.onClick}
                      aria-label={item.label}
                      aria-current={item.isActive ? 'page' : undefined}
                      className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                        item.isActive
                          ? 'bg-white/[0.14] text-[#c9fcff] ring-1 ring-[#ff4a22]/75'
                          : 'text-[#f9f0e5]/62 hover:text-[#f9f0e5] hover:bg-white/[0.08]'
                      }`}
                    >
                      {item.isActive && (
                        <span
                          className="absolute -left-2 top-2 bottom-2 w-[3px] rounded-r-full bg-[#ff4a22]"
                          aria-hidden="true"
                        />
                      )}
                      <Icon className="w-[17px] h-[17px]" />
                    </button>
                  </Tooltip>
                </React.Fragment>
              );
            })}
          </nav>
        )}

        {/* Sidebar Bottom Utility Controls + Anchored Help/Info Popover */}
        <div
          ref={sidebarPopoversRef}
          className="relative px-3 py-3 border-t border-white/10 bg-[#042133]/55 shrink-0"
        >
          {sidebarExpanded ? (
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => toggleUtilityPanel('help')}
                title="Scheduling Guide"
                aria-expanded={activeUtilityPanel === 'help'}
                className={`h-8.5 rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
                  activeUtilityPanel === 'help'
                    ? 'bg-[#09334d] text-[#c9fcff] ring-1 ring-white/18'
                    : 'text-[#f9f0e5]/70 hover:text-[#f9f0e5] hover:bg-white/[0.08]'
                }`}
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Guide</span>
              </button>

              <button
                type="button"
                onClick={() => toggleUtilityPanel('info')}
                title="Workspace Overview"
                aria-expanded={activeUtilityPanel === 'info'}
                className={`h-8.5 rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
                  activeUtilityPanel === 'info'
                    ? 'bg-[#09334d] text-[#c9fcff] ring-1 ring-white/18'
                    : 'text-[#f9f0e5]/70 hover:text-[#f9f0e5] hover:bg-white/[0.08]'
                }`}
              >
                <Info className="w-3.5 h-3.5" />
                <span>Status</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  closeAllChromeMenus();
                  onNavigate(isUniversityAdmin ? 'academic-config' : 'account-settings');
                }}
                title={isUniversityAdmin ? 'Academic Configuration' : 'Account Profile'}
                className={`h-8.5 rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
                  activeRoute === 'academic-config' || activeRoute === 'account-settings'
                    ? 'bg-[#09334d] text-[#c9fcff] ring-1 ring-white/18'
                    : 'text-[#f9f0e5]/70 hover:text-[#f9f0e5] hover:bg-white/[0.08]'
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Config</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              <Tooltip content="Scheduling Guide" side="right">
                <button
                  type="button"
                  onClick={() => toggleUtilityPanel('help')}
                  aria-label="Scheduling Guide"
                  className={`w-9.5 h-9.5 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                    activeUtilityPanel === 'help'
                      ? 'bg-[#09334d] text-[#c9fcff]'
                      : 'text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/[0.08]'
                  }`}
                >
                  <HelpCircle className="w-4 h-4" />
                </button>
              </Tooltip>
              <Tooltip content="Workspace Status" side="right">
                <button
                  type="button"
                  onClick={() => toggleUtilityPanel('info')}
                  aria-label="Workspace Status"
                  className={`w-9.5 h-9.5 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                    activeUtilityPanel === 'info'
                      ? 'bg-[#09334d] text-[#c9fcff]'
                      : 'text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/[0.08]'
                  }`}
                >
                  <Info className="w-4 h-4" />
                </button>
              </Tooltip>
              <Tooltip content={isUniversityAdmin ? 'Academic Config' : 'Settings'} side="right">
                <button
                  type="button"
                  onClick={() => {
                    closeAllChromeMenus();
                    onNavigate(isUniversityAdmin ? 'academic-config' : 'account-settings');
                  }}
                  aria-label="Settings"
                  className={`w-9.5 h-9.5 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                    activeRoute === 'academic-config' || activeRoute === 'account-settings'
                      ? 'bg-[#09334d] text-[#c9fcff]'
                      : 'text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/[0.08]'
                  }`}
                >
                  <Settings className="w-4 h-4" />
                </button>
              </Tooltip>
            </div>
          )}

          {/* Sidebar Utility Popovers (Help Guide & Workspace Overview) */}
          <AnimatePresence>
            {activeUtilityPanel && (
              <motion.div
                key={activeUtilityPanel}
                variants={shouldReduceMotion ? undefined : sgPopoverVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className={`fixed bottom-4 z-50 w-80 bg-white text-[#062b42] border border-[#062b42]/14 rounded-2xl shadow-[0_24px_64px_-16px_rgba(6,43,66,0.32)] p-4 ${
                  sidebarExpanded ? 'left-[280px]' : 'left-[88px]'
                }`}
              >
                {activeUtilityPanel === 'help' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-[#062b42]/10 pb-2.5">
                      <div className="flex items-center gap-2">
                        <HelpCircle className="w-4 h-4 text-[#ff4a22]" />
                        <span className="text-xs font-bold text-[#062b42]">
                          University Scheduling Guide
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveUtilityPanel(null)}
                        aria-label="Close guide"
                        className="p-1 rounded-full text-[#062b42]/50 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="space-y-2 text-xs">
                      <div className="p-3 rounded-xl bg-[#fcf7f1] border border-[#062b42]/10">
                        <div className="font-semibold text-[#062b42] mb-0.5">
                          Operating Hours ({activeTiming.operatingHoursLabel})
                        </div>
                        <p className="text-[11.5px] text-[#062b42]/70 leading-relaxed">
                          {activeTiming.slots.length} daily slots across{' '}
                          {activeTiming.workingDays.join('–')}.
                          {activeTiming.middayBreak.enabled
                            ? ` Protected Midday Break: ${activeTiming.middayBreak.fullRangeLabel}.`
                            : ' Continuous daytime scheduling.'}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-[#fcf7f1] border border-[#062b42]/10">
                        <div className="font-semibold text-[#062b42] mb-0.5">
                          {activeTiming.periodLengthMinutes}m Lectures &amp;{' '}
                          {activeTiming.labDurationMinutes}m Labs
                        </div>
                        <p className="text-[11.5px] text-[#062b42]/70">
                          Lectures: {activeTiming.periodLengthMinutes} mins · Labs:{' '}
                          {activeTiming.labSpanSlots} continuous slots
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {activeUtilityPanel === 'info' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-[#062b42]/10 pb-2.5">
                      <div className="flex items-center gap-2">
                        <Info className="w-4 h-4 text-[#5300ff]" />
                        <span className="text-xs font-bold text-[#062b42]">Workspace Overview</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveUtilityPanel(null)}
                        aria-label="Close workspace overview"
                        className="p-1 rounded-full text-[#062b42]/50 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 divide-x divide-[#062b42]/10 border border-[#062b42]/12 bg-[#fcf7f1] rounded-xl text-xs">
                      <div className="p-3">
                        <div className="text-[10.5px] text-[#062b42]/55 font-medium">Courses</div>
                        <div className="font-bold text-[#062b42] text-base mt-0.5 font-mono-tabular">
                          {storeSnapshot.courses.length}
                        </div>
                      </div>
                      <div className="p-3">
                        <div className="text-[10.5px] text-[#062b42]/55 font-medium">Scheduled</div>
                        <div className="font-bold text-[#062b42] text-base mt-0.5 font-mono-tabular">
                          {scheduledCount} / {totalSections}
                        </div>
                      </div>
                    </div>
                    {isUniversityAdmin && (
                      <Button
                        variant="destructive"
                        fillStyle="outline"
                        size="sm"
                        fullWidth
                        loading={isResettingWorkspace}
                        loadingText="Resetting..."
                        leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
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
                      >
                        Reset Workspace
                      </Button>
                    )}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </aside>

      {/* =========================================================
           2. MAIN APPLICATION WORKSPACE COLUMN
              Sticky Integrated Header + Page Canvas
          ========================================================= */}
      <div
        ref={mainScrollRef}
        className={`flex-1 min-w-0 h-screen overflow-y-auto overflow-x-hidden flex flex-col bg-[#f9f0e5] transition-[margin-left] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          sidebarExpanded ? 'md:ml-[268px]' : 'md:ml-[76px]'
        }`}
      >
        {/* Mobile Slide-Over Navigation Drawer */}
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
                className="relative w-76 max-w-[85vw] bg-[#062b42] text-[#f9f0e5] h-full flex flex-col justify-between p-4 z-10 overflow-y-auto shadow-2xl border-r border-white/10"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-white/12">
                    <SmartGridLogo variant="primary" theme="dark" size="xs" />
                    <button
                      type="button"
                      onClick={() => setMobileDrawerOpen(false)}
                      aria-label="Close navigation menu"
                      className="p-1.5 rounded-full text-[#f9f0e5]/65 hover:text-[#f9f0e5] hover:bg-white/10 cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Mobile Workspace Info Card */}
                  <div className="rounded-xl bg-[#09334d] border border-white/12 px-3 py-2.5 space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#c9fcff]/80">
                      {roleWorkspaceBadge}
                    </div>
                    <div className="text-xs font-semibold text-[#f9f0e5] truncate">
                      {institutionName}
                    </div>
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-tabular text-[#c9fcff]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#ff4a22]" />
                      <span>{activeTerm}</span>
                    </div>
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
                              <span className="font-mono-tabular text-[#ff4a22]">{group.code}</span>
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
                            <span className="font-mono-tabular text-[#ff4a22]">{group.code}</span>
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
                                  type="button"
                                  onClick={item.onClick}
                                  className={`relative w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs cursor-pointer ${
                                    item.isActive
                                      ? 'bg-white/[0.12] text-[#f9f0e5] font-semibold'
                                      : 'text-[#f9f0e5]/75 hover:bg-white/[0.07] hover:text-[#f9f0e5]'
                                  }`}
                                >
                                  {item.isActive && (
                                    <span
                                      className="absolute left-0 top-1.5 bottom-1.5 w-[3.5px] rounded-r-full bg-[#ff4a22]"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="flex items-center gap-2.5 min-w-0">
                                    <Icon
                                      className={`w-4 h-4 shrink-0 ${
                                        item.isActive ? 'text-[#c9fcff]' : 'text-[#f9f0e5]/60'
                                      }`}
                                    />
                                    <span className="truncate">{item.label}</span>
                                  </span>
                                  {item.meta && (
                                    <span
                                      className={`text-[10.5px] font-mono-tabular shrink-0 ${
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

                <div className="pt-4 mt-4 border-t border-white/12 space-y-3">
                  {isAdminRole && isCatalogManager && !isDeptAdmin && (
                    <Button
                      variant="tertiary"
                      fillStyle="outline"
                      size="sm"
                      fullWidth
                      leftIcon={<Upload className="w-3.5 h-3.5" />}
                      onClick={() => {
                        setMobileDrawerOpen(false);
                        setShowImportWizard(true);
                      }}
                    >
                      Import Academic Data
                    </Button>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs min-w-0">
                      <div className="font-semibold text-[#f9f0e5] truncate">
                        {currentUser.name}
                      </div>
                      <div className="text-[#c9fcff]/80 flex items-center gap-1 truncate text-[11px]">
                        <UserCheck className="w-3 h-3 text-[#ff4a22] shrink-0" />
                        <span className="truncate">{currentUser.role}</span>
                      </div>
                    </div>
                    <Button variant="primary" fillStyle="outline" size="xs" onClick={onSignOut}>
                      Sign out
                    </Button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Integrated Sticky Top Navigation Bar */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 bg-[#f9f0e5]/90 backdrop-blur-md border-b border-[#062b42]/10 flex items-center justify-between gap-3 shrink-0">
          {/* Left: Mobile Trigger + Role Context & Route Breadcrumbs */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="md:hidden w-10 h-10 rounded-full bg-white border border-[#062b42]/14 text-[#062b42] flex items-center justify-center hover:border-[#ff4a22] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff4a22] transition-colors cursor-pointer shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4.5 h-4.5" />
            </button>

            <div className="md:hidden flex items-center shrink-0">
              <SmartGridLogo variant="primary" theme="light" size="xs" />
            </div>

            <div className="hidden md:flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-[#062b42]/12 text-[11px] font-semibold text-[#062b42] shrink-0 shadow-[0_1px_4px_rgba(6,43,66,0.04)]">
                <FlowerMark className="w-2.5 h-2.5 shrink-0" color="#ff4a22" />
                <span>{roleWorkspaceBadge}</span>
              </span>

              <Breadcrumbs
                className="min-w-0"
                items={[
                  {
                    label: activeRouteLabel
                  }
                ]}
              />

              <span className="hidden xl:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#dddcff]/65 text-[10.5px] font-mono-tabular font-semibold text-[#5300ff] shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[#5300ff]" />
                {activeTerm}
              </span>
            </div>
          </div>

          {/* Center: Global Search (Admin Roles) */}
          {isAdminRole && (
            <div className="hidden md:flex flex-1 max-w-md mx-auto justify-center min-w-0">
              <GlobalSearch onNavigate={onNavigate} onOpenSetupStep={openSetup} />
            </div>
          )}

          {/* Right: Quick Role Actions + Notifications + Profile Menu */}
          <div ref={topPopoversRef} className="flex items-center gap-2 shrink-0 relative">
            {isAdminRole && (
              <div className="md:hidden">
                <GlobalSearch
                  onNavigate={onNavigate}
                  onOpenSetupStep={openSetup}
                  variant="compact"
                />
              </div>
            )}

            {isAdminRole && isSuperAdmin && activeRoute !== 'super-admin' && (
              <div className="hidden lg:block">
                <Button
                  variant="secondary"
                  fillStyle="filled"
                  size="sm"
                  leftIcon={<Building2 className="w-3.5 h-3.5 text-[#c9fcff]" />}
                  onClick={() => {
                    closeAllChromeMenus();
                    onNavigate('super-admin');
                  }}
                >
                  Super Admin
                </Button>
              </div>
            )}

            {isAdminRole && isCatalogManager && !isDeptAdmin && (
              <div className="hidden sm:block">
                <Button
                  variant="secondary"
                  fillStyle="outline"
                  size="sm"
                  leftIcon={<Upload className="w-3.5 h-3.5" />}
                  onClick={() => {
                    closeAllChromeMenus();
                    setShowImportWizard(true);
                  }}
                  title="Universal CSV & Excel Data Importer"
                >
                  Import Data
                </Button>
              </div>
            )}

            {/* Notifications Trigger */}
            <button
              type="button"
              onClick={() => toggleTopPopover('notifications')}
              aria-label="Notifications"
              aria-expanded={activeTopPopover === 'notifications'}
              title="Notifications"
              className={`relative w-10 h-10 rounded-full border flex items-center justify-center transition-all cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff4a22] ${
                activeTopPopover === 'notifications'
                  ? 'bg-[#062b42] border-[#062b42] text-[#f9f0e5]'
                  : 'bg-white border-[#062b42]/14 text-[#062b42] hover:border-[#ff4a22]'
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#ff4a22] text-[#f9f0e5] text-[9.5px] font-mono-tabular font-bold flex items-center justify-center ring-2 ring-[#f9f0e5]">
                  {unreadCount}
                </span>
              )}
            </button>

            {/* Integrated Profile Dropdown Trigger */}
            <button
              type="button"
              onClick={() => toggleTopPopover('profile')}
              aria-label="Account profile menu"
              aria-expanded={activeTopPopover === 'profile'}
              className={`h-10 pl-1.5 pr-2.5 rounded-full border flex items-center gap-2 transition-all cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff4a22] ${
                activeTopPopover === 'profile'
                  ? 'bg-white border-[#ff4a22] ring-2 ring-[#ff4a22]/15'
                  : 'bg-white border-[#062b42]/14 hover:border-[#062b42]/30'
              }`}
            >
              <span className="w-6.5 h-6.5 rounded-full bg-[#062b42] text-[#c9fcff] text-[10.5px] font-bold flex items-center justify-center shrink-0">
                {userInitials}
              </span>
              <span className="hidden xl:flex flex-col items-start text-left leading-none max-w-[128px]">
                <span className="text-[12px] font-semibold text-[#062b42] truncate w-full">
                  {currentUser.name}
                </span>
                <span className="text-[10px] text-[#062b42]/58 truncate w-full mt-0.5">
                  {currentUser.role}
                </span>
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#062b42]/55 transition-transform duration-200 ${
                  activeTopPopover === 'profile' ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Top-Right Notifications Popover */}
            <AnimatePresence>
              {activeTopPopover === 'notifications' && (
                <motion.div
                  variants={shouldReduceMotion ? undefined : sgPopoverVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="absolute right-0 top-full mt-2 w-[336px] max-w-[calc(100vw-2rem)] bg-white border border-[#062b42]/14 rounded-2xl shadow-[0_24px_64px_-18px_rgba(6,43,66,0.28)] p-4 z-50"
                >
                  <div className="flex items-center justify-between border-b border-[#062b42]/10 pb-2.5 mb-3">
                    <div className="flex items-center gap-2">
                      <Bell className="w-4 h-4 text-[#ff4a22]" />
                      <span className="text-xs font-bold text-[#062b42]">Notifications</span>
                    </div>
                    {notifications.some(n => n.unread) && (
                      <button
                        type="button"
                        onClick={handleMarkAllNotificationsRead}
                        className="text-[11px] font-semibold text-[#ff4a22] hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>

                  <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                    {notifications.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[#062b42]/55">
                        You are all caught up — no notifications.
                      </div>
                    ) : (
                      notifications.map(n => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleMarkNotificationRead(n.id, n.fromBackend)}
                          className={`w-full text-left p-3 rounded-xl border text-xs space-y-1 transition-colors cursor-pointer ${
                            n.unread
                              ? 'bg-[#fcf7f1] border-[#ff4a22]/25 hover:border-[#ff4a22]/55'
                              : 'bg-white border-[#062b42]/10 opacity-75'
                          }`}
                        >
                          <div className="flex items-center justify-between font-semibold text-[#062b42] gap-2">
                            <span className="truncate">{n.title}</span>
                            <span className="text-[10px] font-mono-tabular text-[#062b42]/50 shrink-0">
                              {n.time}
                            </span>
                          </div>
                          <p className="text-[11.5px] text-[#062b42]/70 leading-relaxed">
                            {n.detail}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Top-Right Account Profile Popover */}
            <AnimatePresence>
              {activeTopPopover === 'profile' && (
                <motion.div
                  variants={shouldReduceMotion ? undefined : sgPopoverVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="absolute right-0 top-full mt-2 w-72 bg-white border border-[#062b42]/14 rounded-2xl shadow-[0_24px_64px_-18px_rgba(6,43,66,0.28)] p-4 z-50 space-y-3"
                >
                  <div className="flex items-center gap-2.5 pb-3 border-b border-[#062b42]/10">
                    <div className="w-10 h-10 rounded-full bg-[#062b42] text-[#c9fcff] font-bold text-xs flex items-center justify-center shrink-0">
                      {userInitials}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[#062b42] truncate">
                        {currentUser.name}
                      </div>
                      <div className="text-[11px] text-[#062b42]/60 truncate">
                        {currentUser.email}
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-[#fcf7f1] border border-[#062b42]/10 text-xs space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#062b42]/50">
                      Verified Role &amp; Scope
                    </div>
                    <div className="font-semibold text-[#062b42] flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#16a34a] shrink-0" />
                      <span className="truncate">
                        {isBrRole
                          ? `Batch Representative (${
                              currentUser.brGenderRole === 'female' ? 'Female BR' : 'Male BR'
                            })`
                          : currentUser.role}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#062b42]/68 truncate">{institutionName}</div>
                    {currentUser.batchCode && (
                      <div className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#dddcff]/70 text-[10.5px] font-mono-tabular font-semibold text-[#5300ff]">
                        Cohort: {currentUser.batchCode}
                        {currentUser.section ? ` · ${currentUser.section}` : ''}
                      </div>
                    )}
                  </div>

                  <div className="pt-1 flex items-center gap-2">
                    <Button
                      variant="secondary"
                      fillStyle="outline"
                      size="sm"
                      fullWidth
                      onClick={() => {
                        closeAllChromeMenus();
                        onNavigate('account-settings');
                      }}
                    >
                      Profile
                    </Button>
                    <Button
                      variant="primary"
                      fillStyle="outline"
                      size="sm"
                      fullWidth
                      leftIcon={<LogOut className="w-3.5 h-3.5" />}
                      onClick={() => {
                        closeAllChromeMenus();
                        onSignOut();
                      }}
                    >
                      Sign Out
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </header>

        {/* Page Layout Foundation */}
        <main className="flex-1 w-full max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 py-6 lg:py-8">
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
              key={`${activeRoute}-${
                activeRoute === 'setup'
                  ? setupStep
                  : activeRoute === 'feedback'
                  ? activeInsightSubView
                  : 'base'
              }`}
              initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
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
