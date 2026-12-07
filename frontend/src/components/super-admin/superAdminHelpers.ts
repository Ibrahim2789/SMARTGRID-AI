import { SuperAdminUniversitySummaryDTO } from '../../services/votingApi';

export function buildPasswordSetupUrl(token: string): string {
  if (typeof window === 'undefined') return `#reset-token=${token}`;
  return `${window.location.origin}/#reset-token=${encodeURIComponent(token)}`;
}

export function formatRoleLabel(role: string): string {
  switch (role) {
    case 'super_admin':
      return 'Super Admin';
    case 'university_admin':
      return 'University Admin';
    case 'department_admin':
      return 'Department Admin';
    case 'timetable_manager':
      return 'Timetable Manager';
    case 'admin':
      return 'Registrar / Admin';
    case 'faculty':
      return 'Faculty';
    case 'br':
      return 'Batch Representative';
    case 'student':
      return 'Student';
    default:
      return role.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }
}

export function getOnboardingPct(u: SuperAdminUniversitySummaryDTO): number {
  const total = Math.max(1, u.onboardingProgress?.totalSteps || 10);
  const done = Math.min(total, Math.max(0, u.onboardingProgress?.completedStepsCount || 0));
  return Math.round((done / total) * 100);
}

export function formatTimestampCompact(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 0) return formatTimestampCompact(iso);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
