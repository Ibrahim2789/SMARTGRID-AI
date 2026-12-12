import { ElectiveGroupDTO, Instructor, StudentGroup } from '../types/institutional';
import { AuthenticatedVotingUser } from '../services/votingApi';

export function extractElectiveGroupId(
  sec?: { electiveGroupId?: string; studentGroupId?: string } | null
): string {
  if (!sec) return '';
  if (sec.electiveGroupId && String(sec.electiveGroupId).trim()) {
    return String(sec.electiveGroupId).trim();
  }
  const sg = String(sec.studentGroupId || '').trim();
  if (sg.startsWith('eg::')) {
    return sg.slice(4).trim();
  }
  return '';
}

export function isElectiveSection(
  sec?: { isElectiveGroup?: boolean; electiveGroupId?: string; studentGroupId?: string } | null
): boolean {
  return Boolean(sec?.isElectiveGroup || extractElectiveGroupId(sec));
}

export function isElectiveSectionEnrolledForUser(
  sec:
    | {
        isElectiveGroup?: boolean;
        electiveGroupId?: string;
        studentGroupId?: string;
        enrolledStudentIds?: string[];
      }
    | null
    | undefined,
  userId?: string | null,
  electiveGroups?: ElectiveGroupDTO[]
): boolean {
  const egId = extractElectiveGroupId(sec);
  if (!egId || !userId) return false;
  if (Array.isArray(sec?.enrolledStudentIds) && sec.enrolledStudentIds.includes(userId)) {
    return true;
  }
  if (Array.isArray(electiveGroups)) {
    const matched = electiveGroups.find(g => g.id === egId);
    if (
      matched &&
      Array.isArray(matched.enrolledStudentIds) &&
      matched.enrolledStudentIds.includes(userId)
    ) {
      return true;
    }
  }
  return false;
}

export type NormalizedUserRole = 'admin' | 'br' | 'faculty' | 'student';
export type DetailedSystemRole =
  | 'super_admin'
  | 'university_admin'
  | 'department_admin'
  | 'timetable_manager'
  | 'admin'
  | 'faculty'
  | 'br'
  | 'student';

export function getDetailedSystemRole(
  user?: { role?: string; systemRole?: string } | null
): DetailedSystemRole {
  if (!user) return 'student';
  const r = String(user.systemRole || user.role || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (r === 'super_admin' || r === 'superadmin') return 'super_admin';
  if (r === 'university_admin' || r === 'uni_admin') return 'university_admin';
  if (r === 'department_admin' || r === 'dept_admin' || r === 'hod' || r === 'chair') {
    return 'department_admin';
  }
  if (r === 'timetable_manager' || r === 'scheduler') return 'timetable_manager';
  if (r === 'admin' || r === 'registrar' || r === 'coordinator') return 'admin';
  if (r === 'br' || r === 'batch_representative') return 'br';
  if (r === 'faculty' || r === 'instructor' || r === 'teacher') return 'faculty';
  return 'student';
}

export function isSuperAdminRole(user?: { role?: string; systemRole?: string } | null): boolean {
  return getDetailedSystemRole(user) === 'super_admin';
}

export function isUniversityAdminRole(
  user?: { role?: string; systemRole?: string } | null
): boolean {
  const r = getDetailedSystemRole(user);
  return r === 'super_admin' || r === 'university_admin' || r === 'admin';
}

export function isCatalogManagerRole(
  user?: { role?: string; systemRole?: string } | null
): boolean {
  const r = getDetailedSystemRole(user);
  return (
    r === 'super_admin' ||
    r === 'university_admin' ||
    r === 'admin' ||
    r === 'timetable_manager'
  );
}

export function isDepartmentAdminRole(
  user?: { role?: string; systemRole?: string } | null
): boolean {
  return getDetailedSystemRole(user) === 'department_admin';
}

export function isManagerRole(user?: { role?: string; systemRole?: string } | null): boolean {
  const r = getDetailedSystemRole(user);
  return (
    r === 'super_admin' ||
    r === 'university_admin' ||
    r === 'admin' ||
    r === 'timetable_manager' ||
    r === 'department_admin'
  );
}

export function getAuthorizedDepartmentId(
  user?: { departmentId?: string | null; departmentIds?: string[] } | null
): string {
  if (!user) return '';
  if (user.departmentId && String(user.departmentId).trim()) {
    return String(user.departmentId).trim();
  }
  if (Array.isArray(user.departmentIds) && user.departmentIds.length > 0) {
    return String(user.departmentIds[0] || '').trim();
  }
  return '';
}

export function getNormalizedUserRole(
  user?: { role?: string; systemRole?: string } | null
): NormalizedUserRole {
  if (!user) return 'admin';
  const r = getDetailedSystemRole(user);
  if (
    r === 'admin' ||
    r === 'university_admin' ||
    r === 'super_admin' ||
    r === 'timetable_manager' ||
    r === 'department_admin'
  ) {
    return 'admin';
  }
  if (r === 'br') return 'br';
  if (r === 'faculty') return 'faculty';
  if (r === 'student') return 'student';
  return 'admin';
}

export function normalizePersonName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(dr|prof|engr|mr|ms|mrs)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractSectionCode(section?: string | null): string {
  if (!section) return '';
  return section.replace(/section\s*/i, '').trim().toUpperCase();
}

/**
 * Resolves the exact StudentGroup (class/section) belonging to a Student or BR.
 * Returns null if no matching group exists (never falls back to an unrelated cohort).
 */
export function resolveUserCohort(
  user: Partial<AuthenticatedVotingUser> | null | undefined,
  studentGroups: StudentGroup[]
): StudentGroup | null {
  if (!user || studentGroups.length === 0) return null;

  const batchCode = (user.batchCode || '').trim().toUpperCase();
  const sec = extractSectionCode(user.section);

  if (batchCode) {
    if (sec) {
      const exactSectionCode = `${batchCode}-${sec}`;
      const byExactCode = studentGroups.find(
        g => g.code.toUpperCase() === exactSectionCode
      );
      if (byExactCode) return byExactCode;
    }

    const byBatchExact = studentGroups.find(g => g.code.toUpperCase() === batchCode);
    if (byBatchExact) return byBatchExact;

    if (sec) {
      const byPrefixAndSec = studentGroups.find(
        g =>
          g.code.toUpperCase().startsWith(batchCode) &&
          (g.section || '').trim().toUpperCase() === sec
      );
      if (byPrefixAndSec) return byPrefixAndSec;
    }

    const byPrefix = studentGroups.find(g =>
      g.code.toUpperCase().startsWith(batchCode)
    );
    if (byPrefix) return byPrefix;

    const byName = studentGroups.find(
      g =>
        g.name.toUpperCase().includes(batchCode) &&
        (!sec || (g.section || '').trim().toUpperCase() === sec)
    );
    if (byName) return byName;
  }

  if (user.batchId) {
    const byId = studentGroups.find(g => g.id === user.batchId);
    if (byId) return byId;
  }

  return null;
}

/**
 * Resolves all sections belonging strictly to a Batch Representative's assigned parent batch.
 * Matches via academicBatchId first, then parent batch code prefix, never leaking sibling batches.
 */
export function resolveBrBatchCohorts(
  user: Partial<AuthenticatedVotingUser> | null | undefined,
  studentGroups: StudentGroup[]
): StudentGroup[] {
  if (!user || studentGroups.length === 0) return [];

  const abId = String(user.academicBatchId || '').trim();
  if (abId) {
    const byParent = studentGroups.filter(
      g => String(g.academicBatchId || '').trim() === abId || g.id === abId
    );
    if (byParent.length > 0) return byParent;
  }

  const batchCode = (user.batchCode || '').trim().toUpperCase();
  if (batchCode) {
    const matching = studentGroups.filter(
      g =>
        String(g.batchCode || '').trim().toUpperCase() === batchCode ||
        g.code.toUpperCase() === batchCode ||
        g.code.toUpperCase().startsWith(`${batchCode}-`) ||
        g.name.toUpperCase().includes(batchCode)
    );
    if (matching.length > 0) return matching;
  }

  const fallbackSingle = resolveUserCohort(user, studentGroups);
  if (fallbackSingle?.academicBatchId) {
    const siblings = studentGroups.filter(
      g => g.academicBatchId === fallbackSingle.academicBatchId
    );
    if (siblings.length > 0) return siblings;
  }
  return fallbackSingle ? [fallbackSingle] : [];
}

/**
 * Resolves the exact Instructor record matching a Faculty account.
 * Returns null if no matching instructor exists (never leaks another instructor's timetable).
 */
export function resolveFacultyInstructor(
  user: Partial<AuthenticatedVotingUser> | null | undefined,
  instructors: Instructor[]
): Instructor | null {
  if (!user || instructors.length === 0) return null;

  const userEmail = (user.email || '').trim().toLowerCase();
  if (userEmail) {
    const byEmail = instructors.find(
      i => (i.email || '').trim().toLowerCase() === userEmail
    );
    if (byEmail) return byEmail;
  }

  const rawName = (user.name || '').trim().toLowerCase();
  const normUser = normalizePersonName(user.name || '');

  if (rawName || normUser) {
    const byNormalizedExact = instructors.find(i => {
      const instNorm = normalizePersonName(i.name);
      return (
        i.name.trim().toLowerCase() === rawName ||
        (normUser && instNorm === normUser)
      );
    });
    if (byNormalizedExact) return byNormalizedExact;

    const byTokenInclusion = instructors.find(i => {
      const instNorm = normalizePersonName(i.name);
      if (!instNorm || !normUser) return false;
      return instNorm.includes(normUser) || normUser.includes(instNorm);
    });
    if (byTokenInclusion) return byTokenInclusion;
  }

  return null;
}
