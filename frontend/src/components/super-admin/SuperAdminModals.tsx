import React from 'react';
import { ShieldCheck, UserPlus, Users } from 'lucide-react';
import { SuperAdminUniversitySummaryDTO } from '../../services/votingApi';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  FormField,
  Input,
  Modal,
  Select
} from '../ui';
import { formatRoleLabel } from './superAdminHelpers';

export interface UniAdminAccount {
  id: string;
  name: string;
  email: string;
  systemRole: string;
  isActive: boolean;
  mustResetPassword?: boolean;
  createdAt?: string | null;
}

interface CreateUniversityModalProps {
  open: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  name: string;
  setName: (v: string) => void;
  code: string;
  setCode: (v: string) => void;
  campus: string;
  setCampus: (v: string) => void;
  accreditation: string;
  setAccreditation: (v: string) => void;
  academicYear: string;
  setAcademicYear: (v: string) => void;
  adminName: string;
  setAdminName: (v: string) => void;
  adminEmail: string;
  setAdminEmail: (v: string) => void;
  adminPassword: string;
  setAdminPassword: (v: string) => void;
}

export const CreateUniversityModal: React.FC<CreateUniversityModalProps> = ({
  open,
  submitting,
  onClose,
  onSubmit,
  name,
  setName,
  code,
  setCode,
  campus,
  setCampus,
  accreditation,
  setAccreditation,
  academicYear,
  setAcademicYear,
  adminName,
  setAdminName,
  adminEmail,
  setAdminEmail,
  adminPassword,
  setAdminPassword
}) => (
  <Modal
    open={open}
    onClose={() => !submitting && onClose()}
    size="lg"
    title="Onboard New University"
    subtitle="Provision an isolated multi-tenant university workspace and optionally invite its initial administrator"
    footer={
      <>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={submitting}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          form="create-university-form"
          variant="primary"
          fillStyle="filled"
          size="sm"
          loading={submitting}
          loadingText="Provisioning..."
        >
          Create University
        </Button>
      </>
    }
  >
    <form id="create-university-form" onSubmit={onSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <FormField label="University Name" required className="sm:col-span-2">
          <Input
            type="text"
            required
            placeholder="e.g., National Institute of Technology"
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </FormField>
        <FormField label="Short Code" required>
          <Input
            type="text"
            required
            placeholder="NIT"
            value={code}
            onChange={e => setCode(e.target.value.toUpperCase())}
            className="font-mono-tabular uppercase"
          />
        </FormField>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <FormField label="Primary Campus">
          <Input type="text" value={campus} onChange={e => setCampus(e.target.value)} />
        </FormField>
        <FormField label="Accreditation">
          <Input
            type="text"
            value={accreditation}
            onChange={e => setAccreditation(e.target.value)}
          />
        </FormField>
        <FormField label="Academic Year">
          <Input
            type="text"
            value={academicYear}
            onChange={e => setAcademicYear(e.target.value)}
            className="font-mono-tabular"
          />
        </FormField>
      </div>

      <div className="pt-4 border-t border-[#062b42]/12 space-y-3.5">
        <div className="text-xs font-semibold text-[#062b42] flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-[#ff4a22]" />
          <span>Initial University Administrator (Optional)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <FormField label="Administrator Name">
            <Input
              type="text"
              placeholder="e.g., Dr. Tariq Mahmood"
              value={adminName}
              onChange={e => setAdminName(e.target.value)}
            />
          </FormField>
          <FormField label="Administrator Email">
            <Input
              type="email"
              placeholder="admin@university.edu"
              value={adminEmail}
              onChange={e => setAdminEmail(e.target.value)}
              className="font-mono-tabular"
            />
          </FormField>
        </div>
        <FormField
          label="Initial Password"
          hint="Leave blank to issue a secure single-use setup link valid for 72 hours."
        >
          <Input
            type="password"
            allowPasswordToggle
            placeholder="Optional — minimum 6 characters if provided"
            value={adminPassword}
            onChange={e => setAdminPassword(e.target.value)}
            className="font-mono-tabular"
          />
        </FormField>
      </div>
    </form>
  </Modal>
);

interface EditUniversityModalProps {
  university: SuperAdminUniversitySummaryDTO | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  name: string;
  setName: (v: string) => void;
  code: string;
  setCode: (v: string) => void;
  campus: string;
  setCampus: (v: string) => void;
  accreditation: string;
  setAccreditation: (v: string) => void;
  academicYear: string;
  setAcademicYear: (v: string) => void;
  registrarName: string;
  setRegistrarName: (v: string) => void;
  registrarEmail: string;
  setRegistrarEmail: (v: string) => void;
}

export const EditUniversityModal: React.FC<EditUniversityModalProps> = ({
  university,
  saving,
  onClose,
  onSubmit,
  name,
  setName,
  code,
  setCode,
  campus,
  setCampus,
  accreditation,
  setAccreditation,
  academicYear,
  setAcademicYear,
  registrarName,
  setRegistrarName,
  registrarEmail,
  setRegistrarEmail
}) => (
  <Modal
    open={Boolean(university)}
    onClose={() => !saving && onClose()}
    size="md"
    title="Edit Institutional Details"
    subtitle={university ? `${university.code} · ${university.name}` : undefined}
    footer={
      <>
        <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="edit-university-form"
          variant="primary"
          fillStyle="filled"
          size="sm"
          loading={saving}
          loadingText="Saving..."
        >
          Save Changes
        </Button>
      </>
    }
  >
    <form id="edit-university-form" onSubmit={onSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <FormField label="University Name" required className="sm:col-span-2">
          <Input type="text" required value={name} onChange={e => setName(e.target.value)} />
        </FormField>
        <FormField label="Code" required>
          <Input
            type="text"
            required
            value={code}
            onChange={e => setCode(e.target.value.toUpperCase())}
            className="font-mono-tabular uppercase"
          />
        </FormField>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <FormField label="Campus Name">
          <Input type="text" value={campus} onChange={e => setCampus(e.target.value)} />
        </FormField>
        <FormField label="Academic Year">
          <Input
            type="text"
            value={academicYear}
            onChange={e => setAcademicYear(e.target.value)}
            className="font-mono-tabular"
          />
        </FormField>
      </div>
      <FormField label="Accreditation">
        <Input
          type="text"
          value={accreditation}
          onChange={e => setAccreditation(e.target.value)}
        />
      </FormField>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <FormField label="Registrar Name">
          <Input
            type="text"
            value={registrarName}
            onChange={e => setRegistrarName(e.target.value)}
          />
        </FormField>
        <FormField label="Registrar Email">
          <Input
            type="email"
            value={registrarEmail}
            onChange={e => setRegistrarEmail(e.target.value)}
            className="font-mono-tabular"
          />
        </FormField>
      </div>
    </form>
  </Modal>
);

interface ToggleUniversityStatusModalProps {
  target: SuperAdminUniversitySummaryDTO | null;
  reason: string;
  setReason: (v: string) => void;
  saving: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export const ToggleUniversityStatusModal: React.FC<ToggleUniversityStatusModalProps> = ({
  target,
  reason,
  setReason,
  saving,
  onClose,
  onConfirm
}) => (
  <Modal
    open={Boolean(target)}
    onClose={() => !saving && onClose()}
    size="sm"
    title={target ? `${target.isActive ? 'Deactivate' : 'Reactivate'} ${target.name}?` : undefined}
    footer={
      target && (
        <>
          <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={target.isActive ? 'destructive' : 'primary'}
            fillStyle="filled"
            size="sm"
            loading={saving}
            loadingText="Updating..."
            onClick={onConfirm}
          >
            {target.isActive ? 'Confirm Deactivation' : 'Confirm Reactivation'}
          </Button>
        </>
      )
    }
  >
    {target && (
      <div className="space-y-4">
        <Alert
          variant={target.isActive ? 'warning' : 'info'}
          title={
            target.isActive ? 'Non-destructive tenant suspension' : 'Restore full workspace access'
          }
        >
          {target.isActive
            ? 'Suspending an institution blocks university users from signing in or running schedules while preserving 100% of timetables, users, courses, and audit history.'
            : 'Reactivating immediately restores full access for all university administrators, faculty, BRs, and students with all prior data intact.'}
        </Alert>

        <FormField label="Governance Note (Optional)">
          <Input
            type="text"
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="Reason recorded in platform audit log..."
          />
        </FormField>
      </div>
    )}
  </Modal>
);

interface ManageAdminsModalProps {
  university: SuperAdminUniversitySummaryDTO | null;
  admins: UniAdminAccount[];
  loading: boolean;
  assigning: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  assignName: string;
  setAssignName: (v: string) => void;
  assignEmail: string;
  setAssignEmail: (v: string) => void;
  assignRole: 'university_admin' | 'admin' | 'timetable_manager';
  setAssignRole: (v: 'university_admin' | 'admin' | 'timetable_manager') => void;
  assignPassword: string;
  setAssignPassword: (v: string) => void;
}

export const ManageAdminsModal: React.FC<ManageAdminsModalProps> = ({
  university,
  admins,
  loading,
  assigning,
  onClose,
  onSubmit,
  assignName,
  setAssignName,
  assignEmail,
  setAssignEmail,
  assignRole,
  setAssignRole,
  assignPassword,
  setAssignPassword
}) => (
  <Modal
    open={Boolean(university)}
    onClose={() => !assigning && onClose()}
    size="lg"
    title={university ? `University Administrators — ${university.code}` : undefined}
    subtitle={university?.name}
    footer={
      <Button type="button" variant="secondary" size="sm" disabled={assigning} onClick={onClose}>
        Close
      </Button>
    }
  >
    {university && (
      <div className="space-y-5">
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-[#062b42] flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[#ff4a22]" />
            <span>Assigned Administrative Accounts ({admins.length})</span>
          </div>
          {loading ? (
            <p className="text-xs text-[#062b42]/62 py-2">Loading administrator roster...</p>
          ) : admins.length === 0 ? (
            <EmptyState
              icon={<Users className="w-5 h-5" />}
              title="No administrators assigned yet"
              description="Assign an administrator below to govern this university workspace."
            />
          ) : (
            <div className="divide-y divide-[#062b42]/10 border border-[#062b42]/12 rounded-2xl bg-white overflow-hidden">
              {admins.map(adm => (
                <div
                  key={adm.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-[#fcf7f1]/70 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#062b42] truncate">{adm.name}</div>
                    <div className="font-mono-tabular text-[11px] text-[#062b42]/62 truncate">
                      {adm.email} · {formatRoleLabel(adm.systemRole)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {adm.mustResetPassword && (
                      <span className="text-[11px] font-medium text-[#92400e]">
                        Pending password setup
                      </span>
                    )}
                    <Badge tone={adm.isActive ? 'success' : 'error'} dot>
                      {adm.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={onSubmit} className="pt-4 border-t border-[#062b42]/12 space-y-3.5">
          <div className="text-xs font-semibold text-[#062b42]">
            Assign New University Administrator
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Full Name" required>
              <Input
                type="text"
                required
                placeholder="Dr. Ayesha Khan"
                value={assignName}
                onChange={e => setAssignName(e.target.value)}
              />
            </FormField>
            <FormField label="Email Address" required>
              <Input
                type="email"
                required
                placeholder="admin@university.edu"
                value={assignEmail}
                onChange={e => setAssignEmail(e.target.value)}
                className="font-mono-tabular"
              />
            </FormField>
            <FormField label="Administrative Role">
              <Select
                value={assignRole}
                onChange={e =>
                  setAssignRole(
                    e.target.value as 'university_admin' | 'admin' | 'timetable_manager'
                  )
                }
              >
                <option value="university_admin">University Admin</option>
                <option value="admin">Registrar / Admin</option>
                <option value="timetable_manager">Timetable Manager</option>
              </Select>
            </FormField>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
            <FormField
              label="Initial Password (Optional)"
              hint="Leave blank to generate a one-time account activation link."
              className="flex-1"
            >
              <Input
                type="password"
                allowPasswordToggle
                placeholder="Minimum 6 characters if provided"
                value={assignPassword}
                onChange={e => setAssignPassword(e.target.value)}
                className="font-mono-tabular"
              />
            </FormField>
            <Button
              type="submit"
              variant="primary"
              fillStyle="filled"
              size="sm"
              loading={assigning}
              loadingText="Assigning..."
              leftIcon={<UserPlus className="w-3.5 h-3.5" />}
              className="shrink-0 sm:mb-5"
            >
              Assign Admin
            </Button>
          </div>
        </form>
      </div>
    )}
  </Modal>
);
