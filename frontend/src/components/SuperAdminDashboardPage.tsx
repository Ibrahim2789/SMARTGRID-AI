import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Building2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Pencil,
  UserPlus,
  ArrowRightLeft,
  Layers,
  AlertTriangle,
  Copy,
  Check,
  X
} from 'lucide-react';
import {
  AuthenticatedVotingUser,
  PasswordTokenSetupDTO,
  SuperAdminPlatformStatsDTO,
  SuperAdminUniversitySummaryDTO,
  assignUniversityAdminSuperAdminApi,
  createUniversitySuperAdminApi,
  fetchSuperAdminOverviewApi,
  fetchUniversityAdminsSuperAdminApi,
  toggleUniversityStatusSuperAdminApi,
  updateUniversitySuperAdminApi
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import { TableSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  IconButton,
  Input,
  MetricCard,
  Modal,
  PageHeader,
  ProgressBar,
  SearchInput,
  SegmentedTabs,
  Select
} from './ui';

interface SuperAdminDashboardPageProps {
  currentUser: AuthenticatedVotingUser;
  activeInstitutionId: string;
  onSwitchWorkspace: (institutionId: string) => void;
  onOpenOnboarding: (institutionId: string) => void;
}

export const SuperAdminDashboardPage: React.FC<SuperAdminDashboardPageProps> = ({
  currentUser,
  activeInstitutionId,
  onSwitchWorkspace,
  onOpenOnboarding
}) => {
  const [stats, setStats] = useState<SuperAdminPlatformStatsDTO | null>(null);
  const [universities, setUniversities] = useState<SuperAdminUniversitySummaryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'pending_onboarding'>('all');

  // Create University Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newCampus, setNewCampus] = useState('Main Campus');
  const [newAccreditation, setNewAccreditation] = useState('Higher Education Commission');
  const [newAcademicYear, setNewAcademicYear] = useState('2026–2027');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');

  // Edit University Modal
  const [editingUni, setEditingUni] = useState<SuperAdminUniversitySummaryDTO | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editName, setEditName] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editCampus, setEditCampus] = useState('');
  const [editAccreditation, setEditAccreditation] = useState('');
  const [editAcademicYear, setEditAcademicYear] = useState('');
  const [editRegistrarName, setEditRegistrarName] = useState('');
  const [editRegistrarEmail, setEditRegistrarEmail] = useState('');

  // Status Confirmation Modal (Non-destructive Activate / Deactivate)
  const [statusTarget, setStatusTarget] = useState<SuperAdminUniversitySummaryDTO | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [statusSaving, setStatusSaving] = useState(false);

  // University Admin Assignment Modal
  const [adminModalUni, setAdminModalUni] = useState<SuperAdminUniversitySummaryDTO | null>(null);
  const [uniAdmins, setUniAdmins] = useState<
    Array<{
      id: string;
      name: string;
      email: string;
      systemRole: string;
      isActive: boolean;
      mustResetPassword?: boolean;
      createdAt?: string | null;
    }>
  >([]);
  const [adminsLoading, setAdminsLoading] = useState(false);
  const [assignAdminName, setAssignAdminName] = useState('');
  const [assignAdminEmail, setAssignAdminEmail] = useState('');
  const [assignAdminRole, setAssignAdminRole] = useState<'university_admin' | 'admin' | 'timetable_manager'>('university_admin');
  const [assignAdminPassword, setAssignAdminPassword] = useState('');
  const [assigningAdmin, setAssigningAdmin] = useState(false);

  // Copyable Invite Token Banner
  const [issuedSetupBanner, setIssuedSetupBanner] = useState<{
    name: string;
    email: string;
    universityName: string;
    setup: PasswordTokenSetupDTO;
  } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const loadOverview = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetchSuperAdminOverviewApi(currentUser);
      setStats(res.stats);
      setUniversities(res.universities || []);
    } catch (err) {
      showAppPopup({
        title: 'Super Admin Load Error',
        message: err instanceof Error ? err.message : 'Unable to load platform overview.',
        variant: 'error'
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredUniversities = useMemo(() => {
    const q = search.trim().toLowerCase();
    return universities.filter(u => {
      if (statusFilter === 'active' && !u.isActive) return false;
      if (statusFilter === 'inactive' && u.isActive) return false;
      if (statusFilter === 'pending_onboarding' && u.onboardingCompleted) return false;
      if (!q) return true;
      const hay = `${u.name} ${u.code} ${u.campusName} ${u.registrarEmail}`.toLowerCase();
      return hay.includes(q);
    });
  }, [universities, search, statusFilter]);

  const buildResetUrl = (token: string) => {
    if (typeof window === 'undefined') return `#reset-token=${token}`;
    return `${window.location.origin}/#reset-token=${encodeURIComponent(token)}`;
  };

  const handleCreateUniversity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createSubmitting) return;
    setCreateSubmitting(true);
    try {
      const res = await createUniversitySuperAdminApi(currentUser, {
        name: newName.trim(),
        code: newCode.trim().toUpperCase(),
        campusName: newCampus.trim() || 'Main Campus',
        accreditation: newAccreditation.trim(),
        academicYear: newAcademicYear.trim(),
        registrarName: newAdminName.trim() || undefined,
        registrarEmail: newAdminEmail.trim() || undefined,
        adminPassword: newAdminPassword.trim() || undefined
      });
      showAppPopup({
        title: 'University Created',
        message: res.message,
        variant: 'success'
      });
      if (res.inviteSetup && newAdminEmail.trim()) {
        setIssuedSetupBanner({
          name: newAdminName.trim() || 'University Admin',
          email: newAdminEmail.trim().toLowerCase(),
          universityName: res.university.name,
          setup: res.inviteSetup
        });
      }
      setShowCreateModal(false);
      setNewName('');
      setNewCode('');
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      await loadOverview();
    } catch (err) {
      showAppPopup({
        title: 'Creation Failed',
        message: err instanceof Error ? err.message : 'Unable to create university.',
        variant: 'error'
      });
    } finally {
      setCreateSubmitting(false);
    }
  };

  const openEditModal = (u: SuperAdminUniversitySummaryDTO) => {
    setEditingUni(u);
    setEditName(u.name);
    setEditCode(u.code);
    setEditCampus(u.campusName || 'Main Campus');
    setEditAccreditation(u.accreditation || '');
    setEditAcademicYear(u.academicYear || '2026–2027');
    setEditRegistrarName(u.registrarName || '');
    setEditRegistrarEmail(u.registrarEmail || '');
  };

  const handleSaveEditUniversity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUni || editSaving) return;
    setEditSaving(true);
    try {
      const res = await updateUniversitySuperAdminApi(currentUser, editingUni.id, {
        name: editName.trim(),
        code: editCode.trim().toUpperCase(),
        campusName: editCampus.trim(),
        accreditation: editAccreditation.trim(),
        academicYear: editAcademicYear.trim(),
        registrarName: editRegistrarName.trim(),
        registrarEmail: editRegistrarEmail.trim()
      });
      showAppPopup({ title: 'University Updated', message: res.message, variant: 'success' });
      setEditingUni(null);
      await loadOverview();
    } catch (err) {
      showAppPopup({
        title: 'Update Failed',
        message: err instanceof Error ? err.message : 'Unable to update university details.',
        variant: 'error'
      });
    } finally {
      setEditSaving(false);
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!statusTarget || statusSaving) return;
    setStatusSaving(true);
    try {
      const nextActive = !statusTarget.isActive;
      const res = await toggleUniversityStatusSuperAdminApi(
        currentUser,
        statusTarget.id,
        nextActive,
        statusReason.trim() || undefined
      );
      showAppPopup({
        title: nextActive ? 'University Reactivated' : 'University Suspended',
        message: res.message,
        variant: 'success'
      });
      setStatusTarget(null);
      setStatusReason('');
      await loadOverview();
    } catch (err) {
      showAppPopup({
        title: 'Status Update Failed',
        message: err instanceof Error ? err.message : 'Could not change institution status.',
        variant: 'error'
      });
    } finally {
      setStatusSaving(false);
    }
  };

  const openManageAdminsModal = async (u: SuperAdminUniversitySummaryDTO) => {
    setAdminModalUni(u);
    setUniAdmins(u.administrators || []);
    setAdminsLoading(true);
    try {
      const res = await fetchUniversityAdminsSuperAdminApi(currentUser, u.id);
      setUniAdmins(res.administrators || []);
    } catch {
      // Fallback to overview list
    } finally {
      setAdminsLoading(false);
    }
  };

  const handleAssignAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminModalUni || assigningAdmin) return;
    setAssigningAdmin(true);
    try {
      const res = await assignUniversityAdminSuperAdminApi(currentUser, adminModalUni.id, {
        name: assignAdminName.trim(),
        email: assignAdminEmail.trim().toLowerCase(),
        role: assignAdminRole,
        password: assignAdminPassword.trim() || undefined
      });
      showAppPopup({ title: 'Administrator Assigned', message: res.message, variant: 'success' });
      if (res.inviteSetup) {
        setIssuedSetupBanner({
          name: assignAdminName.trim(),
          email: assignAdminEmail.trim().toLowerCase(),
          universityName: adminModalUni.name,
          setup: res.inviteSetup
        });
      }
      setAssignAdminName('');
      setAssignAdminEmail('');
      setAssignAdminPassword('');
      const refreshed = await fetchUniversityAdminsSuperAdminApi(currentUser, adminModalUni.id);
      setUniAdmins(refreshed.administrators || []);
      await loadOverview();
    } catch (err) {
      showAppPopup({
        title: 'Assignment Failed',
        message: err instanceof Error ? err.message : 'Unable to assign administrator.',
        variant: 'error'
      });
    } finally {
      setAssigningAdmin(false);
    }
  };

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        kicker="Multi-University Platform Governance"
        title="Super Admin Console"
        subtitle="Provision independent universities, monitor 10-stage institutional onboarding, and manage administrator access."
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={refreshing}
              leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />}
              onClick={() => void loadOverview()}
            >
              Refresh
            </Button>
            <Button
              type="button"
              variant="primary"
              fillStyle="filled"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => setShowCreateModal(true)}
            >
              Onboard New University
            </Button>
          </div>
        }
      />

      {issuedSetupBanner && (
        <div className="bg-[#062b42] text-[#f9f0e5] rounded-[22px] p-5 border border-white/12 shadow-[0_20px_50px_-24px_rgba(6,43,66,0.5)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#c9fcff]">
              One-Time Account Activation Link Issued
            </div>
            <div className="text-sm font-semibold text-white">
              {issuedSetupBanner.name} ({issuedSetupBanner.email}) · {issuedSetupBanner.universityName}
            </div>
            <div className="text-[11px] font-mono-tabular text-[#f9f0e5]/75 break-all">
              {buildResetUrl(issuedSetupBanner.setup.token)}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              leftIcon={
                copiedInvite ? (
                  <Check className="w-3.5 h-3.5 text-[#16a34a]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )
              }
              onClick={() => {
                navigator.clipboard?.writeText(buildResetUrl(issuedSetupBanner.setup.token));
                setCopiedInvite(true);
                setTimeout(() => setCopiedInvite(false), 2000);
              }}
            >
              {copiedInvite ? 'Copied Link' : 'Copy Setup Link'}
            </Button>
            <button
              type="button"
              onClick={() => setIssuedSetupBanner(null)}
              aria-label="Dismiss setup link"
              className="p-2 rounded-full text-[#f9f0e5]/70 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Platform Statistics */}
      {stats && (
        <section className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
          <MetricCard label="Universities" value={stats.totalUniversities} accentTone="navy" />
          <MetricCard label="Active Tenants" value={stats.activeUniversities} accentTone="cyan" />
          <MetricCard label="Suspended" value={stats.inactiveUniversities} accentTone="orange" />
          <MetricCard label="Onboarded" value={stats.onboardedUniversities} accentTone="cyan" />
          <MetricCard label="Pending Setup" value={stats.pendingOnboardingUniversities} accentTone="orange" />
          <MetricCard label="Platform Users" value={stats.totalUsers} accentTone="violet" />
          <MetricCard label="Published Grids" value={stats.totalPublishedTimetables} accentTone="cream" />
        </section>
      )}

      {/* Filter & Search Bar */}
      <div className="rounded-[20px] bg-white border border-[#062b42]/12 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-[0_4px_16px_-10px_rgba(6,43,66,0.12)]">
        <SearchInput
          size="sm"
          value={search}
          onValueChange={setSearch}
          placeholder="Search universities by name, code, campus, or registrar..."
          className="w-full lg:max-w-md"
        />

        <SegmentedTabs
          value={statusFilter}
          onChange={v => setStatusFilter(v as typeof statusFilter)}
          layoutId="superadmin-status-filter"
          ariaLabel="Filter universities by status"
          items={[
            { id: 'all', label: 'All' },
            { id: 'active', label: 'Active' },
            { id: 'inactive', label: 'Suspended' },
            { id: 'pending_onboarding', label: 'Onboarding Incomplete' }
          ]}
        />
      </div>

      {/* Universities Table */}
      {loading ? (
        <TableSkeleton rows={5} />
      ) : filteredUniversities.length === 0 ? (
        <EmptyState
          icon={<Building2 className="w-6 h-6" />}
          title="No matching universities"
          description="Register a new university workspace or clear your active search filters."
          action={
            search || statusFilter !== 'all' ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                }}
              >
                Clear Filters
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                fillStyle="filled"
                size="sm"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => setShowCreateModal(true)}
              >
                Onboard New University
              </Button>
            )
          }
        />
      ) : (
        <div className="bg-white border border-[#062b42]/12 rounded-[22px] overflow-hidden shadow-[0_6px_22px_-12px_rgba(6,43,66,0.12)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                  <th className="py-3 px-4">University &amp; Campus</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Onboarding</th>
                  <th className="py-3 px-3">Academic Footprint</th>
                  <th className="py-3 px-3">Administrators</th>
                  <th className="py-3 px-4 text-right">Governance Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#062b42]/8 text-xs">
                {filteredUniversities.map(u => {
                  const isCurrentWorkspace = u.id === activeInstitutionId;
                  const onboardingPct = Math.round(
                    (u.onboardingProgress.completedStepsCount /
                      Math.max(1, u.onboardingProgress.totalSteps)) *
                      100
                  );
                  return (
                    <tr key={u.id} className="hover:bg-[#fcf7f1]/75 transition-colors align-top">
                      <td className="py-4 px-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tabular font-bold text-[#062b42] px-2 py-0.5 rounded-lg bg-[#f3e6d6]">
                            {u.code}
                          </span>
                          <span className="font-semibold text-[#062b42] text-sm">{u.name}</span>
                          {isCurrentWorkspace && (
                            <Badge tone="cyan" dot>
                              Active View
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-[#062b42]/65 mt-1">
                          {u.campusName} · {u.academicYear}
                        </div>
                        {u.registrarEmail && (
                          <div className="text-[11px] font-mono-tabular text-[#062b42]/55 mt-0.5">
                            Registrar: {u.registrarName || 'Admin'} ({u.registrarEmail})
                          </div>
                        )}
                      </td>

                      <td className="py-4 px-3 whitespace-nowrap">
                        {u.isActive ? (
                          <Badge tone="success" dot>
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Active</span>
                          </Badge>
                        ) : (
                          <Badge tone="error" dot>
                            <PauseCircle className="w-3 h-3" />
                            <span>Deactivated</span>
                          </Badge>
                        )}
                      </td>

                      <td className="py-4 px-3 min-w-[175px]">
                        <div className="flex items-center justify-between text-[11px] font-mono-tabular mb-1.5">
                          <span className={u.onboardingCompleted ? 'text-[#14532d] font-semibold' : 'text-[#92400e] font-semibold'}>
                            {u.onboardingCompleted
                              ? 'Completed'
                              : `Stage ${u.onboardingProgress.completedStepsCount}/${u.onboardingProgress.totalSteps}`}
                          </span>
                          <span className="text-[#062b42]/60">{onboardingPct}%</span>
                        </div>
                        <ProgressBar
                          value={onboardingPct}
                          tone={u.onboardingCompleted ? 'success' : 'orange'}
                          size="sm"
                        />
                        <button
                          type="button"
                          onClick={() => onOpenOnboarding(u.id)}
                          className="mt-2 text-[11px] font-semibold text-[#ff4a22] hover:text-[#062b42] underline cursor-pointer inline-flex items-center gap-1 transition-colors"
                        >
                          <Layers className="w-3 h-3" />
                          <span>{u.onboardingCompleted ? 'Inspect Setup' : 'Resume Onboarding'}</span>
                        </button>
                      </td>

                      <td className="py-4 px-3 font-mono-tabular text-[11px] text-[#062b42]/68 whitespace-nowrap space-y-0.5">
                        <div>{u.counts.departments} depts · {u.counts.courses} courses</div>
                        <div>{u.counts.batches} batches · {u.counts.rooms + u.counts.labs} rooms</div>
                        <div>{u.counts.totalUsers} users · {u.counts.publishedTimetables} published</div>
                      </td>

                      <td className="py-4 px-3">
                        <div className="space-y-1">
                          {u.administrators.slice(0, 2).map(adm => (
                            <div key={adm.id} className="text-[11px]">
                              <span className="font-semibold text-[#062b42]">{adm.name}</span>{' '}
                              <span className="font-mono-tabular text-[#062b42]/60">({adm.email})</span>
                            </div>
                          ))}
                          {u.administrators.length === 0 && (
                            <div className="text-[11px] text-[#92400e] font-medium">No administrator assigned</div>
                          )}
                          <button
                            type="button"
                            onClick={() => void openManageAdminsModal(u)}
                            className="text-[11px] font-semibold text-[#062b42] hover:text-[#ff4a22] underline cursor-pointer inline-flex items-center gap-1 pt-0.5 transition-colors"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>Manage Admins ({u.administrators.length})</span>
                          </button>
                        </div>
                      </td>

                      <td className="py-4 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="tertiary"
                            fillStyle="filled"
                            leftIcon={<ArrowRightLeft className="w-3 h-3" />}
                            onClick={() => onSwitchWorkspace(u.id)}
                          >
                            Open Workspace
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            leftIcon={<Pencil className="w-3 h-3" />}
                            onClick={() => openEditModal(u)}
                          >
                            Edit
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant={u.isActive ? 'destructive' : 'secondary'}
                            leftIcon={
                              u.isActive ? (
                                <PauseCircle className="w-3 h-3" />
                              ) : (
                                <PlayCircle className="w-3 h-3 text-[#16a34a]" />
                              )
                            }
                            onClick={() => {
                              setStatusTarget(u);
                              setStatusReason('');
                            }}
                          >
                            {u.isActive ? 'Deactivate' : 'Reactivate'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CREATE UNIVERSITY MODAL */}
      <Modal
        open={showCreateModal}
        onClose={() => !createSubmitting && setShowCreateModal(false)}
        size="lg"
        title="Onboard New University"
        subtitle="Create a multi-tenant university workspace and optionally invite its initial administrator"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={createSubmitting}
              onClick={() => setShowCreateModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-university-form"
              variant="primary"
              fillStyle="filled"
              size="sm"
              loading={createSubmitting}
              loadingText="Creating..."
            >
              Create University
            </Button>
          </>
        }
      >
        <form
          id="create-university-form"
          onSubmit={handleCreateUniversity}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                University Name *
              </label>
              <Input
                type="text"
                required
                placeholder="e.g., National Institute of Technology"
                value={newName}
                onChange={e => setNewName(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Short Code *
              </label>
              <Input
                type="text"
                required
                placeholder="NIT"
                value={newCode}
                onChange={e => setNewCode(e.target.value.toUpperCase())}
                className="font-mono-tabular uppercase"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Primary Campus
              </label>
              <Input
                type="text"
                value={newCampus}
                onChange={e => setNewCampus(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Accreditation
              </label>
              <Input
                type="text"
                value={newAccreditation}
                onChange={e => setNewAccreditation(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Academic Year
              </label>
              <Input
                type="text"
                value={newAcademicYear}
                onChange={e => setNewAcademicYear(e.target.value)}
                className="font-mono-tabular"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[#062b42]/12 space-y-3">
            <div className="text-xs font-semibold text-[#062b42] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#ff4a22]" />
              <span>Initial University Administrator (Optional)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                  Administrator Name
                </label>
                <Input
                  type="text"
                  placeholder="e.g., Dr. Tariq Mahmood"
                  value={newAdminName}
                  onChange={e => setNewAdminName(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                  Administrator Email
                </label>
                <Input
                  type="email"
                  placeholder="admin@university.edu"
                  value={newAdminEmail}
                  onChange={e => setNewAdminEmail(e.target.value)}
                  className="font-mono-tabular"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Initial Password (Leave blank to issue secure single-use setup link)
              </label>
              <Input
                type="password"
                allowPasswordToggle
                placeholder="Optional — minimum 6 characters if provided"
                value={newAdminPassword}
                onChange={e => setNewAdminPassword(e.target.value)}
                className="font-mono-tabular"
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* EDIT UNIVERSITY MODAL */}
      <Modal
        open={Boolean(editingUni)}
        onClose={() => !editSaving && setEditingUni(null)}
        size="md"
        title="Edit Institutional Details"
        subtitle={editingUni ? `${editingUni.code} · ${editingUni.name}` : undefined}
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={editSaving}
              onClick={() => setEditingUni(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="edit-university-form"
              variant="primary"
              fillStyle="filled"
              size="sm"
              loading={editSaving}
              loadingText="Saving..."
            >
              Save Changes
            </Button>
          </>
        }
      >
        <form
          id="edit-university-form"
          onSubmit={handleSaveEditUniversity}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">University Name</label>
              <Input
                type="text"
                required
                value={editName}
                onChange={e => setEditName(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Code</label>
              <Input
                type="text"
                required
                value={editCode}
                onChange={e => setEditCode(e.target.value.toUpperCase())}
                className="font-mono-tabular uppercase"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Campus Name</label>
              <Input
                type="text"
                value={editCampus}
                onChange={e => setEditCampus(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Academic Year</label>
              <Input
                type="text"
                value={editAcademicYear}
                onChange={e => setEditAcademicYear(e.target.value)}
                className="font-mono-tabular"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Accreditation</label>
            <Input
              type="text"
              value={editAccreditation}
              onChange={e => setEditAccreditation(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Registrar Name</label>
              <Input
                type="text"
                value={editRegistrarName}
                onChange={e => setEditRegistrarName(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">Registrar Email</label>
              <Input
                type="email"
                value={editRegistrarEmail}
                onChange={e => setEditRegistrarEmail(e.target.value)}
                className="font-mono-tabular"
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* NON-DESTRUCTIVE ACTIVATE / DEACTIVATE MODAL */}
      <Modal
        open={Boolean(statusTarget)}
        onClose={() => !statusSaving && setStatusTarget(null)}
        size="sm"
        title={
          statusTarget
            ? `${statusTarget.isActive ? 'Deactivate' : 'Reactivate'} ${statusTarget.name}?`
            : undefined
        }
        footer={
          statusTarget && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={statusSaving}
                onClick={() => setStatusTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={statusTarget.isActive ? 'destructive' : 'primary'}
                fillStyle="filled"
                size="sm"
                loading={statusSaving}
                loadingText="Updating..."
                onClick={() => void handleConfirmToggleStatus()}
              >
                {statusTarget.isActive ? 'Confirm Deactivation' : 'Confirm Reactivation'}
              </Button>
            </>
          )
        }
      >
        {statusTarget && (
          <div className="space-y-4">
            <Alert
              variant={statusTarget.isActive ? 'warning' : 'info'}
              title={
                statusTarget.isActive
                  ? 'Non-destructive tenant suspension'
                  : 'Restore full workspace access'
              }
            >
              <span className="inline-flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 hidden" />
                {statusTarget.isActive
                  ? 'Suspending an institution blocks university users from signing in or running schedules while preserving 100% of timetables, users, courses, and audit history.'
                  : 'Reactivating immediately restores full access for all university administrators, faculty, BRs, and students with all prior data intact.'}
              </span>
            </Alert>

            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                Governance Note (Optional)
              </label>
              <Input
                type="text"
                value={statusReason}
                onChange={e => setStatusReason(e.target.value)}
                placeholder="Reason for audit history..."
              />
            </div>
          </div>
        )}
      </Modal>

      {/* MANAGE UNIVERSITY ADMINISTRATORS MODAL */}
      <Modal
        open={Boolean(adminModalUni)}
        onClose={() => !assigningAdmin && setAdminModalUni(null)}
        size="lg"
        title={adminModalUni ? `University Administrators — ${adminModalUni.code}` : undefined}
        subtitle={adminModalUni?.name}
        footer={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={assigningAdmin}
            onClick={() => setAdminModalUni(null)}
          >
            Close
          </Button>
        }
      >
        {adminModalUni && (
          <div className="space-y-5">
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[#062b42] flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#ff4a22]" />
                <span>Assigned Administrative Accounts ({uniAdmins.length})</span>
              </div>
              {adminsLoading ? (
                <p className="text-xs text-[#062b42]/62">Loading administrator roster...</p>
              ) : uniAdmins.length === 0 ? (
                <EmptyState
                  icon={<Users className="w-5 h-5" />}
                  title="No administrators assigned yet"
                  description="Assign an administrator below to manage this university."
                />
              ) : (
                <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
                  {uniAdmins.map(adm => (
                    <div
                      key={adm.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                    >
                      <div>
                        <div className="font-semibold text-[#062b42]">{adm.name}</div>
                        <div className="font-mono-tabular text-[11px] text-[#062b42]/62">{adm.email}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge tone="neutral" className="font-mono-tabular">
                          {adm.systemRole}
                        </Badge>
                        <Badge tone={adm.isActive ? 'success' : 'error'} dot>
                          {adm.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleAssignAdmin} className="pt-4 border-t border-[#062b42]/12 space-y-3">
              <div className="text-xs font-semibold text-[#062b42]">
                Assign New University Administrator
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  type="text"
                  required
                  placeholder="Full Name"
                  value={assignAdminName}
                  onChange={e => setAssignAdminName(e.target.value)}
                />
                <Input
                  type="email"
                  required
                  placeholder="admin@university.edu"
                  value={assignAdminEmail}
                  onChange={e => setAssignAdminEmail(e.target.value)}
                  className="font-mono-tabular"
                />
                <Select
                  value={assignAdminRole}
                  onChange={e =>
                    setAssignAdminRole(e.target.value as 'university_admin' | 'admin' | 'timetable_manager')
                  }
                >
                  <option value="university_admin">University Admin</option>
                  <option value="admin">Registrar / Admin</option>
                  <option value="timetable_manager">Timetable Manager</option>
                </Select>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <Input
                  type="password"
                  allowPasswordToggle
                  placeholder="Optional initial password (or leave blank for setup link)"
                  value={assignAdminPassword}
                  onChange={e => setAssignAdminPassword(e.target.value)}
                  className="font-mono-tabular flex-1"
                />
                <Button
                  type="submit"
                  variant="primary"
                  fillStyle="filled"
                  size="sm"
                  loading={assigningAdmin}
                  loadingText="Assigning..."
                  leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                  className="shrink-0"
                >
                  Assign Admin
                </Button>
              </div>
            </form>
          </div>
        )}
      </Modal>
    </div>
  );
};
