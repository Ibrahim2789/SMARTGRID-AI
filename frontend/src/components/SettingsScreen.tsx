import React, { useState } from 'react';
import { RouteType } from './SmartGridNav';
import { useInstitutionalData, institutionalStore, useWorkspaceLoadState } from '../data/store';
import { isUniversityAdminRole } from '../utils/userTimetableScope';
import {
  RotateCcw,
  Download,
  Building2,
  ShieldCheck,
  Clock,
  Calendar
} from 'lucide-react';
import { showAppPopup } from './ToastPopupHost';
import { PageSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  SearchInput,
  Select,
  Switch
} from './ui';
import {
  AuthenticatedVotingUser,
  getStoredUser,
  updateUniversitySettingsBackend,
  resetInstitutionWorkspaceBackend
} from '../services/votingApi';

interface SettingsScreenProps {
  onNavigate: (route: RouteType) => void;
  currentUser?: {
    id?: string;
    name: string;
    role: string;
    email: string;
    institution?: string;
    institutionId?: string;
    systemRole?: string;
    token?: string;
  } | null;
  onSwitchUser?: (user: {
    name: string;
    role: string;
    email: string;
    institution?: string;
  }) => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  onNavigate,
  currentUser,
  onSwitchUser
}) => {
  const store = useInstitutionalData();
  const workspaceLoad = useWorkspaceLoadState();
  const profile = store.institutionProfile;

  const isAdmin = isUniversityAdminRole(currentUser);

  // --- Institution Profile State ---
  const [name, setName] = useState(profile?.name || currentUser?.institution || '');
  const [campusCode, setCampusCode] = useState(profile?.campusCode || '');
  const [accreditation, setAccreditation] = useState(profile?.accreditation || '');
  const [registrarName, setRegistrarName] = useState(
    profile?.registrarName || currentUser?.name || ''
  );
  const [registrarEmail, setRegistrarEmail] = useState(
    profile?.registrarEmail || currentUser?.email || ''
  );
  const [autoConflictSweep, setAutoConflictSweep] = useState(profile?.autoConflictSweep ?? true);

  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isResettingWorkspace, setIsResettingWorkspace] = useState(false);

  // Audit Log filter
  const [logSearch, setLogSearch] = useState('');
  const [logActionFilter, setLogActionFilter] = useState<string>('all');

  const showToast = (msg: string) => {
    showAppPopup({
      title: 'Settings Updated',
      message: msg,
      variant: 'success'
    });
  };

  const resolveAuthUser = (): AuthenticatedVotingUser | null => {
    if (currentUser?.token) {
      return currentUser as AuthenticatedVotingUser;
    }
    return getStoredUser();
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isSavingProfile) return;
    const authUser = resolveAuthUser();
    const instId =
      profile?.id || authUser?.institutionId || institutionalStore.getCurrentInstitutionId();

    if (!authUser?.token) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to save institutional profile settings to Supabase.',
        variant: 'error'
      });
      return;
    }

    setIsSavingProfile(true);
    try {
      await updateUniversitySettingsBackend(authUser, instId, {
        universityName: name.trim(),
        campusCode: campusCode.trim(),
        accreditation: accreditation.trim(),
        registrarName: registrarName.trim(),
        registrarEmail: registrarEmail.trim(),
        autoConflictSweep
      });
      institutionalStore.updateInstitutionProfile({
        name: name.trim(),
        campusCode: campusCode.trim(),
        accreditation: accreditation.trim(),
        registrarName: registrarName.trim(),
        registrarEmail: registrarEmail.trim(),
        autoConflictSweep
      });
      showToast('Saved institutional profile and workspace settings to Supabase.');
    } catch (err: any) {
      showAppPopup({
        title: 'Save Failed',
        message: err?.message || 'Unable to persist institutional profile in Supabase.',
        variant: 'error'
      });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleExportJSON = () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const json = institutionalStore.exportStoreJSON();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `SmartGrid_Workspace_Backup_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast('Exported complete workspace JSON backup file.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleConfirmReset = async () => {
    if (!isAdmin || isResettingWorkspace) return;
    const authUser = resolveAuthUser();
    const instId =
      profile?.id || authUser?.institutionId || institutionalStore.getCurrentInstitutionId();

    if (!authUser?.token) {
      showAppPopup({
        title: 'Authentication Required',
        message: 'Please sign in to reset the workspace in Supabase.',
        variant: 'error'
      });
      return;
    }

    setIsResettingWorkspace(true);
    try {
      const res = await resetInstitutionWorkspaceBackend(authUser, instId);
      institutionalStore.hydrateFromWorkspacePayload(instId, res.workspace, authUser.id);
      setShowResetConfirm(false);
      showToast('Workspace data cleared back to a clean baseline in Supabase.');
    } catch (err: any) {
      showAppPopup({
        title: 'Reset Failed',
        message: err?.message || 'Unable to reset institution workspace in Supabase.',
        variant: 'error'
      });
    } finally {
      setIsResettingWorkspace(false);
    }
  };

  const filteredLogs = store.auditLogs.filter(log => {
    if (logActionFilter !== 'all' && log.action !== logActionFilter) return false;
    if (logSearch.trim()) {
      const q = logSearch.toLowerCase();
      return (
        log.summary.toLowerCase().includes(q) ||
        log.userName.toLowerCase().includes(q) ||
        log.entityType.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-8">
      {/* 1. PAGE HEADING */}
      <PageHeader
        kicker={`${name || 'University'} · ${isAdmin ? currentUser?.role || 'Registrar' : `Read-Only (${currentUser?.role})`}`}
        title="Workspace Settings"
        subtitle="Manage institutional profile metadata, conflict-sweep rules, JSON backups, and live audit logs."
        actions={
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('academic-config')}
              leftIcon={<Clock className="w-3.5 h-3.5" />}
            >
              Academic Config
            </Button>

            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={() => onNavigate('timetables')}
              leftIcon={<Calendar className="w-3.5 h-3.5" />}
            >
              View Timetables
            </Button>
          </div>
        }
      />

      {/* Role-Based Access Notice for Non-Admin Users */}
      {!isAdmin && (
        <Alert
          variant="info"
          title={`Read-Only Workspace Settings (${currentUser?.role})`}
        >
          Only authorized administrators (Registrar / Admin) can modify institutional settings.
        </Alert>
      )}

      {/* Confirm Factory Reset Modal */}
      <ConfirmDialog
        open={showResetConfirm}
        onClose={() => {
          if (!isResettingWorkspace) setShowResetConfirm(false);
        }}
        onConfirm={handleConfirmReset}
        title="Reset all workspace data?"
        description="This will clear all rooms, courses, faculty, cohorts, academic timings, and timetable builds back to a clean blank baseline."
        confirmLabel="Confirm Factory Reset"
        destructive
        loading={isResettingWorkspace}
      />

      {workspaceLoad.isLoading && !profile?.name && store.auditLogs.length === 0 ? (
        <PageSkeleton cards={2} columns={2} showHeaderActions={false} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left (6 cols): Institutional Profile Form */}
          <div className="lg:col-span-6 space-y-6">
            <Card
              title={
                <span className="inline-flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#ff4a22]" />
                  <span>Institution Profile</span>
                </span>
              }
            >
              <form onSubmit={handleSaveProfile} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Institution Name
                    </label>
                    <input
                      type="text"
                      required
                      disabled={!isAdmin}
                      value={name}
                      onChange={e => setName(e.target.value)}
                      className="input-field text-xs disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Campus Code
                    </label>
                    <input
                      type="text"
                      required
                      disabled={!isAdmin}
                      value={campusCode}
                      onChange={e => setCampusCode(e.target.value)}
                      className="input-field text-xs font-mono-tabular disabled:opacity-60"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                    Accreditation Authority
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!isAdmin}
                    value={accreditation}
                    onChange={e => setAccreditation(e.target.value)}
                    className="input-field text-xs disabled:opacity-60"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Chief Registrar Name
                    </label>
                    <input
                      type="text"
                      required
                      disabled={!isAdmin}
                      value={registrarName}
                      onChange={e => setRegistrarName(e.target.value)}
                      className="input-field text-xs disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1.5">
                      Registrar Contact Email
                    </label>
                    <input
                      type="email"
                      required
                      disabled={!isAdmin}
                      value={registrarEmail}
                      onChange={e => setRegistrarEmail(e.target.value)}
                      className="input-field text-xs font-mono-tabular disabled:opacity-60"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-[#062b42]/10 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-[#062b42]">
                      Auto-Sweep on Slot Edit
                    </div>
                    <p className="text-[11px] text-[#062b42]/60 mt-0.5">
                      Re-evaluate clashes automatically after manual slot adjustments
                    </p>
                  </div>
                  <Switch
                    checked={autoConflictSweep}
                    disabled={!isAdmin}
                    onChange={setAutoConflictSweep}
                  />
                </div>

                <div className="flex justify-between items-center pt-3 border-t border-[#062b42]/10">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isExporting}
                    loading={isExporting}
                    loadingText="Exporting..."
                    onClick={handleExportJSON}
                    leftIcon={<Download className="w-3.5 h-3.5" />}
                  >
                    Export
                  </Button>

                  <Button
                    type="submit"
                    variant="primary"
                    fillStyle="filled"
                    size="sm"
                    disabled={!isAdmin || isSavingProfile}
                    loading={isSavingProfile}
                    loadingText="Saving..."
                    leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                  >
                    Save Changes
                  </Button>
                </div>
              </form>
            </Card>

            {/* Dataset & Reset Controls — Clean Hairline Rows */}
            <Card title="Data & Baseline">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#062b42]">Clean Workspace Reset</div>
                  <p className="text-[11px] text-[#062b42]/60 mt-0.5">
                    Restore this institution workspace to a clean blank baseline.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={!isAdmin}
                  onClick={() => setShowResetConfirm(true)}
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                >
                  Reset Workspace
                </Button>
              </div>
            </Card>
          </div>

          {/* Right (6 cols): Searchable Audit Log */}
          <div className="lg:col-span-6">
            <Card
              title="Audit Log"
              padding="none"
              action={
                <span className="text-xs font-mono-tabular font-semibold text-[#062b42]/65">
                  {filteredLogs.length} events
                </span>
              }
            >
              <div className="p-4 sm:px-6 border-b border-[#062b42]/10 bg-[#fcf7f1]/70 flex flex-col sm:flex-row gap-2.5">
                <SearchInput
                  value={logSearch}
                  onValueChange={setLogSearch}
                  placeholder="Filter logs..."
                  size="sm"
                  className="flex-1"
                />
                <Select
                  size="sm"
                  value={logActionFilter}
                  onChange={e => setLogActionFilter(e.target.value)}
                  className="sm:w-44 shrink-0"
                >
                  <option value="all">All Actions</option>
                  <option value="generate">Solver Runs</option>
                  <option value="create">Created</option>
                  <option value="update">Updated</option>
                  <option value="delete">Deleted</option>
                </Select>
              </div>

              <div className="divide-y divide-[#062b42]/10 max-h-[540px] overflow-y-auto bg-white">
                {filteredLogs.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No audit events match your filter"
                      description="Try clearing the search query or switching the action filter."
                    />
                  </div>
                ) : (
                  filteredLogs.map(log => (
                    <div
                      key={log.id}
                      className="px-5 py-3.5 text-xs hover:bg-[#fcf7f1] transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between text-[#062b42]/65">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-[#062b42] truncate">{log.userName}</span>
                          <Badge tone="neutral">
                            {log.action} {log.entityType}
                          </Badge>
                        </div>
                        <span className="text-[11px] text-[#062b42]/58 font-mono-tabular shrink-0 ml-2">
                          {new Date(log.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>
                      <p className="text-[#062b42]/74 leading-relaxed">{log.summary}</p>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
};
