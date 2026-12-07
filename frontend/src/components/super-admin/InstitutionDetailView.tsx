import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRightLeft,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  KeyRound,
  Layers,
  PauseCircle,
  Pencil,
  PlayCircle,
  ShieldCheck,
  UserPlus,
  Users
} from 'lucide-react';
import {
  AuditLogDTO,
  AuthenticatedVotingUser,
  InstitutionOnboardingPayloadDTO,
  ManagedUserDTO,
  PasswordTokenSetupDTO,
  SuperAdminUniversitySummaryDTO,
  ValidationOverviewDTO,
  ValidationReportDTO,
  fetchAuditLogsApi,
  fetchInstitutionOnboardingApi,
  fetchInstitutionUsersApi,
  fetchValidationReportsApi,
  updateInstitutionUserApi
} from '../../services/votingApi';
import { showAppPopup } from '../ToastPopupHost';
import {
  Badge,
  Button,
  Card,
  DataTable,
  DataTableColumn,
  EmptyState,
  FilterBar,
  MetricCard,
  PageHeader,
  ProgressBar,
  SegmentedTabs,
  Select,
  StatusCard
} from '../ui';
import { formatRoleLabel, formatTimestampCompact, getOnboardingPct } from './superAdminHelpers';

interface InstitutionDetailViewProps {
  currentUser: AuthenticatedVotingUser;
  university: SuperAdminUniversitySummaryDTO;
  activeInstitutionId: string;
  onBack: () => void;
  onSwitchWorkspace: (uniId: string) => void;
  onOpenOnboarding: (uniId: string) => void;
  onEditUniversity: (uni: SuperAdminUniversitySummaryDTO) => void;
  onToggleStatus: (uni: SuperAdminUniversitySummaryDTO) => void;
  onManageAdmins: (uni: SuperAdminUniversitySummaryDTO) => void;
  onRefreshPlatform: () => Promise<void>;
  onIssuedSetupBanner: (banner: {
    name: string;
    email: string;
    universityName: string;
    setup: PasswordTokenSetupDTO;
  }) => void;
}

type DetailTab = 'config' | 'users' | 'audit';

export const InstitutionDetailView: React.FC<InstitutionDetailViewProps> = ({
  currentUser,
  university,
  activeInstitutionId,
  onBack,
  onSwitchWorkspace,
  onOpenOnboarding,
  onEditUniversity,
  onToggleStatus,
  onManageAdmins,
  onRefreshPlatform,
  onIssuedSetupBanner
}) => {
  const [detailTab, setDetailTab] = useState<DetailTab>('config');
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [onboardingPayload, setOnboardingPayload] =
    useState<InstitutionOnboardingPayloadDTO | null>(null);
  const [users, setUsers] = useState<ManagedUserDTO[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDTO[]>([]);
  const [validationReports, setValidationReports] = useState<ValidationReportDTO[]>([]);
  const [validationSummary, setValidationSummary] = useState<ValidationOverviewDTO | null>(null);

  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const loadInstitutionDetails = useCallback(async () => {
    setLoadingDetail(true);
    try {
      const [onbRes, usersRes, auditRes, valRes] = await Promise.allSettled([
        fetchInstitutionOnboardingApi(currentUser, university.id),
        fetchInstitutionUsersApi(currentUser, { institutionId: university.id }),
        fetchAuditLogsApi(currentUser, university.id),
        fetchValidationReportsApi(currentUser, university.id)
      ]);

      if (onbRes.status === 'fulfilled') setOnboardingPayload(onbRes.value);
      if (usersRes.status === 'fulfilled') setUsers(usersRes.value.users || []);
      if (auditRes.status === 'fulfilled') setAuditLogs(auditRes.value.auditLogs || []);
      if (valRes.status === 'fulfilled') {
        setValidationReports(valRes.value.reports || []);
        setValidationSummary(valRes.value.summary || null);
      }
    } finally {
      setLoadingDetail(false);
    }
  }, [currentUser, university.id]);

  useEffect(() => {
    void loadInstitutionDetails();
  }, [loadInstitutionDetails]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter(u => {
      if (userRoleFilter === 'leadership') {
        if (
          !['university_admin', 'admin', 'timetable_manager', 'department_admin', 'super_admin'].includes(
            u.systemRole
          )
        ) {
          return false;
        }
      } else if (userRoleFilter !== 'all' && u.systemRole !== userRoleFilter) {
        return false;
      }
      if (!q) return true;
      return `${u.name} ${u.email} ${u.systemRole} ${u.departmentName || ''} ${u.batchCode || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [users, userSearch, userRoleFilter]);

  const handleIssueUserReset = async (u: ManagedUserDTO) => {
    if (busyUserId) return;
    setBusyUserId(u.id);
    try {
      const res = await updateInstitutionUserApi(currentUser, u.id, {
        issueResetToken: true
      });
      if (res.resetSetup) {
        onIssuedSetupBanner({
          name: u.name,
          email: u.email,
          universityName: university.name,
          setup: res.resetSetup
        });
      }
      showAppPopup({
        title: 'Password Reset Link Issued',
        message: `Generated a single-use password setup link for ${u.name}.`,
        variant: 'success'
      });
      await loadInstitutionDetails();
    } catch (err) {
      showAppPopup({
        title: 'Reset Link Failed',
        message: err instanceof Error ? err.message : 'Unable to generate password link.',
        variant: 'error'
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleUserStatus = async (u: ManagedUserDTO) => {
    if (busyUserId) return;
    setBusyUserId(u.id);
    try {
      const nextActive = !u.isActive;
      await updateInstitutionUserApi(currentUser, u.id, { isActive: nextActive });
      showAppPopup({
        title: nextActive ? 'Account Activated' : 'Account Suspended',
        message: `${u.name} is now ${nextActive ? 'active' : 'inactive'}.`,
        variant: 'success'
      });
      await Promise.all([loadInstitutionDetails(), onRefreshPlatform()]);
    } catch (err) {
      showAppPopup({
        title: 'Status Update Failed',
        message: err instanceof Error ? err.message : 'Could not update user status.',
        variant: 'error'
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const onboardingPct = getOnboardingPct(university);
  const ts = (onboardingPayload?.timeStructure || {}) as Record<string, unknown>;
  const workingDays = Array.isArray(ts.workingDays) ? (ts.workingDays as string[]) : [];
  const policy = onboardingPayload?.institution?.timetableManagementPolicy || 'whole_university';
  const isCurrentWorkspace = university.id === activeInstitutionId;

  const userColumns: Array<DataTableColumn<ManagedUserDTO>> = [
    {
      key: 'user',
      header: 'User Account',
      render: u => (
        <div className="min-w-[180px]">
          <div className="font-semibold text-[#062b42]">{u.name}</div>
          <div className="font-mono-tabular text-[11.5px] text-[#062b42]/62">{u.email}</div>
        </div>
      )
    },
    {
      key: 'role',
      header: 'Role & Assignment',
      render: u => (
        <div className="space-y-0.5">
          <div className="text-[12.5px] font-medium text-[#062b42]">
            {formatRoleLabel(u.systemRole)}
          </div>
          {(u.departmentName || u.batchCode) && (
            <div className="text-[11px] font-mono-tabular text-[#062b42]/60">
              {[u.departmentName, u.batchCode, u.section ? `Sec ${u.section}` : null]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </div>
      )
    },
    {
      key: 'status',
      header: 'Status',
      render: u => (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={u.isActive ? 'success' : 'error'} dot>
            {u.isActive ? 'Active' : 'Inactive'}
          </Badge>
          {u.mustResetPassword && (
            <span className="text-[11px] font-medium text-[#92400e]">Setup pending</span>
          )}
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        breadcrumbs={[
          { label: 'Super Admin Console', onClick: onBack },
          { label: 'Universities', onClick: onBack },
          { label: `${university.code} · ${university.name}` }
        ]}
        kicker={`Tenant Inspection · ${university.campusName}`}
        title={
          <span className="inline-flex flex-wrap items-center gap-3">
            <span>{university.name}</span>
            {university.isActive ? (
              <Badge tone="success" dot>
                Active
              </Badge>
            ) : (
              <Badge tone="error" dot>
                Deactivated
              </Badge>
            )}
            {isCurrentWorkspace && (
              <Badge tone="cyan" dot>
                Active View
              </Badge>
            )}
          </span>
        }
        subtitle={`${university.code} · ${university.accreditation || 'Accredited Institution'} · Academic Year ${university.academicYear}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
              onClick={onBack}
            >
              Back
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<Pencil className="w-3.5 h-3.5" />}
              onClick={() => onEditUniversity(university)}
            >
              Edit Profile
            </Button>
            <Button
              type="button"
              variant={university.isActive ? 'destructive' : 'secondary'}
              size="sm"
              leftIcon={
                university.isActive ? (
                  <PauseCircle className="w-3.5 h-3.5" />
                ) : (
                  <PlayCircle className="w-3.5 h-3.5 text-[#16a34a]" />
                )
              }
              onClick={() => onToggleStatus(university)}
            >
              {university.isActive ? 'Deactivate' : 'Reactivate'}
            </Button>
            <Button
              type="button"
              variant="primary"
              fillStyle="filled"
              size="sm"
              leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
              onClick={() => onSwitchWorkspace(university.id)}
            >
              Open Workspace
            </Button>
          </div>
        }
      />

      {/* Institution KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Total Population"
          value={university.counts.totalUsers}
          sublabel={`${university.counts.activeUsers} active · ${university.counts.students} students`}
          accentTone="navy"
          icon={<Users className="w-4.5 h-4.5" />}
        />
        <MetricCard
          label="Academic Structure"
          value={`${university.counts.departments} Depts`}
          sublabel={`${university.counts.programs} programs · ${university.counts.courses} courses`}
          accentTone="orange"
          icon={<Layers className="w-4.5 h-4.5" />}
        />
        <MetricCard
          label="Campus Capacity"
          value={university.counts.rooms + university.counts.labs}
          sublabel={`${university.counts.rooms} lecture rooms · ${university.counts.labs} labs`}
          accentTone="violet"
          icon={<Building2 className="w-4.5 h-4.5" />}
        />
        <MetricCard
          label="Timetable Output"
          value={university.counts.publishedTimetables}
          sublabel={`${university.counts.timetableVersions} versions generated`}
          accentTone="cyan"
          icon={<Calendar className="w-4.5 h-4.5" />}
        />
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          value={detailTab}
          onChange={v => setDetailTab(v as DetailTab)}
          layoutId="superadmin-detail-tabs"
          ariaLabel="Institutional inspection sections"
          items={[
            { id: 'config', label: 'Configuration & Onboarding', badge: `${onboardingPct}%` },
            { id: 'users', label: 'Administrators & Users', badge: users.length || university.counts.totalUsers },
            { id: 'audit', label: 'Audit Logs & Validation', badge: auditLogs.length }
          ]}
        />
      </div>

      {/* TAB 1: CONFIGURATION & 10-STAGE ONBOARDING */}
      {detailTab === 'config' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Identity & Time Structure */}
          <div className="xl:col-span-5 space-y-6">
            <Card
              title="Institutional Governance Profile"
              subtitle="Verified registry profile and tenant scheduling mode."
              action={
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => onEditUniversity(university)}
                >
                  Edit
                </Button>
              }
            >
              <dl className="divide-y divide-[#062b42]/8 text-[13px]">
                <div className="py-2.5 first:pt-0 flex items-center justify-between gap-3">
                  <dt className="text-[#062b42]/62">Institution Code</dt>
                  <dd className="font-mono-tabular font-semibold text-[#062b42]">
                    {university.code}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[#062b42]/62">Campus</dt>
                  <dd className="font-medium text-[#062b42] text-right">{university.campusName}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[#062b42]/62">Scheduling Policy</dt>
                  <dd className="font-semibold text-[#062b42] text-right">
                    {policy === 'department_wise'
                      ? 'Department-Wise Management'
                      : 'Whole-University Central'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[#062b42]/62">Registrar Contact</dt>
                  <dd className="text-right">
                    <div className="font-medium text-[#062b42]">
                      {university.registrarName || 'Not specified'}
                    </div>
                    {university.registrarEmail && (
                      <div className="font-mono-tabular text-[11.5px] text-[#062b42]/60">
                        {university.registrarEmail}
                      </div>
                    )}
                  </dd>
                </div>
                <div className="py-2.5 last:pb-0 flex items-center justify-between gap-3">
                  <dt className="text-[#062b42]/62">Provisioned On</dt>
                  <dd className="font-mono-tabular text-[#062b42]/80">
                    {formatTimestampCompact(university.createdAt)}
                  </dd>
                </div>
              </dl>
            </Card>

            <Card
              title="Master Time Structure"
              subtitle="Configured operating hours, slot durations, and Friday policy."
            >
              {loadingDetail && !onboardingPayload ? (
                <div className="h-32 rounded-xl bg-[#f3e6d6]/55 animate-pulse" aria-hidden="true" />
              ) : (
                <dl className="divide-y divide-[#062b42]/8 text-[13px]">
                  <div className="py-2.5 first:pt-0 flex items-center justify-between gap-3">
                    <dt className="text-[#062b42]/62 inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#ff4a22]" /> Working Days
                    </dt>
                    <dd className="font-mono-tabular font-semibold text-[#062b42] text-right">
                      {workingDays.length > 0 ? workingDays.join(', ') : 'Mon–Fri'}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[#062b42]/62 inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#ff4a22]" /> Operating Hours
                    </dt>
                    <dd className="font-mono-tabular font-semibold text-[#062b42]">
                      {String(ts.dayStartTime || '09:00')} – {String(ts.dayEndTime || '17:00')}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[#062b42]/62">Period / Lab Length</dt>
                    <dd className="font-mono-tabular text-[#062b42]">
                      {String(ts.periodLengthMinutes ?? 50)}m slot ·{' '}
                      {String(ts.labDurationMinutes ?? 180)}m lab
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[#062b42]/62">Midday Break</dt>
                    <dd className="font-mono-tabular text-[#062b42]">
                      {ts.middayBreakEnabled === false
                        ? 'Disabled'
                        : `${String(ts.middayBreakStartTime || '13:00')} (${String(
                            ts.middayBreakDurationMinutes ?? 60
                          )}m)`}
                    </dd>
                  </div>
                  <div className="py-2.5 last:pb-0 flex items-center justify-between gap-3">
                    <dt className="text-[#062b42]/62">Friday Schedule Mode</dt>
                    <dd className="font-mono-tabular text-[#062b42] capitalize">
                      {ts.fridayEnabled === false
                        ? 'Closed'
                        : String(ts.fridayMode || 'jummah_break').replace(/_/g, ' ')}
                    </dd>
                  </div>
                </dl>
              )}
            </Card>
          </div>

          {/* Right: 10-Stage Institutional Onboarding Tracker */}
          <Card
            className="xl:col-span-7"
            title="10-Stage Institutional Onboarding"
            subtitle="Live stage-by-stage verification required before full university scheduling."
            action={
              <Button
                type="button"
                variant="primary"
                fillStyle="filled"
                size="xs"
                leftIcon={<Layers className="w-3.5 h-3.5" />}
                onClick={() => onOpenOnboarding(university.id)}
              >
                {university.onboardingCompleted ? 'Inspect Wizard' : 'Resume Onboarding'}
              </Button>
            }
          >
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#fcf7f1] border border-[#062b42]/10 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-mono-tabular">
                  <span className="font-semibold text-[#062b42]">
                    {university.onboardingProgress.completedStepsCount} of{' '}
                    {university.onboardingProgress.totalSteps} stages verified
                  </span>
                  <span className="font-bold text-[#ff4a22]">{onboardingPct}%</span>
                </div>
                <ProgressBar
                  value={onboardingPct}
                  tone={university.onboardingCompleted ? 'success' : 'orange'}
                />
              </div>

              {loadingDetail && !onboardingPayload ? (
                <div className="space-y-2.5">
                  {[1, 2, 3, 4].map(n => (
                    <div
                      key={n}
                      className="h-12 rounded-xl bg-[#f3e6d6]/55 animate-pulse"
                      aria-hidden="true"
                    />
                  ))}
                </div>
              ) : (
                <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl overflow-hidden bg-white">
                  {(onboardingPayload?.onboarding?.steps || []).map(step => (
                    <div
                      key={step.key}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[13px]"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-full font-mono-tabular text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                            step.complete
                              ? 'bg-[#dcfce7] text-[#14532d]'
                              : 'bg-[#f3e6d6] text-[#062b42]/75'
                          }`}
                        >
                          {step.complete ? <CheckCircle2 className="w-3.5 h-3.5" /> : step.index}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-[#062b42]">{step.label}</div>
                          {!step.complete && step.missing.length > 0 && (
                            <div className="text-[11.5px] text-[#92400e] mt-0.5">
                              Requires: {step.missing.join(', ')}
                            </div>
                          )}
                        </div>
                      </div>
                      <Badge tone={step.complete ? 'success' : 'warning'} dot>
                        {step.complete ? 'Verified' : 'Pending'}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 2: ADMINISTRATORS & INSTITUTION USERS */}
      {detailTab === 'users' && (
        <div className="space-y-4">
          <FilterBar
            searchValue={userSearch}
            onSearchChange={setUserSearch}
            searchPlaceholder={`Search users in ${university.code}...`}
            actions={
              <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto min-w-0">
                <div className="w-full sm:w-48 min-w-0 sm:shrink-0">
                  <Select
                    size="sm"
                    aria-label="Filter institution users by role"
                    value={userRoleFilter}
                    onChange={e => setUserRoleFilter(e.target.value)}
                  >
                    <option value="all">All Roles ({users.length})</option>
                    <option value="leadership">Leadership &amp; Admins</option>
                    <option value="university_admin">University Admin</option>
                    <option value="timetable_manager">Timetable Manager</option>
                    <option value="department_admin">Department Admin</option>
                    <option value="faculty">Faculty</option>
                    <option value="br">Batch Representatives</option>
                    <option value="student">Students</option>
                  </Select>
                </div>
                <Button
                  type="button"
                  variant="primary"
                  fillStyle="filled"
                  size="sm"
                  leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                  onClick={() => onManageAdmins(university)}
                >
                  Assign Admin
                </Button>
              </div>
            }
          />

          <DataTable
            columns={userColumns}
            data={filteredUsers.slice(0, 100)}
            keyExtractor={u => u.id}
            loading={loadingDetail}
            skeletonRows={6}
            caption={`${university.name} user directory`}
            rowActions={u => (
              <>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={busyUserId === u.id}
                  leftIcon={<KeyRound className="w-3 h-3" />}
                  onClick={() => void handleIssueUserReset(u)}
                >
                  Reset Link
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={u.isActive ? 'destructive' : 'secondary'}
                  disabled={busyUserId === u.id}
                  leftIcon={
                    u.isActive ? (
                      <PauseCircle className="w-3 h-3" />
                    ) : (
                      <PlayCircle className="w-3 h-3 text-[#16a34a]" />
                    )
                  }
                  onClick={() => void handleToggleUserStatus(u)}
                >
                  {u.isActive ? 'Suspend' : 'Activate'}
                </Button>
              </>
            )}
            emptyState={
              <EmptyState
                icon={<Users className="w-5 h-5" />}
                title="No users match this filter"
                description="Assign an administrator or clear search filters to see university accounts."
              />
            }
          />
        </div>
      )}

      {/* TAB 3: AUDIT LOGS & VALIDATION */}
      {detailTab === 'audit' && (
        <div className="space-y-6">
          <Card
            title="Timetable Validation Oversight"
            subtitle="Automated schedule integrity and constraint satisfaction verification reports."
          >
            {validationSummary ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-2xl bg-[#fcf7f1] border border-[#062b42]/10 p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/60">
                      Generated
                    </div>
                    <div className="font-mono-tabular text-2xl font-semibold text-[#062b42] mt-1">
                      {validationSummary.totalGenerated}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#fcf7f1] border border-[#062b42]/10 p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#14532d]">
                      Fully Valid
                    </div>
                    <div className="font-mono-tabular text-2xl font-semibold text-[#14532d] mt-1">
                      {validationSummary.fullyValid}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#fcf7f1] border border-[#062b42]/10 p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#92400e]">
                      With Issues
                    </div>
                    <div className="font-mono-tabular text-2xl font-semibold text-[#92400e] mt-1">
                      {validationSummary.withIssues}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#fcf7f1] border border-[#062b42]/10 p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#991b1b]">
                      Incomplete
                    </div>
                    <div className="font-mono-tabular text-2xl font-semibold text-[#991b1b] mt-1">
                      {validationSummary.incomplete}
                    </div>
                  </div>
                </div>

                {validationReports.length > 0 && (
                  <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl overflow-hidden bg-white">
                    {validationReports.slice(0, 6).map(rep => {
                      const statusUpper = String(rep.validation_status || '').toUpperCase();
                      const badgeTone =
                        statusUpper === 'VALID'
                          ? 'success'
                          : statusUpper === 'VALID WITH WARNINGS'
                          ? 'warning'
                          : 'error';
                      return (
                        <div
                          key={rep.id}
                          className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px]"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[#062b42] inline-flex items-center gap-2">
                              <FileCheck2 className="w-4 h-4 text-[#ff4a22]" />
                              <span>{rep.versionName || rep.timetable_version_id}</span>
                            </div>
                            <div className="text-[11.5px] font-mono-tabular text-[#062b42]/62 mt-0.5">
                              {rep.total_scheduled_sessions}/{rep.total_required_sessions} sessions ·{' '}
                              {rep.total_hard_violations} violations ·{' '}
                              {formatTimestampCompact(rep.validation_timestamp)}
                            </div>
                          </div>
                          <Badge tone={badgeTone} dot>
                            {rep.validation_status}
                          </Badge>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <StatusCard
                status="neutral"
                title="No validation runs recorded yet"
                description="Once timetable optimization runs for this university, validation health metrics will appear here."
              />
            )}
          </Card>

          <Card
            title="Institutional Audit History"
            subtitle={`Chronological governance and catalog activity inside ${university.name}.`}
            action={
              <span className="text-[11.5px] font-mono-tabular text-[#062b42]/60 inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#ff4a22]" />
                {auditLogs.length} events
              </span>
            }
          >
            {auditLogs.length === 0 ? (
              <EmptyState
                icon={<Activity className="w-5 h-5" />}
                title="No audit events recorded for this institution"
                description="Actions taken by Super Admins or institutional administrators will be logged here."
              />
            ) : (
              <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl overflow-hidden bg-white">
                {auditLogs.slice(0, 40).map(log => (
                  <div
                    key={log.id}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[13px]"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-medium text-[#062b42]">{log.summary}</div>
                      <div className="text-[11.5px] font-mono-tabular text-[#062b42]/60">
                        {log.actor_name || 'System'} · {log.action.toUpperCase()} {log.entity_type}
                      </div>
                    </div>
                    <div className="text-[11.5px] font-mono-tabular text-[#062b42]/60 shrink-0">
                      {formatTimestampCompact(log.created_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};
