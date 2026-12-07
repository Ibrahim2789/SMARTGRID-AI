import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  KeyRound,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
  UserPlus,
  Users
} from 'lucide-react';
import {
  AuditLogDTO,
  AuthenticatedVotingUser,
  PasswordTokenSetupDTO,
  SuperAdminUniversitySummaryDTO,
  fetchAuditLogsApi,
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
  Select
} from '../ui';
import { PlatformActivityEntry } from './PlatformOverviewTab';
import { formatRoleLabel, formatTimestampCompact } from './superAdminHelpers';

interface FlattenedAdminRow {
  id: string;
  name: string;
  email: string;
  systemRole: string;
  isActive: boolean;
  mustResetPassword?: boolean;
  createdAt?: string | null;
  universityId: string;
  universityCode: string;
  universityName: string;
}

interface PlatformGovernanceTabProps {
  currentUser: AuthenticatedVotingUser;
  universities: SuperAdminUniversitySummaryDTO[];
  initialLogs: PlatformActivityEntry[];
  onOpenManageAdmins: (uni: SuperAdminUniversitySummaryDTO) => void;
  onInspectUniversity: (uniId: string) => void;
  onRefreshPlatform: () => Promise<void>;
  onIssuedSetupBanner: (banner: {
    name: string;
    email: string;
    universityName: string;
    setup: PasswordTokenSetupDTO;
  }) => void;
}

export const PlatformGovernanceTab: React.FC<PlatformGovernanceTabProps> = ({
  currentUser,
  universities,
  initialLogs,
  onOpenManageAdmins,
  onInspectUniversity,
  onRefreshPlatform,
  onIssuedSetupBanner
}) => {
  const [adminSearch, setAdminSearch] = useState('');
  const [adminUniFilter, setAdminUniFilter] = useState('all');
  const [adminRoleFilter, setAdminRoleFilter] = useState('all');
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [assignTargetId, setAssignTargetId] = useState<string>(universities[0]?.id || '');

  const [auditUniId, setAuditUniId] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditRows, setAuditRows] = useState<PlatformActivityEntry[]>(initialLogs);
  const [auditLoading, setAuditLoading] = useState(false);

  useEffect(() => {
    if (!assignTargetId && universities[0]?.id) {
      setAssignTargetId(universities[0].id);
    }
  }, [universities, assignTargetId]);

  useEffect(() => {
    if (auditUniId === 'all') {
      setAuditRows(initialLogs);
      return;
    }
    let cancelled = false;
    setAuditLoading(true);
    const targetUni = universities.find(u => u.id === auditUniId);
    fetchAuditLogsApi(currentUser, auditUniId)
      .then(res => {
        if (cancelled) return;
        const rows: PlatformActivityEntry[] = (res.auditLogs || []).map((log: AuditLogDTO) => ({
          ...log,
          universityCode: targetUni?.code,
          universityName: targetUni?.name
        }));
        setAuditRows(rows);
      })
      .catch(() => {
        if (!cancelled) setAuditRows([]);
      })
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [auditUniId, currentUser, initialLogs, universities]);

  const allAdmins = useMemo<FlattenedAdminRow[]>(() => {
    return universities.flatMap(u =>
      (u.administrators || []).map(adm => ({
        ...adm,
        universityId: u.id,
        universityCode: u.code,
        universityName: u.name
      }))
    );
  }, [universities]);

  const filteredAdmins = useMemo(() => {
    const q = adminSearch.trim().toLowerCase();
    return allAdmins.filter(a => {
      if (adminUniFilter !== 'all' && a.universityId !== adminUniFilter) return false;
      if (adminRoleFilter !== 'all' && a.systemRole !== adminRoleFilter) return false;
      if (!q) return true;
      return `${a.name} ${a.email} ${a.universityName} ${a.universityCode} ${a.systemRole}`
        .toLowerCase()
        .includes(q);
    });
  }, [allAdmins, adminSearch, adminUniFilter, adminRoleFilter]);

  const filteredAuditRows = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditRows;
    return auditRows.filter(row =>
      `${row.summary} ${row.actor_name || ''} ${row.entity_type} ${row.action} ${row.universityCode || ''} ${row.universityName || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [auditRows, auditSearch]);

  const handleIssueReset = async (adm: FlattenedAdminRow) => {
    if (busyUserId) return;
    setBusyUserId(adm.id);
    try {
      const res = await updateInstitutionUserApi(currentUser, adm.id, {
        issueResetToken: true
      });
      if (res.resetSetup) {
        onIssuedSetupBanner({
          name: adm.name,
          email: adm.email,
          universityName: adm.universityName,
          setup: res.resetSetup
        });
      }
      showAppPopup({
        title: 'Password Reset Link Issued',
        message: `Generated a single-use password setup link for ${adm.name}.`,
        variant: 'success'
      });
      await onRefreshPlatform();
    } catch (err) {
      showAppPopup({
        title: 'Reset Failed',
        message: err instanceof Error ? err.message : 'Unable to issue password reset link.',
        variant: 'error'
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleAdminActive = async (adm: FlattenedAdminRow) => {
    if (busyUserId) return;
    setBusyUserId(adm.id);
    try {
      const nextActive = !adm.isActive;
      await updateInstitutionUserApi(currentUser, adm.id, { isActive: nextActive });
      showAppPopup({
        title: nextActive ? 'Account Reactivated' : 'Account Deactivated',
        message: `${adm.name} (${adm.universityCode}) is now ${nextActive ? 'active' : 'inactive'}.`,
        variant: 'success'
      });
      await onRefreshPlatform();
    } catch (err) {
      showAppPopup({
        title: 'Account Update Failed',
        message: err instanceof Error ? err.message : 'Unable to update administrator status.',
        variant: 'error'
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const adminColumns: Array<DataTableColumn<FlattenedAdminRow>> = [
    {
      key: 'admin',
      header: 'Administrator',
      render: row => (
        <div className="min-w-[180px]">
          <div className="font-semibold text-[#062b42]">{row.name}</div>
          <div className="text-[11.5px] font-mono-tabular text-[#062b42]/62">{row.email}</div>
        </div>
      )
    },
    {
      key: 'university',
      header: 'University',
      render: row => (
        <button
          type="button"
          onClick={() => onInspectUniversity(row.universityId)}
          className="text-left group cursor-pointer"
        >
          <span className="font-mono-tabular font-bold text-[#ff4a22] mr-1.5">
            {row.universityCode}
          </span>
          <span className="text-[#062b42] font-medium group-hover:underline">
            {row.universityName}
          </span>
        </button>
      )
    },
    {
      key: 'role',
      header: 'Role',
      render: row => (
        <span className="text-[12px] font-medium text-[#062b42]/80">
          {formatRoleLabel(row.systemRole)}
        </span>
      )
    },
    {
      key: 'status',
      header: 'Account Status',
      render: row => (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={row.isActive ? 'success' : 'error'} dot>
            {row.isActive ? 'Active' : 'Inactive'}
          </Badge>
          {row.mustResetPassword && (
            <span className="text-[11px] font-medium text-[#92400e]">Setup pending</span>
          )}
        </div>
      )
    }
  ];

  const auditColumns: Array<DataTableColumn<PlatformActivityEntry>> = [
    {
      key: 'timestamp',
      header: 'Timestamp',
      render: row => (
        <span className="font-mono-tabular text-[11.5px] text-[#062b42]/68 whitespace-nowrap">
          {formatTimestampCompact(row.created_at)}
        </span>
      )
    },
    {
      key: 'tenant',
      header: 'University',
      render: row => (
        <span className="font-mono-tabular font-semibold text-[#062b42] whitespace-nowrap">
          {row.universityCode || row.institution_id}
        </span>
      )
    },
    {
      key: 'actor',
      header: 'Actor',
      render: row => (
        <div className="min-w-[130px]">
          <div className="font-medium text-[#062b42]">{row.actor_name || 'System'}</div>
          {row.actor_role && (
            <div className="text-[11px] text-[#062b42]/58 font-mono-tabular">
              {formatRoleLabel(row.actor_role)}
            </div>
          )}
        </div>
      )
    },
    {
      key: 'action',
      header: 'Event',
      render: row => (
        <span className="font-mono-tabular text-[11.5px] text-[#062b42]/75 uppercase tracking-[0.04em] whitespace-nowrap">
          {row.action} · {row.entity_type}
        </span>
      )
    },
    {
      key: 'summary',
      header: 'Summary',
      render: row => <p className="text-[12.5px] text-[#062b42] leading-snug max-w-xl">{row.summary}</p>
    }
  ];

  return (
    <div className="space-y-6">
      {/* Section 1: Cross-University Administrator Oversight */}
      <Card
        title="Cross-University Administrator Directory"
        subtitle="Audit leadership roles across provisioned institutions and issue setup links."
        action={
          universities.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-40 shrink-0">
                <Select
                  size="sm"
                  aria-label="Target university for new admin"
                  value={assignTargetId}
                  onChange={e => setAssignTargetId(e.target.value)}
                >
                  {universities.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.code} · {u.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                type="button"
                variant="primary"
                fillStyle="filled"
                size="sm"
                leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                onClick={() => {
                  const target = universities.find(u => u.id === assignTargetId) || universities[0];
                  if (target) onOpenManageAdmins(target);
                }}
              >
                Assign Admin
              </Button>
            </div>
          )
        }
      >
        <div className="space-y-4">
          <FilterBar
            searchValue={adminSearch}
            onSearchChange={setAdminSearch}
            searchPlaceholder="Search admin, email, or uni..."
            actions={
              <div className="w-full sm:w-auto min-w-0 flex flex-wrap items-center gap-2">
                <div className="w-full sm:w-44 min-w-0 sm:shrink-0">
                  <Select
                    size="sm"
                    aria-label="Filter by university"
                    value={adminUniFilter}
                    onChange={e => setAdminUniFilter(e.target.value)}
                  >
                    <option value="all">All Universities ({universities.length})</option>
                    {universities.map(u => (
                      <option key={u.id} value={u.id}>
                        {u.code} · {u.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="w-full sm:w-44 min-w-0 sm:shrink-0">
                  <Select
                    size="sm"
                    aria-label="Filter by administrative role"
                    value={adminRoleFilter}
                    onChange={e => setAdminRoleFilter(e.target.value)}
                  >
                    <option value="all">All Admin Roles</option>
                    <option value="university_admin">University Admin</option>
                    <option value="admin">Registrar / Admin</option>
                    <option value="timetable_manager">Timetable Manager</option>
                    <option value="department_admin">Department Admin</option>
                  </Select>
                </div>
              </div>
            }
          />

          <DataTable
            columns={adminColumns}
            data={filteredAdmins}
            keyExtractor={row => `${row.universityId}-${row.id}`}
            caption="Cross-university administrators"
            rowActions={row => (
              <>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={busyUserId === row.id}
                  leftIcon={<KeyRound className="w-3 h-3" />}
                  onClick={() => void handleIssueReset(row)}
                >
                  Reset Link
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={row.isActive ? 'destructive' : 'secondary'}
                  disabled={busyUserId === row.id}
                  leftIcon={
                    row.isActive ? (
                      <PauseCircle className="w-3 h-3" />
                    ) : (
                      <PlayCircle className="w-3 h-3 text-[#16a34a]" />
                    )
                  }
                  onClick={() => void handleToggleAdminActive(row)}
                >
                  {row.isActive ? 'Suspend' : 'Activate'}
                </Button>
              </>
            )}
            emptyState={
              <EmptyState
                icon={<Users className="w-5 h-5" />}
                title="No matching administrators"
                description="Adjust search filters or assign a new university administrator above."
              />
            }
          />
        </div>
      </Card>

      {/* Section 2: Platform Audit Trail Explorer */}
      <Card
        title="Platform Audit Trail Explorer"
        subtitle="Inspect immutable institutional changes, timetable publications, and governance actions captured by SmartGrid AI."
      >
        <div className="space-y-4">
          <FilterBar
            searchValue={auditSearch}
            onSearchChange={setAuditSearch}
            searchPlaceholder="Filter audit summary or actor..."
            actions={
              <div className="w-full sm:w-auto min-w-0 flex flex-wrap items-center gap-3">
                <div className="w-full sm:w-56 min-w-0 sm:shrink-0">
                  <Select
                    size="sm"
                    aria-label="Filter audit logs by university"
                    value={auditUniId}
                    onChange={e => setAuditUniId(e.target.value)}
                  >
                    <option value="all">Recent Across All Universities</option>
                    {universities.map(u => (
                      <option key={u.id} value={u.id}>
                        {u.code} · {u.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <span className="text-[11.5px] font-mono-tabular text-[#062b42]/60 inline-flex items-center gap-1.5 whitespace-nowrap">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#ff4a22]" />
                  {filteredAuditRows.length} events
                </span>
              </div>
            }
          />

          <DataTable
            columns={auditColumns}
            data={filteredAuditRows.slice(0, 50)}
            keyExtractor={row => row.id}
            loading={auditLoading}
            skeletonRows={5}
            caption="Platform audit activity log"
            emptyState={
              <EmptyState
                icon={<Activity className="w-5 h-5" />}
                title="No audit events found"
                description="Governance updates, onboarding completions, and schedule publications appear here as they occur."
              />
            }
          />
        </div>
      </Card>
    </div>
  );
};
