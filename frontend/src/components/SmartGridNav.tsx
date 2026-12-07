import React, { useState } from 'react';
import {
  Home,
  Database,
  Sparkles,
  Calendar,
  BarChart3,
  Settings,
  Sliders,
  LogOut,
  Menu,
  X,
  ChevronDown,
  UserCheck,
  ShieldCheck
} from 'lucide-react';
import { useInstitutionalData, institutionalStore } from '../data/store';
import { SmartGridLogo } from './SmartGridLogo';
import { Button } from './ui';

export type RouteType =
  | 'home'
  | 'setup'
  | 'assignments'
  | 'generate'
  | 'rescheduling'
  | 'timetables'
  | 'feedback'
  | 'academic-config'
  | 'settings'
  | 'validation-reports'
  | 'student-dashboard'
  | 'student-preferences'
  | 'student-voting'
  | 'br-dashboard'
  | 'br-submit'
  | 'br-submissions'
  | 'br-results'
  | 'admin-voting'
  | 'admin-voting-analytics'
  | 'admin-br-management'
  | 'super-admin'
  | 'admin-users'
  | 'faculty-dashboard'
  | 'faculty-preferences'
  | 'account-settings'
  | 'portal'
  | 'timetable'
  | 'generator'
  | 'adaptive-engine'
  | 'student-voice'
  | 'solutions'
  | 'case-studies';

interface SmartGridNavProps {
  activeRoute: RouteType;
  onNavigate?: (route: RouteType) => void;
  onOpenAuth?: (mode?: 'signin' | 'signup') => void;
  currentUser?: { name: string; role: string; email?: string; institution?: string } | null;
  onSignOut?: () => void;
  onSwitchUser?: (user: { name: string; role: string; email: string; institution?: string }) => void;
}

export const SmartGridNav: React.FC<SmartGridNavProps> = ({
  activeRoute,
  onNavigate,
  onOpenAuth,
  currentUser,
  onSignOut,
  onSwitchUser
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [termMenuOpen, setTermMenuOpen] = useState(false);
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);

  const storeSnapshot = useInstitutionalData();
  const activeTermObj =
    storeSnapshot.terms.find(t => t.status === 'active') || storeSnapshot.terms[0];
  const activeTerm = activeTermObj?.name || 'Fall 2026';

  const handleSelectTerm = (termName: string) => {
    if (activeTermObj) {
      institutionalStore.updateTerm(activeTermObj.id, { name: termName });
    }
    setTermMenuOpen(false);
  };

  const navItems: {
    id: RouteType;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'setup', label: 'Data & Setup', icon: Database },
    { id: 'assignments', label: 'Assignments', icon: UserCheck },
    { id: 'academic-config', label: 'Academic Configuration', icon: Sliders },
    { id: 'generate', label: 'Generate', icon: Sparkles },
    { id: 'timetables', label: 'Timetables', icon: Calendar },
    { id: 'validation-reports', label: 'Validation & Reports', icon: ShieldCheck },
    { id: 'feedback', label: 'Feedback & Insights', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings }
  ];

  const isRouteActive = (id: RouteType) => {
    if (id === 'home' && (activeRoute === 'home' || activeRoute === 'portal')) return true;
    if (id === 'timetables' && (activeRoute === 'timetables' || activeRoute === 'timetable'))
      return true;
    if (
      id === 'generate' &&
      (activeRoute === 'generate' ||
        activeRoute === 'generator' ||
        activeRoute === 'adaptive-engine')
    )
      return true;
    if (id === 'feedback' && (activeRoute === 'feedback' || activeRoute === 'student-voice'))
      return true;
    return activeRoute === id;
  };



  return (
    <header className="sticky top-0 z-40 w-full bg-[#f9f0e5]/95 backdrop-blur-md border-b border-[#062b42]/12">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Left: Brand Identity + Term Selector */}
        <div className="flex items-center gap-4">
          <button
            onClick={() => onNavigate?.('home')}
            className="flex items-center gap-2.5 text-left group cursor-pointer rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff4a22]"
          >
            <SmartGridLogo variant="primary" theme="light" size="sm" />
          </button>

          {currentUser && (
            <div className="relative hidden xl:block pl-3 border-l border-[#062b42]/12">
              <button
                onClick={() => setTermMenuOpen(!termMenuOpen)}
                className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-[#dddcff]/40 border border-[#062b42]/14 text-xs font-medium text-[#062b42] transition-colors cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#ff4a22]" />
                <span>{activeTerm}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#062b42]/55" />
              </button>

              {termMenuOpen && (
                <div className="absolute left-3 mt-1.5 w-48 bg-white border border-[#062b42]/14 rounded-2xl shadow-[0_24px_60px_-18px_rgba(6,43,66,0.22)] py-1.5 z-50">
                  <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#062b42]/50">
                    Active Academic Term
                  </div>
                  {['Fall 2026', 'Spring 2027', 'Summer Intensive 2027'].map(term => (
                    <button
                      key={term}
                      onClick={() => handleSelectTerm(term)}
                      className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between hover:bg-[#f9f0e5]/75 cursor-pointer ${
                        activeTerm === term ? 'font-semibold text-[#062b42]' : 'text-[#062b42]/65'
                      }`}
                    >
                      <span>{term}</span>
                      {activeTerm === term && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[#ff4a22]" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Center: Primary Navigation Links */}
        {currentUser && (
          <nav className="hidden lg:flex items-center gap-1" aria-label="Main Navigation">
            {navItems.map(item => {
              const Icon = item.icon;
              const active = isRouteActive(item.id);
              return (
                <button
                  key={item.id}
                  onClick={() => onNavigate?.(item.id)}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#062b42] text-[#f9f0e5]'
                      : 'text-[#062b42]/65 hover:text-[#062b42] hover:bg-white/75'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Right: User Persona Switcher & Account Controls */}
        <div className="flex items-center gap-2.5">
          {currentUser ? (
            <>
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-[#062b42]/14 bg-white text-left">
                <div className="w-6 h-6 rounded-full bg-[#dddcff] text-[#062b42] font-semibold text-xs flex items-center justify-center shrink-0">
                  {currentUser.name
                    .split(' ')
                    .map(n => n[0])
                    .join('')
                    .slice(0, 2)}
                </div>
                <div className="hidden md:block">
                  <div className="text-xs font-semibold text-[#062b42] leading-tight">
                    {currentUser.name}
                  </div>
                  <div className="text-[11px] text-[#062b42]/60 leading-tight flex items-center gap-1">
                    <span>{currentUser.role}</span>
                  </div>
                </div>
              </div>

              {onSignOut && (
                <button
                  onClick={onSignOut}
                  className="p-2 rounded-full text-[#062b42]/60 hover:text-[#062b42] hover:bg-white/80 transition-colors cursor-pointer"
                  title="Sign Out"
                  aria-label="Sign Out"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              )}

              <button
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="lg:hidden p-2 rounded-full text-[#062b42] hover:bg-white/80 cursor-pointer"
                aria-label="Toggle Menu"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2.5">
              <Button variant="secondary" size="sm" onClick={() => onOpenAuth?.('signin')}>
                Sign In
              </Button>
              <Button
                variant="primary"
                fillStyle="filled"
                size="sm"
                onClick={() => onOpenAuth?.('signup')}
              >
                Open Workspace
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {currentUser && mobileMenuOpen && (
        <div className="lg:hidden border-t border-[#062b42]/12 bg-[#f9f0e5] px-4 py-3 space-y-1">
          {navItems.map(item => {
            const Icon = item.icon;
            const active = isRouteActive(item.id);
            return (
              <button
                key={item.id}
                onClick={() => {
                  onNavigate?.(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  active ? 'bg-[#062b42] text-[#f9f0e5]' : 'text-[#062b42]/70 hover:bg-white/75'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
};
