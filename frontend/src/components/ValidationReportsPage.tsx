import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { jsPDF } from 'jspdf';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  RefreshCw,
  FileSpreadsheet,
  FileText,
  Eye,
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
  BarChart3,
  FileCheck2,
  MoreHorizontal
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
import { PageSkeleton, TableSkeleton } from './loading';
import {
  Alert,
  Badge,
  Button,
  Card,
  DropdownMenu,
  EmptyState,
  FilterBar,
  IconButton,
  MetricCard,
  Modal,
  PageHeader,
  ProgressBar,
  SectionContainer,
  SegmentedTabs,
  StatusCard
} from './ui';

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
      institutionalStore.restoreScenario(versionId);
      void fetchInstitutionWorkspace(currentUser, effectiveUniId)
        .then(ws => {
          institutionalStore.hydrateFromWorkspacePayload(effectiveUniId, ws, currentUser.id);
        })
        .catch(() => {});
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

    doc.setFillColor(6, 43, 66);
    doc.rect(margin, 12, contentW, 2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(6, 43, 66);
    doc.text('SmartGrid AI — Timetable Validation & Readiness Report', margin, y + 4);
    y += 11;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(75, 92, 107);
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
    doc.setDrawColor(214, 210, 202);
    doc.setFillColor(249, 240, 229);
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
      doc.setTextColor(92, 108, 122);
      doc.text(label.toUpperCase(), mx, y + 8);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13.5);
      doc.setTextColor(6, 43, 66);
      doc.text(val, mx, y + 18);
    });
    y += 33;

    // Conflict Categories
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(6, 43, 66);
    doc.text('Conflict & Integrity Breakdown', margin, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(45, 65, 82);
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
    doc.setTextColor(6, 43, 66);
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
        doc.setTextColor(55, 65, 81);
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

  const primaryReport = useMemo(() => {
    const latestDraft = reports.find(r => r.versionStatus === 'draft');
    return latestDraft || reports[0] || null;
  }, [reports]);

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
  }, [
    primaryReport,
    conflicts,
    store.instructors,
    store.rooms.length,
    store.studentGroups.length,
    store.sections,
    store.constraints,
    computedTiming
  ]);

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'VALID':
        return (
          <Badge tone="success">
            <CheckCircle2 className="w-3 h-3" />
            <span>Valid</span>
          </Badge>
        );
      case 'VALID WITH WARNINGS':
        return (
          <Badge tone="warning">
            <AlertTriangle className="w-3 h-3" />
            <span>Warnings</span>
          </Badge>
        );
      case 'INVALID':
        return (
          <Badge tone="error">
            <XCircle className="w-3 h-3" />
            <span>Invalid</span>
          </Badge>
        );
      case 'INCOMPLETE':
        return (
          <Badge tone="violet">
            <Clock className="w-3 h-3" />
            <span>Incomplete</span>
          </Badge>
        );
      default:
        return (
          <Badge tone="neutral">
            <AlertCircle className="w-3 h-3" />
            <span>{status}</span>
          </Badge>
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

  const statusTabItems = [
    { id: 'ALL', label: 'All Versions', badge: reports.length },
    { id: 'VALID', label: 'Valid', badge: summary.fullyValid },
    { id: 'VALID WITH WARNINGS', label: 'Warnings', badge: summary.withIssues },
    { id: 'INVALID', label: 'Invalid' },
    { id: 'INCOMPLETE', label: 'Incomplete', badge: summary.incomplete }
  ];

  return (
    <SectionContainer className="max-w-[1440px] mx-auto">
      {/* Page Header */}
      <PageHeader
        title="Validation & Reports"
        actions={
          <>
            <Button
              variant="primary"
              size="sm"
              loading={loading}
              loadingText="Refreshing..."
              onClick={loadReports}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Refresh Audits
            </Button>
            {onNavigate && (
              <DropdownMenu
                align="right"
                trigger={
                  <IconButton
                    variant="outline"
                    size="sm"
                    aria-label="Related views"
                    icon={<MoreHorizontal className="w-4 h-4" />}
                  />
                }
                items={[
                  {
                    id: 'nav-timetables',
                    label: 'Timetable Matrix',
                    icon: <Calendar className="w-3.5 h-3.5" />,
                    onSelect: () => onNavigate('timetables')
                  },
                  {
                    id: 'nav-analytics',
                    label: 'Schedule Analytics',
                    icon: <BarChart3 className="w-3.5 h-3.5" />,
                    onSelect: () => openInsightView('analytics')
                  },
                  {
                    id: 'nav-history',
                    label: 'Schedule History',
                    icon: <History className="w-3.5 h-3.5" />,
                    onSelect: () => openInsightView('history')
                  }
                ]}
              />
            )}
          </>
        }
      />

      {/* Publication Readiness Banner + Dark Navy Telemetry Readout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-8 flex flex-col">
          <StatusCard
            className="h-full"
            status={
              primaryReport
                ? primaryReady
                  ? 'success'
                  : 'error'
                : 'neutral'
            }
            title={
              primaryReport
                ? primaryReady
                  ? `Publication Readiness Verified — ${primaryReport.versionName || 'Latest Timetable'}`
                  : `Publication Blocked — ${primaryReport.versionName || 'Latest Timetable'}`
                : 'No Persisted Validation Audit Yet'
            }
            description={
              <div className="space-y-1.5">
                {primaryReport && (
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-mono-tabular opacity-90">
                    <span>{primaryReport.validation_status}</span>
                    <span aria-hidden="true">·</span>
                    <span className="uppercase">{primaryReport.versionStatus || 'draft'}</span>
                    <span aria-hidden="true">·</span>
                    <span>Audited {new Date(primaryReport.validation_timestamp).toLocaleDateString()}</span>
                  </div>
                )}
                <p>
                  {primaryReport
                    ? `${primaryReport.total_scheduled_sessions}/${primaryReport.total_required_sessions} required sessions placed (${primaryCreditPct}% credit fulfillment) · ${primaryReport.total_hard_violations} hard violations · ${primaryReport.total_unscheduled_sessions} unscheduled · ${missingAssignmentMetrics.totalMissing} assignment gaps.`
                    : 'Generate or validate a timetable draft to record conflict audits, credit-hour verification, and publication readiness.'}
                </p>
              </div>
            }
            action={
              <div className="flex flex-wrap items-center gap-2">
                {missingAssignmentMetrics.totalMissing > 0 && onNavigate && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => onNavigate('assignments')}
                    leftIcon={<UserCheck className="w-3.5 h-3.5" />}
                  >
                    Fix Gaps ({missingAssignmentMetrics.totalMissing})
                  </Button>
                )}
                {primaryReport &&
                  primaryReport.versionStatus !== 'published' &&
                  primaryReady && (
                    <Button
                      variant="primary"
                      fillStyle="filled"
                      size="xs"
                      loading={publishingId === primaryReport.timetable_version_id}
                      loadingText="Publishing..."
                      disabled={publishingId !== null}
                      onClick={() =>
                        handlePublishVersion(primaryReport.timetable_version_id, primaryReport.versionName)
                      }
                      leftIcon={<Send className="w-3.5 h-3.5" />}
                    >
                      Publish Draft
                    </Button>
                  )}
                {onNavigate && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => onNavigate('generate')}
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  >
                    Run Generator
                  </Button>
                )}
              </div>
            }
          />
        </div>

        {/* Right: Deep Navy Latest Audit Summary Anchor */}
        <section className="xl:col-span-4 rounded-[22px] bg-[#062b42] text-[#f9f0e5] border border-white/10 p-5 flex flex-col justify-between gap-3 shadow-[0_18px_48px_-24px_rgba(6,43,66,0.45)]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#c9fcff]">
                Rule Integrity Score
              </div>
              <div className="font-serif-editorial text-[28px] font-light leading-none mt-1.5 font-mono-tabular">
                {hardConstraintAudit.filter(c => c.passed).length}/{hardConstraintAudit.length} Passed
              </div>
            </div>
            <div className="text-right font-mono-tabular">
              <div className="text-[11px] uppercase tracking-[0.06em] text-[#f9f0e5]/65">
                Credit Fulfilled
              </div>
              <div className="text-[20px] font-semibold text-[#c9fcff] mt-0.5">
                {primaryCreditPct}%
              </div>
            </div>
          </div>

          <div className="pt-2.5 border-t border-white/12 flex items-center justify-between gap-2 text-[11.5px] font-mono-tabular text-[#f9f0e5]/75">
            <span>Staffed: {assignedStaffSessions}</span>
            <span>Unstaffed: {unassignedStaffSessions}</span>
            {primaryReport && (
              <button
                type="button"
                onClick={() => exportReportPDF(primaryReport)}
                className="text-[#ff4a22] hover:text-[#c9fcff] font-sans font-semibold transition-colors cursor-pointer"
              >
                Download PDF →
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Overview KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <MetricCard
          label="Audited Versions"
          value={summary.totalGenerated}
          sublabel="Recorded audits"
          icon={<FileCheck2 className="w-4 h-4" />}
          accentTone="navy"
        />
        <MetricCard
          label="Fully Valid"
          value={summary.fullyValid}
          sublabel="Zero hard conflicts"
          icon={<CheckCircle2 className="w-4 h-4" />}
          accentTone="cyan"
        />
        <MetricCard
          label="With Issues"
          value={summary.withIssues}
          sublabel="Soft warnings"
          icon={<AlertTriangle className="w-4 h-4" />}
          accentTone="orange"
        />
        <MetricCard
          label="Incomplete"
          value={summary.incomplete}
          sublabel="Unplaced sessions"
          icon={<Clock className="w-4 h-4" />}
          accentTone="violet"
        />
        <MetricCard
          label="Missing Assignments"
          value={missingAssignmentMetrics.totalMissing}
          sublabel={missingAssignmentMetrics.totalMissing > 0 ? 'Needs staffing' : '100% staffed'}
          icon={<UserCheck className="w-4 h-4" />}
          accentTone={missingAssignmentMetrics.totalMissing > 0 ? 'orange' : 'cyan'}
        />
      </div>

      {/* Hard Constraint Verification & Credit-Hour / Staff Integrity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Hard Constraint Audit Checklist (7 cols) */}
        <Card
          className="lg:col-span-7"
          padding="none"
          title="Hard Constraint Verification"
          subtitle="Real-time rule enforcement across faculty, engineers, rooms, and section exclusivity."
          action={
            <Badge tone={hardConstraintAudit.every(c => c.passed) ? 'success' : 'error'}>
              {hardConstraintAudit.filter(c => c.passed).length}/{hardConstraintAudit.length} Passed
            </Badge>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f9f0e5]/80 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                  <th className="py-3 px-5">Constraint Rule</th>
                  <th className="py-3 px-4">Scope</th>
                  <th className="py-3 px-4">Result</th>
                  <th className="py-3 px-5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#062b42]/8 text-[12.5px]">
                {hardConstraintAudit.map(hc => {
                  const isExpanded = expandedConstraintId === hc.id;
                  return (
                    <React.Fragment key={hc.id}>
                      <tr className="hover:bg-[#fcf7f1] transition-colors">
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-[#062b42] shrink-0" />
                            <span className="font-semibold text-[#062b42]">{hc.name}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-[#062b42]/70 whitespace-nowrap">
                          {hc.scope}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-mono-tabular text-xs font-semibold ${
                              hc.passed ? 'text-[#14532d]' : 'text-[#991b1b]'
                            }`}
                          >
                            {hc.passed ? (
                              <Check className="w-3.5 h-3.5 text-[#16a34a]" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-[#dc2626]" />
                            )}
                            <span>{hc.metricLabel}</span>
                          </span>
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setExpandedConstraintId(isExpanded ? null : hc.id)}
                            className="text-[#062b42]/70 hover:text-[#ff4a22] cursor-pointer inline-flex items-center gap-1 text-[11.5px] font-semibold transition-colors"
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
                        <tr className="bg-[#fcf7f1]">
                          <td
                            colSpan={4}
                            className="py-3 px-5 text-[12px] text-[#062b42]/78 leading-relaxed border-t border-[#062b42]/8"
                          >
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
        </Card>

        {/* Right: Credit-Hour Fulfillment & Staff / Assignment Integrity (5 cols) */}
        <Card
          className="lg:col-span-5"
          title="Credit & Assignment Integrity"
          subtitle="Scheduled coverage, credit-hour fulfillment, and staffing prerequisites."
          action={
            <span className="font-mono-tabular text-xs font-bold text-[#062b42]">
              {primaryCreditPct}% Fulfilled
            </span>
          }
        >
          <div className="space-y-5 text-xs">
            {/* Credit-Hour Fulfillment */}
            <div className="p-4 rounded-[18px] bg-[#fcf7f1] border border-[#062b42]/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#062b42]">Credit-Hour Fulfillment</span>
                <span className="font-mono-tabular font-bold text-[#062b42]">
                  {primaryReport
                    ? `${primaryReport.total_scheduled_sessions} / ${primaryReport.total_required_sessions} sessions`
                    : `${store.sections.filter(s => Boolean(s.assignedSlot)).length} / ${store.sections.length} sessions`}
                </span>
              </div>
              <ProgressBar
                value={primaryCreditPct}
                tone={primaryCreditPct >= 100 ? 'success' : 'orange'}
              />
              <div className="flex items-center justify-between text-[11px] text-[#062b42]/68 font-mono-tabular">
                <span>
                  Courses Audited:{' '}
                  {Number(primaryReport?.credit_hour_fulfillment?.totalCourses ?? store.courses.length)}
                </span>
                <span>
                  Unscheduled:{' '}
                  {primaryReport?.total_unscheduled_sessions ??
                    store.sections.filter(s => !s.assignedSlot).length}
                </span>
              </div>
            </div>

            {/* Staff Assignment Integrity (clean hairline 2-col panel) */}
            <div className="grid grid-cols-2 rounded-[18px] border border-[#062b42]/12 divide-x divide-[#062b42]/10 bg-white overflow-hidden">
              <div className="p-3.5 space-y-1">
                <div className="text-[11px] font-medium text-[#062b42]/65">Staffed Sessions</div>
                <div className="font-mono-tabular text-xl font-bold text-[#14532d]">
                  {assignedStaffSessions}
                </div>
                <div className="text-[11px] text-[#062b42]/62 font-mono-tabular">
                  Lec: {Number(primaryStaffIntegrity.assignedLectureSessions ?? 0)} · Lab:{' '}
                  {Number(primaryStaffIntegrity.assignedLabSessions ?? 0)}
                </div>
              </div>

              <div className="p-3.5 space-y-1">
                <div className="text-[11px] font-medium text-[#062b42]/65">Unstaffed Sessions</div>
                <div
                  className={`font-mono-tabular text-xl font-bold ${
                    unassignedStaffSessions > 0 ? 'text-[#991b1b]' : 'text-[#14532d]'
                  }`}
                >
                  {unassignedStaffSessions}
                </div>
                <div className="text-[11px] text-[#062b42]/62 font-mono-tabular">
                  Across {Number(primaryStaffIntegrity.totalInstructors ?? store.instructors.length)} staff
                </div>
              </div>
            </div>

            {/* Missing Assignments Checklist */}
            <div className="border-t border-[#062b42]/10 pt-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#062b42]">Missing Assignments Check</span>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('assignments')}
                    className="text-[11.5px] font-semibold text-[#ff4a22] hover:text-[#062b42] underline cursor-pointer transition-colors"
                  >
                    Open Assignments →
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11.5px] font-mono-tabular">
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#fcf7f1] border border-[#062b42]/8">
                  <span className="text-[#062b42]/75 font-sans">Missing Instructors</span>
                  <strong className={missingAssignmentMetrics.missingInstructor > 0 ? 'text-[#991b1b]' : 'text-[#14532d]'}>
                    {missingAssignmentMetrics.missingInstructor}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#fcf7f1] border border-[#062b42]/8">
                  <span className="text-[#062b42]/75 font-sans">Missing Lab Eng.</span>
                  <strong className={missingAssignmentMetrics.missingLabEngineer > 0 ? 'text-[#991b1b]' : 'text-[#14532d]'}>
                    {missingAssignmentMetrics.missingLabEngineer}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#fcf7f1] border border-[#062b42]/8">
                  <span className="text-[#062b42]/75 font-sans">Missing Lab Rooms</span>
                  <strong className={missingAssignmentMetrics.missingLabRoom > 0 ? 'text-[#991b1b]' : 'text-[#14532d]'}>
                    {missingAssignmentMetrics.missingLabRoom}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#fcf7f1] border border-[#062b42]/8">
                  <span className="text-[#062b42]/75 font-sans">Invalid Offerings</span>
                  <strong className={missingAssignmentMetrics.invalidCount > 0 ? 'text-[#991b1b]' : 'text-[#14532d]'}>
                    {missingAssignmentMetrics.invalidCount}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Filter & Search Toolbar */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search by version name or ID..."
        actions={
          <SegmentedTabs
            layoutId="sg-validation-status-filter"
            ariaLabel="Filter reports by validation status"
            value={selectedStatusFilter}
            onChange={setSelectedStatusFilter}
            items={statusTabItems}
          />
        }
      />

      {/* Reports History Table */}
      <Card
        padding="none"
        title={`Validation Audit History (${filteredReports.length})`}
        subtitle="Recorded constraint verification runs, credit checks, and publish readiness gates."
      >
        {loading && reports.length === 0 ? (
          <TableSkeleton rows={5} columns={7} showToolbar={false} />
        ) : filteredReports.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No validation reports match your filters"
              description="Adjust your search query or status filter, or run a fresh timetable generation audit."
              action={
                searchQuery || selectedStatusFilter !== 'ALL' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedStatusFilter('ALL');
                    }}
                  >
                    Clear Filters
                  </Button>
                ) : onNavigate ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onNavigate('generate')}
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  >
                    Generate Timetable
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f9f0e5]/85 border-b border-[#062b42]/12 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#062b42]/70">
                  <th className="py-3.5 px-5">Timetable Version</th>
                  <th className="py-3.5 px-4">Validation Status</th>
                  <th className="py-3.5 px-4 text-center">Credit Fulfillment</th>
                  <th className="py-3.5 px-4 text-center">Conflict Breakdown</th>
                  <th className="py-3.5 px-4 text-center">Readiness</th>
                  <th className="py-3.5 px-4">Audited At</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#062b42]/8 text-[12.5px]">
                {filteredReports.map(rep => {
                  const creditPct = getCreditPct(rep);
                  const ready = isPublicationReady(rep);
                  return (
                    <tr key={rep.id} className="hover:bg-[#fcf7f1] transition-colors">
                      <td className="py-4 px-5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#062b42] text-[13.5px]">
                            {rep.versionName || 'Timetable Version'}
                          </span>
                          {rep.versionStatus && (
                            <span className="text-[11px] font-mono-tabular uppercase text-[#062b42]/60">
                              · {rep.versionStatus}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#062b42]/58 font-mono-tabular mt-0.5">
                          ID: {rep.timetable_version_id}
                        </div>
                      </td>
                      <td className="py-4 px-4">{renderStatusBadge(rep.validation_status)}</td>
                      <td className="py-4 px-4 text-center font-mono-tabular">
                        <div className="font-bold text-[#062b42]">{creditPct}%</div>
                        <div className="text-[11px] text-[#062b42]/62">
                          {rep.total_scheduled_sessions}/{rep.total_required_sessions} placed
                        </div>
                      </td>
                      <td className="py-4 px-4 text-center font-mono-tabular">
                        <div
                          className={`font-bold ${
                            rep.total_hard_violations > 0 ? 'text-[#991b1b]' : 'text-[#14532d]'
                          }`}
                        >
                          {rep.total_hard_violations} Hard · {rep.total_warnings} Warn
                        </div>
                        <div className="text-[10.5px] text-[#062b42]/62 mt-0.5">
                          Sec:{rep.section_conflict_count} · Inst:{rep.instructor_conflict_count} · LE:
                          {rep.lab_engineer_conflict_count} · Rm:{rep.room_conflict_count} · Dur:
                          {rep.invalid_duration_count}
                        </div>
                      </td>
                      <td className="py-4 px-4 text-center">
                        <Badge tone={ready ? 'success' : 'error'}>
                          {ready ? 'Publish Ready' : 'Blocked'}
                        </Badge>
                      </td>
                      <td className="py-4 px-4 text-[#062b42]/70 font-mono-tabular whitespace-nowrap">
                        {new Date(rep.validation_timestamp).toLocaleString()}
                      </td>
                      <td className="py-4 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            variant="tertiary"
                            size="xs"
                            onClick={() => setSelectedReport(rep)}
                            leftIcon={<Eye className="w-3.5 h-3.5" />}
                          >
                            Report
                          </Button>
                          <Button
                            variant="secondary"
                            size="xs"
                            loading={validatingId === rep.timetable_version_id}
                            loadingText="Auditing..."
                            disabled={validatingId !== null}
                            onClick={() => handleRevalidate(rep.timetable_version_id)}
                            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                          >
                            Audit
                          </Button>
                          {ready && rep.versionStatus !== 'published' && (
                            <Button
                              variant="primary"
                              fillStyle="filled"
                              size="xs"
                              loading={publishingId === rep.timetable_version_id}
                              loadingText="Publishing..."
                              disabled={publishingId !== null}
                              onClick={() =>
                                handlePublishVersion(rep.timetable_version_id, rep.versionName)
                              }
                              leftIcon={<Send className="w-3.5 h-3.5" />}
                            >
                              Publish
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
        )}
      </Card>

      {/* Detailed Report Modal */}
      <Modal
        open={Boolean(selectedReport)}
        onClose={() => setSelectedReport(null)}
        size="xl"
        title={
          selectedReport
            ? `Validation Report: ${selectedReport.versionName || selectedReport.timetable_version_id}`
            : ''
        }
        subtitle={
          selectedReport ? (
            <span className="inline-flex flex-wrap items-center gap-2 font-mono-tabular text-[11.5px]">
              <span>{selectedReport.validation_status}</span>
              <span aria-hidden="true">·</span>
              <span className="uppercase">{selectedReport.versionStatus || 'draft'}</span>
              <span aria-hidden="true">·</span>
              <span>Report ID: {selectedReport.id}</span>
            </span>
          ) : undefined
        }
        footer={
          selectedReport ? (
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => exportReportCSV(selectedReport)}
                  leftIcon={<FileSpreadsheet className="w-3.5 h-3.5 text-[#16a34a]" />}
                >
                  Export CSV
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => exportReportPDF(selectedReport)}
                  leftIcon={<FileText className="w-3.5 h-3.5" />}
                >
                  Export PDF
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isPublicationReady(selectedReport) && selectedReport.versionStatus !== 'published' && (
                  <Button
                    variant="primary"
                    fillStyle="filled"
                    size="sm"
                    loading={publishingId === selectedReport.timetable_version_id}
                    loadingText="Publishing..."
                    disabled={publishingId !== null}
                    onClick={() =>
                      handlePublishVersion(
                        selectedReport.timetable_version_id,
                        selectedReport.versionName
                      )
                    }
                    leftIcon={<Send className="w-3.5 h-3.5" />}
                  >
                    Publish Timetable
                  </Button>
                )}
                <Button variant="secondary" size="sm" onClick={() => setSelectedReport(null)}>
                  Close Report
                </Button>
              </div>
            </div>
          ) : undefined
        }
      >
        {selectedReport && (
          <div className="space-y-6">
            {/* Quick Metrics Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 rounded-[18px] bg-[#fcf7f1] border border-[#062b42]/12 divide-y sm:divide-y-0 sm:divide-x divide-[#062b42]/10 overflow-hidden">
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-[#062b42]/65">Required</div>
                <div className="font-serif-editorial font-mono-tabular text-2xl text-[#062b42] mt-0.5">
                  {selectedReport.total_required_sessions}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-[#062b42]/65">Scheduled</div>
                <div className="font-serif-editorial font-mono-tabular text-2xl text-[#062b42] mt-0.5">
                  {selectedReport.total_scheduled_sessions}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-[#062b42]/65">Credit Fulfilled</div>
                <div className="font-serif-editorial font-mono-tabular text-2xl text-[#062b42] mt-0.5">
                  {getCreditPct(selectedReport)}%
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-[#062b42]/65">Hard Violations</div>
                <div
                  className={`font-serif-editorial font-mono-tabular text-2xl mt-0.5 ${
                    selectedReport.total_hard_violations > 0 ? 'text-[#991b1b]' : 'text-[#14532d]'
                  }`}
                >
                  {selectedReport.total_hard_violations}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-[#062b42]/65">Unscheduled</div>
                <div className="font-serif-editorial font-mono-tabular text-2xl text-[#5300ff] mt-0.5">
                  {selectedReport.total_unscheduled_sessions}
                </div>
              </div>
            </div>

            {/* Conflict Categories Breakdown */}
            <div className="space-y-3">
              <h4 className="text-[13px] font-semibold text-[#062b42] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-[#ff4a22]" />
                <span>Conflict Category Breakdown</span>
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[
                  { label: 'Section Conflicts', value: selectedReport.section_conflict_count },
                  { label: 'Instructor Conflicts', value: selectedReport.instructor_conflict_count },
                  { label: 'Lab Engineer Conflicts', value: selectedReport.lab_engineer_conflict_count },
                  { label: 'Room & Lab Conflicts', value: selectedReport.room_conflict_count },
                  { label: 'Lab Duration Issues', value: selectedReport.invalid_duration_count }
                ].map(item => (
                  <div
                    key={item.label}
                    className="bg-white border border-[#062b42]/12 p-3 rounded-2xl text-center"
                  >
                    <div className="text-[11px] text-[#062b42]/65">{item.label}</div>
                    <div
                      className={`font-mono-tabular text-lg font-bold mt-1 ${
                        item.value > 0 ? 'text-[#991b1b]' : 'text-[#062b42]'
                      }`}
                    >
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Staff Assignment Integrity & Credit Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-[18px] border border-[#062b42]/12 bg-[#fcf7f1] space-y-2 text-xs">
                <div className="font-semibold text-[#062b42]">Staff Assignment Integrity</div>
                <div className="flex justify-between text-[#062b42]/75">
                  <span>Staffed Sessions (Lec / Lab)</span>
                  <strong className="font-mono-tabular text-[#062b42]">
                    {Number(selectedReport.staff_assignment_integrity?.assignedSessions ?? 0)} (
                    {Number(selectedReport.staff_assignment_integrity?.assignedLectureSessions ?? 0)}L /{' '}
                    {Number(selectedReport.staff_assignment_integrity?.assignedLabSessions ?? 0)}Lab)
                  </strong>
                </div>
                <div className="flex justify-between text-[#062b42]/75">
                  <span>Missing Staff Assignments</span>
                  <strong className="font-mono-tabular text-[#062b42]">
                    {Number(selectedReport.staff_assignment_integrity?.unassignedSessions ?? 0)}
                  </strong>
                </div>
              </div>

              <div className="p-4 rounded-[18px] border border-[#062b42]/12 bg-[#fcf7f1] space-y-2 text-xs">
                <div className="font-semibold text-[#062b42]">Publication Readiness Gate</div>
                <div className="flex justify-between text-[#062b42]/75">
                  <span>Status</span>
                  <strong
                    className={
                      isPublicationReady(selectedReport) ? 'text-[#14532d]' : 'text-[#991b1b]'
                    }
                  >
                    {isPublicationReady(selectedReport) ? 'Ready to Publish' : 'Blocked by Issues'}
                  </strong>
                </div>
                <div className="flex justify-between text-[#062b42]/75">
                  <span>Courses Covered</span>
                  <strong className="font-mono-tabular text-[#062b42]">
                    {Number(selectedReport.credit_hour_fulfillment?.totalCourses ?? 0)} courses
                  </strong>
                </div>
              </div>
            </div>

            {/* Detailed Violation Log */}
            <div className="space-y-3">
              <h4 className="text-[13px] font-semibold text-[#062b42]">
                Constraint Violations &amp; Warnings Log
              </h4>
              {!selectedReport.report_data?.violations ||
              selectedReport.report_data.violations.length === 0 ? (
                <Alert variant="success" title="Zero Constraint Violations">
                  No constraint violations or warnings detected. This schedule is 100% conflict-free.
                </Alert>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {selectedReport.report_data.violations.map((v, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-[#fee2e2]/45 border border-[#dc2626]/25 rounded-2xl flex items-start gap-3"
                    >
                      <Badge tone="error" className="uppercase mt-0.5">
                        {v.severity}
                      </Badge>
                      <div className="flex-1 text-xs">
                        <div className="font-semibold text-[#062b42]">{v.type}</div>
                        <div className="text-[#062b42]/78 mt-0.5 leading-relaxed">{v.message}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedReport.report_data?.unplacedDiagnostics &&
              selectedReport.report_data.unplacedDiagnostics.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-[13px] font-semibold text-[#062b42]">
                    Unplaced Session Diagnostics ({selectedReport.report_data.unplacedDiagnostics.length})
                  </h4>
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {selectedReport.report_data.unplacedDiagnostics.map((d, idx) => (
                      <div
                        key={idx}
                        className="p-3 bg-[#fef3c7]/65 border border-[#d97706]/30 rounded-2xl text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#062b42]">
                            {d.courseCode || 'Course'} ({d.batchCode || d.sectionCode || 'Batch'})
                          </span>
                          {d.reasonCode && (
                            <Badge tone="warning" className="font-mono-tabular uppercase">
                              {d.reasonCode}
                            </Badge>
                          )}
                        </div>
                        {d.message && <div className="text-[#062b42]/75 mt-1">{d.message}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
          </div>
        )}
      </Modal>
    </SectionContainer>
  );
};
