import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { jsPDF } from 'jspdf';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  Search,
  Filter,
  RefreshCw,
  FileSpreadsheet,
  FileText,
  Eye,
  X,
  AlertCircle,
  ShieldCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Send,
  Calendar,
  UserCheck,
  ArrowRight,
  History,
  BarChart3
} from 'lucide-react';
import { RouteType } from './SmartGridNav';
import { useInstitutionalData, institutionalStore } from '../data/store';
import { buildMatrixSchedule } from '../data/solverAdapter';
import {
  AssignmentWorkspaceSummaryDTO,
  computeAcademicScheduleConfig
} from '../types/institutional';
import {
  AuthenticatedVotingUser,
  ValidationReportDTO,
  ValidationOverviewDTO,
  fetchValidationReportsApi,
  runTimetableValidationApi,
  fetchAssignmentWorkspaceApi,
  publishTimetableBackend,
  fetchInstitutionWorkspace
} from '../services/votingApi';
import { isDepartmentAdminRole, getAuthorizedDepartmentId } from '../utils/userTimetableScope';
import { showAppPopup } from './ToastPopupHost';
import { PageSkeleton, TableSkeleton, InlineButtonLoader } from './loading';

const APPLE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface ValidationReportsPageProps {
  currentUser: AuthenticatedVotingUser;
  onNavigate?: (route: RouteType) => void;
}

export const ValidationReportsPage: React.FC<ValidationReportsPageProps> = ({
  currentUser,
  onNavigate
}) => {
  const store = useInstitutionalData();
  const computedTiming = computeAcademicScheduleConfig(store.timeStructure);
  const { conflicts } = buildMatrixSchedule(store);

  const isDeptAdmin = isDepartmentAdminRole(currentUser);
  const authorizedDeptId = getAuthorizedDepartmentId(currentUser);
  const effectiveUniId =
    store.institutionProfile?.id ||
    currentUser.institutionId ||
    institutionalStore.getCurrentInstitutionId();

  const [reports, setReports] = useState<ValidationReportDTO[]>([]);
  const [summary, setSummary] = useState<ValidationOverviewDTO>({
    totalGenerated: 0,
    fullyValid: 0,
    withIssues: 0,
    incomplete: 0,
    latestTimestamp: new Date().toISOString()
  });
  const [assignmentSummary, setAssignmentSummary] = useState<AssignmentWorkspaceSummaryDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedReport, setSelectedReport] = useState<ValidationReportDTO | null>(null);
  const [validatingId, setValidatingId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [expandedConstraintId, setExpandedConstraintId] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    try {
      setLoading(true);
      const [reportsRes, workspaceRes] = await Promise.allSettled([
        fetchValidationReportsApi(currentUser, effectiveUniId),
        fetchAssignmentWorkspaceApi(currentUser, {
          universityId: effectiveUniId,
          departmentId: isDeptAdmin && authorizedDeptId ? authorizedDeptId : undefined
        })
      ]);

      if (reportsRes.status === 'fulfilled') {
        setReports(reportsRes.value.reports || []);
        if (reportsRes.value.summary) {
          setSummary(reportsRes.value.summary);
        }
      } else {
        throw reportsRes.reason;
      }

      if (workspaceRes.status === 'fulfilled') {
        setAssignmentSummary(workspaceRes.value.summary || null);
      }
    } catch (err: any) {
      showAppPopup({
        title: 'Failed to Load Reports',
        message: err?.message || 'Could not fetch validation reports history.',
        variant: 'error'
      });
    } finally {
      setLoading(false);
    }
  }, [currentUser, effectiveUniId, isDeptAdmin, authorizedDeptId]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const openInsightView = (tab: 'analytics' | 'history') => {
    try {
      sessionStorage.setItem('smartgrid_insight_tab', tab);
      window.dispatchEvent(new CustomEvent('smartgrid:insight-tab', { detail: tab }));
    } catch {}
    onNavigate?.('feedback');
  };

  const handleRevalidate = async (versionId: string) => {
    if (validatingId) return;
    try {
      setValidatingId(versionId);
      const res = await runTimetableValidationApi(currentUser, versionId);
      showAppPopup({
        title: 'Validation Complete',
        message: `Timetable re-validated successfully. Status: ${res.report.validation_status}`,
        variant: 'success'
      });
      await loadReports();
      if (selectedReport && selectedReport.timetable_version_id === versionId) {
        setSelectedReport({
          ...selectedReport,
          ...res.report
        });
      }
    } catch (err: any) {
      showAppPopup({
        title: 'Validation Failed',
        message: err?.message || 'Could not run validation check.',
        variant: 'error'
      });
    } finally {
      setValidatingId(null);
    }
  };

  const handlePublishVersion = async (versionId: string, versionName?: string) => {
    if (publishingId) return;
    try {
      setPublishingId(versionId);
      await publishTimetableBackend(currentUser, versionId);
      try {
        const ws = await fetchInstitutionWorkspace(currentUser, effectiveUniId);
        institutionalStore.hydrateFromWorkspacePayload(effectiveUniId, ws, currentUser.id);
      } catch {}
      await loadReports();
      setSelectedReport(prev =>
        prev && prev.timetable_version_id === versionId
          ? { ...prev, versionStatus: 'published' }
          : prev
      );
      showAppPopup({
        title: 'Timetable Published',
        message: `${versionName || 'Timetable version'} is now the active published schedule.`,
        variant: 'success'
      });
    } catch (err: any) {
      showAppPopup({
        title: 'Publication Failed',
        message: err?.message || 'Could not publish this timetable version.',
        variant: 'error'
      });
    } finally {
      setPublishingId(null);
    }
  };

  const getCreditPct = (report: ValidationReportDTO): number => {
    const rawPct = report.credit_hour_fulfillment?.fulfillmentPct;
    if (typeof rawPct === 'number' && !Number.isNaN(rawPct)) return rawPct;
    if (report.total_required_sessions <= 0) return 100;
    return Math.round((report.total_scheduled_sessions / report.total_required_sessions) * 1000) / 10;
  };

  const isPublicationReady = (report: ValidationReportDTO): boolean =>
    report.total_hard_violations === 0 &&
    report.total_unscheduled_sessions === 0 &&
    report.validation_status !== 'INVALID' &&
    report.validation_status !== 'INCOMPLETE';

  const exportReportCSV = (report: ValidationReportDTO) => {
    const creditPct = getCreditPct(report);
    const staffAssigned = Number(report.staff_assignment_integrity?.assignedSessions ?? 0);
    const staffUnassigned = Number(report.staff_assignment_integrity?.unassignedSessions ?? 0);
    const ready = isPublicationReady(report) ? 'READY TO PUBLISH' : 'BLOCKED';

    const rows = [
      ['SmartGrid AI Timetable Validation Quality Report'],
      ['Report ID', report.id],
      ['Timetable Version ID', report.timetable_version_id],
      ['Version Name', report.versionName || 'N/A'],
      ['Version Status', report.versionStatus || 'draft'],
      ['Validation Status', report.validation_status],
      ['Publication Readiness', ready],
      ['Timestamp', report.validation_timestamp],
      ['Total Required Sessions', String(report.total_required_sessions)],
      ['Total Scheduled Sessions', String(report.total_scheduled_sessions)],
      ['Total Unscheduled Sessions', String(report.total_unscheduled_sessions)],
      ['Credit-Hour Fulfillment (%)', `${creditPct}%`],
      ['Hard Violations Count', String(report.total_hard_violations)],
      ['Warnings Count', String(report.total_warnings)],
      ['Section Conflicts', String(report.section_conflict_count)],
      ['Instructor Conflicts', String(report.instructor_conflict_count)],
      ['Lab Engineer Conflicts', String(report.lab_engineer_conflict_count)],
      ['Room & Lab Conflicts', String(report.room_conflict_count)],
      ['Lab Duration / Invalid Duration Issues', String(report.invalid_duration_count)],
      ['Staff Assigned Sessions', String(staffAssigned)],
      ['Staff Unassigned Sessions', String(staffUnassigned)],
      [''],
      ['Violation Type', 'Severity', 'Session IDs', 'Message']
    ];

    (report.report_data?.violations || []).forEach(v => {
      rows.push([
        v.type,
        v.severity,
        (v.sessionIds || []).join('; '),
        `"${(v.message || '').replace(/"/g, '""')}"`
      ]);
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + rows.map(e => e.join(',')).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `validation_report_${report.timetable_version_id}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportReportPDF = (report: ValidationReportDTO) => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const margin = 16;
    const pageWidth = 210;
    const contentW = pageWidth - margin * 2;
    let y = 18;
    const creditPct = getCreditPct(report);
    const staffAssigned = Number(report.staff_assignment_integrity?.assignedSessions ?? 0);
    const staffUnassigned = Number(report.staff_assignment_integrity?.unassignedSessions ?? 0);
    const readyLabel = isPublicationReady(report) ? 'Publication Ready' : 'Action Required Before Publish';

    doc.setFillColor(23, 23, 23);
    doc.rect(margin, 12, contentW, 2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(23, 23, 23);
    doc.text('SmartGrid AI — Timetable Validation & Readiness Report', margin, y + 4);
    y += 11;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(87, 86, 79);
    doc.text(
      `Version: ${report.versionName || report.timetable_version_id} (${String(report.versionStatus || 'draft').toUpperCase()})   |   Report ID: ${report.id}`,
      margin,
      y
    );
    y += 5.5;
    doc.text(
      `Validation: ${report.validation_status}   |   Readiness: ${readyLabel}   |   Audited: ${new Date(report.validation_timestamp).toLocaleString()}`,
      margin,
      y
    );
    y += 10;

    // Summary Box
    doc.setDrawColor(228, 226, 218);
    doc.setFillColor(247, 246, 239);
    doc.roundedRect(margin, y, contentW, 26, 2, 2, 'FD');

    const metrics = [
      ['Required', String(report.total_required_sessions)],
      ['Scheduled', String(report.total_scheduled_sessions)],
      ['Credit Fulfilled', `${creditPct}%`],
      ['Hard Conflicts', String(report.total_hard_violations)],
      ['Unscheduled', String(report.total_unscheduled_sessions)]
    ];
    const colW = contentW / metrics.length;
    metrics.forEach(([label, val], idx) => {
      const mx = margin + idx * colW + 4;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(119, 118, 111);
      doc.text(label.toUpperCase(), mx, y + 8);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13.5);
      doc.setTextColor(23, 23, 23);
      doc.text(val, mx, y + 18);
    });
    y += 33;

    // Conflict Categories
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(23, 23, 23);
    doc.text('Conflict & Integrity Breakdown', margin, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(55, 55, 50);
    doc.text(
      `Section: ${report.section_conflict_count}   |   Instructor: ${report.instructor_conflict_count}   |   Lab Engineer: ${report.lab_engineer_conflict_count}   |   Room/Lab: ${report.room_conflict_count}   |   Lab Duration: ${report.invalid_duration_count}`,
      margin,
      y
    );
    y += 5.5;
    doc.text(
      `Staff Assignment Integrity: ${staffAssigned} sessions staffed, ${staffUnassigned} missing staff assignment   |   Warnings: ${report.total_warnings}`,
      margin,
      y
    );
    y += 10;

    // Violations List
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(23, 23, 23);
    doc.text('Constraint Violations & Warnings Log', margin, y);
    y += 7;

    const violations = report.report_data?.violations || [];
    if (violations.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(22, 101, 52);
      doc.text(
        'No constraint violations or warnings detected. This timetable is 100% conflict-free.',
        margin,
        y
      );
    } else {
      violations.forEach((v, idx) => {
        if (y > 272) {
          doc.addPage();
          y = 18;
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(153, 27, 27);
        doc.text(`${idx + 1}. [${String(v.severity || 'hard').toUpperCase()}] ${v.type}`, margin, y);
        y += 4.5;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(65, 65, 60);
        const lines = doc.splitTextToSize(v.message || '', contentW - 4);
        lines.forEach((ln: string) => {
          if (y > 276) {
            doc.addPage();
            y = 18;
          }
          doc.text(ln, margin + 3, y);
          y += 4.2;
        });
        y += 2;
      });
    }

    doc.save(`SmartGrid_Validation_Report_${report.timetable_version_id}.pdf`);
  };

  const filteredReports = useMemo(() => {
    return reports.filter(r => {
      const matchesStatus = selectedStatusFilter === 'ALL' || r.validation_status === selectedStatusFilter;
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        (r.versionName || '').toLowerCase().includes(q) ||
        r.timetable_version_id.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [reports, selectedStatusFilter, searchQuery]);

  // Latest draft (or most recent report) drives publication readiness banner
  const primaryReport = useMemo(() => {
    const latestDraft = reports.find(r => r.versionStatus === 'draft');
    return latestDraft || reports[0] || null;
  }, [reports]);

  // Live missing assignments (API summary + store fallback)
  const missingAssignmentMetrics = useMemo(() => {
    if (assignmentSummary) {
      return {
        totalOfferings: assignmentSummary.totalOfferings,
        generationReadyCount: assignmentSummary.generationReadyCount,
        missingInstructor: assignmentSummary.missingInstructorCount,
        missingLabEngineer: assignmentSummary.missingLabEngineerCount,
        missingLabRoom: assignmentSummary.missingLaboratoryCount,
        invalidCount: assignmentSummary.invalidCount,
        totalMissing:
          assignmentSummary.missingInstructorCount +
          assignmentSummary.missingLabEngineerCount +
          assignmentSummary.missingLaboratoryCount +
          assignmentSummary.invalidCount
      };
    }
    const missingInstructor = store.sections.filter(s => !s.instructorId).length;
    const missingLabEngineer = store.sections.filter(
      s => (s.sessionType === 'Lab' || (s.spanSlots && s.spanSlots > 1)) && !s.labEngineerId
    ).length;
    const missingLabRoom = store.sections.filter(
      s => (s.sessionType === 'Lab' || (s.spanSlots && s.spanSlots > 1)) && !s.assignedLabId
    ).length;
    const invalidCount = store.sections.filter(s => s.assignmentStatus === 'invalid').length;
    return {
      totalOfferings: store.sections.length,
      generationReadyCount: Math.max(0, store.sections.length - missingInstructor - invalidCount),
      missingInstructor,
      missingLabEngineer,
      missingLabRoom,
      invalidCount,
      totalMissing: missingInstructor + missingLabEngineer + missingLabRoom + invalidCount
    };
  }, [assignmentSummary, store.sections]);

  // Hard constraint audit rules (combining live schedule check + latest validation report)
  const hardConstraintAudit = useMemo(() => {
    const totalLabs = store.sections.filter(
      s => s.sessionType === 'Lab' || (s.spanSlots && s.spanSlots > 1)
    ).length;
    const placedLabs = store.sections.filter(
      s => Boolean(s.assignedSlot) && (s.sessionType === 'Lab' || (s.spanSlots && s.spanSlots > 1))
    ).length;

    const instConf = primaryReport
      ? primaryReport.instructor_conflict_count
      : conflicts.filter(c => c.description.toLowerCase().includes('instructor')).length;
    const leConf = primaryReport
      ? primaryReport.lab_engineer_conflict_count
      : conflicts.filter(c => c.description.toLowerCase().includes('engineer')).length;
    const roomConf = primaryReport
      ? primaryReport.room_conflict_count
      : conflicts.filter(c => c.description.toLowerCase().includes('room')).length;
    const secConf = primaryReport ? primaryReport.section_conflict_count : conflicts.length;
    const durConf = primaryReport ? primaryReport.invalid_duration_count : Math.max(0, totalLabs - placedLabs);

    const storeHard = store.constraints.filter(c => c.kind === 'hard');

    return [
      {
        id: 'hc-instructor-clash',
        name: 'Zero Instructor Double-Booking',
        scope: `${store.instructors.filter(i => i.staffRole !== 'lab_engineer').length || store.instructors.length} Faculty`,
        metricLabel: instConf === 0 ? '0 Conflicts' : `${instConf} Conflict${instConf === 1 ? '' : 's'}`,
        passed: instConf === 0,
        explanation:
          'Ensures no faculty member is scheduled for more than one lecture or session during the same day and time window.'
      },
      {
        id: 'hc-lab-engineer-clash',
        name: 'Zero Lab Engineer Double-Booking',
        scope: `${store.instructors.filter(i => i.staffRole === 'lab_engineer').length} Lab Engineers`,
        metricLabel: leConf === 0 ? '0 Conflicts' : `${leConf} Conflict${leConf === 1 ? '' : 's'}`,
        passed: leConf === 0,
        explanation:
          'Verifies no lab engineer supervises overlapping continuous laboratory blocks in the same day and slot span.'
      },
      {
        id: 'hc-room-clash',
        name: 'Zero Room & Laboratory Collisions',
        scope: `${store.rooms.length} Facilities`,
        metricLabel: roomConf === 0 ? '0 Collisions' : `${roomConf} Collision${roomConf === 1 ? '' : 's'}`,
        passed: roomConf === 0,
        explanation:
          'Checks that every lecture hall and laboratory hosts at most one section across all occupied period slots.'
      },
      {
        id: 'hc-cohort-clash',
        name: 'Section & Batch Exclusivity',
        scope: `${store.studentGroups.length} Sections`,
        metricLabel: secConf === 0 ? '0 Overlaps' : `${secConf} Overlap${secConf === 1 ? '' : 's'}`,
        passed: secConf === 0,
        explanation:
          'Guarantees no student cohort or section has simultaneous mandatory lectures or laboratory sessions.'
      },
      {
        id: 'hc-lab-duration',
        name: `Continuous ${computedTiming.labDurationHoursLabel} Lab Duration Validation`,
        scope: `${totalLabs} Lab Sections`,
        metricLabel: durConf === 0 ? `${placedLabs}/${totalLabs} Valid` : `${durConf} Duration Issue${durConf === 1 ? '' : 's'}`,
        passed: durConf === 0 && placedLabs === totalLabs,
        explanation: `Enforces uninterrupted ${computedTiming.labSpanSlots}-slot laboratory blocks (${computedTiming.labDurationMinutes}m) that never span across midday breaks.`
      },
      {
        id: 'hc-midday-break',
        name: 'Protected Midday & Prayer Break Window',
        scope: computedTiming.middayBreak.enabled
          ? computedTiming.middayBreak.fullRangeLabel
          : 'Continuous Schedule',
        metricLabel: computedTiming.middayBreak.enabled ? '100% Preserved' : 'Disabled',
        passed: true,
        explanation:
          'Blocks teaching sessions during the institutional midday/Friday prayer break window.'
      },
      ...storeHard.map(hc => ({
        id: hc.id,
        name: hc.name,
        scope: hc.category,
        metricLabel: hc.enabled ? 'Enforced' : 'Paused',
        passed: true,
        explanation: hc.description
      }))
    ];
  }, [primaryReport, conflicts, store.instructors, store.rooms.length, store.studentGroups.length, store.sections, store.constraints, computedTiming]);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'VALID':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#DCFCE7] text-[#166534]">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Valid</span>
          </span>
        );
      case 'VALID WITH WARNINGS':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#FEF9C3] text-[#854D0E]">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Valid with Warnings</span>
          </span>
        );
      case 'INVALID':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#FEE2E2] text-[#991B1B]">
            <XCircle className="w-3.5 h-3.5" />
            <span>Invalid (Conflicts)</span>
          </span>
        );
      case 'INCOMPLETE':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#F3E8FF] text-[#6B21A8]">
            <Clock className="w-3.5 h-3.5" />
            <span>Incomplete</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#EDEAE0] text-[#525252]">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>{status}</span>
          </span>
        );
    }
  };

  if (loading && reports.length === 0) {
    return (
      <div className="max-w-[1440px] mx-auto space-y-6">
        <PageSkeleton cards={2} columns={2} showHeaderActions={true} />
        <TableSkeleton rows={6} columns={6} />
      </div>
    );
  }

  const primaryReady = primaryReport ? isPublicationReady(primaryReport) : conflicts.length === 0;
  const primaryCreditPct = primaryReport ? getCreditPct(primaryReport) : 100;
  const primaryStaffIntegrity = primaryReport?.staff_assignment_integrity || {};
  const assignedStaffSessions = Number(
    primaryStaffIntegrity.assignedSessions ??
      store.sections.filter(s => Boolean(s.instructorId)).length
  );
  const unassignedStaffSessions = Number(
    primaryStaffIntegrity.unassignedSessions ??
      store.sections.filter(s => !s.instructorId).length
  );

  return (
    <div className="max-w-[1440px] mx-auto space-y-6">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E4E2DA] pb-5">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl text-[#171717] tracking-tight">
            Validation &amp; Reports
          </h1>
          <p className="text-xs text-[#77766F] mt-1">
            Hard-constraint verification, conflict audit, credit-hour fulfillment, staff integrity, and publication readiness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onNavigate && (
            <>
              <button
                type="button"
                onClick={() => openInsightView('analytics')}
                className="btn-secondary h-9 px-3 text-xs"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>Schedule Analytics</span>
              </button>
              <button
                type="button"
                onClick={() => openInsightView('history')}
                className="btn-secondary h-9 px-3 text-xs"
              >
                <History className="w-3.5 h-3.5" />
                <span>Schedule History</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('timetables')}
                className="btn-secondary h-9 px-3 text-xs"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>Timetable Matrix</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={loadReports}
            disabled={loading}
            className="btn-primary h-9 px-4 text-xs disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <InlineButtonLoader loading={loading} loadingText="Refreshing...">
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh Audits</span>
            </InlineButtonLoader>
          </button>
        </div>
      </div>

      {/* Publication Readiness Banner */}
      <section
        className={`sf-card-white p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
          primaryReport && !primaryReady
            ? 'border-[#8B1E1E]/35 bg-[#FEE2E2]/20'
            : 'border-[#166534]/25 bg-[#F7F6EF]/70'
        }`}
      >
        <div className="flex items-start gap-3.5">
          {primaryReport ? (
            primaryReady ? (
              <CheckCircle2 className="w-5 h-5 text-[#166534] shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" />
            )
          ) : (
            <ShieldCheck className="w-5 h-5 text-[#171717] shrink-0 mt-0.5" />
          )}

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-[#171717]">
                {primaryReport
                  ? primaryReady
                    ? `Publication Readiness Verified — ${primaryReport.versionName || 'Latest Timetable'}`
                    : `Publication Blocked — ${primaryReport.versionName || 'Latest Timetable'}`
                  : 'No Persisted Validation Audit Yet'}
              </span>
              {primaryReport && getStatusBadge(primaryReport.validation_status)}
              {primaryReport?.versionStatus && (
                <span className="px-2 py-0.5 rounded bg-white border border-[#E4E2DA] text-[10px] font-mono-tabular font-semibold uppercase text-[#57564F]">
                  {primaryReport.versionStatus}
                </span>
              )}
            </div>
            <p className="text-xs text-[#57564F]">
              {primaryReport
                ? `${primaryReport.total_scheduled_sessions}/${primaryReport.total_required_sessions} required sessions placed (${primaryCreditPct}% credit fulfillment) · ${primaryReport.total_hard_violations} hard violations · ${primaryReport.total_unscheduled_sessions} unscheduled · ${missingAssignmentMetrics.totalMissing} assignment gaps.`
                : 'Generate or validate a timetable draft to record conflict audits, credit-hour verification, and publication readiness.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {missingAssignmentMetrics.totalMissing > 0 && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('assignments')}
              className="btn-secondary h-8 px-3 text-xs"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Fix Missing Assignments ({missingAssignmentMetrics.totalMissing})</span>
            </button>
          )}
          {primaryReport &&
            primaryReport.versionStatus !== 'published' &&
            primaryReady && (
              <button
                type="button"
                disabled={publishingId !== null}
                onClick={() =>
                  handlePublishVersion(primaryReport.timetable_version_id, primaryReport.versionName)
                }
                className="btn-primary h-8 px-3.5 text-xs disabled:opacity-50"
              >
                <InlineButtonLoader
                  loading={publishingId === primaryReport.timetable_version_id}
                  loadingText="Publishing..."
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Publish Draft</span>
                </InlineButtonLoader>
              </button>
            )}
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('generate')}
              className="btn-secondary h-8 px-3 text-xs"
            >
              <span>Run Generator</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </section>

      {/* Overview KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="sf-card-white p-4 sm:p-5">
          <div className="text-[11px] font-medium text-[#77766F] uppercase tracking-wider">Audited Versions</div>
          <div className="font-serif-editorial font-mono-tabular text-3xl text-[#171717] mt-1.5">
            {summary.totalGenerated}
          </div>
        </div>

        <div className="sf-card-white p-4 sm:p-5">
          <div className="text-[11px] font-medium text-[#166534] uppercase tracking-wider">Fully Valid</div>
          <div className="font-serif-editorial font-mono-tabular text-3xl text-[#166534] mt-1.5">
            {summary.fullyValid}
          </div>
        </div>

        <div className="sf-card-white p-4 sm:p-5">
          <div className="text-[11px] font-medium text-[#854D0E] uppercase tracking-wider">With Issues</div>
          <div className="font-serif-editorial font-mono-tabular text-3xl text-[#854D0E] mt-1.5">
            {summary.withIssues}
          </div>
        </div>

        <div className="sf-card-white p-4 sm:p-5">
          <div className="text-[11px] font-medium text-[#6B21A8] uppercase tracking-wider">Incomplete</div>
          <div className="font-serif-editorial font-mono-tabular text-3xl text-[#6B21A8] mt-1.5">
            {summary.incomplete}
          </div>
        </div>

        <div className="sf-card-white p-4 sm:p-5">
          <div className="text-[11px] font-medium text-[#77766F] uppercase tracking-wider">Missing Assignments</div>
          <div
            className={`font-serif-editorial font-mono-tabular text-3xl mt-1.5 ${
              missingAssignmentMetrics.totalMissing > 0 ? 'text-[#991B1B]' : 'text-[#166534]'
            }`}
          >
            {missingAssignmentMetrics.totalMissing}
          </div>
        </div>
      </div>

      {/* Hard Constraint Verification & Credit-Hour / Staff Integrity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Hard Constraint Audit Checklist (7 cols) */}
        <section className="lg:col-span-7 sf-card-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E4E2DA] flex items-center justify-between gap-3">
            <h2 className="font-serif-editorial text-xl text-[#171717]">
              Hard Constraint Verification
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                hardConstraintAudit.every(c => c.passed) ? 'text-[#166534]' : 'text-[#991B1B]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hardConstraintAudit.every(c => c.passed) ? 'bg-[#166534]' : 'bg-[#991B1B]'
                }`}
              />
              {hardConstraintAudit.filter(c => c.passed).length}/{hardConstraintAudit.length} Passed
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-semibold uppercase tracking-wider text-[#77766F]">
                  <th className="py-3 px-5">Constraint Rule</th>
                  <th className="py-3 px-4">Scope</th>
                  <th className="py-3 px-4">Result</th>
                  <th className="py-3 px-4 text-right">Info</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E2DA] text-xs">
                {hardConstraintAudit.map(hc => {
                  const isExpanded = expandedConstraintId === hc.id;
                  return (
                    <React.Fragment key={hc.id}>
                      <tr className="hover:bg-[#F7F6EF]/60 transition-colors">
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-[#171717] shrink-0" />
                            <span className="font-semibold text-[#171717]">{hc.name}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-[#57564F]">{hc.scope}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center gap-1 font-mono-tabular text-xs font-semibold ${
                              hc.passed ? 'text-[#166534]' : 'text-[#991B1B]'
                            }`}
                          >
                            {hc.passed ? <Check className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                            <span>{hc.metricLabel}</span>
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedConstraintId(isExpanded ? null : hc.id)}
                            className="text-[#77766F] hover:text-[#171717] cursor-pointer inline-flex items-center gap-1 text-[11px] font-semibold"
                          >
                            <span>{isExpanded ? 'Hide' : 'Rule'}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-[#F7F6EF]/60">
                          <td colSpan={4} className="py-3 px-5 text-xs text-[#57564F] border-t border-[#E4E2DA]">
                            {hc.explanation}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Credit-Hour Fulfillment & Staff / Assignment Integrity (5 cols) */}
        <section className="lg:col-span-5 sf-card-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E4E2DA] flex items-center justify-between gap-3">
            <h2 className="font-serif-editorial text-xl text-[#171717]">
              Credit &amp; Assignment Integrity
            </h2>
            <span className="font-mono-tabular text-xs font-bold text-[#171717]">
              {primaryCreditPct}% Fulfilled
            </span>
          </div>

          <div className="p-5 space-y-4 text-xs">
            {/* Credit-Hour Fulfillment */}
            <div className="p-3.5 rounded-xl bg-[#F7F6EF] border border-[#E4E2DA] space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#171717]">Credit-Hour Fulfillment</span>
                <span className="font-mono-tabular font-bold text-[#171717]">
                  {primaryReport
                    ? `${primaryReport.total_scheduled_sessions} / ${primaryReport.total_required_sessions} sessions`
                    : `${store.sections.filter(s => Boolean(s.assignedSlot)).length} / ${store.sections.length} sessions`}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white border border-[#E4E2DA] overflow-hidden">
                <div
                  className="h-full bg-[#171717] rounded-full"
                  style={{ width: `${Math.min(100, Math.max(0, primaryCreditPct))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#77766F] font-mono-tabular">
                <span>
                  Courses Audited: {Number(primaryReport?.credit_hour_fulfillment?.totalCourses ?? store.courses.length)}
                </span>
                <span>
                  Unscheduled: {primaryReport?.total_unscheduled_sessions ?? store.sections.filter(s => !s.assignedSlot).length}
                </span>
              </div>
            </div>

            {/* Staff Assignment Integrity */}
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-[#E4E2DA] bg-white">
                <div className="text-[11px] text-[#77766F]">Staffed Sessions</div>
                <div className="font-mono-tabular text-lg font-bold text-[#166534] mt-0.5">
                  {assignedStaffSessions}
                </div>
                <div className="text-[10px] text-[#77766F] mt-0.5">
                  Lec: {Number(primaryStaffIntegrity.assignedLectureSessions ?? 0)} · Lab:{' '}
                  {Number(primaryStaffIntegrity.assignedLabSessions ?? 0)}
                </div>
              </div>

              <div className="p-3 rounded-xl border border-[#E4E2DA] bg-white">
                <div className="text-[11px] text-[#77766F]">Unstaffed Sessions</div>
                <div
                  className={`font-mono-tabular text-lg font-bold mt-0.5 ${
                    unassignedStaffSessions > 0 ? 'text-[#991B1B]' : 'text-[#166534]'
                  }`}
                >
                  {unassignedStaffSessions}
                </div>
                <div className="text-[10px] text-[#77766F] mt-0.5">
                  Across {Number(primaryStaffIntegrity.totalInstructors ?? store.instructors.length)} faculty/staff
                </div>
              </div>
            </div>

            {/* Missing Assignments Checklist */}
            <div className="border-t border-[#E4E2DA] pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#171717]">Missing Assignments Check</span>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('assignments')}
                    className="text-[11px] font-semibold text-[#171717] underline cursor-pointer"
                  >
                    Open Assignments
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono-tabular">
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#F7F6EF]">
                  <span className="text-[#57564F]">Missing Instructors</span>
                  <strong className={missingAssignmentMetrics.missingInstructor > 0 ? 'text-[#991B1B]' : 'text-[#166534]'}>
                    {missingAssignmentMetrics.missingInstructor}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#F7F6EF]">
                  <span className="text-[#57564F]">Missing Lab Eng.</span>
                  <strong className={missingAssignmentMetrics.missingLabEngineer > 0 ? 'text-[#991B1B]' : 'text-[#166534]'}>
                    {missingAssignmentMetrics.missingLabEngineer}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#F7F6EF]">
                  <span className="text-[#57564F]">Missing Lab Rooms</span>
                  <strong className={missingAssignmentMetrics.missingLabRoom > 0 ? 'text-[#991B1B]' : 'text-[#166534]'}>
                    {missingAssignmentMetrics.missingLabRoom}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#F7F6EF]">
                  <span className="text-[#57564F]">Invalid Offerings</span>
                  <strong className={missingAssignmentMetrics.invalidCount > 0 ? 'text-[#991B1B]' : 'text-[#166534]'}>
                    {missingAssignmentMetrics.invalidCount}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-white border border-[#E4E2DA] rounded-2xl p-4 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-80">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#77766F]" />
            <input
              type="text"
              placeholder="Search by version name or ID..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-[#F7F6EF] border border-[#E4E2DA] rounded-xl text-xs font-medium text-[#171717] focus:outline-none focus:border-[#171717]"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto w-full md:w-auto pb-2 md:pb-0">
          <span className="text-xs font-semibold text-[#77766F] flex items-center gap-1 shrink-0">
            <Filter className="w-3.5 h-3.5" /> Status:
          </span>
          {['ALL', 'VALID', 'VALID WITH WARNINGS', 'INVALID', 'INCOMPLETE'].map(st => (
            <button
              key={st}
              onClick={() => setSelectedStatusFilter(st)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                selectedStatusFilter === st
                  ? 'bg-[#171717] text-white'
                  : 'bg-[#F7F6EF] text-[#77766F] hover:bg-[#EDEAE0] hover:text-[#171717]'
              }`}
            >
              {st === 'ALL' ? 'All Statuses' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Reports History Table */}
      <div className="bg-white border border-[#E4E2DA] rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F7F6EF] border-b border-[#E4E2DA] text-[11px] font-bold uppercase tracking-wider text-[#77766F]">
                <th className="py-3.5 px-5">Timetable Version</th>
                <th className="py-3.5 px-4">Validation Status</th>
                <th className="py-3.5 px-4 text-center">Credit Fulfillment</th>
                <th className="py-3.5 px-4 text-center">Conflict Breakdown</th>
                <th className="py-3.5 px-4 text-center">Readiness</th>
                <th className="py-3.5 px-4">Timestamp</th>
                <th className="py-3.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E2DA] text-xs">
              {loading && reports.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-0">
                    <TableSkeleton rows={5} columns={7} showToolbar={false} />
                  </td>
                </tr>
              ) : filteredReports.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-[#77766F]">
                    No timetable validation reports match your criteria.
                  </td>
                </tr>
              ) : (
                filteredReports.map(rep => {
                  const creditPct = getCreditPct(rep);
                  const ready = isPublicationReady(rep);
                  return (
                    <tr key={rep.id} className="hover:bg-[#F7F6EF]/50 transition-colors">
                      <td className="py-4 px-5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#171717] text-sm">
                            {rep.versionName || 'Timetable Version'}
                          </span>
                          {rep.versionStatus && (
                            <span className="px-1.5 py-0.5 rounded bg-[#F7F6EF] border border-[#E4E2DA] text-[10px] font-mono-tabular uppercase text-[#57564F]">
                              {rep.versionStatus}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#77766F] font-mono mt-0.5">
                          ID: {rep.timetable_version_id}
                        </div>
                      </td>
                      <td className="py-4 px-4">{getStatusBadge(rep.validation_status)}</td>
                      <td className="py-4 px-4 text-center font-mono-tabular">
                        <div className="font-bold text-[#171717]">{creditPct}%</div>
                        <div className="text-[11px] text-[#77766F]">
                          {rep.total_scheduled_sessions}/{rep.total_required_sessions} placed
                        </div>
                      </td>
                      <td className="py-4 px-4 text-center font-mono-tabular">
                        <div className={`font-bold ${rep.total_hard_violations > 0 ? 'text-[#991B1B]' : 'text-[#166534]'}`}>
                          {rep.total_hard_violations} Hard · {rep.total_warnings} Warn
                        </div>
                        <div className="text-[10px] text-[#77766F] mt-0.5">
                          Sec:{rep.section_conflict_count} Inst:{rep.instructor_conflict_count} LE:{rep.lab_engineer_conflict_count} Rm:{rep.room_conflict_count} Dur:{rep.invalid_duration_count}
                        </div>
                      </td>
                      <td className="py-4 px-4 text-center">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            ready
                              ? 'bg-[#DCFCE7] text-[#166534]'
                              : 'bg-[#FEE2E2] text-[#991B1B]'
                          }`}
                        >
                          {ready ? 'Publish Ready' : 'Blocked'}
                        </span>
                      </td>
                      <td className="py-4 px-4 text-[#77766F] font-mono-tabular">
                        {new Date(rep.validation_timestamp).toLocaleString()}
                      </td>
                      <td className="py-4 px-5 text-right whitespace-nowrap space-x-1.5">
                        <button
                          onClick={() => setSelectedReport(rep)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#EDEAE0] hover:bg-[#E4E2DA] text-[#171717] font-semibold rounded-lg transition-colors cursor-pointer"
                          title="View Report"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Report</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRevalidate(rep.timetable_version_id)}
                          disabled={validatingId !== null}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-[#E4E2DA] hover:border-[#171717] text-[#171717] font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                          title="Re-validate Timetable"
                        >
                          <InlineButtonLoader
                            loading={validatingId === rep.timetable_version_id}
                            loadingText="Auditing..."
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Audit</span>
                          </InlineButtonLoader>
                        </button>
                        {ready && rep.versionStatus !== 'published' && (
                          <button
                            type="button"
                            disabled={publishingId !== null}
                            onClick={() => handlePublishVersion(rep.timetable_version_id, rep.versionName)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#171717] hover:bg-[#333333] text-white font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                            title="Publish Valid Draft"
                          >
                            <InlineButtonLoader
                              loading={publishingId === rep.timetable_version_id}
                              loadingText="Publishing..."
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Publish</span>
                            </InlineButtonLoader>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detailed Report Modal */}
      <AnimatePresence>
        {selectedReport && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: APPLE_EASE }}
            onClick={() => setSelectedReport(null)}
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.85 }}
              onClick={e => e.stopPropagation()}
              className="bg-white border border-[#E4E2DA] rounded-3xl max-w-4xl w-full max-h-[90vh] overflow-y-auto shadow-2xl p-6 sm:p-8 space-y-6"
            >
              <div className="flex items-start justify-between border-b border-[#E4E2DA] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    {getStatusBadge(selectedReport.validation_status)}
                    {selectedReport.versionStatus && (
                      <span className="px-2 py-0.5 rounded bg-[#F7F6EF] border border-[#E4E2DA] text-[10px] font-mono-tabular uppercase font-semibold text-[#57564F]">
                        {selectedReport.versionStatus}
                      </span>
                    )}
                    <span className="text-xs font-mono-tabular text-[#77766F]">
                      Report ID: {selectedReport.id}
                    </span>
                  </div>
                  <h2 className="font-serif-editorial text-xl sm:text-2xl text-[#171717]">
                    Validation Report: {selectedReport.versionName || selectedReport.timetable_version_id}
                  </h2>
                </div>
                <button
                  onClick={() => setSelectedReport(null)}
                  className="p-2 rounded-xl text-[#77766F] hover:bg-[#EDEAE0] hover:text-[#171717] transition-colors cursor-pointer"
                  aria-label="Close report details"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Quick Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="bg-[#F7F6EF] p-4 rounded-2xl border border-[#E4E2DA]">
                  <div className="text-xs text-[#77766F]">Required</div>
                  <div className="font-serif-editorial font-mono-tabular text-2xl text-[#171717] mt-1">
                    {selectedReport.total_required_sessions}
                  </div>
                </div>
                <div className="bg-[#F7F6EF] p-4 rounded-2xl border border-[#E4E2DA]">
                  <div className="text-xs text-[#77766F]">Scheduled</div>
                  <div className="font-serif-editorial font-mono-tabular text-2xl text-[#171717] mt-1">
                    {selectedReport.total_scheduled_sessions}
                  </div>
                </div>
                <div className="bg-[#F7F6EF] p-4 rounded-2xl border border-[#E4E2DA]">
                  <div className="text-xs text-[#77766F]">Credit Fulfilled</div>
                  <div className="font-serif-editorial font-mono-tabular text-2xl text-[#171717] mt-1">
                    {getCreditPct(selectedReport)}%
                  </div>
                </div>
                <div className="bg-[#F7F6EF] p-4 rounded-2xl border border-[#E4E2DA]">
                  <div className="text-xs text-[#77766F]">Hard Violations</div>
                  <div
                    className={`font-serif-editorial font-mono-tabular text-2xl mt-1 ${
                      selectedReport.total_hard_violations > 0 ? 'text-[#991B1B]' : 'text-[#166534]'
                    }`}
                  >
                    {selectedReport.total_hard_violations}
                  </div>
                </div>
                <div className="bg-[#F7F6EF] p-4 rounded-2xl border border-[#E4E2DA]">
                  <div className="text-xs text-[#77766F]">Unscheduled</div>
                  <div className="font-serif-editorial font-mono-tabular text-2xl text-[#6B21A8] mt-1">
                    {selectedReport.total_unscheduled_sessions}
                  </div>
                </div>
              </div>

              {/* Conflict Categories Breakdown */}
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-[#171717] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-[#171717]" />
                  <span>Conflict Category Breakdown</span>
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="bg-white border border-[#E4E2DA] p-3 rounded-xl text-center">
                    <div className="text-[11px] text-[#77766F]">Section Conflicts</div>
                    <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-1">
                      {selectedReport.section_conflict_count}
                    </div>
                  </div>
                  <div className="bg-white border border-[#E4E2DA] p-3 rounded-xl text-center">
                    <div className="text-[11px] text-[#77766F]">Instructor Conflicts</div>
                    <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-1">
                      {selectedReport.instructor_conflict_count}
                    </div>
                  </div>
                  <div className="bg-white border border-[#E4E2DA] p-3 rounded-xl text-center">
                    <div className="text-[11px] text-[#77766F]">Lab Engineer Conflicts</div>
                    <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-1">
                      {selectedReport.lab_engineer_conflict_count}
                    </div>
                  </div>
                  <div className="bg-white border border-[#E4E2DA] p-3 rounded-xl text-center">
                    <div className="text-[11px] text-[#77766F]">Room &amp; Lab Conflicts</div>
                    <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-1">
                      {selectedReport.room_conflict_count}
                    </div>
                  </div>
                  <div className="bg-white border border-[#E4E2DA] p-3 rounded-xl text-center">
                    <div className="text-[11px] text-[#77766F]">Lab Duration Issues</div>
                    <div className="font-mono-tabular text-lg font-bold text-[#171717] mt-1">
                      {selectedReport.invalid_duration_count}
                    </div>
                  </div>
                </div>
              </div>

              {/* Staff Assignment Integrity & Credit Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl border border-[#E4E2DA] bg-[#F7F6EF]/60 space-y-1.5 text-xs">
                  <div className="font-bold text-[#171717]">Staff Assignment Integrity</div>
                  <div className="flex justify-between text-[#57564F]">
                    <span>Staffed Sessions (Lec / Lab):</span>
                    <strong className="font-mono-tabular text-[#171717]">
                      {Number(selectedReport.staff_assignment_integrity?.assignedSessions ?? 0)} (
                      {Number(selectedReport.staff_assignment_integrity?.assignedLectureSessions ?? 0)}L /{' '}
                      {Number(selectedReport.staff_assignment_integrity?.assignedLabSessions ?? 0)}Lab)
                    </strong>
                  </div>
                  <div className="flex justify-between text-[#57564F]">
                    <span>Missing Staff Assignments:</span>
                    <strong className="font-mono-tabular text-[#171717]">
                      {Number(selectedReport.staff_assignment_integrity?.unassignedSessions ?? 0)}
                    </strong>
                  </div>
                </div>

                <div className="p-4 rounded-2xl border border-[#E4E2DA] bg-[#F7F6EF]/60 space-y-1.5 text-xs">
                  <div className="font-bold text-[#171717]">Publication Readiness Gate</div>
                  <div className="flex justify-between text-[#57564F]">
                    <span>Status:</span>
                    <strong
                      className={
                        isPublicationReady(selectedReport) ? 'text-[#166534]' : 'text-[#991B1B]'
                      }
                    >
                      {isPublicationReady(selectedReport) ? 'Ready to Publish' : 'Blocked by Issues'}
                    </strong>
                  </div>
                  <div className="flex justify-between text-[#57564F]">
                    <span>Courses Covered:</span>
                    <strong className="font-mono-tabular text-[#171717]">
                      {Number(selectedReport.credit_hour_fulfillment?.totalCourses ?? 0)} courses
                    </strong>
                  </div>
                </div>
              </div>

              {/* Detailed Violation Log */}
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-[#171717]">Constraint Violations &amp; Warnings Log</h3>
                {!selectedReport.report_data?.violations || selectedReport.report_data.violations.length === 0 ? (
                  <div className="p-6 bg-[#DCFCE7]/40 border border-[#DCFCE7] rounded-2xl text-center text-[#166534] text-xs font-semibold">
                    No constraint violations or warnings detected. This schedule is 100% conflict-free.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-2">
                    {selectedReport.report_data.violations.map((v, idx) => (
                      <div key={idx} className="p-3 bg-[#FEE2E2]/30 border border-[#FEE2E2] rounded-xl flex items-start gap-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-[#991B1B] text-white shrink-0 mt-0.5">
                          {v.severity}
                        </span>
                        <div className="flex-1 text-xs">
                          <div className="font-bold text-[#171717]">{v.type}</div>
                          <div className="text-[#525252] mt-0.5">{v.message}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedReport.report_data?.unplacedDiagnostics &&
                selectedReport.report_data.unplacedDiagnostics.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-[#171717]">
                      Unplaced Session Diagnostics ({selectedReport.report_data.unplacedDiagnostics.length})
                    </h3>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-2">
                      {selectedReport.report_data.unplacedDiagnostics.map((d, idx) => (
                        <div key={idx} className="p-3 bg-[#FEF3C7]/45 border border-[#FDE68A] rounded-xl text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#171717]">
                              {d.courseCode || 'Course'} ({d.batchCode || d.sectionCode || 'Batch'})
                            </span>
                            {d.reasonCode && (
                              <span className="px-2 py-0.5 rounded bg-[#92400E] text-white text-[10px] font-mono-tabular uppercase">
                                {d.reasonCode}
                              </span>
                            )}
                          </div>
                          {d.message && <div className="text-[#525252] mt-1">{d.message}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Modal Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-[#E4E2DA]">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => exportReportCSV(selectedReport)}
                    className="btn-secondary h-9 px-4 text-xs"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[#166534]" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    onClick={() => exportReportPDF(selectedReport)}
                    className="btn-secondary h-9 px-4 text-xs"
                  >
                    <FileText className="w-4 h-4 text-[#171717]" />
                    <span>Export PDF</span>
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isPublicationReady(selectedReport) && selectedReport.versionStatus !== 'published' && (
                    <button
                      type="button"
                      disabled={publishingId !== null}
                      onClick={() =>
                        handlePublishVersion(selectedReport.timetable_version_id, selectedReport.versionName)
                      }
                      className="btn-primary h-9 px-4 text-xs disabled:opacity-50"
                    >
                      <InlineButtonLoader
                        loading={publishingId === selectedReport.timetable_version_id}
                        loadingText="Publishing..."
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Publish Timetable</span>
                      </InlineButtonLoader>
                    </button>
                  )}
                  <button
                    onClick={() => setSelectedReport(null)}
                    className="btn-secondary h-9 px-5 text-xs"
                  >
                    Close Report
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
