import React from 'react';
import {
  Activity,
  ArrowRight,
  ArrowRightLeft,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  ChevronRight,
  Layers,
  PauseCircle,
  Users
} from 'lucide-react';
import {
  AuditLogDTO,
  SuperAdminPlatformStatsDTO,
  SuperAdminUniversitySummaryDTO
} from '../../services/votingApi';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  MetricCard,
  ProgressBar,
  StatusCard,
  SummaryCard
} from '../ui';
import { formatRelativeTime, getOnboardingPct } from './superAdminHelpers';

export interface PlatformActivityEntry extends AuditLogDTO {
  universityCode?: string;
  universityName?: string;
}

interface PlatformOverviewTabProps {
  stats: SuperAdminPlatformStatsDTO;
  universities: SuperAdminUniversitySummaryDTO[];
  activeInstitutionId: string;
  recentActivity: PlatformActivityEntry[];
  activityLoading: boolean;
  onInspectUniversity: (uniId: string) => void;
  onSwitchWorkspace: (uniId: string) => void;
  onOpenOnboarding: (uniId: string) => void;
  onGoToDirectory: () => void;
  onGoToGovernance: () => void;
}

export const PlatformOverviewTab: React.FC<PlatformOverviewTabProps> = ({
  stats,
  universities,
  activeInstitutionId,
  recentActivity,
  activityLoading,
  onInspectUniversity,
  onSwitchWorkspace,
  onOpenOnboarding,
  onGoToDirectory,
  onGoToGovernance
}) => {
  const onboardedPct =
    stats.totalUniversities > 0
      ? Math.round((stats.onboardedUniversities / stats.totalUniversities) * 100)
      : 0;

  const attentionQueue = universities.filter(u => !u.onboardingCompleted || !u.isActive);
  const topUniversities = universities.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Executive Platform Summary Banner */}
      <SummaryCard
        tone="navy"
        kicker="Multi-University Operations Center"
        title={
          stats.totalUniversities === 0
            ? 'Ready to provision your first university'
            : `${stats.activeUniversities} active ${
                stats.activeUniversities === 1 ? 'university' : 'universities'
              } running on SmartGrid AI`
        }
        description={
          stats.pendingOnboardingUniversities > 0
            ? `${stats.pendingOnboardingUniversities} ${
                stats.pendingOnboardingUniversities === 1 ? 'institution requires' : 'institutions require'
              } completion of 10-stage academic setup before full scheduling readiness.`
            : 'All provisioned institutions have completed 10-stage onboarding and are operational.'
        }
        action={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              onClick={onGoToDirectory}
            >
              University Directory
            </Button>
            <Button
              type="button"
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={onGoToGovernance}
            >
              Governance &amp; Logs
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-white/12">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#c9fcff]/80">
              Onboarding Rate
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono-tabular text-2xl font-semibold text-white">
                {onboardedPct}%
              </span>
              <span className="text-xs text-[#f9f0e5]/70 font-mono-tabular">
                {stats.onboardedUniversities}/{stats.totalUniversities} ready
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#c9fcff]/80">
              Academic Scope
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono-tabular text-2xl font-semibold text-white">
                {stats.totalDepartments}
              </span>
              <span className="text-xs text-[#f9f0e5]/70 font-mono-tabular">
                depts · {stats.totalCourses} courses
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#c9fcff]/80">
              Published Grids
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono-tabular text-2xl font-semibold text-white">
                {stats.totalPublishedTimetables}
              </span>
              <span className="text-xs text-[#f9f0e5]/70 font-mono-tabular">
                live across {stats.activeUniversities} tenants
              </span>
            </div>
          </div>
        </div>
      </SummaryCard>

      {/* Primary KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Universities"
          value={stats.totalUniversities}
          sublabel={`${stats.activeUniversities} active · ${stats.inactiveUniversities} suspended`}
          accentTone="navy"
          icon={<Building2 className="w-4.5 h-4.5" />}
        />
        <MetricCard
          label="Onboarding Readiness"
          value={`${onboardedPct}%`}
          sublabel={`${stats.onboardedUniversities} completed · ${stats.pendingOnboardingUniversities} pending`}
          accentTone="orange"
          icon={<Layers className="w-4.5 h-4.5" />}
        />
        <MetricCard
          label="Platform Population"
          value={stats.totalUsers}
          sublabel={`${stats.totalDepartments} depts · ${stats.totalCourses} courses`}
          accentTone="violet"
          icon={<Users className="w-4.5 h-4.5" />}
        />
        <MetricCard
          label="Published Timetables"
          value={stats.totalPublishedTimetables}
          sublabel="Live across active campuses"
          accentTone="cyan"
          icon={<CalendarCheck2 className="w-4.5 h-4.5" />}
        />
      </section>

      {/* Asymmetric Command Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Institutional Health & Readiness */}
        <Card
          className="xl:col-span-7"
          padding="none"
          title="Institutional Health & Readiness"
          subtitle="Select any university to inspect configuration, 10-stage onboarding, administrators, and audit history."
          action={
            <Button type="button" variant="ghost" size="xs" onClick={onGoToDirectory}>
              View All ({universities.length})
            </Button>
          }
        >
          {topUniversities.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Building2 className="w-5 h-5" />}
                title="No universities provisioned yet"
                description="Create your first university workspace to start onboarding campuses and schedules."
              />
            </div>
          ) : (
            <div className="divide-y divide-[#062b42]/10">
              {topUniversities.map(u => {
                const pct = getOnboardingPct(u);
                const isCurrent = u.id === activeInstitutionId;
                return (
                  <div
                    key={u.id}
                    className="p-4 sm:px-6 hover:bg-[#fcf7f1]/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <button
                      type="button"
                      onClick={() => onInspectUniversity(u.id)}
                      className="flex-1 min-w-0 text-left group cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-lg bg-[#062b42] text-[#f9f0e5] font-mono-tabular text-[11px] font-bold tracking-[0.03em]">
                          {u.code}
                        </span>
                        <span className="font-semibold text-[14px] text-[#062b42] group-hover:text-[#ff4a22] transition-colors truncate">
                          {u.name}
                        </span>
                        {u.isActive ? (
                          <Badge tone="success" dot>
                            Active
                          </Badge>
                        ) : (
                          <Badge tone="error" dot>
                            Deactivated
                          </Badge>
                        )}
                        {isCurrent && (
                          <Badge tone="cyan" dot>
                            Active View
                          </Badge>
                        )}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[#062b42]/65 font-mono-tabular">
                        <span>{u.campusName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{u.counts.totalUsers} users</span>
                        <span aria-hidden="true">·</span>
                        <span>{u.counts.departments} depts</span>
                        <span aria-hidden="true">·</span>
                        <span>{u.counts.publishedTimetables} published</span>
                      </div>
                    </button>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="w-28 sm:w-32">
                        <div className="flex items-center justify-between text-[11px] font-mono-tabular mb-1">
                          <span className="text-[#062b42]/70">
                            {u.onboardingCompleted
                              ? 'Setup Ready'
                              : `Stage ${u.onboardingProgress.completedStepsCount}/${u.onboardingProgress.totalSteps}`}
                          </span>
                          <span className="font-semibold text-[#062b42]">{pct}%</span>
                        </div>
                        <ProgressBar
                          value={pct}
                          size="sm"
                          tone={u.onboardingCompleted ? 'success' : 'orange'}
                        />
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          leftIcon={<ArrowRightLeft className="w-3 h-3" />}
                          onClick={() => onSwitchWorkspace(u.id)}
                        >
                          Open
                        </Button>
                        <button
                          type="button"
                          onClick={() => onInspectUniversity(u.id)}
                          aria-label={`Inspect ${u.name}`}
                          className="p-1.5 rounded-full text-[#062b42]/55 hover:text-[#062b42] hover:bg-[#f3e6d6] transition-colors cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Right Column: Onboarding Attention + Live Audit Feed */}
        <div className="xl:col-span-5 space-y-6">
          <Card
            title="Onboarding Attention Queue"
            subtitle="Institutions with pending setup stages or suspended tenant access."
          >
            {attentionQueue.length === 0 ? (
              <StatusCard
                status="success"
                title="All universities operational"
                description="Every active university has finished all 10 onboarding milestones."
              />
            ) : (
              <div className="space-y-3">
                {attentionQueue.slice(0, 4).map(u => (
                  <div
                    key={u.id}
                    className="rounded-2xl border border-[#062b42]/12 bg-[#fcf7f1] p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onInspectUniversity(u.id)}
                          className="font-semibold text-[13px] text-[#062b42] hover:text-[#ff4a22] transition-colors text-left cursor-pointer"
                        >
                          <span className="font-mono-tabular mr-1.5 text-[#ff4a22]">{u.code}</span>
                          {u.name}
                        </button>
                        <div className="text-[11.5px] font-mono-tabular text-[#062b42]/62 mt-0.5">
                          {u.isActive ? (
                            <span>
                              {u.onboardingProgress.completedStepsCount}/
                              {u.onboardingProgress.totalSteps} stages complete
                            </span>
                          ) : (
                            <span className="text-[#991b1b] inline-flex items-center gap-1">
                              <PauseCircle className="w-3 h-3" /> Tenant suspended
                            </span>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() =>
                          u.onboardingCompleted ? onInspectUniversity(u.id) : onOpenOnboarding(u.id)
                        }
                      >
                        {u.onboardingCompleted ? 'Inspect' : 'Resume Setup'}
                      </Button>
                    </div>
                    {!u.onboardingCompleted &&
                      u.onboardingProgress.missingRequirements.length > 0 && (
                        <p className="text-[11.5px] text-[#062b42]/72 leading-snug">
                          Missing: {u.onboardingProgress.missingRequirements.slice(0, 3).join(', ')}
                          {u.onboardingProgress.missingRequirements.length > 3
                            ? ` +${u.onboardingProgress.missingRequirements.length - 3} more`
                            : ''}
                        </p>
                      )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card
            title="Recent Platform Activity"
            subtitle="Live audit stream captured across provisioned universities."
            action={
              <Button type="button" variant="ghost" size="xs" onClick={onGoToGovernance}>
                Audit Explorer
              </Button>
            }
          >
            {activityLoading ? (
              <div className="space-y-3 py-1">
                {[1, 2, 3].map(n => (
                  <div
                    key={n}
                    className="h-12 rounded-xl bg-[#f3e6d6]/55 animate-pulse"
                    aria-hidden="true"
                  />
                ))}
              </div>
            ) : recentActivity.length === 0 ? (
              <div className="text-center py-6 space-y-2">
                <div className="w-9 h-9 rounded-xl bg-[#f9f0e5] text-[#062b42]/60 flex items-center justify-center mx-auto">
                  <Activity className="w-4 h-4" />
                </div>
                <p className="text-[12.5px] text-[#062b42]/68">
                  No recent governance or scheduling audit logs recorded yet.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#062b42]/8">
                {recentActivity.slice(0, 6).map(item => (
                  <div key={item.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular text-[#062b42]/58">
                      <span className="truncate">
                        {item.universityCode ? `${item.universityCode} · ` : ''}
                        {item.actor_name || 'System'}
                      </span>
                      <span className="shrink-0">{formatRelativeTime(item.created_at)}</span>
                    </div>
                    <p className="text-[12.5px] text-[#062b42] leading-snug">{item.summary}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Verification indicator when all systems are healthy and no alerts */}
      {attentionQueue.length === 0 && stats.totalUniversities > 0 && (
        <div className="flex items-center gap-2 text-[12px] text-[#062b42]/60 px-1">
          <CheckCircle2 className="w-3.5 h-3.5 text-[#16a34a]" />
          <span>Multi-tenant isolation and onboarding checks synchronized across all universities.</span>
        </div>
      )}
    </div>
  );
};
