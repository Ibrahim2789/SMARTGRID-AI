import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  FlowerMark,
  FlowerClipPhoto,
  JeminiFilledButton,
  RollingNavText
} from './landing/JeminiPrimitives';
import studentsCollabImg from '../../../src/assets/images/university_students_collab_1796491865644.jpg';
import labStudentsImg from '../../../src/assets/images/engineering_lab_students_1796491867438.jpg';
import facultyPortraitImg from '../../../src/assets/images/university_faculty_portrait_1796491866240.jpg';
import campusDaylightImg from '../../../src/assets/images/campus_architecture_daylight_1796491059751.jpg';
import {
  AuthenticatedVotingUser,
  PublicBatchOption,
  UniversityDetectionResult,
  fetchPublicBatches,
  fetchInstitutionsApi,
  loginWithBackend,
  registerStudentAccount,
  activateFacultyAccount,
  registerUniversityAccount,
  resendConfirmationEmailApi,
  detectUniversityByEmailApi,
  requestPasswordRecoveryApi,
  resetPasswordWithTokenApi,
  completeSupabaseRecoveryPasswordUpdate,
  fetchDatabaseStatusApi
} from '../services/votingApi';
import { institutionalStore, useInstitutionalData, InstitutionSummary } from '../data/store';

export type AuthPortalType = 'student' | 'br' | 'faculty' | 'admin';

interface AuthPageProps {
  initialMode?: 'signin' | 'signup';
  initialPortal?: AuthPortalType;
  initialSupabaseRecovery?: boolean;
  onLogin: (
    user: AuthenticatedVotingUser,
    options?: {
      launchOnboardingModal?: boolean;
      institutionId?: string;
      institutionName?: string;
      institutionCode?: string;
      campusName?: string;
    }
  ) => void;
  onCancel: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
  'mail.com'
]);

const PORTAL_EDITORIAL_META: Record<
  AuthPortalType,
  {
    kicker: string;
    headline: string;
    subtitle: string;
    photo: string;
    photoAlt: string;
    accentColor: string;
    highlights: string[];
  }
> = {
  student: {
    kicker: 'Student Workspace',
    headline: 'STUDENT PORTAL',
    subtitle:
      'View published timetables, rank preferred slots and electives, and track clash-free cohort schedules.',
    photo: studentsCollabImg,
    photoAlt: 'University students reviewing schedules together',
    accentColor: '#ff4a22',
    highlights: [
      'Real-time published cohort & section timetables',
      'Ranked preference submissions & BR polling votes',
      'Instant updates when rooms or sessions shift'
    ]
  },
  br: {
    kicker: 'Batch Representative',
    headline: 'COHORT LEAD',
    subtitle:
      'Coordinate batch timetable polls, monitor section turnout, and relay schedule feedback to administration.',
    photo: labStudentsImg,
    photoAlt: 'Engineering batch representatives coordinating in lab',
    accentColor: '#c9fcff',
    highlights: [
      'Launch structured slot polls for your cohort',
      'Track verified student participation & quorum',
      'Relay prioritized reschedule requests cleanly'
    ]
  },
  faculty: {
    kicker: 'Academic Faculty',
    headline: 'FACULTY STUDIO',
    subtitle:
      'Set weekly teaching availability windows, verify room assignments, and manage session reschedules.',
    photo: facultyPortraitImg,
    photoAlt: 'University faculty member on campus',
    accentColor: '#dddcff',
    highlights: [
      'Interactive weekly teaching availability grid',
      'Assigned courses, labs, and room capacities at a glance',
      'Controlled disruption reporting & makeup requests'
    ]
  },
  admin: {
    kicker: 'Registrar & Scheduling',
    headline: 'REGISTRAR DESK',
    subtitle:
      'Orchestrate DSatur and evolutionary optimization, resolve campus disruptions, and govern academic terms.',
    photo: campusDaylightImg,
    photoAlt: 'Modern university atrium bathed in daylight',
    accentColor: '#ff9cdd',
    highlights: [
      'Hybrid DSatur, Genetic & Simulated Annealing engine',
      'Multi-campus rooms, batches & faculty constraint audit',
      'Minimal-perturbation rescheduling & analytics'
    ]
  }
};

function getInputShellClass(hasError?: string | boolean, extra = ''): string {
  return `w-full flex items-center rounded-2xl border transition-all duration-200 ${
    hasError
      ? 'bg-[#FEF2F2]/80 border-[#DC2626] focus-within:bg-white focus-within:border-[#DC2626] focus-within:ring-2 focus-within:ring-[#DC2626]/20'
      : 'bg-[#f9f0e5]/55 border-[#062b42]/18 hover:border-[#062b42]/32 focus-within:bg-white focus-within:border-[#ff4a22] focus-within:ring-2 focus-within:ring-[#ff4a22]/18'
  } ${extra}`;
}

export const AuthPage: React.FC<AuthPageProps> = ({
  initialMode = 'signin',
  initialPortal = 'student',
  initialSupabaseRecovery = false,
  onLogin,
  onCancel
}) => {
  const shouldReduceMotion = useReducedMotion();
  useInstitutionalData();

  const [availableInstitutions, setAvailableInstitutions] = useState<InstitutionSummary[]>(() =>
    institutionalStore.getAvailableInstitutions()
  );

  // Selected Role: 'student' | 'br' | 'faculty' | 'admin'
  const [activePortal, setActivePortal] = useState<AuthPortalType>(initialPortal);

  // Role-specific authentication modes
  const [studentSubMode, setStudentSubMode] = useState<'signin' | 'signup'>(
    initialPortal === 'student' && initialMode === 'signup' ? 'signup' : 'signin'
  );
  const [facultySubMode, setFacultySubMode] = useState<'signin' | 'activate'>('signin');
  const [adminSubMode, setAdminSubMode] = useState<'signin' | 'register-university'>('signin');

  // Forgot Password & Single-Use Token / Supabase Recovery view state
  const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState(false);
  const [supabaseRecoveryMode, setSupabaseRecoveryMode] = useState<boolean>(() => {
    if (initialSupabaseRecovery) return true;
    const hash = typeof window !== 'undefined' ? window.location.hash || '' : '';
    return hash.includes('type=recovery');
  });
  const [resetTokenMode, setResetTokenMode] = useState<boolean>(() => {
    const hash = typeof window !== 'undefined' ? window.location.hash || '' : '';
    return hash.includes('reset-token=');
  });
  const [resetTokenInput, setResetTokenInput] = useState<string>(() => {
    const hash = typeof window !== 'undefined' ? window.location.hash || '' : '';
    const m = hash.match(/reset-token=([^&]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  });
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoverySuccessMessage, setRecoverySuccessMessage] = useState<string | null>(null);
  const [isRecoverySubmitting, setIsRecoverySubmitting] = useState(false);

  // Password visibility controls
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirmPassword, setShowRegConfirmPassword] = useState(false);

  // Submission & feedback states
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccessMessage, setAuthSuccessMessage] = useState<string | null>(null);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  const [isResendingConfirmation, setIsResendingConfirmation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [dbWriteWarning, setDbWriteWarning] = useState<string | null>(null);

  // Inline validation errors
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Sign-In Form State
  const [loginEmail, setLoginEmail] = useState<string>('');
  const [loginPassword, setLoginPassword] = useState<string>('');

  // Real-time University Detection State
  const [universityDetection, setUniversityDetection] = useState<UniversityDetectionResult>({
    status: 'idle'
  });

  // Student Registration Form State
  const [signupInstId, setSignupInstId] = useState<string>(() => {
    const active = institutionalStore.getCurrentInstitutionId();
    const list = institutionalStore.getAvailableInstitutions();
    if (active && list.some(i => i.id === active)) return active;
    return list[0]?.id || '';
  });
  const [batches, setBatches] = useState<PublicBatchOption[]>([]);
  const [regFullName, setRegFullName] = useState<string>('');
  const [regEmail, setRegEmail] = useState<string>('');
  const [regRollNumber, setRegRollNumber] = useState<string>('');
  const [regBatchId, setRegBatchId] = useState<string>('__custom__');
  const [regCustomBatchCode, setRegCustomBatchCode] = useState<string>('');
  const [regSection, setRegSection] = useState<string>('Section A');
  const [regPassword, setRegPassword] = useState<string>('');
  const [regConfirmPassword, setRegConfirmPassword] = useState<string>('');

  // Faculty Account Activation Form State
  const [facInstId, setFacInstId] = useState<string>(() => {
    const active = institutionalStore.getCurrentInstitutionId();
    const list = institutionalStore.getAvailableInstitutions();
    if (active && list.some(i => i.id === active)) return active;
    return list[0]?.id || '';
  });
  const [facName, setFacName] = useState<string>('');
  const [facEmail, setFacEmail] = useState<string>('');
  const [facDepartment, setFacDepartment] = useState<string>('Department of Computer Science');
  const [facPassword, setFacPassword] = useState<string>('');
  const [facConfirmPassword, setFacConfirmPassword] = useState<string>('');

  // Admin "Register New University Workspace" Form State
  const [univName, setUnivName] = useState<string>('');
  const [univCode, setUnivCode] = useState<string>('');
  const [univCampus, setUnivCampus] = useState<string>('Main Campus');
  const [adminFullName, setAdminFullName] = useState<string>('');
  const [adminOfficialEmail, setAdminOfficialEmail] = useState<string>('');
  const [adminRegPassword, setAdminRegPassword] = useState<string>('');
  const [adminRegConfirmPassword, setAdminRegConfirmPassword] = useState<string>('');

  const roleTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const roleOptions: Array<{
    id: AuthPortalType;
    label: string;
    fullLabel: string;
  }> = [
    { id: 'student', label: 'Student', fullLabel: 'Student' },
    { id: 'br', label: 'Batch Rep', fullLabel: 'Batch Representative' },
    { id: 'faculty', label: 'Faculty', fullLabel: 'Faculty' },
    { id: 'admin', label: 'Admin', fullLabel: 'Admin' }
  ];

  // Sync institutions from backend on mount
  useEffect(() => {
    const localList = institutionalStore.getAvailableInstitutions();
    fetchInstitutionsApi()
      .then(remoteList => {
        if (!remoteList || remoteList.length === 0) return;
        const mergedMap = new Map<string, InstitutionSummary>();
        localList.forEach(item => mergedMap.set(item.id, item));
        remoteList.forEach(rem => {
          if (!rem.id || !rem.name || rem.isDemoTemplate) return;
          if (!mergedMap.has(rem.id)) {
            mergedMap.set(rem.id, {
              id: rem.id,
              name: rem.name,
              code: rem.code,
              campusName: rem.campusName || 'Main Campus',
              isSample: false,
              isDemoTemplate: false,
              workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
              dayStartTime: '09:00',
              dayEndTime: '17:00',
              periodLengthMinutes: 50,
              shortBreakMinutes: 10,
              middayBreakEnabled: true,
              middayBreakStart: '13:00',
              middayBreakDuration: 60,
              labDurationMinutes: 180
            });
          }
        });
        const nextList = Array.from(mergedMap.values());
        setAvailableInstitutions(nextList);
        if (nextList.length > 0) {
          setSignupInstId(prev =>
            prev && nextList.some(i => i.id === prev) ? prev : nextList[0].id
          );
          setFacInstId(prev => (prev && nextList.some(i => i.id === prev) ? prev : nextList[0].id));
        }
      })
      .catch(() => {});
  }, []);

  // Check Supabase service-role readiness when opening Onboard University
  useEffect(() => {
    if (activePortal !== 'admin' || adminSubMode !== 'register-university') {
      setDbWriteWarning(null);
      return;
    }
    let cancelled = false;
    fetchDatabaseStatusApi()
      .then(status => {
        if (cancelled) return;
        if (
          status.status === 'unavailable' ||
          status.status === 'local_fallback' ||
          status.activePersistenceEngine === 'local-in-memory'
        ) {
          setDbWriteWarning(null);
          return;
        }
        if (status.supabaseServiceRoleKeyValid === false || status.serviceRoleConnected === false) {
          setDbWriteWarning(
            'Database writes require a valid SUPABASE_SERVICE_ROLE_KEY in environment secrets (current runtime key is missing or still a placeholder).'
          );
        } else {
          setDbWriteWarning(null);
        }
      })
      .catch(() => {
        if (!cancelled) setDbWriteWarning(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activePortal, adminSubMode]);

  const loadBatchesForInst = (instId: string) => {
    if (!instId) {
      setBatches([]);
      setRegBatchId('__custom__');
      return;
    }
    fetchPublicBatches(instId)
      .then(list => {
        if (list.length > 0) {
          setBatches(list);
          setRegBatchId(list[0].id);
        } else {
          setBatches([]);
          setRegBatchId('__custom__');
        }
      })
      .catch(() => {
        setBatches([]);
        setRegBatchId('__custom__');
      });
  };

  useEffect(() => {
    loadBatchesForInst(signupInstId);
  }, [signupInstId]);

  // Real-time University Detection based on the entered email domain
  useEffect(() => {
    const trimmed = loginEmail.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@')) {
      setUniversityDetection({ status: 'idle' });
      return;
    }

    const parts = trimmed.split('@');
    const domain = parts[parts.length - 1] || '';
    if (!domain || !domain.includes('.') || domain.endsWith('.')) {
      setUniversityDetection({ status: 'idle' });
      return;
    }

    let isCancelled = false;
    setUniversityDetection({ status: 'detecting', domain });

    const timer = window.setTimeout(async () => {
      try {
        const res = await detectUniversityByEmailApi(trimmed);
        if (isCancelled) return;
        setUniversityDetection(res);
      } catch {
        if (isCancelled) return;
        if (PERSONAL_EMAIL_DOMAINS.has(domain)) {
          setUniversityDetection({
            status: 'unsupported',
            domain,
            message: `@${domain} is a personal email provider, not a university domain.`
          });
        } else {
          setUniversityDetection({
            status: 'unrecognized',
            domain,
            message: `No registered university workspace matched @${domain}.`
          });
        }
      }
    }, 260);

    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
    };
  }, [loginEmail]);

  useEffect(() => {
    if (initialSupabaseRecovery) {
      setSupabaseRecoveryMode(true);
    }
  }, [initialSupabaseRecovery]);

  const clearErrors = () => {
    setAuthError(null);
    setAuthSuccessMessage(null);
    setPendingConfirmationEmail(null);
    setFieldErrors({});
  };

  const handleSelectPortal = (portal: AuthPortalType) => {
    setActivePortal(portal);
    setIsForgotPasswordOpen(false);
    setResetTokenMode(false);
    setSupabaseRecoveryMode(false);
    clearErrors();
    if (portal === 'student') {
      setStudentSubMode('signin');
    } else if (portal === 'faculty') {
      setFacultySubMode('signin');
    } else if (portal === 'admin') {
      setAdminSubMode('signin');
    }
  };

  const handleRoleKeyDown = (e: React.KeyboardEvent, index: number) => {
    const total = roleOptions.length;
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      nextIndex = (index + 1) % total;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      nextIndex = (index - 1 + total) % total;
    } else if (e.key === 'Home') {
      e.preventDefault();
      nextIndex = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      nextIndex = total - 1;
    }
    if (nextIndex !== null) {
      const targetRole = roleOptions[nextIndex];
      handleSelectPortal(targetRole.id);
      roleTabRefs.current[nextIndex]?.focus();
    }
  };

  // =========================================================
  // INLINE FIELD VALIDATION HELPERS
  // =========================================================
  const validateSignInFields = (): boolean => {
    const errors: Record<string, string> = {};
    const cleanEmail = loginEmail.trim();
    if (!cleanEmail) {
      errors.loginEmail = 'Please enter your institutional email address.';
    } else if (!EMAIL_REGEX.test(cleanEmail)) {
      errors.loginEmail = 'Enter a valid email address (for example, name@university.edu).';
    }
    if (!loginPassword) {
      errors.loginPassword = 'Please enter your account password.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const validateStudentSignupFields = (): boolean => {
    const errors: Record<string, string> = {};
    if (!signupInstId) {
      errors.regInstId =
        'No registered university selected. Ask your administrator to onboard the university first.';
    }
    if (regFullName.trim().length < 2) {
      errors.regFullName = 'Enter your full legal name (at least 2 characters).';
    }
    if (regRollNumber.trim().length < 3) {
      errors.regRollNumber = 'Enter your official university roll or registration number.';
    }
    if (!regEmail.trim() || !EMAIL_REGEX.test(regEmail.trim())) {
      errors.regEmail = 'Enter a valid student or university email address.';
    }
    if (regBatchId === '__custom__' && !regCustomBatchCode.trim()) {
      errors.regCustomBatchCode = 'Enter your cohort or batch code (e.g., 2K25-BSCS).';
    }
    if (regPassword.length < 6) {
      errors.regPassword = 'Password must be at least 6 characters long.';
    }
    if (regPassword !== regConfirmPassword) {
      errors.regConfirmPassword = 'Confirmation password does not match.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const validateFacultyActivateFields = (): boolean => {
    const errors: Record<string, string> = {};
    if (!facInstId) {
      errors.facInstId =
        'No registered university selected. Ask your administrator to onboard the university first.';
    }
    if (facName.trim().length < 2) {
      errors.facName = 'Enter your full name and academic title (e.g., Dr. Sarah Chen).';
    }
    if (!facDepartment.trim()) {
      errors.facDepartment = 'Enter your academic department or school.';
    }
    if (!facEmail.trim() || !EMAIL_REGEX.test(facEmail.trim())) {
      errors.facEmail = 'Enter a valid institutional faculty email address.';
    }
    if (facPassword.length < 6) {
      errors.facPassword = 'Password must be at least 6 characters long.';
    }
    if (facPassword !== facConfirmPassword) {
      errors.facConfirmPassword = 'Confirmation password does not match.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const validateAdminRegisterFields = (): boolean => {
    const errors: Record<string, string> = {};
    if (!univName.trim()) {
      errors.univName = 'Enter the official university name.';
    }
    if (!univCode.trim()) {
      errors.univCode = 'Enter the university short code (e.g., UNIV).';
    }
    if (adminFullName.trim().length < 2) {
      errors.adminFullName = 'Enter the administrator full name.';
    }
    if (!adminOfficialEmail.trim() || !EMAIL_REGEX.test(adminOfficialEmail.trim())) {
      errors.adminOfficialEmail = 'Enter a valid official registrar or admin email.';
    }
    if (adminRegPassword.length < 6) {
      errors.adminRegPassword = 'Password must be at least 6 characters long.';
    }
    if (adminRegPassword !== adminRegConfirmPassword) {
      errors.adminRegConfirmPassword = 'Confirmation password does not match.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleResendConfirmation = async () => {
    if (!pendingConfirmationEmail || isResendingConfirmation) return;
    setIsResendingConfirmation(true);
    setAuthError(null);
    try {
      const msg = await resendConfirmationEmailApi(pendingConfirmationEmail);
      setAuthSuccessMessage(msg);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to resend confirmation email.');
    } finally {
      setIsResendingConfirmation(false);
    }
  };

  // =========================================================
  // 1. UNIVERSAL SIGN-IN HANDLER
  // =========================================================
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    clearErrors();

    if (!validateSignInFields()) return;

    setIsSubmitting(true);
    try {
      const authedUser = await loginWithBackend(
        loginEmail.trim(),
        loginPassword,
        activePortal
      );
      if (authedUser.institutionId) {
        institutionalStore.switchInstitution(authedUser.institutionId);
      }
      onLogin(authedUser);
      setAuthSuccessMessage(`Authenticated as ${authedUser.name}. Opening workspace...`);
    } catch (err) {
      setAuthSuccessMessage(null);
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to sign in. Please verify your email, password, and selected role.';
      if (message.toLowerCase().includes('confirm your email')) {
        setPendingConfirmationEmail(loginEmail.trim().toLowerCase());
      }
      setAuthError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // =========================================================
  // 2. STUDENT SIGN-UP HANDLER
  // =========================================================
  const handleStudentSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    clearErrors();

    if (!validateStudentSignupFields()) return;

    setIsSubmitting(true);
    try {
      const outcome = await registerStudentAccount({
        name: regFullName.trim(),
        email: regEmail.trim(),
        registrationNumber: regRollNumber.trim().toUpperCase(),
        batchId: regBatchId,
        customBatchCode:
          regBatchId === '__custom__' ? regCustomBatchCode.trim().toUpperCase() : undefined,
        section: regSection,
        password: regPassword,
        confirmPassword: regConfirmPassword,
        institutionId: signupInstId
      });
      if (outcome.requiresEmailConfirmation || !outcome.user) {
        setPendingConfirmationEmail(outcome.email || regEmail.trim().toLowerCase());
        setAuthSuccessMessage(
          outcome.message ||
            'Account created in Supabase Auth. Please check your inbox and confirm your email before signing in.'
        );
        return;
      }
      const createdStudent = outcome.user;
      const targetInst = createdStudent.institutionId || signupInstId;
      institutionalStore.switchInstitution(targetInst);
      onLogin(createdStudent);
      setAuthSuccessMessage('Student account created. Redirecting to your cohort timetable...');
    } catch (err) {
      setAuthSuccessMessage(null);
      setAuthError(err instanceof Error ? err.message : 'Student registration failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // =========================================================
  // 3. FACULTY PROFILE ACTIVATION HANDLER
  // =========================================================
  const handleFacultyActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    clearErrors();

    if (!validateFacultyActivateFields()) return;

    setIsSubmitting(true);
    try {
      const outcome = await activateFacultyAccount({
        name: facName.trim(),
        email: facEmail.trim(),
        department: facDepartment.trim(),
        institutionId: facInstId,
        password: facPassword,
        confirmPassword: facConfirmPassword
      });

      if (outcome.requiresEmailConfirmation || !outcome.user) {
        setPendingConfirmationEmail(outcome.email || facEmail.trim().toLowerCase());
        setAuthSuccessMessage(
          outcome.message ||
            'Faculty account created in Supabase Auth. Please confirm your email before signing in.'
        );
        return;
      }

      const activatedFaculty = outcome.user;
      const targetInst = activatedFaculty.institutionId || facInstId;
      institutionalStore.switchInstitution(targetInst);

      onLogin(activatedFaculty);
      setAuthSuccessMessage('Faculty account activated. Loading instructor portal...');
    } catch (err) {
      setAuthSuccessMessage(null);
      setAuthError(err instanceof Error ? err.message : 'Faculty account activation failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // =========================================================
  // 4. ADMIN — ONBOARD NEW UNIVERSITY WORKSPACE HANDLER
  // =========================================================
  const handleAdminRegisterUniversitySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    clearErrors();

    if (!validateAdminRegisterFields()) return;

    setIsSubmitting(true);
    try {
      const result = await registerUniversityAccount({
        name: univName.trim(),
        code: univCode.trim().toUpperCase(),
        campusName: univCampus.trim() || 'Main Campus',
        adminName: adminFullName.trim() || 'University Administrator',
        adminEmail: adminOfficialEmail.trim().toLowerCase(),
        adminPassword: adminRegPassword
      });

      if (result.requiresEmailConfirmation) {
        setPendingConfirmationEmail(result.email || adminOfficialEmail.trim().toLowerCase());
        setAuthSuccessMessage(
          result.message ||
            'Administrator account created in Supabase Auth. Confirm your email address and sign in as Admin to finish provisioning.'
        );
        return;
      }

      if (!result?.institutionId || !result?.user) {
        throw new Error('University workspace provisioning returned an incomplete session response.');
      }

      const provisionedName = result.institutionName || univName.trim();
      const provisionedCode = result.institutionCode || univCode.trim().toUpperCase();

      institutionalStore.registerNewInstitution(
        {
          id: result.institutionId,
          name: provisionedName,
          code: provisionedCode,
          campusCode: `${provisionedCode}-MAIN`,
          campusName: univCampus.trim() || 'Main Campus',
          accreditation: 'Accredited Higher Education Institution',
          academicYear: '2026–2027',
          currentTermName: 'Fall Semester 2026',
          registrarName: adminFullName.trim() || 'University Administrator',
          registrarEmail: adminOfficialEmail.trim().toLowerCase(),
          autoConflictSweep: true,
          defaultSessionMinutes: 50,
          timezone: 'UTC',
          isSample: false
        },
        {}
      );

      institutionalStore.switchInstitution(result.institutionId);
      onLogin(result.user, {
        launchOnboardingModal: true,
        institutionId: result.institutionId,
        institutionName: provisionedName,
        institutionCode: provisionedCode,
        campusName: univCampus.trim() || 'Main Campus'
      });
      setAuthSuccessMessage('University workspace provisioned. Launching setup wizard...');
    } catch (err) {
      setAuthSuccessMessage(null);
      setAuthError(err instanceof Error ? err.message : 'Failed to register new university.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // =========================================================
  // 5. FORGOT PASSWORD RECOVERY HANDLER
  // =========================================================
  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRecoverySubmitting) return;
    setRecoveryError(null);
    setRecoverySuccessMessage(null);

    const targetEmail = recoveryEmail.trim();
    if (!targetEmail || !EMAIL_REGEX.test(targetEmail)) {
      setRecoveryError(
        'Please enter a valid institutional email address (e.g., user@university.edu).'
      );
      return;
    }

    setIsRecoverySubmitting(true);
    try {
      const res = await requestPasswordRecoveryApi({
        email: targetEmail,
        role: activePortal
      });
      setRecoverySuccessMessage(res.message);
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : 'Unable to submit password recovery request.'
      );
    } finally {
      setIsRecoverySubmitting(false);
    }
  };

  const handleTokenPasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRecoverySubmitting) return;
    setRecoveryError(null);
    setRecoverySuccessMessage(null);

    if (!resetTokenInput.trim()) {
      setRecoveryError('Please enter your single-use password setup or reset token.');
      return;
    }
    if (resetNewPassword.length < 6) {
      setRecoveryError('New password must be at least 6 characters long.');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setRecoveryError('Confirmation password does not match.');
      return;
    }

    setIsRecoverySubmitting(true);
    try {
      const res = await resetPasswordWithTokenApi({
        token: resetTokenInput.trim(),
        newPassword: resetNewPassword,
        confirmPassword: resetConfirmPassword
      });
      if (res.user.institutionId) {
        institutionalStore.switchInstitution(res.user.institutionId);
      }
      if (window.location.hash.includes('reset-token=')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      setRecoverySuccessMessage(res.message);
      onLogin(res.user);
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : 'Unable to verify token or update password.'
      );
    } finally {
      setIsRecoverySubmitting(false);
    }
  };

  const handleSupabaseRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRecoverySubmitting) return;
    setRecoveryError(null);
    setRecoverySuccessMessage(null);

    if (resetNewPassword.length < 6) {
      setRecoveryError('New password must be at least 6 characters long.');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setRecoveryError('Confirmation password does not match.');
      return;
    }

    setIsRecoverySubmitting(true);
    try {
      const user = await completeSupabaseRecoveryPasswordUpdate(resetNewPassword);
      if (user.institutionId) {
        institutionalStore.switchInstitution(user.institutionId);
      }
      if (window.location.hash.includes('type=recovery') || window.location.hash.includes('access_token=')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      setRecoverySuccessMessage('Password updated successfully. Opening your workspace...');
      onLogin(user);
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setIsRecoverySubmitting(false);
    }
  };

  const isMultiColumnForm =
    !isForgotPasswordOpen &&
    !resetTokenMode &&
    !supabaseRecoveryMode &&
    ((activePortal === 'student' && studentSubMode === 'signup') ||
      (activePortal === 'faculty' && facultySubMode === 'activate') ||
      (activePortal === 'admin' && adminSubMode === 'register-university'));

  const activeHeading = supabaseRecoveryMode
    ? 'Set new password'
    : resetTokenMode
    ? 'Set institutional password'
    : isForgotPasswordOpen
    ? 'Reset your password'
    : activePortal === 'student' && studentSubMode === 'signup'
    ? 'Create student account'
    : activePortal === 'faculty' && facultySubMode === 'activate'
    ? 'Activate faculty profile'
    : activePortal === 'admin' && adminSubMode === 'register-university'
    ? 'Onboard university workspace'
    : 'Sign in to SmartGrid AI';

  const activeKickerBadge = supabaseRecoveryMode
    ? 'SUPABASE PASSWORD RECOVERY'
    : resetTokenMode
    ? 'ONE-TIME TOKEN RESET'
    : isForgotPasswordOpen
    ? 'ACCOUNT RECOVERY'
    : activePortal === 'student' && studentSubMode === 'signup'
    ? 'COHORT REGISTRATION'
    : activePortal === 'faculty' && facultySubMode === 'activate'
    ? 'FACULTY ACTIVATION'
    : activePortal === 'admin' && adminSubMode === 'register-university'
    ? 'CAMPUS PROVISIONING'
    : 'INSTITUTIONAL SIGN IN';

  const portalMeta = PORTAL_EDITORIAL_META[activePortal];

  const monolithHeadline = supabaseRecoveryMode
    ? 'RESET PASSWORD'
    : resetTokenMode
    ? 'SET NEW ACCESS'
    : isForgotPasswordOpen
    ? 'ACCOUNT RECOVERY'
    : activePortal === 'student' && studentSubMode === 'signup'
    ? 'JOIN YOUR COHORT'
    : activePortal === 'faculty' && facultySubMode === 'activate'
    ? 'ACTIVATE FACULTY'
    : activePortal === 'admin' && adminSubMode === 'register-university'
    ? 'ONBOARD CAMPUS'
    : portalMeta.headline;

  const monolithSubtitle = supabaseRecoveryMode
    ? 'Choose a strong password for your verified institutional account.'
    : resetTokenMode
    ? 'Apply your single-use setup token and establish a verified institutional password.'
    : isForgotPasswordOpen
    ? 'Request password recovery instructions or enter a single-use token issued by your campus registrar.'
    : activePortal === 'student' && studentSubMode === 'signup'
    ? 'Join your university batch & section to unlock published timetables and cohort voting.'
    : activePortal === 'faculty' && facultySubMode === 'activate'
    ? 'Claim your approved faculty seat to configure teaching availability and assigned courses.'
    : activePortal === 'admin' && adminSubMode === 'register-university'
    ? 'Provision a dedicated multi-department SmartGrid AI workspace for your university.'
    : portalMeta.subtitle;

  const activeViewKey = supabaseRecoveryMode
    ? 'supabase-recovery'
    : resetTokenMode
    ? 'reset-token'
    : isForgotPasswordOpen
    ? 'forgot-password'
    : `${activePortal}-${
        activePortal === 'student'
          ? studentSubMode
          : activePortal === 'faculty'
          ? facultySubMode
          : activePortal === 'admin'
          ? adminSubMode
          : 'signin'
      }`;

  // Contextual quick-switch CTA rendered in monolith bottom bar and mobile sub-link
  const quickSwitchAction = (() => {
    if (supabaseRecoveryMode || resetTokenMode || isForgotPasswordOpen) {
      return {
        prompt: 'Remembered your password?',
        label: 'Return to sign in',
        onClick: () => {
          setSupabaseRecoveryMode(false);
          setResetTokenMode(false);
          setIsForgotPasswordOpen(false);
          setRecoveryError(null);
          setRecoverySuccessMessage(null);
          if (window.location.hash.includes('reset-token=') || window.location.hash.includes('type=recovery')) {
            window.history.replaceState(
              null,
              '',
              window.location.pathname + window.location.search
            );
          }
        }
      };
    }
    if (activePortal === 'student') {
      return studentSubMode === 'signin'
        ? {
            prompt: 'New to your university cohort?',
            label: 'Create student account',
            onClick: () => {
              setStudentSubMode('signup');
              clearErrors();
            }
          }
        : {
            prompt: 'Already have a student account?',
            label: 'Sign in instead',
            onClick: () => {
              setStudentSubMode('signin');
              clearErrors();
            }
          };
    }
    if (activePortal === 'faculty') {
      return facultySubMode === 'signin'
        ? {
            prompt: 'Invited by your registrar?',
            label: 'Activate faculty profile',
            onClick: () => {
              setFacultySubMode('activate');
              clearErrors();
            }
          }
        : {
            prompt: 'Faculty profile already active?',
            label: 'Sign in instead',
            onClick: () => {
              setFacultySubMode('signin');
              clearErrors();
            }
          };
    }
    if (activePortal === 'admin') {
      return adminSubMode === 'signin'
        ? {
            prompt: 'Setting up a new institution?',
            label: 'Onboard university',
            onClick: () => {
              setAdminSubMode('register-university');
              clearErrors();
            }
          }
        : {
            prompt: 'Workspace already provisioned?',
            label: 'Sign in as admin',
            onClick: () => {
              setAdminSubMode('signin');
              clearErrors();
            }
          };
    }
    return null;
  })();

  return (
    <div
      className="sg-public-surface min-h-screen flex flex-col justify-between px-4 py-5 sm:px-8 sm:py-7 overflow-x-clip"
      style={{
        backgroundColor: '#f9f0e5',
        backgroundImage: [
          'radial-gradient(circle at 86% 18%, rgba(255, 74, 34, 0.24) 0%, rgba(255, 156, 221, 0.16) 28%, rgba(249, 240, 229, 0) 58%)',
          'radial-gradient(circle at 12% 84%, rgba(83, 0, 255, 0.20) 0%, rgba(221, 220, 255, 0.26) 30%, rgba(249, 240, 229, 0) 60%)',
          'radial-gradient(circle at 52% 95%, rgba(255, 156, 221, 0.14) 0%, rgba(249, 240, 229, 0) 50%)'
        ].join(', ')
      }}
    >
      {/* Floating Jemini Header Bar */}
      <motion.header
        initial={shouldReduceMotion ? false : { opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="max-w-[1220px] w-full mx-auto flex items-center justify-between gap-4"
      >
        <button
          type="button"
          onClick={onCancel}
          className="group relative overflow-hidden inline-flex items-center gap-2 rounded-full bg-white h-[44px] px-4 sm:px-5 text-[14px] font-medium text-[#062b42] shadow-[0_6px_22px_rgba(6,43,66,0.08)] cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42] focus-visible:ring-offset-2"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full z-20 shadow-[inset_0_0_0_1px_rgba(6,43,66,0.14)] group-hover:shadow-[inset_0_0_0_1px_#ff4a22] transition-shadow duration-300"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] bg-[#ff4a22]"
          />
          <ArrowLeft className="relative z-10 w-3.5 h-3.5 transition-all duration-300 group-hover:-translate-x-0.5 group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]" />
          <RollingNavText
            label="Back to home"
            className="relative z-10 text-[14px] font-medium tracking-[-0.02em] transition-colors duration-300 group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5]"
          />
        </button>

        <button
          type="button"
          onClick={onCancel}
          aria-label="SmartGrid AI home"
          className="group inline-flex items-center gap-2 rounded-full bg-white h-[44px] px-4 shadow-[0_6px_22px_rgba(6,43,66,0.08)] border border-[#062b42]/10 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42] focus-visible:ring-offset-2"
        >
          <FlowerMark className="w-4 h-4 text-[#ff4a22] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:rotate-90" />
          <span className="sg-jm-condensed text-[20px] leading-none tracking-[-0.02em] text-[#062b42]">
            SMARTGRID <span className="text-[#ff4a22]">AI</span>
          </span>
        </button>
      </motion.header>

      {/* Main Asymmetric Split-Screen Authentication Workspace */}
      <main className="max-w-[1220px] w-full mx-auto flex-1 flex items-center py-6 lg:py-8">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          {/* =========================================================
              LEFT COLUMN: JEMINI COLOR-BLOCKED PORTAL MONOLITH
             ========================================================= */}
          <motion.aside
            initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.34, delay: 0.03, ease: [0.22, 1, 0.36, 1] }}
            className="order-2 lg:order-1 lg:col-span-5 relative overflow-hidden rounded-[32px] bg-[#062b42] text-[#f9f0e5] p-7 sm:p-9 lg:p-10 flex flex-col justify-between gap-7 shadow-[0_30px_70px_-30px_rgba(6,43,66,0.45)]"
            style={{
              backgroundImage: [
                'radial-gradient(circle at 92% 14%, rgba(83, 0, 255, 0.42) 0%, rgba(6, 43, 66, 0) 54%)',
                'radial-gradient(circle at 8% 90%, rgba(255, 74, 34, 0.28) 0%, rgba(6, 43, 66, 0) 52%)'
              ].join(', ')
            }}
          >
            {/* Ambient subtle flower geometry watermark */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-24 -right-24 w-64 h-64 opacity-[0.07] text-[#c9fcff]"
            >
              <FlowerMark className="w-full h-full" />
            </div>

            {/* Top Block: Role Context + Scalloped Campus Cutout + Highlights */}
            <div className="relative z-10 space-y-6">
              <div className="flex items-start justify-between gap-4">
                <span className="inline-flex items-center gap-2 rounded-full border border-[#f9f0e5]/25 bg-white/[0.06] px-3.5 py-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[#c9fcff]">
                  <FlowerMark className="w-3 h-3 text-[#ff4a22]" />
                  <span>{portalMeta.kicker}</span>
                </span>

                <AnimatePresence mode="wait">
                  <motion.div
                    key={activePortal}
                    initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.9, rotate: -6 }}
                    animate={{ opacity: 1, scale: 1, rotate: 0 }}
                    exit={shouldReduceMotion ? undefined : { opacity: 0, scale: 0.9, rotate: 6 }}
                    transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                    className="hidden sm:block shrink-0"
                  >
                    <FlowerClipPhoto
                      src={portalMeta.photo}
                      alt={portalMeta.photoAlt}
                      className="w-24 h-24 lg:w-28 lg:h-28 drop-shadow-[0_14px_26px_rgba(0,0,0,0.28)]"
                    />
                  </motion.div>
                </AnimatePresence>
              </div>

              <AnimatePresence mode="wait">
                <motion.div
                  key={activeViewKey}
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={shouldReduceMotion ? undefined : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-3"
                >
                  <h2 className="sg-jm-condensed text-[clamp(2.35rem,3.6vw,3.35rem)] leading-[0.88] tracking-[-0.02em] text-[#f9f0e5]">
                    {monolithHeadline}
                  </h2>
                  <p className="sg-jm-serif text-[19px] sm:text-[21px] leading-[1.35] text-[#f9f0e5]/88 max-w-[38ch]">
                    {monolithSubtitle}
                  </p>
                </motion.div>
              </AnimatePresence>

              <ul className="space-y-3 border-t border-white/14 pt-5">
                {portalMeta.highlights.map(item => (
                  <li
                    key={item}
                    className="flex items-start gap-2.5 text-[13.5px] leading-[1.45] text-[#f9f0e5]/85"
                  >
                    <FlowerMark
                      className="w-3.5 h-3.5 mt-1 shrink-0"
                      color={portalMeta.accentColor}
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Bottom Contextual Mode Action */}
            {quickSwitchAction && (
              <div className="relative z-10 rounded-2xl bg-white/[0.06] border border-white/14 p-4 flex flex-col sm:flex-row lg:flex-col xl:flex-row sm:items-center lg:items-start xl:items-center justify-between gap-3">
                <span className="text-[13px] font-medium text-[#f9f0e5]/85">
                  {quickSwitchAction.prompt}
                </span>
                <JeminiFilledButton
                  label={quickSwitchAction.label}
                  onClick={quickSwitchAction.onClick}
                  tone="cream"
                  variant="outline"
                  size="sm"
                />
              </div>
            )}
          </motion.aside>

          {/* =========================================================
              RIGHT COLUMN: CRISP INTERACTIVE AUTH WORKSPACE CARD
             ========================================================= */}
          <motion.section
            initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.34, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
            className="order-1 lg:order-2 lg:col-span-7 rounded-[32px] bg-white border border-[#062b42]/12 shadow-[0_28px_72px_-28px_rgba(6,43,66,0.22)] p-6 sm:p-9 lg:p-10 flex flex-col justify-center"
          >
            <div className="w-full space-y-6">
              {/* Editorial Flow Header */}
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-[#ff4a22]">
                  <FlowerMark className="w-3 h-3" />
                  <span>{activeKickerBadge}</span>
                </div>
                <h1 className="sg-jm-serif text-[28px] sm:text-[35px] font-light text-[#062b42] tracking-[-0.025em] leading-[1.12]">
                  {activeHeading}
                </h1>
              </div>

              {/* 4-Role Accessible Segmented Pill Selector */}
              <div className="space-y-1.5">
                <span id="role-selector-label" className="sr-only">
                  Select Account Role
                </span>
                <div
                  role="tablist"
                  aria-labelledby="role-selector-label"
                  className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1.5 rounded-2xl bg-[#f9f0e5] border border-[#062b42]/12"
                >
                  {roleOptions.map((option, idx) => {
                    const isSelected = activePortal === option.id;
                    return (
                      <button
                        key={option.id}
                        ref={el => {
                          roleTabRefs.current[idx] = el;
                        }}
                        type="button"
                        role="tab"
                        id={`role-tab-${option.id}`}
                        aria-label={option.fullLabel}
                        aria-selected={isSelected}
                        aria-controls={`role-panel-${option.id}`}
                        tabIndex={isSelected ? 0 : -1}
                        title={option.fullLabel}
                        onClick={() => handleSelectPortal(option.id)}
                        onKeyDown={e => handleRoleKeyDown(e, idx)}
                        className={`relative min-h-[40px] px-3 py-2 rounded-xl text-[13px] font-semibold text-center whitespace-nowrap transition-colors duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42] ${
                          isSelected
                            ? 'text-[#f9f0e5]'
                            : 'text-[#062b42]/75 hover:text-[#062b42] hover:bg-white/60'
                        }`}
                      >
                        {isSelected && (
                          <motion.span
                            layoutId={shouldReduceMotion ? undefined : 'activeRolePill'}
                            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                            className="absolute inset-0 rounded-xl bg-[#062b42] shadow-[0_8px_18px_-8px_rgba(6,43,66,0.5)]"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Clean Hairline Underline Mode Switcher */}
              {!isForgotPasswordOpen && !resetTokenMode && !supabaseRecoveryMode && activePortal === 'student' && (
                <div
                  role="group"
                  aria-label="Student authentication mode"
                  className="flex items-center gap-7 border-b border-[#062b42]/12"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setStudentSubMode('signin');
                      clearErrors();
                    }}
                    className={`relative pb-3 -mb-px text-[13px] sm:text-[14px] font-semibold transition-colors cursor-pointer ${
                      studentSubMode === 'signin'
                        ? 'text-[#062b42]'
                        : 'text-[#062b42]/55 hover:text-[#062b42]'
                    }`}
                  >
                    Sign In
                    {studentSubMode === 'signin' && (
                      <motion.span
                        layoutId={shouldReduceMotion ? undefined : 'studentSubLine'}
                        className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#ff4a22]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStudentSubMode('signup');
                      clearErrors();
                    }}
                    className={`relative pb-3 -mb-px text-[13px] sm:text-[14px] font-semibold transition-colors cursor-pointer ${
                      studentSubMode === 'signup'
                        ? 'text-[#062b42]'
                        : 'text-[#062b42]/55 hover:text-[#062b42]'
                    }`}
                  >
                    Sign Up
                    {studentSubMode === 'signup' && (
                      <motion.span
                        layoutId={shouldReduceMotion ? undefined : 'studentSubLine'}
                        className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#ff4a22]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </div>
              )}

              {!isForgotPasswordOpen && !resetTokenMode && !supabaseRecoveryMode && activePortal === 'br' && (
                <div
                  role="group"
                  aria-label="Batch Representative authentication mode"
                  className="flex items-center gap-7 border-b border-[#062b42]/12"
                >
                  <button
                    type="button"
                    onClick={clearErrors}
                    className="relative pb-3 -mb-px text-[13px] sm:text-[14px] font-semibold text-[#062b42] cursor-pointer"
                  >
                    Sign In
                    <span
                      className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#ff4a22]"
                      aria-hidden="true"
                    />
                  </button>
                </div>
              )}

              {!isForgotPasswordOpen && !resetTokenMode && !supabaseRecoveryMode && activePortal === 'faculty' && (
                <div
                  role="group"
                  aria-label="Faculty authentication mode"
                  className="flex items-center gap-7 border-b border-[#062b42]/12"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setFacultySubMode('signin');
                      clearErrors();
                    }}
                    className={`relative pb-3 -mb-px text-[13px] sm:text-[14px] font-semibold transition-colors cursor-pointer ${
                      facultySubMode === 'signin'
                        ? 'text-[#062b42]'
                        : 'text-[#062b42]/55 hover:text-[#062b42]'
                    }`}
                  >
                    Sign In
                    {facultySubMode === 'signin' && (
                      <motion.span
                        layoutId={shouldReduceMotion ? undefined : 'facultySubLine'}
                        className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#5300ff]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFacultySubMode('activate');
                      clearErrors();
                    }}
                    className={`relative pb-3 -mb-px text-[13px] sm:text-[14px] font-semibold transition-colors cursor-pointer ${
                      facultySubMode === 'activate'
                        ? 'text-[#062b42]'
                        : 'text-[#062b42]/55 hover:text-[#062b42]'
                    }`}
                  >
                    Activate Profile
                    {facultySubMode === 'activate' && (
                      <motion.span
                        layoutId={shouldReduceMotion ? undefined : 'facultySubLine'}
                        className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#5300ff]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </div>
              )}

              {!isForgotPasswordOpen && !resetTokenMode && !supabaseRecoveryMode && activePortal === 'admin' && (
                <div
                  role="group"
                  aria-label="Admin authentication mode"
                  className="flex items-center gap-7 border-b border-[#062b42]/12"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAdminSubMode('signin');
                      clearErrors();
                    }}
                    className={`relative pb-3 -mb-px text-[13px] sm:text-[14px] font-semibold transition-colors cursor-pointer ${
                      adminSubMode === 'signin'
                        ? 'text-[#062b42]'
                        : 'text-[#062b42]/55 hover:text-[#062b42]'
                    }`}
                  >
                    Sign In
                    {adminSubMode === 'signin' && (
                      <motion.span
                        layoutId={shouldReduceMotion ? undefined : 'adminSubLine'}
                        className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#ff4a22]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminSubMode('register-university');
                      clearErrors();
                    }}
                    className={`relative pb-3 -mb-px text-[13px] sm:text-[14px] font-semibold transition-colors cursor-pointer ${
                      adminSubMode === 'register-university'
                        ? 'text-[#062b42]'
                        : 'text-[#062b42]/55 hover:text-[#062b42]'
                    }`}
                  >
                    Onboard University
                    {adminSubMode === 'register-university' && (
                      <motion.span
                        layoutId={shouldReduceMotion ? undefined : 'adminSubLine'}
                        className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#ff4a22]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </div>
              )}

              {/* Global Error, Config Warning & Success Alerts */}
              {dbWriteWarning && !authError && (
                <div
                  role="status"
                  aria-live="polite"
                  className="p-3.5 rounded-2xl bg-[#FEF3C7] border border-[#F59E0B]/45 text-[#78350F] text-[12.5px] leading-relaxed font-medium"
                >
                  {dbWriteWarning}
                </div>
              )}

              {authError && (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="p-3.5 rounded-2xl bg-[#FEE2E2] border border-[#EF4444]/40 text-[#991B1B] text-[12.5px] font-medium leading-relaxed space-y-2"
                >
                  <div>{authError}</div>
                  {pendingConfirmationEmail && (
                    <button
                      type="button"
                      onClick={handleResendConfirmation}
                      disabled={isResendingConfirmation}
                      className="inline-flex items-center font-semibold underline underline-offset-4 text-[#7F1D1D] hover:text-[#062b42] cursor-pointer disabled:opacity-60"
                    >
                      {isResendingConfirmation
                        ? 'Resending confirmation email...'
                        : `Resend confirmation email to ${pendingConfirmationEmail}`}
                    </button>
                  )}
                </div>
              )}

              {authSuccessMessage && (
                <div
                  role="status"
                  aria-live="polite"
                  className="p-3.5 rounded-2xl bg-[#DCFCE7] border border-[#22C55E]/40 text-[#14532D] text-[12.5px] font-medium leading-relaxed space-y-2"
                >
                  <div>{authSuccessMessage}</div>
                  {pendingConfirmationEmail && (
                    <div className="flex flex-wrap items-center gap-4 pt-1">
                      <button
                        type="button"
                        onClick={handleResendConfirmation}
                        disabled={isResendingConfirmation}
                        className="text-[12px] font-semibold underline underline-offset-4 text-[#14532D] hover:text-[#062b42] cursor-pointer disabled:opacity-60"
                      >
                        {isResendingConfirmation
                          ? 'Sending...'
                          : `Resend confirmation email to ${pendingConfirmationEmail}`}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Animated Active Auth View Switcher */}
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeViewKey}
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  {/* =========================================================
                      VIEW 0S: SUPABASE AUTH PASSWORD RECOVERY LINK
                     ========================================================= */}
                  {supabaseRecoveryMode && (
                    <form onSubmit={handleSupabaseRecoverySubmit} className="space-y-4" noValidate>
                      {recoveryError && (
                        <div
                          role="alert"
                          className="p-3.5 rounded-2xl bg-[#FEE2E2] border border-[#EF4444]/40 text-[#991B1B] text-[12.5px] font-medium"
                        >
                          {recoveryError}
                        </div>
                      )}

                      {recoverySuccessMessage && (
                        <div
                          role="status"
                          className="p-3.5 rounded-2xl bg-[#DCFCE7] border border-[#22C55E]/40 text-[#14532D] text-[12.5px] font-medium leading-relaxed"
                        >
                          {recoverySuccessMessage}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label
                          htmlFor="supa-reset-new-password"
                          className="block text-[12px] font-semibold text-[#062b42]"
                        >
                          New Password
                        </label>
                        <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                          <input
                            id="supa-reset-new-password"
                            type="password"
                            required
                            minLength={6}
                            autoComplete="new-password"
                            placeholder="Min. 6 characters"
                            value={resetNewPassword}
                            onChange={e => {
                              setResetNewPassword(e.target.value);
                              setRecoveryError(null);
                            }}
                            className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="supa-reset-confirm-password"
                          className="block text-[12px] font-semibold text-[#062b42]"
                        >
                          Confirm New Password
                        </label>
                        <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                          <input
                            id="supa-reset-confirm-password"
                            type="password"
                            required
                            minLength={6}
                            autoComplete="new-password"
                            placeholder="Re-enter password"
                            value={resetConfirmPassword}
                            onChange={e => {
                              setResetConfirmPassword(e.target.value);
                              setRecoveryError(null);
                            }}
                            className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                        <JeminiFilledButton
                          type="submit"
                          disabled={isRecoverySubmitting}
                          label={isRecoverySubmitting ? 'Updating Password...' : 'Update Password & Sign In'}
                          tone="orange"
                          variant="outline"
                          size="lg"
                          className="w-full sm:flex-1"
                        />
                        <JeminiFilledButton
                          type="button"
                          onClick={() => {
                            setSupabaseRecoveryMode(false);
                            setRecoveryError(null);
                            if (window.location.hash.includes('type=recovery')) {
                              window.history.replaceState(
                                null,
                                '',
                                window.location.pathname + window.location.search
                              );
                            }
                          }}
                          label="Return to Sign In"
                          tone="navy"
                          variant="outline"
                          size="lg"
                          className="w-full sm:w-auto"
                        />
                      </div>
                    </form>
                  )}

                  {/* =========================================================
                      VIEW 0A: SINGLE-USE TOKEN PASSWORD SETUP / RESET
                     ========================================================= */}
                  {!supabaseRecoveryMode && resetTokenMode && (
                    <form onSubmit={handleTokenPasswordResetSubmit} className="space-y-4" noValidate>
                      {recoveryError && (
                        <div
                          role="alert"
                          className="p-3.5 rounded-2xl bg-[#FEE2E2] border border-[#EF4444]/40 text-[#991B1B] text-[12.5px] font-medium"
                        >
                          {recoveryError}
                        </div>
                      )}

                      {recoverySuccessMessage && (
                        <div
                          role="status"
                          className="p-3.5 rounded-2xl bg-[#DCFCE7] border border-[#22C55E]/40 text-[#14532D] text-[12.5px] font-medium leading-relaxed"
                        >
                          {recoverySuccessMessage}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label
                          htmlFor="reset-token-input"
                          className="block text-[12px] font-semibold text-[#062b42]"
                        >
                          One-Time Setup / Reset Token
                        </label>
                        <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                          <input
                            id="reset-token-input"
                            type="text"
                            required
                            placeholder="Paste your single-use setup token"
                            value={resetTokenInput}
                            onChange={e => {
                              setResetTokenInput(e.target.value);
                              setRecoveryError(null);
                            }}
                            className="text-[13px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="reset-new-password"
                          className="block text-[12px] font-semibold text-[#062b42]"
                        >
                          New Password
                        </label>
                        <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                          <input
                            id="reset-new-password"
                            type="password"
                            required
                            minLength={6}
                            autoComplete="new-password"
                            placeholder="Min. 6 characters"
                            value={resetNewPassword}
                            onChange={e => {
                              setResetNewPassword(e.target.value);
                              setRecoveryError(null);
                            }}
                            className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="reset-confirm-password"
                          className="block text-[12px] font-semibold text-[#062b42]"
                        >
                          Confirm New Password
                        </label>
                        <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                          <input
                            id="reset-confirm-password"
                            type="password"
                            required
                            minLength={6}
                            autoComplete="new-password"
                            placeholder="Re-enter password"
                            value={resetConfirmPassword}
                            onChange={e => {
                              setResetConfirmPassword(e.target.value);
                              setRecoveryError(null);
                            }}
                            className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                        <JeminiFilledButton
                          type="submit"
                          disabled={isRecoverySubmitting}
                          label={isRecoverySubmitting ? 'Updating Password...' : 'Set Password & Sign In'}
                          tone="orange"
                          variant="outline"
                          size="lg"
                          className="w-full sm:flex-1"
                        />
                        <JeminiFilledButton
                          type="button"
                          onClick={() => {
                            setResetTokenMode(false);
                            setIsForgotPasswordOpen(false);
                            setRecoveryError(null);
                            if (window.location.hash.includes('reset-token=')) {
                              window.history.replaceState(
                                null,
                                '',
                                window.location.pathname + window.location.search
                              );
                            }
                          }}
                          label="Return to Sign In"
                          tone="navy"
                          variant="outline"
                          size="lg"
                          className="w-full sm:w-auto"
                        />
                      </div>
                    </form>
                  )}

                  {/* =========================================================
                      VIEW 0: FORGOT PASSWORD RECOVERY VIEW
                     ========================================================= */}
                  {!supabaseRecoveryMode && !resetTokenMode && isForgotPasswordOpen && (
                    <form onSubmit={handleForgotPasswordSubmit} className="space-y-4" noValidate>
                      {recoveryError && (
                        <div
                          role="alert"
                          className="p-3.5 rounded-2xl bg-[#FEE2E2] border border-[#EF4444]/40 text-[#991B1B] text-[12.5px] font-medium"
                        >
                          {recoveryError}
                        </div>
                      )}

                      {recoverySuccessMessage && (
                        <div
                          role="status"
                          className="p-3.5 rounded-2xl bg-[#DCFCE7] border border-[#22C55E]/40 text-[#14532D] text-[12.5px] font-medium leading-relaxed"
                        >
                          {recoverySuccessMessage}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label
                          htmlFor="recovery-email-input"
                          className="block text-[12px] font-semibold text-[#062b42]"
                        >
                          Institutional Email Address
                        </label>
                        <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                          <input
                            id="recovery-email-input"
                            type="email"
                            required
                            autoComplete="email"
                            placeholder="name@university.edu"
                            value={recoveryEmail}
                            onChange={e => {
                              setRecoveryEmail(e.target.value);
                              setRecoveryError(null);
                            }}
                            className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                        <JeminiFilledButton
                          type="submit"
                          disabled={isRecoverySubmitting}
                          label={
                            isRecoverySubmitting
                              ? 'Submitting Request...'
                              : 'Send Recovery Instructions'
                          }
                          tone="orange"
                          variant="outline"
                          size="lg"
                          className="w-full sm:flex-1"
                        />
                        <JeminiFilledButton
                          type="button"
                          onClick={() => {
                            setIsForgotPasswordOpen(false);
                            setRecoveryError(null);
                            setRecoverySuccessMessage(null);
                          }}
                          label="Return to Sign In"
                          tone="navy"
                          variant="outline"
                          size="lg"
                          className="w-full sm:w-auto"
                        />
                      </div>

                      <div className="pt-2 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            setIsForgotPasswordOpen(false);
                            setResetTokenMode(true);
                            setRecoveryError(null);
                          }}
                          className="text-[12.5px] font-medium text-[#062b42]/75 hover:text-[#ff4a22] underline underline-offset-4 cursor-pointer transition-colors"
                        >
                          Already have a setup or reset token? Enter token
                        </button>
                      </div>
                    </form>
                  )}

                  {/* =========================================================
                      FORM A: STUDENT SIGN UP (University-Scoped)
                     ========================================================= */}
                  {!supabaseRecoveryMode &&
                    !resetTokenMode &&
                    !isForgotPasswordOpen &&
                    activePortal === 'student' &&
                    studentSubMode === 'signup' && (
                      <form
                        id="role-panel-student"
                        onSubmit={handleStudentSignupSubmit}
                        className="space-y-4"
                        noValidate
                      >
                        <div className="space-y-1.5">
                          <label
                            htmlFor="student-signup-university"
                            className="block text-[12px] font-semibold text-[#062b42]"
                          >
                            University
                          </label>
                          <div className={getInputShellClass(fieldErrors.regInstId, 'h-11 px-3.5')}>
                            <select
                              id="student-signup-university"
                              value={signupInstId}
                              onChange={e => {
                                setSignupInstId(e.target.value);
                                if (fieldErrors.regInstId) {
                                  setFieldErrors(prev => ({ ...prev, regInstId: '' }));
                                }
                              }}
                              className="w-full bg-transparent text-[13.5px] font-medium text-[#062b42] focus:outline-none cursor-pointer"
                            >
                              {availableInstitutions.length === 0 ? (
                                <option value="">
                                  No universities registered yet — Onboard via Admin tab
                                </option>
                              ) : (
                                availableInstitutions.map(inst => (
                                  <option key={inst.id} value={inst.id}>
                                    {inst.name} ({inst.code})
                                  </option>
                                ))
                              )}
                            </select>
                          </div>
                          {fieldErrors.regInstId && (
                            <p className="text-[11.5px] font-medium text-[#B91C1C]">
                              {fieldErrors.regInstId}
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="student-signup-name"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Full Name
                            </label>
                            <div
                              className={getInputShellClass(fieldErrors.regFullName, 'h-11 px-3.5')}
                            >
                              <input
                                id="student-signup-name"
                                type="text"
                                required
                                autoComplete="name"
                                aria-invalid={Boolean(fieldErrors.regFullName)}
                                aria-describedby={
                                  fieldErrors.regFullName ? 'err-student-name' : undefined
                                }
                                placeholder="e.g. Tariq Mehmood"
                                value={regFullName}
                                onChange={e => {
                                  setRegFullName(e.target.value);
                                  if (fieldErrors.regFullName) {
                                    setFieldErrors(prev => ({ ...prev, regFullName: '' }));
                                  }
                                }}
                                className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                            {fieldErrors.regFullName && (
                              <p
                                id="err-student-name"
                                className="text-[11.5px] font-medium text-[#B91C1C]"
                              >
                                {fieldErrors.regFullName}
                              </p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="student-signup-roll"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Registration / Roll Number
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.regRollNumber,
                                'h-11 px-3.5'
                              )}
                            >
                              <input
                                id="student-signup-roll"
                                type="text"
                                required
                                aria-invalid={Boolean(fieldErrors.regRollNumber)}
                                aria-describedby={
                                  fieldErrors.regRollNumber ? 'err-student-roll' : undefined
                                }
                                placeholder="e.g. 2K25-BSCS-042"
                                value={regRollNumber}
                                onChange={e => {
                                  setRegRollNumber(e.target.value);
                                  if (fieldErrors.regRollNumber) {
                                    setFieldErrors(prev => ({ ...prev, regRollNumber: '' }));
                                  }
                                }}
                                className="text-[14px] font-mono-tabular uppercase w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                            {fieldErrors.regRollNumber && (
                              <p
                                id="err-student-roll"
                                className="text-[11.5px] font-medium text-[#B91C1C]"
                              >
                                {fieldErrors.regRollNumber}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="student-signup-email"
                            className="block text-[12px] font-semibold text-[#062b42]"
                          >
                            Student Email
                          </label>
                          <div className={getInputShellClass(fieldErrors.regEmail, 'h-11 px-3.5')}>
                            <input
                              id="student-signup-email"
                              type="email"
                              required
                              autoComplete="email"
                              aria-invalid={Boolean(fieldErrors.regEmail)}
                              aria-describedby={
                                fieldErrors.regEmail ? 'err-student-email' : undefined
                              }
                              placeholder="student@university.edu"
                              value={regEmail}
                              onChange={e => {
                                setRegEmail(e.target.value);
                                if (fieldErrors.regEmail) {
                                  setFieldErrors(prev => ({ ...prev, regEmail: '' }));
                                }
                              }}
                              className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                            />
                          </div>
                          {fieldErrors.regEmail && (
                            <p
                              id="err-student-email"
                              className="text-[11.5px] font-medium text-[#B91C1C]"
                            >
                              {fieldErrors.regEmail}
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="student-signup-batch"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Academic Batch
                            </label>
                            <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                              <select
                                id="student-signup-batch"
                                value={regBatchId}
                                onChange={e => setRegBatchId(e.target.value)}
                                className="text-[13.5px] w-full bg-transparent text-[#062b42] focus:outline-none cursor-pointer"
                              >
                                {batches.map(b => (
                                  <option key={b.id} value={b.id}>
                                    {b.code} — {b.name}
                                  </option>
                                ))}
                                <option value="__custom__">+ Enter Custom Cohort Code...</option>
                              </select>
                            </div>
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="student-signup-section"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Class Section
                            </label>
                            <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                              <select
                                id="student-signup-section"
                                value={regSection}
                                onChange={e => setRegSection(e.target.value)}
                                className="text-[13.5px] w-full bg-transparent text-[#062b42] focus:outline-none cursor-pointer"
                              >
                                <option value="Section A">Section A</option>
                                <option value="Section B">Section B</option>
                                <option value="Section C">Section C</option>
                                <option value="Section D">Section D</option>
                              </select>
                            </div>
                          </div>
                        </div>

                        {regBatchId === '__custom__' && (
                          <div className="space-y-1.5">
                            <label
                              htmlFor="student-signup-custom-batch"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Custom Batch Code
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.regCustomBatchCode,
                                'h-11 px-3.5'
                              )}
                            >
                              <input
                                id="student-signup-custom-batch"
                                type="text"
                                required
                                placeholder="e.g. 2K26-BSCS"
                                value={regCustomBatchCode}
                                onChange={e => setRegCustomBatchCode(e.target.value.toUpperCase())}
                                className="text-[14px] font-mono-tabular uppercase w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                            {fieldErrors.regCustomBatchCode && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.regCustomBatchCode}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="student-signup-password"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Password
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.regPassword,
                                'h-11 px-3.5 gap-2'
                              )}
                            >
                              <input
                                id="student-signup-password"
                                type={showRegPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                autoComplete="new-password"
                                placeholder="Min. 6 characters"
                                value={regPassword}
                                onChange={e => {
                                  setRegPassword(e.target.value);
                                  if (fieldErrors.regPassword) {
                                    setFieldErrors(prev => ({ ...prev, regPassword: '' }));
                                  }
                                }}
                                className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowRegPassword(prev => !prev)}
                                aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                                aria-pressed={showRegPassword}
                                className="p-1.5 rounded-lg text-[#062b42]/65 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer shrink-0 flex items-center justify-center transition-colors"
                              >
                                {showRegPassword ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                            {fieldErrors.regPassword && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.regPassword}
                              </p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="student-signup-confirm-password"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Confirm Password
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.regConfirmPassword,
                                'h-11 px-3.5 gap-2'
                              )}
                            >
                              <input
                                id="student-signup-confirm-password"
                                type={showRegConfirmPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                autoComplete="new-password"
                                placeholder="Re-enter password"
                                value={regConfirmPassword}
                                onChange={e => {
                                  setRegConfirmPassword(e.target.value);
                                  if (fieldErrors.regConfirmPassword) {
                                    setFieldErrors(prev => ({ ...prev, regConfirmPassword: '' }));
                                  }
                                }}
                                className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowRegConfirmPassword(prev => !prev)}
                                aria-label={
                                  showRegConfirmPassword
                                    ? 'Hide confirmation password'
                                    : 'Show confirmation password'
                                }
                                aria-pressed={showRegConfirmPassword}
                                className="p-1.5 rounded-lg text-[#062b42]/65 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer shrink-0 flex items-center justify-center transition-colors"
                              >
                                {showRegConfirmPassword ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                            {fieldErrors.regConfirmPassword && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.regConfirmPassword}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="pt-2">
                          <JeminiFilledButton
                            type="submit"
                            disabled={isSubmitting}
                            label={
                              isSubmitting ? 'Creating Student Account...' : 'Create Student Account'
                            }
                            tone="orange"
                            variant="outline"
                            size="lg"
                            fullWidth
                          />
                        </div>
                      </form>
                    )}

                  {/* =========================================================
                      FORM B: FACULTY PROFILE ACTIVATION
                     ========================================================= */}
                  {!supabaseRecoveryMode &&
                    !resetTokenMode &&
                    !isForgotPasswordOpen &&
                    activePortal === 'faculty' &&
                    facultySubMode === 'activate' && (
                      <form
                        id="role-panel-faculty"
                        onSubmit={handleFacultyActivateSubmit}
                        className="space-y-4"
                        noValidate
                      >
                        <div className="space-y-1.5">
                          <label
                            htmlFor="faculty-activate-university"
                            className="block text-[12px] font-semibold text-[#062b42]"
                          >
                            University
                          </label>
                          <div className={getInputShellClass(fieldErrors.facInstId, 'h-11 px-3.5')}>
                            <select
                              id="faculty-activate-university"
                              value={facInstId}
                              onChange={e => {
                                setFacInstId(e.target.value);
                                if (fieldErrors.facInstId) {
                                  setFieldErrors(prev => ({ ...prev, facInstId: '' }));
                                }
                              }}
                              className="w-full bg-transparent text-[13.5px] font-medium text-[#062b42] focus:outline-none cursor-pointer"
                            >
                              {availableInstitutions.length === 0 ? (
                                <option value="">
                                  No universities registered yet — Onboard via Admin tab
                                </option>
                              ) : (
                                availableInstitutions.map(inst => (
                                  <option key={inst.id} value={inst.id}>
                                    {inst.name} ({inst.code})
                                  </option>
                                ))
                              )}
                            </select>
                          </div>
                          {fieldErrors.facInstId && (
                            <p className="text-[11.5px] font-medium text-[#B91C1C]">
                              {fieldErrors.facInstId}
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="faculty-activate-name"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Full Name &amp; Title
                            </label>
                            <div className={getInputShellClass(fieldErrors.facName, 'h-11 px-3.5')}>
                              <input
                                id="faculty-activate-name"
                                type="text"
                                required
                                placeholder="Dr. Sarah Chen"
                                value={facName}
                                onChange={e => {
                                  setFacName(e.target.value);
                                  if (fieldErrors.facName) {
                                    setFieldErrors(prev => ({ ...prev, facName: '' }));
                                  }
                                }}
                                className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                            {fieldErrors.facName && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.facName}
                              </p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="faculty-activate-dept"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Academic Department
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.facDepartment,
                                'h-11 px-3.5'
                              )}
                            >
                              <input
                                id="faculty-activate-dept"
                                type="text"
                                required
                                placeholder="Department of Computer Science"
                                value={facDepartment}
                                onChange={e => {
                                  setFacDepartment(e.target.value);
                                  if (fieldErrors.facDepartment) {
                                    setFieldErrors(prev => ({ ...prev, facDepartment: '' }));
                                  }
                                }}
                                className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                            {fieldErrors.facDepartment && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.facDepartment}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="faculty-activate-email"
                            className="block text-[12px] font-semibold text-[#062b42]"
                          >
                            Approved Faculty Email
                          </label>
                          <div className={getInputShellClass(fieldErrors.facEmail, 'h-11 px-3.5')}>
                            <input
                              id="faculty-activate-email"
                              type="email"
                              required
                              autoComplete="email"
                              placeholder="faculty@university.edu"
                              value={facEmail}
                              onChange={e => {
                                setFacEmail(e.target.value);
                                if (fieldErrors.facEmail) {
                                  setFieldErrors(prev => ({ ...prev, facEmail: '' }));
                                }
                              }}
                              className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                            />
                          </div>
                          {fieldErrors.facEmail && (
                            <p className="text-[11.5px] font-medium text-[#B91C1C]">
                              {fieldErrors.facEmail}
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="faculty-activate-password"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Create Password
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.facPassword,
                                'h-11 px-3.5 gap-2'
                              )}
                            >
                              <input
                                id="faculty-activate-password"
                                type={showRegPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                autoComplete="new-password"
                                placeholder="Min. 6 characters"
                                value={facPassword}
                                onChange={e => {
                                  setFacPassword(e.target.value);
                                  if (fieldErrors.facPassword) {
                                    setFieldErrors(prev => ({ ...prev, facPassword: '' }));
                                  }
                                }}
                                className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowRegPassword(prev => !prev)}
                                aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                                aria-pressed={showRegPassword}
                                className="p-1.5 rounded-lg text-[#062b42]/65 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer shrink-0 flex items-center justify-center transition-colors"
                              >
                                {showRegPassword ? (
                                  <EyeOff className="w-4 h-4 shrink-0" />
                                ) : (
                                  <Eye className="w-4 h-4 shrink-0" />
                                )}
                              </button>
                            </div>
                            {fieldErrors.facPassword && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.facPassword}
                              </p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="faculty-activate-confirm"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Confirm Password
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.facConfirmPassword,
                                'h-11 px-3.5 gap-2'
                              )}
                            >
                              <input
                                id="faculty-activate-confirm"
                                type={showRegConfirmPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                autoComplete="new-password"
                                placeholder="Re-enter password"
                                value={facConfirmPassword}
                                onChange={e => {
                                  setFacConfirmPassword(e.target.value);
                                  if (fieldErrors.facConfirmPassword) {
                                    setFieldErrors(prev => ({
                                      ...prev,
                                      facConfirmPassword: ''
                                    }));
                                  }
                                }}
                                className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowRegConfirmPassword(prev => !prev)}
                                aria-label={
                                  showRegConfirmPassword
                                    ? 'Hide confirmation password'
                                    : 'Show confirmation password'
                                }
                                aria-pressed={showRegConfirmPassword}
                                className="p-1.5 rounded-lg text-[#062b42]/65 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer shrink-0 flex items-center justify-center transition-colors"
                              >
                                {showRegConfirmPassword ? (
                                  <EyeOff className="w-4 h-4 shrink-0" />
                                ) : (
                                  <Eye className="w-4 h-4 shrink-0" />
                                )}
                              </button>
                            </div>
                            {fieldErrors.facConfirmPassword && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.facConfirmPassword}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="pt-2">
                          <JeminiFilledButton
                            type="submit"
                            disabled={isSubmitting}
                            label={
                              isSubmitting
                                ? 'Activating Faculty Profile...'
                                : 'Activate Faculty Account'
                            }
                            tone="orange"
                            variant="outline"
                            size="lg"
                            fullWidth
                          />
                        </div>
                      </form>
                    )}

                  {/* =========================================================
                      FORM C: ADMIN — ONBOARD NEW UNIVERSITY TENANT
                     ========================================================= */}
                  {!supabaseRecoveryMode &&
                    !resetTokenMode &&
                    !isForgotPasswordOpen &&
                    activePortal === 'admin' &&
                    adminSubMode === 'register-university' && (
                      <form
                        id="role-panel-admin"
                        onSubmit={handleAdminRegisterUniversitySubmit}
                        className="space-y-4"
                        noValidate
                      >
                        <div className="space-y-1.5">
                          <label
                            htmlFor="admin-univ-name"
                            className="block text-[12px] font-semibold text-[#062b42]"
                          >
                            University Name
                          </label>
                          <div className={getInputShellClass(fieldErrors.univName, 'h-11 px-3.5')}>
                            <input
                              id="admin-univ-name"
                              type="text"
                              required
                              placeholder="e.g. National Institute of Technology"
                              value={univName}
                              onChange={e => {
                                setUnivName(e.target.value);
                                if (fieldErrors.univName) {
                                  setFieldErrors(prev => ({ ...prev, univName: '' }));
                                }
                              }}
                              className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                            />
                          </div>
                          {fieldErrors.univName && (
                            <p className="text-[11.5px] font-medium text-[#B91C1C]">
                              {fieldErrors.univName}
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="admin-univ-code"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Short Code
                            </label>
                            <div className={getInputShellClass(fieldErrors.univCode, 'h-11 px-3.5')}>
                              <input
                                id="admin-univ-code"
                                type="text"
                                required
                                placeholder="NIT"
                                value={univCode}
                                onChange={e => {
                                  setUnivCode(e.target.value.toUpperCase());
                                  if (fieldErrors.univCode) {
                                    setFieldErrors(prev => ({ ...prev, univCode: '' }));
                                  }
                                }}
                                className="text-[14px] font-mono-tabular uppercase w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                            {fieldErrors.univCode && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.univCode}
                              </p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="admin-univ-campus"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Campus Name
                            </label>
                            <div className={getInputShellClass(false, 'h-11 px-3.5')}>
                              <input
                                id="admin-univ-campus"
                                type="text"
                                required
                                placeholder="Main Engineering Campus"
                                value={univCampus}
                                onChange={e => setUnivCampus(e.target.value)}
                                className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="admin-registrar-name"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Administrator Name
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.adminFullName,
                                'h-11 px-3.5'
                              )}
                            >
                              <input
                                id="admin-registrar-name"
                                type="text"
                                required
                                placeholder="Dr. Katherine Vance"
                                value={adminFullName}
                                onChange={e => {
                                  setAdminFullName(e.target.value);
                                  if (fieldErrors.adminFullName) {
                                    setFieldErrors(prev => ({ ...prev, adminFullName: '' }));
                                  }
                                }}
                                className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                            {fieldErrors.adminFullName && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.adminFullName}
                              </p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="admin-official-email"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Official Registrar Email
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.adminOfficialEmail,
                                'h-11 px-3.5'
                              )}
                            >
                              <input
                                id="admin-official-email"
                                type="email"
                                required
                                autoComplete="email"
                                placeholder="registrar@nit.edu"
                                value={adminOfficialEmail}
                                onChange={e => {
                                  setAdminOfficialEmail(e.target.value);
                                  if (fieldErrors.adminOfficialEmail) {
                                    setFieldErrors(prev => ({
                                      ...prev,
                                      adminOfficialEmail: ''
                                    }));
                                  }
                                }}
                                className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                            </div>
                            {fieldErrors.adminOfficialEmail && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.adminOfficialEmail}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="admin-reg-password"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Password
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.adminRegPassword,
                                'h-11 px-3.5 gap-2'
                              )}
                            >
                              <input
                                id="admin-reg-password"
                                type={showRegPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                autoComplete="new-password"
                                placeholder="Min. 6 characters"
                                value={adminRegPassword}
                                onChange={e => {
                                  setAdminRegPassword(e.target.value);
                                  if (fieldErrors.adminRegPassword) {
                                    setFieldErrors(prev => ({ ...prev, adminRegPassword: '' }));
                                  }
                                }}
                                className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowRegPassword(prev => !prev)}
                                aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                                aria-pressed={showRegPassword}
                                className="p-1.5 rounded-lg text-[#062b42]/65 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer shrink-0 flex items-center justify-center transition-colors"
                              >
                                {showRegPassword ? (
                                  <EyeOff className="w-4 h-4 shrink-0" />
                                ) : (
                                  <Eye className="w-4 h-4 shrink-0" />
                                )}
                              </button>
                            </div>
                            {fieldErrors.adminRegPassword && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.adminRegPassword}
                              </p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <label
                              htmlFor="admin-reg-confirm-password"
                              className="block text-[12px] font-semibold text-[#062b42]"
                            >
                              Confirm Password
                            </label>
                            <div
                              className={getInputShellClass(
                                fieldErrors.adminRegConfirmPassword,
                                'h-11 px-3.5 gap-2'
                              )}
                            >
                              <input
                                id="admin-reg-confirm-password"
                                type={showRegConfirmPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                autoComplete="new-password"
                                placeholder="Re-enter password"
                                value={adminRegConfirmPassword}
                                onChange={e => {
                                  setAdminRegConfirmPassword(e.target.value);
                                  if (fieldErrors.adminRegConfirmPassword) {
                                    setFieldErrors(prev => ({
                                      ...prev,
                                      adminRegConfirmPassword: ''
                                    }));
                                  }
                                }}
                                className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowRegConfirmPassword(prev => !prev)}
                                aria-label={
                                  showRegConfirmPassword
                                    ? 'Hide confirmation password'
                                    : 'Show confirmation password'
                                }
                                aria-pressed={showRegConfirmPassword}
                                className="p-1.5 rounded-lg text-[#062b42]/65 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer shrink-0 flex items-center justify-center transition-colors"
                              >
                                {showRegConfirmPassword ? (
                                  <EyeOff className="w-4 h-4 shrink-0" />
                                ) : (
                                  <Eye className="w-4 h-4 shrink-0" />
                                )}
                              </button>
                            </div>
                            {fieldErrors.adminRegConfirmPassword && (
                              <p className="text-[11.5px] font-medium text-[#B91C1C]">
                                {fieldErrors.adminRegConfirmPassword}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="pt-2">
                          <JeminiFilledButton
                            type="submit"
                            disabled={isSubmitting}
                            label={
                              isSubmitting
                                ? 'Provisioning University Workspace...'
                                : 'Provision University Workspace'
                            }
                            tone="orange"
                            variant="outline"
                            size="lg"
                            fullWidth
                          />
                        </div>
                      </form>
                    )}

                  {/* =========================================================
                      FORM D: SIGN-IN FORM (With Real-Time University Detection)
                     ========================================================= */}
                  {!supabaseRecoveryMode && !resetTokenMode && !isForgotPasswordOpen && !isMultiColumnForm && (
                    <form
                      id={`role-panel-${activePortal}`}
                      onSubmit={handleLoginSubmit}
                      className="space-y-4"
                      noValidate
                    >
                      <div className="space-y-1.5">
                        <label
                          htmlFor="signin-email-input"
                          className="block text-[12px] font-semibold text-[#062b42]"
                        >
                          {activePortal === 'student'
                            ? 'Student Email'
                            : activePortal === 'br'
                            ? 'Batch Representative Email'
                            : activePortal === 'faculty'
                            ? 'Faculty Email'
                            : 'Administrator Email'}
                        </label>

                        <div
                          className={getInputShellClass(fieldErrors.loginEmail, 'h-12 px-4')}
                        >
                          <input
                            id="signin-email-input"
                            type="email"
                            required
                            autoComplete="username"
                            aria-invalid={Boolean(fieldErrors.loginEmail)}
                            aria-describedby="signin-university-detection-feedback"
                            placeholder={
                              activePortal === 'student'
                                ? 'student@university.edu'
                                : activePortal === 'br'
                                ? 'br.cohort@university.edu'
                                : activePortal === 'faculty'
                                ? 'instructor@university.edu'
                                : 'registrar@university.edu'
                            }
                            value={loginEmail}
                            onChange={e => {
                              setLoginEmail(e.target.value);
                              if (fieldErrors.loginEmail) {
                                setFieldErrors(prev => ({ ...prev, loginEmail: '' }));
                              }
                            }}
                            className="text-[14px] w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                          />
                        </div>

                        {fieldErrors.loginEmail && (
                          <p className="text-[11.5px] font-medium text-[#B91C1C]">
                            {fieldErrors.loginEmail}
                          </p>
                        )}

                        {/* Real-Time University Detection Feedback */}
                        {universityDetection.status !== 'idle' && (
                          <div
                            id="signin-university-detection-feedback"
                            aria-live="polite"
                            className="pt-1"
                          >
                            {universityDetection.status === 'detecting' && (
                              <div className="flex items-center gap-2 text-[11.5px] text-[#062b42]/70">
                                <span className="w-2 h-2 rounded-full bg-[#ff4a22] animate-pulse shrink-0" />
                                <span>
                                  Detecting workspace for{' '}
                                  <span className="font-mono-tabular font-semibold text-[#062b42]">
                                    @{universityDetection.domain}
                                  </span>
                                  ...
                                </span>
                              </div>
                            )}

                            {universityDetection.status === 'detected' && (
                              <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#14532D] bg-[#DCFCE7]/75 border border-[#22C55E]/30 rounded-xl px-3 py-1.5">
                                <span className="inline-flex items-center gap-2 min-w-0 truncate">
                                  <span className="w-2 h-2 rounded-full bg-[#16A34A] shrink-0" />
                                  <span className="font-semibold truncate">
                                    {universityDetection.institutionName}
                                  </span>
                                </span>
                                {universityDetection.institutionCode && (
                                  <span className="font-mono-tabular font-semibold rounded-full bg-[#062b42] text-[#c9fcff] px-2.5 py-0.5 text-[10px] shrink-0">
                                    {universityDetection.institutionCode}
                                  </span>
                                )}
                              </div>
                            )}

                            {universityDetection.status === 'unrecognized' && (
                              <div className="flex items-center gap-2 text-[11.5px] text-[#92400E] bg-[#FEF3C7]/75 border border-[#F59E0B]/35 rounded-xl px-3 py-1.5">
                                <span className="w-2 h-2 rounded-full bg-[#D97706] shrink-0" />
                                <span>
                                  Unrecognized workspace domain{' '}
                                  <span className="font-mono-tabular font-semibold">
                                    @{universityDetection.domain}
                                  </span>
                                </span>
                              </div>
                            )}

                            {universityDetection.status === 'unsupported' && (
                              <div className="flex items-center gap-2 text-[11.5px] text-[#991B1B] bg-[#FEE2E2]/80 border border-[#EF4444]/35 rounded-xl px-3 py-1.5">
                                <span className="w-2 h-2 rounded-full bg-[#DC2626] shrink-0" />
                                <span>
                                  Use your university email instead of{' '}
                                  <span className="font-mono-tabular font-semibold">
                                    @{universityDetection.domain}
                                  </span>
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Password Input + Eye Visibility Toggle */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="signin-password-input"
                            className="block text-[12px] font-semibold text-[#062b42]"
                          >
                            Password
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setRecoveryEmail(loginEmail);
                              setRecoveryError(null);
                              setRecoverySuccessMessage(null);
                              setIsForgotPasswordOpen(true);
                            }}
                            className="text-[12px] font-semibold text-[#ff4a22] hover:text-[#062b42] hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#062b42] rounded px-1 py-0.5 cursor-pointer transition-colors"
                          >
                            Forgot password?
                          </button>
                        </div>

                        <div
                          className={getInputShellClass(
                            fieldErrors.loginPassword,
                            'h-12 px-4 gap-2.5'
                          )}
                        >
                          <input
                            id="signin-password-input"
                            type={showSignInPassword ? 'text' : 'password'}
                            required
                            autoComplete="current-password"
                            aria-invalid={Boolean(fieldErrors.loginPassword)}
                            aria-describedby={
                              fieldErrors.loginPassword ? 'err-signin-password' : undefined
                            }
                            placeholder="Enter your password"
                            value={loginPassword}
                            onChange={e => {
                              setLoginPassword(e.target.value);
                              if (fieldErrors.loginPassword) {
                                setFieldErrors(prev => ({ ...prev, loginPassword: '' }));
                              }
                            }}
                            className="text-[14px] font-mono-tabular w-full bg-transparent text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSignInPassword(prev => !prev)}
                            className="p-1.5 rounded-lg text-[#062b42]/65 hover:text-[#062b42] hover:bg-[#f9f0e5] focus-visible:outline-2 focus-visible:outline-[#062b42] cursor-pointer shrink-0 flex items-center justify-center transition-colors"
                            aria-label={showSignInPassword ? 'Hide password' : 'Show password'}
                            aria-pressed={showSignInPassword}
                          >
                            {showSignInPassword ? (
                              <EyeOff className="w-4 h-4 shrink-0" />
                            ) : (
                              <Eye className="w-4 h-4 shrink-0" />
                            )}
                          </button>
                        </div>

                        {fieldErrors.loginPassword && (
                          <p
                            id="err-signin-password"
                            className="text-[11.5px] font-medium text-[#B91C1C]"
                          >
                            {fieldErrors.loginPassword}
                          </p>
                        )}
                      </div>

                      {/* Primary Role-Specific Submit CTA */}
                      <div className="pt-2">
                        <JeminiFilledButton
                          type="submit"
                          disabled={isSubmitting}
                          label={
                            isSubmitting
                              ? 'Signing In...'
                              : activePortal === 'student'
                              ? 'Sign In as Student'
                              : activePortal === 'br'
                              ? 'Sign In as Batch Representative'
                              : activePortal === 'faculty'
                              ? 'Sign In as Faculty'
                              : 'Sign In as Admin'
                          }
                          tone="orange"
                          variant="outline"
                          size="lg"
                          fullWidth
                        />
                      </div>
                    </form>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.section>
        </div>
      </main>

      {/* Subtle Institutional Footer Strip */}
      <footer className="max-w-[1220px] w-full mx-auto flex flex-wrap items-center justify-between gap-3 pt-2 text-[12px] text-[#062b42]/65">
        <span>SmartGrid AI — Academic Timetable Optimization Platform</span>
        <span className="inline-flex items-center gap-1.5">
          <FlowerMark className="w-3 h-3 text-[#ff4a22]" />
          <span>Role-verified institutional authentication</span>
        </span>
      </footer>
    </div>
  );
};
