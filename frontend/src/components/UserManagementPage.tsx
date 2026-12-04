import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Users,
  UserPlus,
  Search,
  RefreshCw,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Pencil,
  Copy,
  Check,
  X,
  Building2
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
import { InlineButtonLoader, TableSkeleton } from './loading';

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

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<ManagedUserDTO | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editDeptId, setEditDeptId] = useState('');
  const [editBatchId, setEditBatchId] = useState('');
  const [editSection, setEditSection] = useState('');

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
        batchId: newRole === 'br' || newRole === 'student' ? newBatchId || undefined : undefined,
        section: newRole === 'student' ? newSection.trim() || undefined : undefined,
        registrationNumber: newRole === 'student' ? newRegNo.trim() || undefined : undefined,
        gender: newRole === 'br' ? newGender : undefined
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
    setEditBatchId(u.batchId || '');
    setEditSection(u.section || '');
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
      const payload: Parameters<typeof updateInstitutionUserApi>[2] = {
        name: editName.trim(),
        ...(editingUser.systemRole !== 'super_admin' ? { systemRole: editRole } : {}),
        departmentId:
          editRole === 'department_admin' || editRole === 'faculty' ? editDeptId || null : null,
        departmentIds:
          editRole === 'department_admin' && editDeptId ? [editDeptId] : [],
        batchId: editBatchId || null,
        section: editSection.trim() || null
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
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E4E2DA]">
        <div className="space-y-1">
          <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-[#77766F] flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5" />
            <span>{store.institutionProfile?.name || currentUser.institution || 'University'}</span>
          </div>
          <h1 className="font-serif-editorial text-3xl sm:text-4xl text-[#171717] tracking-tight">
            Users, Roles &amp; Department Access
          </h1>
          <p className="text-xs sm:text-sm text-[#57564F]">
            Assign Department Administrators, Timetable Managers, Faculty, Batch Representatives, and manage active credentials securely.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadUsers()}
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
            <UserPlus className="w-3.5 h-3.5" />
            <span>Add / Invite User</span>
          </button>
        </div>
      </header>

      {setupBanner && (
        <div className="bg-[#171717] text-white rounded-2xl p-5 border border-[#383838] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#B7F77C]">
              Single-Use Password Setup Link Ready
            </div>
            <div className="text-sm font-semibold">
              {setupBanner.name} ({setupBanner.email})
            </div>
            <div className="text-[11px] font-mono-tabular text-white/75 break-all">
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
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-[#B7F77C]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLink ? 'Copied Link' : 'Copy Reset Link'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSetupBanner(null)}
              aria-label="Close setup banner"
              className="p-2 rounded-lg text-white/70 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Role Summary Bar */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total Users', value: counts.total },
          { label: 'Active', value: counts.active },
          { label: 'Department Admins', value: counts.deptAdmins },
          { label: 'Faculty', value: counts.faculty },
          { label: 'Batch Reps', value: counts.brs },
          { label: 'Students', value: counts.students }
        ].map(c => (
          <div key={c.label} className="bg-white border border-[#E4E2DA] rounded-2xl p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
              {c.label}
            </div>
            <div className="font-mono-tabular text-2xl font-bold text-[#171717] mt-1">
              {c.value}
            </div>
          </div>
        ))}
      </section>

      {/* Search & Filters */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="input-group-field h-10 px-3 flex-1 max-w-md bg-white">
          <Search className="w-4 h-4 text-[#77766F] shrink-0" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by name, email, department, or batch..."
            className="text-xs w-full"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={roleFilter}
            onChange={e => setRoleFilter(e.target.value)}
            className="input-field h-10 text-xs bg-white w-44"
          >
            <option value="all">All Roles</option>
            <option value="university_admin">University Admin</option>
            <option value="admin">Registrar / Admin</option>
            <option value="timetable_manager">Timetable Manager</option>
            <option value="department_admin">Department Admin</option>
            <option value="faculty">Faculty</option>
            <option value="br">Batch Representative</option>
            <option value="student">Student</option>
          </select>

          <select
            value={deptFilter}
            onChange={e => setDeptFilter(e.target.value)}
            className="input-field h-10 text-xs bg-white w-48"
          >
            <option value="all">All Departments</option>
            {store.departments.map(d => (
              <option key={d.id} value={d.id}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Directory Table */}
      {loading ? (
        <TableSkeleton rows={6} />
      ) : filteredUsers.length === 0 ? (
        <div className="bg-white border border-[#E4E2DA] rounded-2xl p-10 text-center space-y-2">
          <Users className="w-8 h-8 text-[#77766F] mx-auto" />
          <h3 className="font-serif-editorial text-xl text-[#171717]">No users matched</h3>
          <p className="text-xs text-[#57564F]">
            Adjust your filters or add an administrator, department admin, or faculty account.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E4E2DA] rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                  <th className="py-3 px-4">Account</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Department / Cohort Scope</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E2DA] text-xs">
                {filteredUsers.map(u => {
                  const isSelf = u.id === currentUser.id;
                  return (
                    <tr key={u.id} className="hover:bg-[#F7F6EF]/50 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#171717] flex items-center gap-2">
                          <span>{u.name}</span>
                          {isSelf && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#B8F2E6] text-[#171717] font-semibold">
                              You
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-[#57564F] mt-0.5">
                          {u.email}
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <span className="px-2.5 py-1 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-[11px] font-semibold text-[#171717]">
                          {ROLE_LABELS[u.systemRole] || u.role}
                        </span>
                      </td>

                      <td className="py-3.5 px-3 text-[11px] text-[#57564F]">
                        {u.departmentName ? (
                          <span className="font-semibold text-[#171717]">{u.departmentName}</span>
                        ) : u.batchCode ? (
                          <span className="font-mono-tabular">
                            Batch {u.batchCode}
                            {u.section ? ` · Sec ${u.section}` : ''}
                          </span>
                        ) : (
                          <span>Institution-wide</span>
                        )}
                      </td>

                      <td className="py-3.5 px-3">
                        <div className="space-y-0.5">
                          <span
                            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                              u.isActive ? 'text-[#1B5E20]' : 'text-[#8B1E1E]'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                u.isActive ? 'bg-[#1B5E20]' : 'bg-[#8B1E1E]'
                              }`}
                            />
                            {u.isActive ? 'Active' : 'Deactivated'}
                          </span>
                          {u.mustResetPassword && (
                            <div className="text-[10px] text-[#8B5E00]">Password setup pending</div>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            className="px-2.5 py-1 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-[11px] font-semibold text-[#171717] hover:bg-[#EDEAE0] cursor-pointer inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyUserId === u.id}
                            onClick={() => void handleIssueResetLink(u)}
                            className="px-2.5 py-1 rounded-lg bg-[#F7F6EF] border border-[#E4E2DA] text-[11px] font-semibold text-[#171717] hover:bg-[#EDEAE0] cursor-pointer inline-flex items-center gap-1"
                          >
                            <KeyRound className="w-3 h-3" />
                            <span>Reset Link</span>
                          </button>
                          {!isSelf && u.systemRole !== 'super_admin' && (
                            <button
                              type="button"
                              disabled={busyUserId === u.id}
                              onClick={() => void handleToggleActive(u)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1 ${
                                u.isActive
                                  ? 'bg-[#FDE8E8] text-[#8B1E1E]'
                                  : 'bg-[#E8F8E0] text-[#1B5E20]'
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
                                  <span>Activate</span>
                                </>
                              )}
                            </button>
                          )}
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

      {/* CREATE / INVITE USER MODAL */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowCreateModal(false)}
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleCreateUser}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E4E2DA] pb-3">
              <h3 className="font-serif-editorial text-2xl text-[#171717]">
                Provision University Account
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-[#77766F] hover:text-[#171717] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Full Name *</label>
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
                <label className="block text-xs font-semibold text-[#171717] mb-1">Institutional Email *</label>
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
              <label className="block text-xs font-semibold text-[#171717] mb-1">Role *</label>
              <select
                value={newRole}
                onChange={e => setNewRole(e.target.value)}
                className="input-field h-10 text-xs bg-white"
              >
                <option value="department_admin">Department Administrator</option>
                <option value="timetable_manager">Timetable Manager</option>
                <option value="university_admin">University Administrator</option>
                <option value="faculty">Faculty / Instructor</option>
                <option value="br">Batch Representative (BR)</option>
                <option value="student">Student</option>
              </select>
            </div>

            {(newRole === 'department_admin' || newRole === 'faculty') && (
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Authorized Department {newRole === 'department_admin' ? '*' : '(Optional)'}
                </label>
                <select
                  value={newDeptId}
                  onChange={e => setNewDeptId(e.target.value)}
                  required={newRole === 'department_admin'}
                  className="input-field h-10 text-xs bg-white"
                >
                  <option value="">Select department...</option>
                  {store.departments.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(newRole === 'br' || newRole === 'student') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Batch *</label>
                  <select
                    value={newBatchId}
                    onChange={e => setNewBatchId(e.target.value)}
                    required
                    className="input-field h-10 text-xs bg-white"
                  >
                    <option value="">Select batch...</option>
                    {store.studentGroups.map(g => (
                      <option key={g.id} value={g.id}>
                        {g.code} — {g.name}
                      </option>
                    ))}
                  </select>
                </div>
                {newRole === 'br' ? (
                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">Representative Role *</label>
                    <select
                      value={newGender}
                      onChange={e => setNewGender(e.target.value as 'male' | 'female')}
                      className="input-field h-10 text-xs bg-white"
                    >
                      <option value="male">Male Representative</option>
                      <option value="female">Female Representative</option>
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">Registration No.</label>
                    <input
                      type="text"
                      value={newRegNo}
                      onChange={e => setNewRegNo(e.target.value)}
                      placeholder="2026-CS-001"
                      className="input-field h-10 text-xs font-mono-tabular"
                    />
                  </div>
                )}
              </div>
            )}

            {newRole === 'student' && (
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Section</label>
                <input
                  type="text"
                  value={newSection}
                  onChange={e => setNewSection(e.target.value)}
                  className="input-field h-10 text-xs"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">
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

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E4E2DA]">
              <button type="button" onClick={() => setShowCreateModal(false)} className="btn-secondary py-2 px-4 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={creatingUser} className="btn-primary py-2 px-5 text-xs font-semibold">
                <InlineButtonLoader loading={creatingUser} loadingText="Creating...">
                  <span>Create Account</span>
                </InlineButtonLoader>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT USER MODAL */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setEditingUser(null)}
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleSaveEditUser}
            className="bg-white border border-[#E4E2DA] rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <h3 className="font-serif-editorial text-2xl text-[#171717]">
              Edit Account &amp; Scope
            </h3>
            <div className="text-xs font-mono-tabular text-[#57564F]">{editingUser.email}</div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Full Name</label>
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
                <label className="block text-xs font-semibold text-[#171717] mb-1">Role</label>
                <select
                  value={editRole}
                  disabled={editingUser.id === currentUser.id}
                  onChange={e => setEditRole(e.target.value)}
                  className="input-field h-10 text-xs bg-white disabled:opacity-60"
                >
                  <option value="university_admin">University Administrator</option>
                  <option value="admin">Registrar / Admin</option>
                  <option value="timetable_manager">Timetable Manager</option>
                  <option value="department_admin">Department Administrator</option>
                  <option value="faculty">Faculty</option>
                  <option value="br">Batch Representative</option>
                  <option value="student">Student</option>
                </select>
              </div>
            )}

            {(editRole === 'department_admin' || editRole === 'faculty') && (
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">
                  Authorized Department {editRole === 'department_admin' ? '*' : ''}
                </label>
                <select
                  value={editDeptId}
                  onChange={e => setEditDeptId(e.target.value)}
                  required={editRole === 'department_admin'}
                  className="input-field h-10 text-xs bg-white"
                >
                  <option value="">Select department...</option>
                  {store.departments.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(editRole === 'br' || editRole === 'student') && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Batch</label>
                  <select
                    value={editBatchId}
                    onChange={e => setEditBatchId(e.target.value)}
                    className="input-field h-10 text-xs bg-white"
                  >
                    <option value="">None</option>
                    {store.studentGroups.map(g => (
                      <option key={g.id} value={g.id}>
                        {g.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Section</label>
                  <input
                    type="text"
                    value={editSection}
                    onChange={e => setEditSection(e.target.value)}
                    className="input-field h-10 text-xs"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E4E2DA]">
              <button type="button" onClick={() => setEditingUser(null)} className="btn-secondary py-2 px-4 text-xs">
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
    </div>
  );
};
