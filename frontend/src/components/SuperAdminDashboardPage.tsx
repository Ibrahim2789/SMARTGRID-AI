import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Plus, RefreshCw, X } from 'lucide-react';
import {
  AuthenticatedVotingUser,
  PasswordTokenSetupDTO,
  SuperAdminPlatformStatsDTO,
  SuperAdminUniversitySummaryDTO,
  assignUniversityAdminSuperAdminApi,
  createUniversitySuperAdminApi,
  fetchAuditLogsApi,
  fetchSuperAdminOverviewApi,
  fetchUniversityAdminsSuperAdminApi,
  toggleUniversityStatusSuperAdminApi,
  updateUniversitySuperAdminApi
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import { DashboardSkeleton } from './loading';
import { Button, PageHeader, SegmentedTabs } from './ui';
import { buildPasswordSetupUrl, getOnboardingPct } from './super-admin/superAdminHelpers';
import {
  CreateUniversityModal,
  EditUniversityModal,
  ManageAdminsModal,
  ToggleUniversityStatusModal,
  UniAdminAccount
} from './super-admin/SuperAdminModals';
import { PlatformActivityEntry, PlatformOverviewTab } from './super-admin/PlatformOverviewTab';
import {
  UniversitiesDirectoryTab,
  UniversitySortKey,
  UniversityStatusFilter
} from './super-admin/UniversitiesDirectoryTab';
import { PlatformGovernanceTab } from './super-admin/PlatformGovernanceTab';
import { InstitutionDetailView } from './super-admin/InstitutionDetailView';

interface SuperAdminDashboardPageProps {
  currentUser: AuthenticatedVotingUser;
  activeInstitutionId: string;
  onSwitchWorkspace: (institutionId: string) => void;
  onOpenOnboarding: (institutionId: string) => void;
}

type PlatformTab = 'overview' | 'universities' | 'governance';

export const SuperAdminDashboardPage: React.FC<SuperAdminDashboardPageProps> = ({
  currentUser,
  activeInstitutionId,
  onSwitchWorkspace,
  onOpenOnboarding
}) => {
  const [activeTab, setActiveTab] = useState<PlatformTab>('overview');
  const [selectedUniId, setSelectedUniId] = useState<string | null>(null);

  const [stats, setStats] = useState<SuperAdminPlatformStatsDTO | null>(null);
  const [universities, setUniversities] = useState<SuperAdminUniversitySummaryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [recentActivity, setRecentActivity] = useState<PlatformActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<UniversityStatusFilter>('all');
  const [sortBy, setSortBy] = useState<UniversitySortKey>('name');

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

  // Status Confirmation Modal
  const [statusTarget, setStatusTarget] = useState<SuperAdminUniversitySummaryDTO | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [statusSaving, setStatusSaving] = useState(false);

  // University Admin Assignment Modal
  const [adminModalUni, setAdminModalUni] = useState<SuperAdminUniversitySummaryDTO | null>(null);
  const [uniAdmins, setUniAdmins] = useState<UniAdminAccount[]>([]);
  const [adminsLoading, setAdminsLoading] = useState(false);
  const [assignAdminName, setAssignAdminName] = useState('');
  const [assignAdminEmail, setAssignAdminEmail] = useState('');
  const [assignAdminRole, setAssignAdminRole] = useState<
    'university_admin' | 'admin' | 'timetable_manager'
  >('university_admin');
  const [assignAdminPassword, setAssignAdminPassword] = useState('');
  const [assigningAdmin, setAssigningAdmin] = useState(false);

  // Copyable Invite / Reset Token Banner
  const [issuedSetupBanner, setIssuedSetupBanner] = useState<{
    name: string;
    email: string;
    universityName: string;
    setup: PasswordTokenSetupDTO;
  } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const loadRecentPlatformActivity = useCallback(
    async (unis: SuperAdminUniversitySummaryDTO[]) => {
      if (unis.length === 0) {
        setRecentActivity([]);
        return;
      }
      setActivityLoading(true);
      try {
        const sample = unis.slice(0, 5);
        const results = await Promise.allSettled(
          sample.map(u => fetchAuditLogsApi(currentUser, u.id))
        );
        const merged: PlatformActivityEntry[] = [];
        const seenIds = new Set<string>();
        results.forEach((res, idx) => {
          if (res.status === 'fulfilled') {
            const uni = sample[idx];
            (res.value.auditLogs || []).slice(0, 12).forEach(log => {
              if (seenIds.has(log.id)) return;
              seenIds.add(log.id);
              merged.push({
                ...log,
                universityCode: uni.code,
                universityName: uni.name
              });
            });
          }
        });
        merged.sort((a, b) => {
          const ta = a.created_at ? Date.parse(a.created_at) : 0;
          const tb = b.created_at ? Date.parse(b.created_at) : 0;
          return tb - ta;
        });
        setRecentActivity(merged);
      } finally {
        setActivityLoading(false);
      }
    },
    [currentUser]
  );

  const loadOverview = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetchSuperAdminOverviewApi(currentUser);
      const list = res.universities || [];
      setStats(res.stats);
      setUniversities(list);
      void loadRecentPlatformActivity(list);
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
  }, [currentUser, loadRecentPlatformActivity]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const selectedUniversity = useMemo(
    () => universities.find(u => u.id === selectedUniId) || null,
    [universities, selectedUniId]
  );

  const filteredUniversities = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = universities.filter(u => {
      if (statusFilter === 'active' && !u.isActive) return false;
      if (statusFilter === 'inactive' && u.isActive) return false;
      if (statusFilter === 'pending_onboarding' && u.onboardingCompleted) return false;
      if (!q) return true;
      const hay = `${u.name} ${u.code} ${u.campusName} ${u.registrarEmail}`.toLowerCase();
      return hay.includes(q);
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'users') return b.counts.totalUsers - a.counts.totalUsers;
      if (sortBy === 'onboarding') return getOnboardingPct(b) - getOnboardingPct(a);
      if (sortBy === 'published') return b.counts.publishedTimetables - a.counts.publishedTimetables;
      return a.name.localeCompare(b.name);
    });
  }, [universities, search, statusFilter, sortBy]);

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

  const setupBannerBlock = issuedSetupBanner && (
    <div className="bg-[#062b42] text-[#f9f0e5] rounded-[22px] p-5 border border-white/12 shadow-[0_20px_50px_-24px_rgba(6,43,66,0.5)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="space-y-1 min-w-0">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#c9fcff]">
          One-Time Account Activation Link Issued
        </div>
        <div className="text-sm font-semibold text-white">
          {issuedSetupBanner.name} ({issuedSetupBanner.email}) · {issuedSetupBanner.universityName}
        </div>
        <div className="text-[11px] font-mono-tabular text-[#f9f0e5]/75 break-all">
          {buildPasswordSetupUrl(issuedSetupBanner.setup.token)}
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
            navigator.clipboard?.writeText(buildPasswordSetupUrl(issuedSetupBanner.setup.token));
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
  );

  return (
    <>
      {selectedUniversity ? (
        <div className="space-y-6">
          {setupBannerBlock}
          <InstitutionDetailView
            currentUser={currentUser}
            university={selectedUniversity}
            activeInstitutionId={activeInstitutionId}
            onBack={() => setSelectedUniId(null)}
            onSwitchWorkspace={onSwitchWorkspace}
            onOpenOnboarding={onOpenOnboarding}
            onEditUniversity={openEditModal}
            onToggleStatus={u => {
              setStatusTarget(u);
              setStatusReason('');
            }}
            onManageAdmins={u => void openManageAdminsModal(u)}
            onRefreshPlatform={loadOverview}
            onIssuedSetupBanner={setIssuedSetupBanner}
          />
        </div>
      ) : (
        <div className="space-y-6 pb-16">
          <PageHeader
            kicker="Multi-University Platform Governance"
            title="Super Admin Command Center"
            subtitle="Provision independent universities, inspect 10-stage onboarding progress, govern administrators, and monitor platform audit activity."
            actions={
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={refreshing}
                  leftIcon={
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  }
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

          {setupBannerBlock}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs
              value={activeTab}
              onChange={v => setActiveTab(v as PlatformTab)}
              layoutId="superadmin-main-tabs"
              ariaLabel="Super Admin workspace sections"
              items={[
                { id: 'overview', label: 'Platform Overview' },
                { id: 'universities', label: 'Universities', badge: universities.length },
                { id: 'governance', label: 'Platform Administration' }
              ]}
            />
          </div>

          {loading && !stats ? (
            <DashboardSkeleton showHero={true} metricCount={4} cardCount={2} />
          ) : (
            <>
              {activeTab === 'overview' && stats && (
                <PlatformOverviewTab
                  stats={stats}
                  universities={universities}
                  activeInstitutionId={activeInstitutionId}
                  recentActivity={recentActivity}
                  activityLoading={activityLoading}
                  onInspectUniversity={uniId => setSelectedUniId(uniId)}
                  onSwitchWorkspace={onSwitchWorkspace}
                  onOpenOnboarding={onOpenOnboarding}
                  onGoToDirectory={() => setActiveTab('universities')}
                  onGoToGovernance={() => setActiveTab('governance')}
                />
              )}

              {activeTab === 'universities' && (
                <UniversitiesDirectoryTab
                  universities={filteredUniversities}
                  totalCount={universities.length}
                  loading={loading}
                  activeInstitutionId={activeInstitutionId}
                  search={search}
                  onSearchChange={setSearch}
                  statusFilter={statusFilter}
                  onStatusFilterChange={setStatusFilter}
                  sortBy={sortBy}
                  onSortChange={setSortBy}
                  onInspectUniversity={uniId => setSelectedUniId(uniId)}
                  onSwitchWorkspace={onSwitchWorkspace}
                  onOpenOnboarding={onOpenOnboarding}
                  onEditUniversity={openEditModal}
                  onToggleStatus={u => {
                    setStatusTarget(u);
                    setStatusReason('');
                  }}
                  onManageAdmins={u => void openManageAdminsModal(u)}
                  onCreateUniversity={() => setShowCreateModal(true)}
                />
              )}

              {activeTab === 'governance' && (
                <PlatformGovernanceTab
                  currentUser={currentUser}
                  universities={universities}
                  initialLogs={recentActivity}
                  onOpenManageAdmins={u => void openManageAdminsModal(u)}
                  onInspectUniversity={uniId => setSelectedUniId(uniId)}
                  onRefreshPlatform={loadOverview}
                  onIssuedSetupBanner={setIssuedSetupBanner}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* Governance Modals */}
      <CreateUniversityModal
        open={showCreateModal}
        submitting={createSubmitting}
        onClose={() => setShowCreateModal(false)}
        onSubmit={handleCreateUniversity}
        name={newName}
        setName={setNewName}
        code={newCode}
        setCode={setNewCode}
        campus={newCampus}
        setCampus={setNewCampus}
        accreditation={newAccreditation}
        setAccreditation={setNewAccreditation}
        academicYear={newAcademicYear}
        setAcademicYear={setNewAcademicYear}
        adminName={newAdminName}
        setAdminName={setNewAdminName}
        adminEmail={newAdminEmail}
        setAdminEmail={setNewAdminEmail}
        adminPassword={newAdminPassword}
        setAdminPassword={setNewAdminPassword}
      />

      <EditUniversityModal
        university={editingUni}
        saving={editSaving}
        onClose={() => setEditingUni(null)}
        onSubmit={handleSaveEditUniversity}
        name={editName}
        setName={setEditName}
        code={editCode}
        setCode={setEditCode}
        campus={editCampus}
        setCampus={setEditCampus}
        accreditation={editAccreditation}
        setAccreditation={setEditAccreditation}
        academicYear={editAcademicYear}
        setAcademicYear={setEditAcademicYear}
        registrarName={editRegistrarName}
        setRegistrarName={setEditRegistrarName}
        registrarEmail={editRegistrarEmail}
        setRegistrarEmail={setEditRegistrarEmail}
      />

      <ToggleUniversityStatusModal
        target={statusTarget}
        reason={statusReason}
        setReason={setStatusReason}
        saving={statusSaving}
        onClose={() => setStatusTarget(null)}
        onConfirm={() => void handleConfirmToggleStatus()}
      />

      <ManageAdminsModal
        university={adminModalUni}
        admins={uniAdmins}
        loading={adminsLoading}
        assigning={assigningAdmin}
        onClose={() => setAdminModalUni(null)}
        onSubmit={handleAssignAdmin}
        assignName={assignAdminName}
        setAssignName={setAssignAdminName}
        assignEmail={assignAdminEmail}
        setAssignEmail={setAssignAdminEmail}
        assignRole={assignAdminRole}
        setAssignRole={setAssignAdminRole}
        assignPassword={assignAdminPassword}
        setAssignPassword={setAssignAdminPassword}
      />
    </>
  );
};
