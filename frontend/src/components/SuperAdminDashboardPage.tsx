import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Building2,
  Plus,
  RefreshCw,
  Search,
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
import { InlineButtonLoader, TableSkeleton } from './loading';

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
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E4E2DA]">
        <div className="space-y-1">
          <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-[#77766F]">
            Multi-University Platform Governance
          </div>
          <h1 className="font-serif-editorial text-3xl sm:text-4xl text-[#171717] tracking-tight">
            Super Admin Console
          </h1>
          <p className="text-xs sm:text-sm text-[#57564F]">
            Provision independent universities, monitor 10-stage institutional onboarding, and manage administrator access.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadOverview()}
            className="btn-secondary h-9 px-3.5 text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="btn-primary h-9 px-4 text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Onboard New University</span>
          </button>
        </div>
      </header>

      {issuedSetupBanner && (
        <div className="bg-[#171717] text-white rounded-2xl p-5 border border-[#383838] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#B7F77C]">
              One-Time Account Activation Link Issued
            </div>
            <div className="text-sm font-semibold">
              {issuedSetupBanner.name} ({issuedSetupBanner.email}) · {issuedSetupBanner.universityName}
            </div>
            <div className="text-[11px] font-mono-tabular text-white/75 break-all">
              {buildResetUrl(issuedSetupBanner.setup.token)}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(buildResetUrl(issuedSetupBanner.setup.token));
                setCopiedInvite(true);
                setTimeout(() => setCopiedInvite(false), 2000);
              }}
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedInvite ? <Check className="w-3.5 h-3.5 text-[#B7F77C]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedInvite ? 'Copied Link' : 'Copy Setup Link'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIssuedSetupBanner(null)}
              aria-label="Dismiss setup link"
              className="p-2 rounded-lg text-white/70 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Platform Statistics */}
      {stats && (
        <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {[
            { label: 'Universities', value: stats.totalUniversities },
            { label: 'Active Tenants', value: stats.activeUniversities },
            { label: 'Suspended', value: stats.inactiveUniversities },
            { label: 'Onboarded', value: stats.onboardedUniversities },
            { label: 'Pending Setup', value: stats.pendingOnboardingUniversities },
            { label: 'Platform Users', value: stats.totalUsers },
            { label: 'Published Timetables', value: stats.totalPublishedTimetables }
          ].map(card => (
            <div
              key={card.label}
              className="bg-white border border-[#E4E2DA] rounded-2xl p-4 flex flex-col justify-between"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                {card.label}
              </span>
              <span className="font-mono-tabular text-2xl font-bold text-[#171717] mt-1">
                {card.value}
              </span>
            </div>
          ))}
        </section>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="input-group-field h-10 px-3 flex-1 max-w-md bg-white">
          <Search className="w-4 h-4 text-[#77766F] shrink-0" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search universities by name, code, campus, or registrar..."
            className="text-xs w-full"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: 'All' },
            { id: 'active', label: 'Active' },
            { id: 'inactive', label: 'Suspended' },
            { id: 'pending_onboarding', label: 'Onboarding Incomplete' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id as typeof statusFilter)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-[#171717] text-white border-[#171717]'
                  : 'bg-white text-[#57564F] border-[#E4E2DA] hover:text-[#171717]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Universities Table */}
      {loading ? (
        <TableSkeleton rows={5} />
      ) : filteredUniversities.length === 0 ? (
        <div className="bg-white border border-[#E4E2DA] rounded-2xl p-10 text-center space-y-3">
          <Building2 className="w-8 h-8 text-[#77766F] mx-auto" />
          <h3 className="font-serif-editorial text-xl text-[#171717]">No matching universities</h3>
          <p className="text-xs text-[#57564F] max-w-md mx-auto">
            Register a new university workspace or clear your active search filters.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E4E2DA] rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                  <th className="py-3 px-4">University &amp; Campus</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Onboarding</th>
                  <th className="py-3 px-3">Academic Footprint</th>
                  <th className="py-3 px-3">Administrators</th>
                  <th className="py-3 px-4 text-right">Governance Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E2DA] text-xs">
                {filteredUniversities.map(u => {
                  const isCurrentWorkspace = u.id === activeInstitutionId;
                  return (
                    <tr key={u.id} className="hover:bg-[#F7F6EF]/50 transition-colors align-top">
                      <td className="py-4 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-tabular font-bold text-[#171717] px-2 py-0.5 rounded bg-[#EDEAE0]">
                            {u.code}
                          </span>
                          <span className="font-semibold text-[#171717] text-sm">{u.name}</span>
                          {isCurrentWorkspace && (
                            <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-[#B8F2E6] text-[#171717]">
                              Active View
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#57564F] mt-1">
                          {u.campusName} · {u.academicYear}
                        </div>
                        {u.registrarEmail && (
                          <div className="text-[11px] font-mono-tabular text-[#77766F] mt-0.5">
                            Registrar: {u.registrarName || 'Admin'} ({u.registrarEmail})
                          </div>
                        )}
                      </td>

                      <td className="py-4 px-3 whitespace-nowrap">
                        {u.isActive ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B5E20]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8B1E1E]">
                            <PauseCircle className="w-3.5 h-3.5" />
                            Deactivated
                          </span>
                        )}
                      </td>

                      <td className="py-4 px-3 min-w-[165px]">
                        <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                          <span className={u.onboardingCompleted ? 'text-[#1B5E20] font-semibold' : 'text-[#8B5E00] font-semibold'}>
                            {u.onboardingCompleted
                              ? 'Completed'
                              : `Stage ${u.onboardingProgress.completedStepsCount}/${u.onboardingProgress.totalSteps}`}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-[#EDEAE0] rounded-sm mt-1.5 overflow-hidden">
                          <div
                            className={`h-full ${u.onboardingCompleted ? 'bg-[#1B5E20]' : 'bg-[#171717]'}`}
                            style={{
                              width: `${Math.round(
                                (u.onboardingProgress.completedStepsCount /
                                  Math.max(1, u.onboardingProgress.totalSteps)) *
                                  100
                              )}%`
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenOnboarding(u.id)}
                          className="mt-1.5 text-[11px] font-semibold text-[#171717] underline cursor-pointer inline-flex items-center gap-1"
                        >
                          <Layers className="w-3 h-3" />
                          <span>{u.onboardingCompleted ? 'Inspect Setup' : 'Resume Onboarding'}</span>
                        </button>
                      </td>

                      <td className="py-4 px-3 font-mono-tabular text-[11px] text-[#57564F] whitespace-nowrap">
                        <div>{u.counts.departments} depts · {u.counts.courses} courses</div>
                        <div>{u.counts.batches} batches · {u.counts.rooms + u.counts.labs} rooms</div>
                        <div>{u.counts.totalUsers} users · {u.counts.publishedTimetables} published</div>
                      </td>

                      <td className="py-4 px-3">
                        <div className="space-y-1">
                          {u.administrators.slice(0, 2).map(adm => (
                            <div key={adm.id} className="text-[11px]">
                              <span className="font-semibold text-[#171717]">{adm.name}</span>{' '}
                              <span className="font-mono-tabular text-[#77766F]">({adm.email})</span>
                            </div>
                          ))}
                          {u.administrators.length === 0 && (
                            <div className="text-[11px] text-[#8B5E00]">No administrator assigned</div>
                          )}
                          <button
                            type="button"
                            onClick={() => void openManageAdminsModal(u)}
                            className="text-[11px] font-semibold text-[#171717] underline cursor-pointer inline-flex items-center gap-1 pt-0.5"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>Manage Admins ({u.administrators.length})</span>
                          </button>
                        </div>
                      </td>

                      <td className="py-4 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSwitchWorkspace(u.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#171717] text-white text-[11px] font-semibold hover:bg-black cursor-pointer inline-flex items-center gap-1"
                          >
                            <ArrowRightLeft className="w-3 h-3" />
                            <span>Open Workspace</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-[11px] font-semibold text-[#171717] hover:bg-[#EDEAE0] cursor-pointer inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setStatusTarget(u);
                              setStatusReason('');
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1 ${
                              u.isActive
                                ? 'bg-[#FDE8E8] text-[#8B1E1E] hover:bg-[#fbd5d5]'
                                : 'bg-[#E8F8E0] text-[#1B5E20] hover:bg-[#d6f2c7]'
                            }`}
                          >
                            {u.isActive ? (
                              <>
                                <PauseCircle className="w-3 h-3" />
                                <span>Deactivate</span>
                              </>
                            ) : (
                              <>
                                <PlayCircle className="w-3 h-3" />
                                <span>Reactivate</span>
                              </>
                            )}
                          </button>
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
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowCreateModal(false)}
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleCreateUniversity}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3">
              <h3 className="font-serif-editorial text-2xl text-[#171717]">
                Onboard New University
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-[#77766F] hover:text-[#171717] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  University Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., National Institute of Technology"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Short Code *
                </label>
                <input
                  type="text"
                  required
                  placeholder="NIT"
                  value={newCode}
                  onChange={e => setNewCode(e.target.value.toUpperCase())}
                  className="input-field h-10 text-xs font-mono-tabular uppercase"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Primary Campus
                </label>
                <input
                  type="text"
                  value={newCampus}
                  onChange={e => setNewCampus(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Accreditation
                </label>
                <input
                  type="text"
                  value={newAccreditation}
                  onChange={e => setNewAccreditation(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Academic Year
                </label>
                <input
                  type="text"
                  value={newAcademicYear}
                  onChange={e => setNewAcademicYear(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[#E4E2DA] space-y-3">
              <div className="text-xs font-semibold text-[#171717] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                <span>Initial University Administrator (Optional)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">
                    Administrator Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g., Dr. Tariq Mahmood"
                    value={newAdminName}
                    onChange={e => setNewAdminName(e.target.value)}
                    className="input-field h-10 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">
                    Administrator Email
                  </label>
                  <input
                    type="email"
                    placeholder="admin@university.edu"
                    value={newAdminEmail}
                    onChange={e => setNewAdminEmail(e.target.value)}
                    className="input-field h-10 text-xs font-mono-tabular"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Initial Password (Leave blank to issue secure single-use setup link)
                </label>
                <input
                  type="password"
                  placeholder="Optional — minimum 6 characters if provided"
                  value={newAdminPassword}
                  onChange={e => setNewAdminPassword(e.target.value)}
                  className="input-field h-10 text-xs font-mono-tabular"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E4E2DA]">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="btn-secondary py-2 px-4 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createSubmitting}
                className="btn-primary py-2 px-5 text-xs font-semibold"
              >
                <InlineButtonLoader loading={createSubmitting} loadingText="Creating...">
                  <span>Create University</span>
                </InlineButtonLoader>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT UNIVERSITY MODAL */}
      {editingUni && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setEditingUni(null)}
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleSaveEditUniversity}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4"
          >
            <h3 className="font-serif-editorial text-2xl text-[#171717]">
              Edit Institutional Details
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#171717] mb-1">University Name</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Code</label>
                <input
                  type="text"
                  required
                  value={editCode}
                  onChange={e => setEditCode(e.target.value.toUpperCase())}
                  className="input-field h-10 text-xs font-mono-tabular uppercase"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Campus Name</label>
                <input
                  type="text"
                  value={editCampus}
                  onChange={e => setEditCampus(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Academic Year</label>
                <input
                  type="text"
                  value={editAcademicYear}
                  onChange={e => setEditAcademicYear(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Accreditation</label>
              <input
                type="text"
                value={editAccreditation}
                onChange={e => setEditAccreditation(e.target.value)}
                className="input-field h-10 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Registrar Name</label>
                <input
                  type="text"
                  value={editRegistrarName}
                  onChange={e => setEditRegistrarName(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Registrar Email</label>
                <input
                  type="email"
                  value={editRegistrarEmail}
                  onChange={e => setEditRegistrarEmail(e.target.value)}
                  className="input-field h-10 text-xs font-mono-tabular"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E4E2DA]">
              <button type="button" onClick={() => setEditingUni(null)} className="btn-secondary py-2 px-4 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={editSaving} className="btn-primary py-2 px-5 text-xs font-semibold">
                <InlineButtonLoader loading={editSaving} loadingText="Saving...">
                  <span>Save Changes</span>
                </InlineButtonLoader>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* NON-DESTRUCTIVE ACTIVATE / DEACTIVATE MODAL */}
      {statusTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setStatusTarget(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className={`w-5 h-5 shrink-0 mt-0.5 ${statusTarget.isActive ? 'text-[#8B1E1E]' : 'text-[#1B5E20]'}`} />
              <div>
                <h3 className="font-serif-editorial text-xl text-[#171717]">
                  {statusTarget.isActive ? 'Deactivate' : 'Reactivate'} {statusTarget.name}?
                </h3>
                <p className="text-xs text-[#57564F] mt-1 leading-relaxed">
                  {statusTarget.isActive
                    ? 'Suspending an institution blocks university users from signing in or running schedules while preserving 100% of timetables, users, courses, and audit history.'
                    : 'Reactivating immediately restores full access for all university administrators, faculty, BRs, and students with all prior data intact.'}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">
                Governance Note (Optional)
              </label>
              <input
                type="text"
                value={statusReason}
                onChange={e => setStatusReason(e.target.value)}
                placeholder="Reason for audit history..."
                className="input-field h-10 text-xs"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" onClick={() => setStatusTarget(null)} className="btn-secondary py-2 px-4 text-xs">
                Cancel
              </button>
              <button
                type="button"
                disabled={statusSaving}
                onClick={() => void handleConfirmToggleStatus()}
                className={`px-4 py-2 rounded-xl text-white text-xs font-semibold cursor-pointer ${
                  statusTarget.isActive ? 'bg-[#8B1E1E]' : 'bg-[#1B5E20]'
                }`}
              >
                <InlineButtonLoader loading={statusSaving} loadingText="Updating...">
                  <span>{statusTarget.isActive ? 'Confirm Deactivation' : 'Confirm Reactivation'}</span>
                </InlineButtonLoader>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MANAGE UNIVERSITY ADMINISTRATORS MODAL */}
      {adminModalUni && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setAdminModalUni(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3">
              <div>
                <h3 className="font-serif-editorial text-2xl text-[#171717]">
                  University Administrators — {adminModalUni.code}
                </h3>
                <p className="text-xs text-[#57564F]">{adminModalUni.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setAdminModalUni(null)}
                className="p-1.5 rounded-lg text-[#77766F] hover:text-[#171717] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#171717] flex items-center gap-1.5">
                <Users className="w-4 h-4" />
                <span>Assigned Administrative Accounts ({uniAdmins.length})</span>
              </div>
              {adminsLoading ? (
                <p className="text-xs text-[#77766F]">Loading administrator roster...</p>
              ) : uniAdmins.length === 0 ? (
                <p className="text-xs text-[#77766F] py-3 border border-[#E4E2DA] rounded-xl text-center">
                  No administrators assigned yet.
                </p>
              ) : (
                <div className="divide-y divide-[#E4E2DA] border border-[#E4E2DA] rounded-xl">
                  {uniAdmins.map(adm => (
                    <div key={adm.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-semibold text-[#171717]">{adm.name}</div>
                        <div className="font-mono-tabular text-[11px] text-[#57564F]">{adm.email}</div>
                      </div>
                      <div className="text-right">
                        <span className="px-2 py-0.5 rounded bg-[#F7F6EF] border border-[#E4E2DA] font-mono-tabular text-[10.5px]">
                          {adm.systemRole}
                        </span>
                        <div className={`text-[10.5px] mt-0.5 ${adm.isActive ? 'text-[#1B5E20]' : 'text-[#8B1E1E]'}`}>
                          {adm.isActive ? 'Active' : 'Inactive'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleAssignAdmin} className="pt-3 border-t border-[#E4E2DA] space-y-3">
              <div className="text-xs font-semibold text-[#171717]">
                Assign New University Administrator
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Full Name"
                  value={assignAdminName}
                  onChange={e => setAssignAdminName(e.target.value)}
                  className="input-field h-10 text-xs"
                />
                <input
                  type="email"
                  required
                  placeholder="admin@university.edu"
                  value={assignAdminEmail}
                  onChange={e => setAssignAdminEmail(e.target.value)}
                  className="input-field h-10 text-xs font-mono-tabular"
                />
                <select
                  value={assignAdminRole}
                  onChange={e =>
                    setAssignAdminRole(e.target.value as 'university_admin' | 'admin' | 'timetable_manager')
                  }
                  className="input-field h-10 text-xs bg-white"
                >
                  <option value="university_admin">University Admin</option>
                  <option value="admin">Registrar / Admin</option>
                  <option value="timetable_manager">Timetable Manager</option>
                </select>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <input
                  type="password"
                  placeholder="Optional initial password (or leave blank for setup link)"
                  value={assignAdminPassword}
                  onChange={e => setAssignAdminPassword(e.target.value)}
                  className="input-field h-10 text-xs font-mono-tabular flex-1"
                />
                <button
                  type="submit"
                  disabled={assigningAdmin}
                  className="btn-primary h-10 px-4 text-xs font-semibold shrink-0"
                >
                  <InlineButtonLoader loading={assigningAdmin} loadingText="Assigning...">
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Assign Admin</span>
                  </InlineButtonLoader>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
