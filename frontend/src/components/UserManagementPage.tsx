import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Users,
  UserPlus,
  RefreshCw,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Pencil,
  Copy,
  Check,
  X
} from 'lucide-react';
import { useInstitutionalData } from '../data/store';
import {
  AuthenticatedVotingUser,
  ManagedUserDTO,
  PasswordTokenSetupDTO,
  createInstitutionUserApi,
  fetchInstitutionUsersApi,
  updateInstitutionUserApi
} from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import { TableSkeleton } from './loading';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  MetricCard,
  Modal,
  PageHeader,
  SearchInput,
  Select
} from './ui';

interface UserManagementPageProps {
  currentUser: AuthenticatedVotingUser;
}

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  university_admin: 'University Admin',
  admin: 'Registrar / Admin',
  timetable_manager: 'Timetable Manager',
  department_admin: 'Department Admin',
  faculty: 'Faculty',
  br: 'Batch Representative',
  student: 'Student'
};

export const UserManagementPage: React.FC<UserManagementPageProps> = ({ currentUser }) => {
  const store = useInstitutionalData();
  const [users, setUsers] = useState<ManagedUserDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');

  // Create / Invite User Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<string>('department_admin');
  const [newDeptId, setNewDeptId] = useState<string>('');
  const [newBatchId, setNewBatchId] = useState<string>('');
  const [newSection, setNewSection] = useState<string>('A');
  const [newGender, setNewGender] = useState<'male' | 'female'>('male');
  const [newRegNo, setNewRegNo] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newReplaceExisting, setNewReplaceExisting] = useState(true);

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<ManagedUserDTO | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editDeptId, setEditDeptId] = useState('');
  const [editBatchId, setEditBatchId] = useState('');
  const [editSection, setEditSection] = useState('');
  const [editGender, setEditGender] = useState<'male' | 'female'>('male');
  const [editReplaceExisting, setEditReplaceExisting] = useState(true);

  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [setupBanner, setSetupBanner] = useState<{
    name: string;
    email: string;
    setup: PasswordTokenSetupDTO;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const activeInstId = store.institutionProfile?.id || currentUser.institutionId || '';

  const loadUsers = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetchInstitutionUsersApi(currentUser, {
        institutionId: activeInstId || undefined
      });
      setUsers(res.users || []);
    } catch (err) {
      showAppPopup({
        title: 'User Directory Error',
        message: err instanceof Error ? err.message : 'Unable to load university users.',
        variant: 'error'
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentUser, activeInstId]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const parentBatchOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        parentKey: string;
        academicBatchId?: string;
        primaryBatchId: string;
        batchCode: string;
        label: string;
        sections: string[];
      }
    >();
    store.studentGroups.forEach(g => {
      const batchCode = g.batchCode || g.code.split('-').slice(0, -1).join('-') || g.code;
      const parentKey = g.academicBatchId || batchCode;
      const prog = store.programs.find(p => p.id === g.programId);
      const dept = store.departments.find(d => d.id === (prog?.departmentId || g.departmentId));
      const sec = g.section || g.code.split('-').slice(-1)[0] || 'A';
      const existing = map.get(parentKey);
      if (existing) {
        if (!existing.sections.includes(sec)) existing.sections.push(sec);
      } else {
        const prefix = [dept?.code || g.departmentCode, prog?.code || prog?.name, `Batch ${batchCode}`]
          .filter(Boolean)
          .join(' · ');
        map.set(parentKey, {
          parentKey,
          academicBatchId: g.academicBatchId,
          primaryBatchId: g.id,
          batchCode,
          label: prefix,
          sections: [sec]
        });
      }
    });
    return Array.from(map.values()).map(item => ({
      ...item,
      sectionsLabel: item.sections.sort().join(', ')
    }));
  }, [store.studentGroups, store.programs, store.departments]);

  useEffect(() => {
    if (!newDeptId && store.departments.length > 0) {
      setNewDeptId(store.departments[0].id);
    }
    if (!newBatchId && store.studentGroups.length > 0) {
      setNewBatchId(store.studentGroups[0].id);
    }
  }, [store.departments, store.studentGroups, newDeptId, newBatchId]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter(u => {
      if (roleFilter !== 'all' && u.systemRole !== roleFilter) return false;
      if (deptFilter !== 'all') {
        const matchesDept =
          u.departmentId === deptFilter || (u.departmentIds || []).includes(deptFilter);
        if (!matchesDept) return false;
      }
      if (!q) return true;
      const hay = `${u.name} ${u.email} ${u.departmentName || ''} ${u.batchCode || ''} ${u.systemRole}`.toLowerCase();
      return hay.includes(q);
    });
  }, [users, search, roleFilter, deptFilter]);

  const counts = useMemo(() => {
    return {
      total: users.length,
      active: users.filter(u => u.isActive).length,
      deptAdmins: users.filter(u => u.systemRole === 'department_admin').length,
      faculty: users.filter(u => u.systemRole === 'faculty').length,
      brs: users.filter(u => u.systemRole === 'br').length,
      students: users.filter(u => u.systemRole === 'student').length
    };
  }, [users]);

  const buildResetUrl = (token: string) => {
    if (typeof window === 'undefined') return `#reset-token=${token}`;
    return `${window.location.origin}/#reset-token=${encodeURIComponent(token)}`;
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingUser) return;
    if (newRole === 'department_admin' && !newDeptId) {
      showAppPopup({
        title: 'Department Required',
        message: 'Select an authorized academic department for a Department Administrator.',
        variant: 'error'
      });
      return;
    }
    setCreatingUser(true);
    try {
      const pickedGroup = store.studentGroups.find(g => g.id === newBatchId);
      const pickedParent = parentBatchOptions.find(
        pb => pb.primaryBatchId === newBatchId || pb.academicBatchId === newBatchId
      );
      const res = await createInstitutionUserApi(currentUser, {
        institutionId: activeInstId || undefined,
        name: newName.trim(),
        email: newEmail.trim().toLowerCase(),
        systemRole: newRole,
        password: newPassword.trim() || undefined,
        departmentId:
          newRole === 'department_admin' || newRole === 'faculty' ? newDeptId || undefined : undefined,
        departmentIds:
          newRole === 'department_admin' && newDeptId ? [newDeptId] : undefined,
        batchId:
          newRole === 'br'
            ? pickedParent?.primaryBatchId || newBatchId || undefined
            : newRole === 'student'
            ? newBatchId || undefined
            : undefined,
        academicBatchId:
          newRole === 'br'
            ? pickedParent?.academicBatchId || pickedGroup?.academicBatchId || undefined
            : undefined,
        section: newRole === 'student' ? newSection.trim() || undefined : undefined,
        registrationNumber: newRole === 'student' ? newRegNo.trim() || undefined : undefined,
        gender: newRole === 'br' ? newGender : undefined,
        replaceExisting: newRole === 'br' ? newReplaceExisting : undefined
      });
      showAppPopup({ title: 'User Created', message: res.message, variant: 'success' });
      if (res.inviteSetup) {
        setSetupBanner({
          name: res.user.name,
          email: res.user.email,
          setup: res.inviteSetup
        });
      }
      setShowCreateModal(false);
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setNewRegNo('');
      await loadUsers();
    } catch (err) {
      showAppPopup({
        title: 'Provisioning Failed',
        message: err instanceof Error ? err.message : 'Unable to provision user account.',
        variant: 'error'
      });
    } finally {
      setCreatingUser(false);
    }
  };

  const openEditModal = (u: ManagedUserDTO) => {
    setEditingUser(u);
    setEditName(u.name);
    setEditRole(u.systemRole);
    setEditDeptId(u.departmentId || (u.departmentIds && u.departmentIds[0]) || store.departments[0]?.id || '');
    const matchingParent =
      u.systemRole === 'br'
        ? parentBatchOptions.find(
            pb =>
              pb.primaryBatchId === u.batchId ||
              (pb.academicBatchId && pb.academicBatchId === (u as { academicBatchId?: string }).academicBatchId) ||
              (u.batchCode && pb.batchCode.toUpperCase() === u.batchCode.toUpperCase())
          )
        : undefined;
    setEditBatchId(matchingParent?.primaryBatchId || u.batchId || '');
    setEditSection(u.section || '');
    setEditGender(u.gender === 'female' ? 'female' : 'male');
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || editSaving) return;
    if (editRole === 'department_admin' && !editDeptId) {
      showAppPopup({
        title: 'Department Required',
        message: 'Department Administrators must be assigned to an academic department.',
        variant: 'error'
      });
      return;
    }
    setEditSaving(true);
    try {
      const pickedParent =
        editRole === 'br'
          ? parentBatchOptions.find(
              pb => pb.primaryBatchId === editBatchId || pb.academicBatchId === editBatchId
            )
          : undefined;
      const payload: Parameters<typeof updateInstitutionUserApi>[2] = {
        name: editName.trim(),
        ...(editingUser.systemRole !== 'super_admin' ? { systemRole: editRole } : {}),
        departmentId:
          editRole === 'department_admin' || editRole === 'faculty' ? editDeptId || null : null,
        departmentIds:
          editRole === 'department_admin' && editDeptId ? [editDeptId] : [],
        batchId:
          editRole === 'br'
            ? pickedParent?.primaryBatchId || editBatchId || null
            : editBatchId || null,
        academicBatchId: editRole === 'br' ? pickedParent?.academicBatchId || null : undefined,
        section: editRole === 'br' ? null : editSection.trim() || null,
        gender: editRole === 'br' ? editGender : undefined,
        replaceExisting: editRole === 'br' ? editReplaceExisting : undefined
      };
      const res = await updateInstitutionUserApi(currentUser, editingUser.id, payload);
      showAppPopup({ title: 'Account Updated', message: res.message, variant: 'success' });
      setEditingUser(null);
      await loadUsers();
    } catch (err) {
      showAppPopup({
        title: 'Update Failed',
        message: err instanceof Error ? err.message : 'Unable to update user account.',
        variant: 'error'
      });
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleActive = async (u: ManagedUserDTO) => {
    if (busyUserId) return;
    setBusyUserId(u.id);
    try {
      const res = await updateInstitutionUserApi(currentUser, u.id, {
        isActive: !u.isActive
      });
      showAppPopup({
        title: u.isActive ? 'Account Deactivated' : 'Account Reactivated',
        message: res.message,
        variant: 'success'
      });
      await loadUsers();
    } catch (err) {
      showAppPopup({
        title: 'Status Change Failed',
        message: err instanceof Error ? err.message : 'Could not change user status.',
        variant: 'error'
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleIssueResetLink = async (u: ManagedUserDTO) => {
    if (busyUserId) return;
    setBusyUserId(u.id);
    try {
      const res = await updateInstitutionUserApi(currentUser, u.id, {
        issueResetToken: true
      });
      if (res.resetSetup) {
        setSetupBanner({
          name: u.name,
          email: u.email,
          setup: res.resetSetup
        });
      }
      showAppPopup({
        title: 'Reset Link Issued',
        message: `Generated a single-use password setup link for ${u.email}.`,
        variant: 'success'
      });
      await loadUsers();
    } catch (err) {
      showAppPopup({
        title: 'Reset Failed',
        message: err instanceof Error ? err.message : 'Could not generate reset token.',
        variant: 'error'
      });
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        title="Users & Roles"
        actions={
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              disabled={refreshing}
              onClick={() => void loadUsers()}
              leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />}
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={() => setShowCreateModal(true)}
              leftIcon={<UserPlus className="w-3.5 h-3.5" />}
            >
              Add User
            </Button>
          </div>
        }
      />

      {setupBanner && (
        <div className="bg-[#062b42] text-[#f9f0e5] rounded-[22px] p-5 border border-[#062b42]/20 shadow-[0_14px_32px_-18px_rgba(6,43,66,0.4)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#c9fcff]">
              Single-Use Password Setup Link Ready
            </div>
            <div className="text-sm font-semibold">
              {setupBanner.name} ({setupBanner.email})
            </div>
            <div className="text-[11px] font-mono-tabular text-[#f9f0e5]/75 break-all">
              {buildResetUrl(setupBanner.setup.token)}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(buildResetUrl(setupBanner.setup.token));
                setCopiedLink(true);
                setTimeout(() => setCopiedLink(false), 2000);
              }}
              className="px-3.5 py-2 rounded-full bg-white/12 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-[#c9fcff]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLink ? 'Copied Link' : 'Copy Reset Link'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSetupBanner(null)}
              aria-label="Close setup banner"
              className="p-2 rounded-full text-[#f9f0e5]/70 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Role Summary Bar */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total Users', value: counts.total, tone: 'navy' as const },
          { label: 'Active', value: counts.active, tone: 'cyan' as const },
          { label: 'Dept Admins', value: counts.deptAdmins, tone: 'violet' as const },
          { label: 'Faculty', value: counts.faculty, tone: 'orange' as const },
          { label: 'Batch Reps', value: counts.brs, tone: 'cream' as const },
          { label: 'Students', value: counts.students, tone: 'cream' as const }
        ].map(c => (
          <MetricCard
            key={c.label}
            label={c.label}
            value={c.value}
            accentTone={c.tone}
          />
        ))}
      </section>

      {/* Search & Filters */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <SearchInput
          size="sm"
          value={search}
          onValueChange={setSearch}
          placeholder="Search users..."
          className="w-full md:max-w-xs"
        />

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={roleFilter}
            onChange={e => setRoleFilter(e.target.value)}
            className="w-48"
          >
            <option value="all">All Roles</option>
            <option value="university_admin">University Admin</option>
            <option value="admin">Registrar / Admin</option>
            <option value="timetable_manager">Timetable Manager</option>
            <option value="department_admin">Department Admin</option>
            <option value="faculty">Faculty</option>
            <option value="br">Batch Representative</option>
            <option value="student">Student</option>
          </Select>

          <Select
            value={deptFilter}
            onChange={e => setDeptFilter(e.target.value)}
            className="w-52"
          >
            <option value="all">All Departments</option>
            {store.departments.map(d => (
              <option key={d.id} value={d.id}>
                {d.code} — {d.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {/* Directory Table */}
      {loading ? (
        <TableSkeleton rows={6} />
      ) : filteredUsers.length === 0 ? (
        <EmptyState
          icon={<Users className="w-6 h-6" />}
          title="No users matched"
          description="Adjust your filters or add an administrator, department admin, or faculty account."
          action={
            <Button
              variant="primary"
              fillStyle="filled"
              size="sm"
              onClick={() => setShowCreateModal(true)}
              leftIcon={<UserPlus className="w-3.5 h-3.5" />}
            >
              Add / Invite User
            </Button>
          }
        />
      ) : (
        <Card padding="none">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/68">
                  <th className="py-3 px-5">Account</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Department / Cohort Scope</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#062b42]/10 text-xs">
                {filteredUsers.map(u => {
                  const isSelf = u.id === currentUser.id;
                  return (
                    <tr key={u.id} className="bg-white hover:bg-[#fcf7f1] transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-[#062b42] flex items-center gap-2">
                          <span>{u.name}</span>
                          {isSelf && <Badge tone="cyan">You</Badge>}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-[#062b42]/65 mt-0.5">
                          {u.email}
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <Badge tone="neutral">{ROLE_LABELS[u.systemRole] || u.role}</Badge>
                      </td>

                      <td className="py-3.5 px-3 text-[11px] text-[#062b42]/70">
                        {(() => {
                          const grp = u.batchId
                            ? store.studentGroups.find(g => g.id === u.batchId)
                            : undefined;
                          const prog = grp?.programId
                            ? store.programs.find(p => p.id === grp.programId)
                            : undefined;
                          const dept =
                            (prog?.departmentId &&
                              store.departments.find(d => d.id === prog.departmentId)) ||
                            (grp?.departmentId &&
                              store.departments.find(d => d.id === grp.departmentId)) ||
                            undefined;
                          const batchCode = grp?.batchCode || u.batchCode;
                          const secName = u.section || grp?.section;
                          if (u.departmentName) {
                            return <span className="font-semibold text-[#062b42]">{u.departmentName}</span>;
                          }
                          if (dept || prog || batchCode || secName) {
                            return (
                              <span className="font-mono-tabular">
                                {[
                                  dept?.code,
                                  prog?.code,
                                  batchCode ? `Batch ${batchCode}` : null,
                                  secName ? `Sec ${secName}` : null
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            );
                          }
                          return <span>Institution-wide</span>;
                        })()}
                      </td>

                      <td className="py-3.5 px-3">
                        <div className="space-y-1">
                          <Badge tone={u.isActive ? 'success' : 'error'} dot>
                            {u.isActive ? 'Active' : 'Deactivated'}
                          </Badge>
                          {u.mustResetPassword && (
                            <div className="text-[10px] font-medium text-[#92400e]">
                              Password setup pending
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => openEditModal(u)}
                            leftIcon={<Pencil className="w-3 h-3" />}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="secondary"
                            size="xs"
                            disabled={busyUserId === u.id}
                            onClick={() => void handleIssueResetLink(u)}
                            leftIcon={<KeyRound className="w-3 h-3" />}
                          >
                            Reset Link
                          </Button>
                          {!isSelf && u.systemRole !== 'super_admin' && (
                            <Button
                              variant={u.isActive ? 'destructive' : 'secondary'}
                              size="xs"
                              disabled={busyUserId === u.id}
                              onClick={() => void handleToggleActive(u)}
                              leftIcon={
                                u.isActive ? (
                                  <PauseCircle className="w-3 h-3" />
                                ) : (
                                  <PlayCircle className="w-3 h-3" />
                                )
                              }
                            >
                              {u.isActive ? 'Deactivate' : 'Activate'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* CREATE / INVITE USER MODAL */}
      <Modal
        open={showCreateModal}
        onClose={() => {
          if (!creatingUser) setShowCreateModal(false);
        }}
        title="Provision University Account"
        subtitle="Create a new institutional account or generate a single-use password setup link."
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={creatingUser}
              onClick={() => setShowCreateModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-user-form"
              variant="primary"
              fillStyle="filled"
              size="sm"
              loading={creatingUser}
              loadingText="Creating..."
            >
              Create Account
            </Button>
          </>
        }
      >
        <form id="create-user-form" onSubmit={handleCreateUser} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="Dr. Ayesha Khan"
                className="input-field h-10 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1">Institutional Email *</label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={e => setNewEmail(e.target.value)}
                placeholder="ayesha.cs@university.edu"
                className="input-field h-10 text-xs font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#062b42] mb-1">Role *</label>
            <Select value={newRole} onChange={e => setNewRole(e.target.value)}>
              <option value="department_admin">Department Administrator</option>
              <option value="timetable_manager">Timetable Manager</option>
              <option value="university_admin">University Administrator</option>
              <option value="faculty">Faculty / Instructor</option>
              <option value="br">Batch Representative (BR)</option>
              <option value="student">Student</option>
            </Select>
          </div>

          {(newRole === 'department_admin' || newRole === 'faculty') && (
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1">
                Authorized Department {newRole === 'department_admin' ? '*' : '(Optional)'}
              </label>
              <Select
                value={newDeptId}
                onChange={e => setNewDeptId(e.target.value)}
                required={newRole === 'department_admin'}
              >
                <option value="">Select department...</option>
                {store.departments.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {newRole === 'br' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#062b42] mb-1">
                    Target Parent Batch *
                  </label>
                  <Select
                    value={newBatchId}
                    onChange={e => setNewBatchId(e.target.value)}
                    required
                  >
                    <option value="">Select parent batch...</option>
                    {parentBatchOptions.map(pb => (
                      <option key={pb.parentKey} value={pb.primaryBatchId}>
                        {pb.label} (Sections {pb.sectionsLabel})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#062b42] mb-1">
                    Batch Representative Slot *
                  </label>
                  <Select
                    value={newGender}
                    onChange={e => setNewGender(e.target.value as 'male' | 'female')}
                  >
                    <option value="male">Regular BR (Male)</option>
                    <option value="female">Female BR (Female)</option>
                  </Select>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-[#062b42]/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newReplaceExisting}
                  onChange={e => setNewReplaceExisting(e.target.checked)}
                />
                <span>
                  Replace existing active {newGender === 'female' ? 'Female BR' : 'Regular BR'} for this batch if slot is occupied
                </span>
              </label>
            </div>
          )}

          {newRole === 'student' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#062b42] mb-1">
                  Academic Section *
                </label>
                <Select
                  value={newBatchId}
                  onChange={e => {
                    const nextId = e.target.value;
                    setNewBatchId(nextId);
                    const picked = store.studentGroups.find(g => g.id === nextId);
                    if (picked?.section) setNewSection(picked.section);
                  }}
                  required
                >
                  <option value="">Select section...</option>
                  {store.studentGroups.map(g => {
                    const prog = store.programs.find(p => p.id === g.programId);
                    const dept = store.departments.find(
                      d => d.id === (prog?.departmentId || g.departmentId)
                    );
                    const batchLabel = g.batchCode || g.code.split('-')[0] || '';
                    const secLabel = g.section || g.code.split('-')[2] || 'A';
                    const hierarchyLabel = [
                      dept?.code || g.departmentCode,
                      prog?.name || prog?.code,
                      batchLabel ? `Batch ${batchLabel}` : null,
                      `Section ${secLabel}`
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <option key={g.id} value={g.id}>
                        {hierarchyLabel || g.name}
                      </option>
                    );
                  })}
                </Select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#062b42] mb-1">Registration No.</label>
                <input
                  type="text"
                  value={newRegNo}
                  onChange={e => setNewRegNo(e.target.value)}
                  placeholder="2026-CS-001"
                  className="input-field h-10 text-xs font-mono-tabular"
                />
              </div>
            </div>
          )}

          {newRole === 'student' && (
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1">Section</label>
              <input
                type="text"
                value={newSection}
                onChange={e => setNewSection(e.target.value)}
                className="input-field h-10 text-xs"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#062b42] mb-1">
              Initial Password (Leave blank to generate a one-time setup link)
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={e => setNewPassword(e.target.value)}
              placeholder="Optional — min 6 characters"
              className="input-field h-10 text-xs font-mono-tabular"
            />
          </div>
        </form>
      </Modal>

      {/* EDIT USER MODAL */}
      <Modal
        open={Boolean(editingUser)}
        onClose={() => {
          if (!editSaving) setEditingUser(null);
        }}
        title="Edit Account & Scope"
        subtitle={editingUser ? editingUser.email : undefined}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={editSaving}
              onClick={() => setEditingUser(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="edit-user-form"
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
        {editingUser && (
          <form id="edit-user-form" onSubmit={handleSaveEditUser} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#062b42] mb-1">Full Name</label>
              <input
                type="text"
                required
                value={editName}
                onChange={e => setEditName(e.target.value)}
                className="input-field h-10 text-xs"
              />
            </div>

            {editingUser.systemRole !== 'super_admin' && (
              <div>
                <label className="block text-xs font-semibold text-[#062b42] mb-1">Role</label>
                <Select
                  value={editRole}
                  disabled={editingUser.id === currentUser.id}
                  onChange={e => setEditRole(e.target.value)}
                >
                  <option value="university_admin">University Administrator</option>
                  <option value="admin">Registrar / Admin</option>
                  <option value="timetable_manager">Timetable Manager</option>
                  <option value="department_admin">Department Administrator</option>
                  <option value="faculty">Faculty</option>
                  <option value="br">Batch Representative</option>
                  <option value="student">Student</option>
                </Select>
              </div>
            )}

            {(editRole === 'department_admin' || editRole === 'faculty') && (
              <div>
                <label className="block text-xs font-semibold text-[#062b42] mb-1">
                  Authorized Department {editRole === 'department_admin' ? '*' : ''}
                </label>
                <Select
                  value={editDeptId}
                  onChange={e => setEditDeptId(e.target.value)}
                  required={editRole === 'department_admin'}
                >
                  <option value="">Select department...</option>
                  {store.departments.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            {editRole === 'br' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1">
                      Target Parent Batch
                    </label>
                    <Select
                      value={editBatchId}
                      onChange={e => setEditBatchId(e.target.value)}
                    >
                      <option value="">None</option>
                      {parentBatchOptions.map(pb => (
                        <option key={pb.parentKey} value={pb.primaryBatchId}>
                          {pb.label} (Sec {pb.sectionsLabel})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#062b42] mb-1">
                      Representative Slot
                    </label>
                    <Select
                      value={editGender}
                      onChange={e => setEditGender(e.target.value as 'male' | 'female')}
                    >
                      <option value="male">Regular BR (Male)</option>
                      <option value="female">Female BR (Female)</option>
                    </Select>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-[#062b42]/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editReplaceExisting}
                    onChange={e => setEditReplaceExisting(e.target.checked)}
                  />
                  <span>
                    Replace existing active {editGender === 'female' ? 'Female BR' : 'Regular BR'} if occupied
                  </span>
                </label>
              </div>
            )}

            {editRole === 'student' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#062b42] mb-1">
                    Academic Section
                  </label>
                  <Select
                    value={editBatchId}
                    onChange={e => {
                      const nextId = e.target.value;
                      setEditBatchId(nextId);
                      const picked = store.studentGroups.find(g => g.id === nextId);
                      if (picked?.section) setEditSection(picked.section);
                    }}
                  >
                    <option value="">None</option>
                    {store.studentGroups.map(g => {
                      const prog = store.programs.find(p => p.id === g.programId);
                      const dept = store.departments.find(
                        d => d.id === (prog?.departmentId || g.departmentId)
                      );
                      const batchLabel = g.batchCode || g.code.split('-')[0] || '';
                      const secLabel = g.section || g.code.split('-')[2] || 'A';
                      const hierarchyLabel = [
                        dept?.code || g.departmentCode,
                        prog?.code,
                        batchLabel,
                        `Sec ${secLabel}`
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <option key={g.id} value={g.id}>
                          {hierarchyLabel || g.code}
                        </option>
                      );
                    })}
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#062b42] mb-1">Section</label>
                  <input
                    type="text"
                    value={editSection}
                    onChange={e => setEditSection(e.target.value)}
                    className="input-field h-10 text-xs"
                  />
                </div>
              </div>
            )}
          </form>
        )}
      </Modal>
    </div>
  );
};
