import React from 'react';
import { SmartGridNav, RouteType } from './SmartGridNav';
import { AlertTriangle, Sparkles, ArrowRight } from 'lucide-react';

interface AdaptiveEngineProps {
  onNavigate?: (route: RouteType) => void;
  onOpenAuth?: (mode?: 'signin' | 'signup') => void;
  onSignOut?: () => void;
  currentUser?: { name: string; role: string; institution?: string } | null;
  hideNav?: boolean;
}

export const AdaptiveEngine: React.FC<AdaptiveEngineProps> = ({
  onNavigate,
  onOpenAuth,
  onSignOut,
  currentUser,
  hideNav = false
}) => {
  const openDisruptionsHub = () => {
    try {
      sessionStorage.setItem('smartgrid_insight_tab', 'disruptions');
      window.dispatchEvent(new CustomEvent('smartgrid:insight-tab', { detail: 'disruptions' }));
    } catch {}
    onNavigate?.('feedback');
  };

  return (
    <div className="min-h-screen bg-[#F7F6EF] text-[#171717] antialiased">
      {!hideNav && (
        <SmartGridNav
          activeRoute="adaptive-engine"
          onNavigate={onNavigate}
          onOpenAuth={onOpenAuth}
          onSignOut={onSignOut}
          currentUser={currentUser}
        />
      )}

      <div className="max-w-[960px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="sf-card-white p-6 sm:p-8 space-y-5">
          <div className="space-y-1.5 border-b border-[#E4E2DA] pb-4">
            <h1 className="font-serif-editorial text-2xl sm:text-3xl text-[#171717]">
              Adaptive Scheduling &amp; Tabu Search Repair
            </h1>
            <p className="text-xs sm:text-sm text-[#57564F]">
              Timetable generation and post-publication disruption rescheduling execute against your live institutional database via the FastAPI optimization and Tabu Search endpoints.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => onNavigate?.('generate')}
              className="p-5 rounded-xl border border-[#E4E2DA] bg-[#F7F6EF]/60 hover:border-[#171717] text-left space-y-2 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <Sparkles className="w-4 h-4 text-[#171717]" />
                <ArrowRight className="w-4 h-4 text-[#77766F]" />
              </div>
              <div className="text-sm font-semibold text-[#171717]">
                Full Schedule Generation (DSatur → GA → SA)
              </div>
              <p className="text-xs text-[#57564F]">
                Generate and validate conflict-free schedules across scoped academic terms and departments.
              </p>
            </button>

            <button
              type="button"
              onClick={openDisruptionsHub}
              className="p-5 rounded-xl border border-[#E4E2DA] bg-[#F7F6EF]/60 hover:border-[#171717] text-left space-y-2 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <AlertTriangle className="w-4 h-4 text-[#171717]" />
                <ArrowRight className="w-4 h-4 text-[#77766F]" />
              </div>
              <div className="text-sm font-semibold text-[#171717]">
                Disruption Queue &amp; Tabu Search Repair
              </div>
              <p className="text-xs text-[#57564F]">
                Report faculty/room outages, compute minimal-perturbation repairs, and compare Published vs. Proposed timetables.
              </p>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
