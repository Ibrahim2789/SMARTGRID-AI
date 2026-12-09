import { InstitutionalDataStore } from '../../data/store';
import {
  BackendReschedulingProposalDTO,
  DisruptionRecordDTO,
  ReschedulingComparisonRowDTO,
  ReschedulingProposalDetailDTO
} from '../../services/votingApi';
import {
  ComputedAcademicScheduleConfig,
  Course,
  DayOfWeek,
  Instructor,
  Room,
  Section,
  StudentGroup,
  formatRange12,
  getDurationBlockByStartPeriod,
  getEffectiveSlotDisplayForDay,
  getLabBlockByStartPeriod,
  isExtendedLectureSession,
  isLabSession,
  minutesToTime24,
  parseTime24ToMinutes
} from '../../types/institutional';

export const DAY_ORDER_INDEX: Record<DayOfWeek, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7
};

const JS_DAY_TO_DAY_OF_WEEK: DayOfWeek[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function getTodayDayOfWeek(): DayOfWeek {
  return JS_DAY_TO_DAY_OF_WEEK[new Date().getDay()] || 'Mon';
}

export interface NormalizedSessionItem {
  section: Section;
  course?: Course;
  cohort?: StudentGroup;
  room?: Room;
  instructor?: Instructor;
  labEngineer?: Instructor;
  day: DayOfWeek | null;
  startMinutes: number;
  endMinutes: number;
  startTime24: string;
  endTime24: string;
  timeWindowLabel: string;
  durationMinutes: number;
  durationLabel: string;
  isLab: boolean;
  isExtendedLecture: boolean;
  isUnscheduled: boolean;
  isElectiveGroup?: boolean;
  electiveGroupId?: string;
  electiveGroupName?: string;
  electiveGroupCode?: string;
  enrolledCount?: number;
  sourceSectionsSummary?: string;
  changeMeta?: ReschedulingComparisonRowDTO;
}

export function normalizeRoleSections(params: {
  sections: Section[];
  store: InstitutionalDataStore;
  computedTiming: ComputedAcademicScheduleConfig;
  changeBySectionId?: Map<string, ReschedulingComparisonRowDTO>;
}): NormalizedSessionItem[] {
  const { sections, store, computedTiming, changeBySectionId } = params;

  const items: NormalizedSessionItem[] = sections.map(sec => {
    const course = store.courses.find(c => c.id === sec.courseId);
    const resolvedEgId =
      sec.electiveGroupId ||
      (sec.studentGroupId?.startsWith('eg::') ? sec.studentGroupId.slice(4) : undefined);
    const electiveGroup = resolvedEgId
      ? (store.electiveGroups || []).find(eg => eg.id === resolvedEgId)
      : undefined;
    const isElectiveGroup = Boolean(resolvedEgId);
    const electiveGroupName =
      sec.electiveGroupName ||
      electiveGroup?.name ||
      (isElectiveGroup ? sec.sectionNumber : undefined);
    const electiveGroupCode = sec.electiveGroupCode || electiveGroup?.groupCode;
    const enrolledCount = isElectiveGroup
      ? sec.enrolledCount ?? electiveGroup?.enrolledCount ?? sec.expectedEnrollment ?? 0
      : undefined;
    const sourceSectionsSummary =
      sec.sourceSectionsSummary ||
      (typeof electiveGroup?.sourceSectionsSummary === 'string'
        ? electiveGroup.sourceSectionsSummary
        : undefined);

    const cohort = isElectiveGroup
      ? undefined
      : store.studentGroups.find(g => g.id === sec.studentGroupId);
    const instructor = store.instructors.find(
      i => i.id === (sec.instructorId || electiveGroup?.instructorId)
    );

    const isExtendedLecture = isExtendedLectureSession({
      sessionType: sec.assignedSlot?.sessionType || sec.sessionType,
      componentType: sec.assignedSlot?.componentType || sec.componentType,
      courseType: course?.courseType
    });

    const isLab =
      !isExtendedLecture &&
      isLabSession({
        sessionType: sec.assignedSlot?.sessionType || sec.sessionType,
        componentType: sec.assignedSlot?.componentType || sec.componentType,
        courseType: course?.courseType,
        spanSlots: sec.assignedSlot?.spanSlots || sec.spanSlots,
        sectionNumber: sec.sectionNumber
      });

    const labEngineer =
      isLab && (sec.labEngineerId || electiveGroup?.labEngineerId)
        ? store.instructors.find(i => i.id === (sec.labEngineerId || electiveGroup?.labEngineerId))
        : undefined;

    const changeMeta =
      changeBySectionId?.get(sec.id) ||
      (sec.parentSectionId ? changeBySectionId?.get(sec.parentSectionId) : undefined);

    if (!sec.assignedSlot) {
      const defaultExtDur = computedTiming.extendedLectureSplitAllowed
        ? computedTiming.extendedLectureSessionDurations[0] || 180
        : 180;
      const fallbackDur = isExtendedLecture
        ? defaultExtDur
        : isLab
        ? computedTiming.labDurationMinutes || 180
        : computedTiming.periodLengthMinutes || 50;
      return {
        section: sec,
        course,
        cohort,
        instructor,
        labEngineer,
        day: null,
        startMinutes: 9999,
        endMinutes: 9999,
        startTime24: '--:--',
        endTime24: '--:--',
        timeWindowLabel: 'Unscheduled / Pending Slot',
        durationMinutes: fallbackDur,
        durationLabel:
          fallbackDur >= 60 && fallbackDur % 60 === 0
            ? `${fallbackDur / 60}h`
            : `${fallbackDur}m`,
        isLab,
        isExtendedLecture,
        isUnscheduled: true,
        isElectiveGroup,
        electiveGroupId: resolvedEgId,
        electiveGroupName,
        electiveGroupCode,
        enrolledCount,
        sourceSectionsSummary,
        changeMeta
      };
    }

    const slot = sec.assignedSlot;
    const room = store.rooms.find(r => r.id === slot.roomId);
    const basePeriod = slot.timeSlot || '';
    const effSlot = getEffectiveSlotDisplayForDay(slot.day, basePeriod, computedTiming);
    const labBlock = isLab
      ? getLabBlockByStartPeriod(basePeriod, store.timeStructure, slot.day)
      : undefined;

    const matchedSlotMeta = effSlot.slot || computedTiming.slots.find(s => s.period === basePeriod);
    const startMinutes =
      slot.startMinutes ??
      (slot.startTime24 ? parseTime24ToMinutes(slot.startTime24, 540) : undefined) ??
      matchedSlotMeta?.startMinutes ??
      540;

    const defaultExtDur = computedTiming.extendedLectureSplitAllowed
      ? computedTiming.extendedLectureSessionDurations[0] || 180
      : 180;
    const durationMinutes =
      slot.durationMinutes ??
      (isExtendedLecture
        ? defaultExtDur
        : isLab
        ? labBlock?.durationMinutes || computedTiming.labDurationMinutes || 180
        : effSlot.isOpen
        ? effSlot.durationMinutes
        : computedTiming.periodLengthMinutes || 50);

    const extBlock = isExtendedLecture
      ? getDurationBlockByStartPeriod(basePeriod, durationMinutes, store.timeStructure, slot.day)
      : undefined;

    const endMinutes =
      slot.endMinutes ??
      (slot.endTime24 ? parseTime24ToMinutes(slot.endTime24, startMinutes + durationMinutes) : startMinutes + durationMinutes);

    const startTime24 = slot.startTime24 || minutesToTime24(startMinutes);
    const endTime24 = slot.endTime24 || minutesToTime24(endMinutes);

    const timeWindowLabel = isExtendedLecture
      ? (slot.continuousTimeLabel || extBlock?.continuousLabel || formatRange12(startMinutes, endMinutes, true))
      : isLab
      ? slot.day === 'Fri'
        ? labBlock?.continuousLabel || slot.continuousTimeLabel || `${startTime24} – ${endTime24}`
        : slot.continuousTimeLabel || labBlock?.continuousLabel || `${startTime24} – ${endTime24}`
      : effSlot.isOpen
      ? effSlot.period
      : basePeriod || `${startTime24} – ${endTime24}`;

    const durationLabel =
      durationMinutes >= 60 && durationMinutes % 60 === 0
        ? `${durationMinutes / 60}h`
        : `${durationMinutes}m`;

    return {
      section: sec,
      course,
      cohort,
      room,
      instructor,
      labEngineer,
      day: slot.day,
      startMinutes,
      endMinutes,
      startTime24,
      endTime24,
      timeWindowLabel,
      durationMinutes,
      durationLabel,
      isLab,
      isExtendedLecture,
      isUnscheduled: false,
      isElectiveGroup,
      electiveGroupId: resolvedEgId,
      electiveGroupName,
      electiveGroupCode,
      enrolledCount,
      sourceSectionsSummary,
      changeMeta
    };
  });

  return items.sort((a, b) => {
    const dayA = a.day ? DAY_ORDER_INDEX[a.day] : 99;
    const dayB = b.day ? DAY_ORDER_INDEX[b.day] : 99;
    if (dayA !== dayB) return dayA - dayB;
    if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes;
    return (a.course?.code || '').localeCompare(b.course?.code || '');
  });
}

export function findNextUpcomingSession(
  items: NormalizedSessionItem[]
): { item: NormalizedSessionItem; isToday: boolean; statusText: string } | null {
  const scheduled = items.filter(i => !i.isUnscheduled && i.day !== null);
  if (scheduled.length === 0) return null;

  const now = new Date();
  const todayDay = getTodayDayOfWeek();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const todaySessions = scheduled.filter(i => i.day === todayDay);
  const inProgress = todaySessions.find(
    i => i.startMinutes <= nowMinutes && i.endMinutes > nowMinutes
  );
  if (inProgress) {
    return {
      item: inProgress,
      isToday: true,
      statusText: `In Progress · Ends ${inProgress.endTime24}`
    };
  }

  const upcomingToday = todaySessions.find(i => i.startMinutes > nowMinutes);
  if (upcomingToday) {
    const diff = upcomingToday.startMinutes - nowMinutes;
    const hrs = Math.floor(diff / 60);
    const mins = diff % 60;
    const eta = hrs > 0 ? `Starts in ${hrs}h ${mins}m` : `Starts in ${mins}m`;
    return {
      item: upcomingToday,
      isToday: true,
      statusText: `Today · ${eta}`
    };
  }

  const todayOrder = DAY_ORDER_INDEX[todayDay] || 1;
  const upcomingLaterWeek = scheduled.find(
    i => i.day && DAY_ORDER_INDEX[i.day] > todayOrder
  );
  if (upcomingLaterWeek) {
    return {
      item: upcomingLaterWeek,
      isToday: false,
      statusText: `Next Scheduled · ${upcomingLaterWeek.day} at ${upcomingLaterWeek.startTime24}`
    };
  }

  const firstNextWeek = scheduled[0];
  return {
    item: firstNextWeek,
    isToday: false,
    statusText: `Upcoming · ${firstNextWeek.day} at ${firstNextWeek.startTime24}`
  };
}

export interface RoleScheduleUpdateRecord {
  id: string;
  sectionId: string;
  courseCode: string;
  courseTitle: string;
  changeType: string;
  summary: string;
  reason?: string;
  proposalTitle?: string;
  timestamp: string;
}

export function extractScopedScheduleUpdates(params: {
  proposals: BackendReschedulingProposalDTO[];
  proposalDetails: Record<string, ReschedulingProposalDetailDTO>;
  disruptions: DisruptionRecordDTO[];
  scopedSections: Section[];
  scopedCourseCodes?: Set<string>;
  scopedBatchCodes?: Set<string>;
}): {
  changeBySectionId: Map<string, ReschedulingComparisonRowDTO>;
  updates: RoleScheduleUpdateRecord[];
  relevantDisruptions: DisruptionRecordDTO[];
} {
  const {
    proposals,
    proposalDetails,
    disruptions,
    scopedSections,
    scopedCourseCodes,
    scopedBatchCodes
  } = params;

  const sectionIds = new Set<string>();
  scopedSections.forEach(s => {
    sectionIds.add(s.id);
    if (s.parentSectionId) sectionIds.add(s.parentSectionId);
  });

  const changeBySectionId = new Map<string, ReschedulingComparisonRowDTO>();
  const updates: RoleScheduleUpdateRecord[] = [];

  const approvedOrPublished = proposals.filter(
    p => p.status === 'approved' || p.status === 'published'
  );

  approvedOrPublished.forEach(prop => {
    const detail = proposalDetails[prop.id];
    const rows = detail?.comparisonRows || [];
    if (rows.length > 0) {
      rows.forEach(row => {
        if (row.changeType === 'unchanged') return;
        const matchesSection =
          sectionIds.has(row.sectionId) ||
          (row.sessionId ? sectionIds.has(row.sessionId) : false);
        const matchesCourse =
          row.courseCode && scopedCourseCodes ? scopedCourseCodes.has(row.courseCode.toUpperCase()) : false;
        const matchesBatch =
          row.batchCode && scopedBatchCodes ? scopedBatchCodes.has(row.batchCode.toUpperCase()) : false;

        if (!matchesSection && !matchesCourse && !matchesBatch) return;

        if (!changeBySectionId.has(row.sectionId)) {
          changeBySectionId.set(row.sectionId, row);
        }

        const beforeLabel = row.before
          ? `${row.before.day} ${row.before.startTime}${row.before.roomCode ? ` (${row.before.roomCode})` : ''}`
          : 'Previous slot';
        const afterLabel =
          row.changeType === 'unplaced'
            ? 'Temporarily Unscheduled / Cancelled'
            : row.after
            ? `${row.after.day} ${row.after.startTime}${row.after.roomCode ? ` (${row.after.roomCode})` : ''}`
            : 'Updated slot';

        updates.push({
          id: `${prop.id}-${row.sectionId}-${row.changeType}`,
          sectionId: row.sectionId,
          courseCode: row.courseCode || 'Course',
          courseTitle: row.courseTitle || 'Scheduled Session',
          changeType: row.changeType,
          summary: `${beforeLabel} -> ${afterLabel}`,
          reason: row.reason || prop.disruption_description,
          proposalTitle: prop.disruption_title || 'Approved Schedule Adjustment',
          timestamp: prop.updated_at || prop.created_at
        });
      });
    } else if (Array.isArray(prop.changes)) {
      prop.changes.forEach(ch => {
        const matchesSection = sectionIds.has(ch.sectionId);
        const matchesCourse =
          ch.courseCode && scopedCourseCodes ? scopedCourseCodes.has(ch.courseCode.toUpperCase()) : false;
        if (!matchesSection && !matchesCourse) return;
        const pseudoRow: ReschedulingComparisonRowDTO = {
          sectionId: ch.sectionId,
          courseCode: ch.courseCode,
          courseTitle: ch.courseTitle,
          changeType: ch.newDay ? 'moved' : 'unplaced',
          before: ch.oldDay
            ? { day: ch.oldDay, startTime: ch.oldStartTime || '', roomId: ch.oldRoomId }
            : null,
          after: ch.newDay
            ? { day: ch.newDay, startTime: ch.newStartTime || '', roomId: ch.newRoomId }
            : null,
          reason: ch.reason
        };
        if (!changeBySectionId.has(ch.sectionId)) {
          changeBySectionId.set(ch.sectionId, pseudoRow);
        }
        updates.push({
          id: `${prop.id}-${ch.sectionId}`,
          sectionId: ch.sectionId,
          courseCode: ch.courseCode || 'Course',
          courseTitle: ch.courseTitle || 'Scheduled Session',
          changeType: pseudoRow.changeType,
          summary: `${ch.oldDay || 'Prev'} ${ch.oldStartTime || ''} -> ${
            ch.newDay ? `${ch.newDay} ${ch.newStartTime || ''}` : 'Unplaced / Cancelled'
          }`,
          reason: ch.reason || prop.disruption_description,
          proposalTitle: prop.disruption_title || 'Approved Schedule Adjustment',
          timestamp: prop.updated_at || prop.created_at
        });
      });
    }
  });

  const relevantDisruptions = disruptions.filter(d => {
    const label = `${d.title || ''} ${d.description || ''} ${d.resourceLabel || ''}`.toUpperCase();
    if (scopedCourseCodes && scopedCourseCodes.size > 0) {
      for (const code of scopedCourseCodes) {
        if (label.includes(code)) return true;
      }
    }
    if (scopedBatchCodes && scopedBatchCodes.size > 0) {
      for (const b of scopedBatchCodes) {
        if (label.includes(b)) return true;
      }
    }
    const resourceId = d.affected_resource_id || '';
    return scopedSections.some(
      s =>
        s.instructorId === resourceId ||
        s.labEngineerId === resourceId ||
        s.assignedSlot?.roomId === resourceId ||
        s.studentGroupId === resourceId
    );
  });

  return { changeBySectionId, updates, relevantDisruptions };
}

export function formatChangeTypeBadge(changeType?: string): {
  label: string;
  tone: 'warning' | 'error' | 'violet' | 'cyan';
} | null {
  if (!changeType || changeType === 'unchanged') return null;
  if (changeType === 'unplaced' || changeType === 'invalid') {
    return { label: 'Cancelled / Unplaced', tone: 'error' };
  }
  if (changeType === 'room_changed') {
    return { label: 'Room Changed', tone: 'cyan' };
  }
  if (changeType === 'moved_and_room_changed') {
    return { label: 'Time & Room Updated', tone: 'warning' };
  }
  return { label: 'Rescheduled', tone: 'warning' };
}
