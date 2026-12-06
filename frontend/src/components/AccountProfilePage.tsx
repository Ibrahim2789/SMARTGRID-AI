import React, { useState } from 'react';
import { User, Mail, ShieldCheck, Lock, LogOut, Hash, Users } from 'lucide-react';
import { AuthenticatedVotingUser, updateOwnProfile } from '../services/votingApi';
import { showAppPopup } from './ToastPopupHost';
import { Alert, Badge, Button, Card, FormField, Input, PageHeader, Select } from './ui';

interface AccountProfilePageProps {
  currentUser: AuthenticatedVotingUser;
  onUserUpdated: (user: AuthenticatedVotingUser) => void;
  onSignOut: () => void;
}

export const AccountProfilePage: React.FC<AccountProfilePageProps> = ({
  currentUser,
  onUserUpdated,
  onSignOut
}) => {
  const [name, setName] = useState(currentUser.name);
  const [section, setSection] = useState(currentUser.section || 'Section A');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const roleLower = (currentUser.systemRole || currentUser.role || '').toLowerCase();
  const isStudent = roleLower === 'student';
  const isBr = roleLower === 'br';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFeedback(null);

    if (newPassword && newPassword !== confirmPassword) {
      const msg = 'New password and confirmation password do not match.';
      setFeedback({ type: 'error', text: msg });
      showAppPopup({ title: 'Password Mismatch', message: msg, variant: 'error' });
      return;
    }

    setSaving(true);
    try {
      const res = await updateOwnProfile(currentUser, {
        name: name.trim(),
        section: isStudent ? section : undefined,
        newPassword: newPassword.trim() || undefined
      });
      onUserUpdated(res.user);
      setNewPassword('');
      setConfirmPassword('');
      setFeedback(null);
      showAppPopup({
        title: 'Profile Updated',
        message: res.message,
        variant: 'success'
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not update profile.';
      setFeedback({ type: 'error', text: msg });
      showAppPopup({ title: 'Update Failed', message: msg, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 pb-12 max-w-3xl">
      <PageHeader
        kicker={currentUser.institution || 'University Workspace'}
        title="Account & Profile Settings"
        subtitle="Manage your institutional identity, section metadata, and account security credentials."
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onSignOut}
            leftIcon={<LogOut className="w-3.5 h-3.5" />}
          >
            Sign Out
          </Button>
        }
      />

      {feedback && (
        <Alert
          variant={feedback.type === 'success' ? 'success' : 'error'}
          onDismiss={() => setFeedback(null)}
        >
          {feedback.text}
        </Alert>
      )}

      {/* Read-Only Verified Role & Cohort Credentials */}
      <Card
        title="Verified Institutional Assignment"
        subtitle="Role permissions and institutional email bound to your verified workspace record"
        padding="none"
        action={
          <Badge tone="navy" dot>
            Verified
          </Badge>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10 text-xs">
          <div className="px-6 py-4 space-y-1.5">
            <div className="text-[#062b42]/60 font-medium flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#ff4a22]" />
              <span>Role</span>
            </div>
            <div className="text-sm font-semibold text-[#062b42]">
              {isBr
                ? `Batch Representative (${
                    currentUser.brGenderRole === 'female' ? 'Female BR' : 'Male BR'
                  })`
                : currentUser.role}
            </div>
          </div>

          <div className="px-6 py-4 space-y-1.5">
            <div className="text-[#062b42]/60 font-medium flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-[#5300ff]" />
              <span>Institutional Email</span>
            </div>
            <div className="text-sm font-semibold text-[#062b42] font-mono-tabular break-all">
              {currentUser.email}
            </div>
          </div>
        </div>

        {(isStudent || isBr) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 border-t border-[#062b42]/10 divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10 text-xs">
            <div className="px-6 py-4 space-y-1.5">
              <div className="text-[#062b42]/60 font-medium flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#22595c]" />
                <span>Assigned Batch Cohort</span>
              </div>
              <div className="text-sm font-semibold text-[#062b42]">
                {currentUser.batchCode
                  ? `${currentUser.batchCode} — ${currentUser.batchName}`
                  : 'Assigned Cohort'}
              </div>
            </div>

            <div className="px-6 py-4 space-y-1.5">
              <div className="text-[#062b42]/60 font-medium flex items-center gap-1.5">
                <Hash className="w-3.5 h-3.5 text-[#062b42]/70" />
                <span>Registration / Roll Number</span>
              </div>
              <div className="text-sm font-semibold text-[#062b42] font-mono-tabular">
                {currentUser.registrationNumber || 'Verified Record'}
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Editable Profile & Password Form */}
      <form onSubmit={handleSave}>
        <Card
          title="Update Profile & Password"
          subtitle="Changes are persisted directly to your institution account"
          padding="md"
          footer={
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                fillStyle="filled"
                size="sm"
                loading={saving}
                loadingText="Saving..."
              >
                Save Changes
              </Button>
            </div>
          }
        >
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Full Name" required>
                <Input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  leftIcon={<User className="w-4 h-4" />}
                />
              </FormField>

              {isStudent && (
                <FormField label="Class Section">
                  <Select value={section} onChange={e => setSection(e.target.value)}>
                    <option value="Section A">Section A</option>
                    <option value="Section B">Section B</option>
                    <option value="Section C">Section C</option>
                    <option value="Section D">Section D</option>
                  </Select>
                </FormField>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <FormField label="New Password (Optional)">
                <Input
                  type="password"
                  allowPasswordToggle
                  placeholder="Leave blank to keep current"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  leftIcon={<Lock className="w-4 h-4" />}
                  className="font-mono-tabular"
                />
              </FormField>

              <FormField label="Confirm New Password">
                <Input
                  type="password"
                  allowPasswordToggle
                  placeholder="Confirm new password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  leftIcon={<Lock className="w-4 h-4" />}
                  className="font-mono-tabular"
                />
              </FormField>
            </div>
          </div>
        </Card>
      </form>
    </div>
  );
};
