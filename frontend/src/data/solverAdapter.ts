import { ClassItem } from '../components/ClassDetailsModal';
import { InstitutionalDataStore } from './store';
import {
  SessionComponentType,
  SessionKind,
  UNIVERSITY_PERIODS,
  computeAcademicScheduleConfig,
  formatRange12,
  getDurationBlockByStartPeriod,
  getEffectiveSlotDisplayForDay,
  getLabBlockByStartPeriod,
  isExtendedLectureSession,
  isLabSession,
  minutesToTime24,
  orderWorkingDaysFridayRightmost,
  parseTime24ToMinutes
} from '../types/institutional';

export function getDepartmentBlockClass(code: string): string {
  const upper = code.toUpperCase();
  if (upper.startsWith('CS') || upper.startsWith('MATH')) return 'dept-block-plum';
  if (upper.startsWith('BIO') || upper.startsWith('CHEM')) return 'dept-block-emerald';
  if (upper.startsWith('ENG') || upper.startsWith('MECH')) return 'dept-block-terracotta';
  if (upper.startsWith('ARCH')) return 'dept-block-amber';
  return 'dept-block-rose';
}

export function getDepartmentAccent(code: string): 'plum' | 'emerald' | 'terracotta' {
  const upper = code.toUpperCase();
  if (upper.startsWith('BIO') || upper.startsWith('CHEM')) return 'emerald';
  if (upper.startsWith('ENG') || upper.startsWith('MECH') || upper.startsWith('HUM')) return 'terracotta';
  return 'plum';
}

interface IntervalRecord {
  secId: string;
  code: string;
  startMinutes: number;
  endMinutes: number;
  label: string;
}

function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function buildMatrixSchedule(store: InstitutionalDataStore): {
  scheduleData: Record<string, Record<string, ClassItem[]>>;
  conflicts: Array<{ id: string; description: string; day: string; time: string }>;
} {
  const scheduleData: Record<string, Record<string, ClassItem[]>> = {};
  const computedTiming = computeAcademicScheduleConfig(store.timeStructure);
  const periods =
    computedTiming.periods.length > 0
      ? computedTiming.periods
      : store.timeStructure.periods.length > 0
      ? store.timeStructure.periods
      : UNIVERSITY_PERIODS;

  const fridayEnabled = store.timeStructure.fridayEnabled !== false;
  const scheduledDays = store.sections
    .map(s => s.assignedSlot?.day)
    .filter((d): d is NonNullable<typeof d> => Boolean(d));
  const days = orderWorkingDaysFridayRightmost(
    Array.from(new Set([...(computedTiming.workingDays || []), ...scheduledDays])),
    fridayEnabled || scheduledDays.includes('Fri')
  );

  periods.forEach(period => {
    scheduleData[period] = {};
    days.forEach(day => {
      scheduleData[period][day] = [];
    });
  });

  const conflicts: Array<{ id: string; description: string; day: string; time: string }> = [];

  // Track exact clock-interval occupancy per day for rooms, instructors, lab engineers, and student cohorts
  const roomIntervals = new Map<string, IntervalRecord[]>();
  const instIntervals = new Map<string, IntervalRecord[]>();
  const engIntervals = new Map<string, IntervalRecord[]>();
  const groupIntervals = new Map<string, IntervalRecord[]>();
  const rawGroupIntervals = new Map<string, IntervalRecord[]>();
  const studentIntervals = new Map<string, IntervalRecord[]>();
  const electiveBatchIntervals = new Map<string, IntervalRecord[]>();
  const electiveGroupsById = new Map((store.electiveGroups || []).map(g => [g.id, g]));

  const checkAndRecord = (
    map: Map<string, IntervalRecord[]>,
    key: string,
    record: IntervalRecord,
    buildMessage: (other: IntervalRecord) => string,
    conflictPrefix: string,
    day: string,
    timeLabel: string
  ): boolean => {
    const existingList = map.get(key) || [];
    let collided = false;
    existingList.forEach(other => {
      if (other.secId !== record.secId && intervalsOverlap(record.startMinutes, record.endMinutes, other.startMinutes, other.endMinutes)) {
        collided = true;
        conflicts.push({
          id: `conflict-${conflictPrefix}-${record.secId}-${other.secId}`,
          description: buildMessage(other),
          day,
          time: timeLabel
        });
      }
    });
    existingList.push(record);
    map.set(key, existingList);
    return collided;
  };

  const normalizeBaseSection = (raw?: string): string =>
    String(raw || 'A').replace(/-lab$/i, '').replace(/-m\d+$/i, '').trim().toUpperCase() || 'A';

  const distinctSectionsByGroup = new Map<string, Set<string>>();
  store.sections.forEach(s => {
    const egId = s.electiveGroupId || (s.studentGroupId?.startsWith('eg::') ? s.studentGroupId.slice(4) : '');
    if (egId || !s.studentGroupId) return;
    const upperSec = String(s.sectionNumber || 'A').trim().toUpperCase();
    if (upperSec === 'ALL' || upperSec.includes('+') || upperSec.includes('/')) return;
    const baseSec = normalizeBaseSection(upperSec);
    const set = distinctSectionsByGroup.get(s.studentGroupId) || new Set<string>();
    set.add(baseSec);
    distinctSectionsByGroup.set(s.studentGroupId, set);
  });

  const getSectionCohortKeys = (gid: string, rawSec?: string): string[] => {
    const distinct = distinctSectionsByGroup.get(gid);
    if (!distinct || distinct.size <= 1) return [gid];
    const upperSec = String(rawSec || 'A').trim().toUpperCase();
    if (upperSec === 'ALL') {
      return Array.from(distinct)
        .sort()
        .map(tok => `${gid}::sec::${tok}`);
    }
    if (upperSec.includes('+') || upperSec.includes('/')) {
      const parts = upperSec
        .replace(/\//g, '+')
        .split('+')
        .map(p => normalizeBaseSection(p))
        .filter(Boolean);
      return parts.length > 0 ? parts.map(p => `${gid}::sec::${p}`) : [gid];
    }
    return [`${gid}::sec::${normalizeBaseSection(upperSec)}`];
  };

  const siblingLecExact = new Map<string, string>();
  const siblingLecUntyped = new Map<string, string>();
  const siblingLecGroupTermCandidates = new Map<string, Set<string>>();
  const siblingLecGroupCandidates = new Map<string, Set<string>>();

  store.sections.forEach(s => {
    if (!s.instructorId) return;
    const sIsExt = isExtendedLectureSession({
      sessionType: s.assignedSlot?.sessionType || s.sessionType,
      componentType: s.assignedSlot?.componentType || s.componentType
    });
    const sIsLab =
      !sIsExt &&
      isLabSession({
        sessionType: s.assignedSlot?.sessionType || s.sessionType,
        componentType: s.assignedSlot?.componentType || s.componentType,
        spanSlots: s.assignedSlot?.spanSlots || s.spanSlots,
        sectionNumber: s.sectionNumber
      });
    if (sIsLab) return;
    const egId = s.electiveGroupId || (s.studentGroupId?.startsWith('eg::') ? s.studentGroupId.slice(4) : '');
    const tId = String(s.termId || '').trim();
    const baseSec = normalizeBaseSection(s.sectionNumber);
    if (egId) {
      if (tId) siblingLecExact.set(`${s.courseId}::eg::${egId}::${tId}`, s.instructorId);
      if (!siblingLecUntyped.has(`${s.courseId}::eg::${egId}`)) {
        siblingLecUntyped.set(`${s.courseId}::eg::${egId}`, s.instructorId);
      }
    } else {
      if (tId) {
        siblingLecExact.set(`${s.courseId}::${s.studentGroupId}::${baseSec}::${tId}`, s.instructorId);
        const gtKey = `${s.courseId}::${s.studentGroupId}::${tId}`;
        const gtSet = siblingLecGroupTermCandidates.get(gtKey) || new Set<string>();
        gtSet.add(s.instructorId);
        siblingLecGroupTermCandidates.set(gtKey, gtSet);
      }
      if (!siblingLecUntyped.has(`${s.courseId}::${s.studentGroupId}::${baseSec}`)) {
        siblingLecUntyped.set(`${s.courseId}::${s.studentGroupId}::${baseSec}`, s.instructorId);
      }
      const gKey = `${s.courseId}::${s.studentGroupId}`;
      const gSet = siblingLecGroupCandidates.get(gKey) || new Set<string>();
      gSet.add(s.instructorId);
      siblingLecGroupCandidates.set(gKey, gSet);
    }
  });

  const lookupSiblingLectureInstructor = (sec: (typeof store.sections)[number], egId?: string): string => {
    const tId = String(sec.termId || '').trim();
    const baseSec = normalizeBaseSection(sec.sectionNumber);
    if (egId) {
      if (tId && siblingLecExact.has(`${sec.courseId}::eg::${egId}::${tId}`)) {
        return siblingLecExact.get(`${sec.courseId}::eg::${egId}::${tId}`) || '';
      }
      return siblingLecUntyped.get(`${sec.courseId}::eg::${egId}`) || '';
    }
    if (tId && siblingLecExact.has(`${sec.courseId}::${sec.studentGroupId}::${baseSec}::${tId}`)) {
      return siblingLecExact.get(`${sec.courseId}::${sec.studentGroupId}::${baseSec}::${tId}`) || '';
    }
    if (siblingLecUntyped.has(`${sec.courseId}::${sec.studentGroupId}::${baseSec}`)) {
      return siblingLecUntyped.get(`${sec.courseId}::${sec.studentGroupId}::${baseSec}`) || '';
    }
    if (tId) {
      const gtSet = siblingLecGroupTermCandidates.get(`${sec.courseId}::${sec.studentGroupId}::${tId}`);
      if (gtSet && gtSet.size === 1) return Array.from(gtSet)[0] || '';
    }
    const gSet = siblingLecGroupCandidates.get(`${sec.courseId}::${sec.studentGroupId}`);
    if (gSet && gSet.size === 1) return Array.from(gSet)[0] || '';
    return '';
  };

  store.sections.forEach(sec => {
    if (!sec.assignedSlot) return;

    const { day, timeSlot, roomId } = sec.assignedSlot;
    if (!scheduleData[timeSlot]) {
      scheduleData[timeSlot] = {};
      days.forEach(d => {
        scheduleData[timeSlot][d] = [];
      });
    }
    if (!scheduleData[timeSlot][day]) {
      scheduleData[timeSlot][day] = [];
    }

    const course = store.courses.find(c => c.id === sec.courseId);
    const room = store.rooms.find(r => r.id === roomId);
    const resolvedEgId =
      sec.electiveGroupId ||
      (sec.studentGroupId?.startsWith('eg::') ? sec.studentGroupId.slice(4) : undefined);
    const electiveGroup = resolvedEgId ? electiveGroupsById.get(resolvedEgId) : undefined;
    const group = resolvedEgId ? undefined : store.studentGroups.find(g => g.id === sec.studentGroupId);
    const sharedGroups = resolvedEgId
      ? []
      : (sec.sharedGroupIds || [])
          .map(id => store.studentGroups.find(g => g.id === id))
          .filter((g): g is NonNullable<typeof g> => Boolean(g));
    const dept = store.departments.find(d => d.id === (course?.departmentId || electiveGroup?.departmentId));

    const isExtendedLecture = isExtendedLectureSession({
      sessionType: sec.assignedSlot.sessionType || sec.sessionType,
      componentType: sec.assignedSlot.componentType || sec.componentType,
      courseType: course?.courseType
    });

    const isLab =
      !isExtendedLecture &&
      isLabSession({
        sessionType: sec.assignedSlot.sessionType || sec.sessionType,
        componentType: sec.assignedSlot.componentType || sec.componentType,
        courseType: course?.courseType,
        spanSlots: sec.assignedSlot.spanSlots || sec.spanSlots,
        sectionNumber: sec.sectionNumber
      });

    const resolvedInstructorId =
      sec.instructorId ||
      (isLab ? lookupSiblingLectureInstructor(sec, resolvedEgId) : '') ||
      electiveGroup?.instructorId ||
      course?.assignedInstructorId ||
      '';
    const instructor = resolvedInstructorId
      ? store.instructors.find(i => i.id === resolvedInstructorId)
      : undefined;

    // Extended Lectures NEVER require or bind a Lab Engineer
    const resolvedLabEngId = isLab
      ? sec.labEngineerId || course?.assignedLabEngineerId || ''
      : '';
    const labEngineer = resolvedLabEngId
      ? store.instructors.find(i => i.id === resolvedLabEngId)
      : undefined;

    const code = course?.code || electiveGroup?.courseCode || 'CRS-101';
    const title = course?.title || electiveGroup?.courseTitle || 'Academic Seminar';
    const roomCode = room?.code || 'Hall A1';
    const profName =
      instructor?.name ||
      (!sec.instructorId ? electiveGroup?.instructorName : undefined) ||
      'Unassigned Instructor';
    const labEngineerName = labEngineer?.name;
    const egDisplayName =
      sec.electiveGroupName ||
      electiveGroup?.name ||
      sec.electiveGroupCode ||
      electiveGroup?.groupCode ||
      sec.sectionNumber ||
      'Elective Group';
    const cohortCode = resolvedEgId
      ? egDisplayName
      : sharedGroups.length > 0
      ? `${group?.code || 'Cohort'} + ${sharedGroups.map(g => g.code).join(', ')}`
      : group?.code ||
        (sec.studentGroupId?.startsWith('orphaned::')
          ? `Unassigned Cohort (${sec.sectionNumber || 'A'})`
          : 'Unassigned Cohort');

    const effectiveDaySlot = getEffectiveSlotDisplayForDay(day, timeSlot, computedTiming);
    const baseSlotMeta = computedTiming.slots.find(s => s.period === timeSlot);

    const labBlockMeta = isLab ? getLabBlockByStartPeriod(timeSlot, store.timeStructure, day) : undefined;
    const defaultExtDuration = computedTiming.extendedLectureSplitAllowed
      ? computedTiming.extendedLectureSessionDurations[0] || 180
      : 180;
    const resolvedDurationMinutes = isExtendedLecture
      ? (sec.assignedSlot.durationMinutes || defaultExtDuration)
      : isLab
      ? (sec.assignedSlot.durationMinutes || labBlockMeta?.durationMinutes || computedTiming.labDurationMinutes || 180)
      : (sec.assignedSlot.durationMinutes || (effectiveDaySlot.isOpen ? effectiveDaySlot.durationMinutes : computedTiming.periodLengthMinutes || 50));

    const extBlockMeta = isExtendedLecture
      ? getDurationBlockByStartPeriod(timeSlot, resolvedDurationMinutes, store.timeStructure, day)
      : undefined;

    const spanSlots = isExtendedLecture
      ? (sec.assignedSlot.spanSlots ||
          sec.spanSlots ||
          extBlockMeta?.spanSlots ||
          Math.max(1, Math.ceil((resolvedDurationMinutes - (computedTiming.periodLengthMinutes || 50)) / Math.max(1, (computedTiming.periodLengthMinutes || 50) + (computedTiming.shortBreakEnabled ? computedTiming.shortBreakMinutes : 0))) + 1))
      : isLab
      ? (sec.assignedSlot.spanSlots || labBlockMeta?.spanSlots || computedTiming.labSpanSlots || 3)
      : 1;

    const sessionType: SessionKind = isExtendedLecture
      ? 'Extended Lecture'
      : isLab
      ? 'Lab'
      : 'Lecture';
    const componentType: SessionComponentType = isExtendedLecture
      ? 'extended_lecture'
      : isLab
      ? 'lab'
      : 'lecture';

    const startMinutes =
      sec.assignedSlot.startMinutes ??
      (sec.assignedSlot.startTime24 ? parseTime24ToMinutes(sec.assignedSlot.startTime24, 540) : undefined) ??
      effectiveDaySlot.slot?.startMinutes ??
      baseSlotMeta?.startMinutes ??
      540;
    const endMinutes =
      sec.assignedSlot.endMinutes ??
      (sec.assignedSlot.endTime24 ? parseTime24ToMinutes(sec.assignedSlot.endTime24, startMinutes + resolvedDurationMinutes) : undefined) ??
      startMinutes + resolvedDurationMinutes;
    const startTime24 = sec.assignedSlot.startTime24 || minutesToTime24(startMinutes);
    const endTime24 = sec.assignedSlot.endTime24 || minutesToTime24(endMinutes);

    const continuousTimeLabel = isExtendedLecture
      ? (sec.assignedSlot.continuousTimeLabel ||
          extBlockMeta?.continuousLabel ||
          formatRange12(startMinutes, endMinutes, true))
      : isLab
      ? (sec.assignedSlot.continuousTimeLabel ||
          (day === 'Fri' ? labBlockMeta?.continuousLabel : undefined) ||
          labBlockMeta?.continuousLabel ||
          computedTiming.continuousLabBlocks[0]?.continuousLabel ||
          formatRange12(startMinutes, endMinutes, true))
      : undefined;

    const effectiveDisplayTime = isLab || (isExtendedLecture && (spanSlots > 1 || resolvedDurationMinutes > 60))
      ? continuousTimeLabel || timeSlot
      : effectiveDaySlot.isOpen && effectiveDaySlot.isFridaySpecial
      ? effectiveDaySlot.period
      : timeSlot;

    let hasConflict = false;
    if (room?.id || roomCode) {
      if (
        checkAndRecord(
          roomIntervals,
          `${day}__${room?.id || roomCode}`,
          { secId: sec.id, code, startMinutes, endMinutes, label: roomCode },
          other => `Room ${roomCode} double-booked on ${day}: ${code} (${startTime24}–${endTime24}) overlaps ${other.code}`,
          'room',
          day,
          effectiveDisplayTime
        )
      ) {
        hasConflict = true;
      }
    }

    if (instructor?.id) {
      if (
        checkAndRecord(
          instIntervals,
          `${day}__${instructor.id}`,
          { secId: sec.id, code, startMinutes, endMinutes, label: profName },
          other => `Instructor ${profName} double-booked on ${day} (${startTime24}–${endTime24}): ${code} and ${other.code}`,
          'prof',
          day,
          effectiveDisplayTime
        )
      ) {
        hasConflict = true;
      }
    }

    if (labEngineer?.id && labEngineer.id !== instructor?.id) {
      if (
        checkAndRecord(
          engIntervals,
          `${day}__${labEngineer.id}`,
          { secId: sec.id, code, startMinutes, endMinutes, label: labEngineer.name },
          other => `Lab Engineer ${labEngineer.name} double-booked on ${day} (${startTime24}–${endTime24}): ${code} and ${other.code}`,
          'eng',
          day,
          effectiveDisplayTime
        )
      ) {
        hasConflict = true;
      }
    }

    if (resolvedEgId) {
      if (
        checkAndRecord(
          groupIntervals,
          `${day}__eg::${resolvedEgId}`,
          { secId: sec.id, code, startMinutes, endMinutes, label: egDisplayName },
          other => `Elective group "${egDisplayName}" has overlapping classes on ${day} (${startTime24}–${endTime24}): ${code} and ${other.code}`,
          'elective-self',
          day,
          effectiveDisplayTime
        )
      ) {
        hasConflict = true;
      }
      const stuIds =
        (sec.enrolledStudentIds && sec.enrolledStudentIds.length > 0
          ? sec.enrolledStudentIds
          : electiveGroup?.enrolledStudentIds) || [];
      let flaggedStudentOverlap = false;
      stuIds.forEach(sid => {
        const existingStu = studentIntervals.get(`${day}__${sid}`) || [];
        if (!flaggedStudentOverlap) {
          const hit = existingStu.find(
            other => other.secId !== sec.id && intervalsOverlap(startMinutes, endMinutes, other.startMinutes, other.endMinutes)
          );
          if (hit) {
            flaggedStudentOverlap = true;
            hasConflict = true;
            conflicts.push({
              id: `conflict-stu-${sec.id}-${hit.secId}`,
              description: `Enrolled student overlap on ${day} (${startTime24}–${endTime24}): ${code} (${egDisplayName}) conflicts with ${hit.code} (${hit.label})`,
              day,
              time: effectiveDisplayTime
            });
          }
        }
        existingStu.push({ secId: sec.id, code, startMinutes, endMinutes, label: egDisplayName });
        studentIntervals.set(`${day}__${sid}`, existingStu);
      });

      const hbIds =
        (sec.enrolledHomeBatchIds && sec.enrolledHomeBatchIds.length > 0
          ? sec.enrolledHomeBatchIds
          : electiveGroup?.enrolledHomeBatchIds) || [];
      hbIds.forEach(hbId => {
        const hbGrp = store.studentGroups.find(g => g.id === hbId);
        const regularAtTime = (rawGroupIntervals.get(`${day}__${hbId}`) || []).find(
          other => other.secId !== sec.id && intervalsOverlap(startMinutes, endMinutes, other.startMinutes, other.endMinutes)
        );
        if (regularAtTime) {
          hasConflict = true;
          conflicts.push({
            id: `conflict-eb-${sec.id}-${regularAtTime.secId}-${hbId}`,
            description: `Students from ${hbGrp?.code || hbId} in "${egDisplayName}" (${code}) overlap ${regularAtTime.code} on ${day} (${startTime24}–${endTime24})`,
            day,
            time: effectiveDisplayTime
          });
        }
        const ebList = electiveBatchIntervals.get(`${day}__${hbId}`) || [];
        ebList.push({ secId: sec.id, code, startMinutes, endMinutes, label: egDisplayName });
        electiveBatchIntervals.set(`${day}__${hbId}`, ebList);
      });
    } else {
      const allGroupIds = Array.from(new Set([sec.studentGroupId, ...(sec.sharedGroupIds || [])].filter(Boolean)));
      allGroupIds.forEach(gid => {
        const grp = store.studentGroups.find(g => g.id === gid);
        const grpLabel =
          grp?.code ||
          (gid.startsWith('orphaned::') ? `${code} (${sec.sectionNumber || 'A'})` : gid);
        const cohortKeys = getSectionCohortKeys(gid, sec.sectionNumber);
        const secLabelSuffix =
          cohortKeys.length === 1 && cohortKeys[0].includes('::sec::')
            ? ` (${cohortKeys[0].split('::sec::')[1]})`
            : '';
        cohortKeys.forEach(ck => {
          if (
            checkAndRecord(
              groupIntervals,
              `${day}__${ck}`,
              { secId: sec.id, code, startMinutes, endMinutes, label: `${grpLabel}${secLabelSuffix}` },
              other => `Cohort ${grpLabel}${secLabelSuffix} has overlapping classes on ${day} (${startTime24}–${endTime24}): ${code} and ${other.code}`,
              'cohort',
              day,
              effectiveDisplayTime
            )
          ) {
            hasConflict = true;
          }
        });
        const rawList = rawGroupIntervals.get(`${day}__${gid}`) || [];
        rawList.push({ secId: sec.id, code, startMinutes, endMinutes, label: grp?.code || gid });
        rawGroupIntervals.set(`${day}__${gid}`, rawList);

        const elecOverlap = (electiveBatchIntervals.get(`${day}__${gid}`) || []).find(
          other => other.secId !== sec.id && intervalsOverlap(startMinutes, endMinutes, other.startMinutes, other.endMinutes)
        );
        if (elecOverlap) {
          hasConflict = true;
          conflicts.push({
            id: `conflict-eb-${sec.id}-${elecOverlap.secId}-${gid}`,
            description: `Students from ${grp?.code || gid} attending ${elecOverlap.code} (${elecOverlap.label}) overlap compulsory ${code} on ${day} (${startTime24}–${endTime24})`,
            day,
            time: effectiveDisplayTime
          });
        }
      });
    }

    const capacity = room?.capacity || 40;
    const enrolled = resolvedEgId
      ? Math.max(sec.enrolledCount ?? electiveGroup?.enrolledCount ?? sec.expectedEnrollment ?? 1, 1)
      : (sec.expectedEnrollment || group?.size || 30);

    const classItem: ClassItem = {
      id: sec.id,
      code,
      title,
      room: roomCode,
      roomId: room?.id,
      prof: profName,
      instructorId: instructor?.id,
      labEngineerId: labEngineer?.id,
      labEngineerName,
      cohort: cohortCode,
      studentGroupId: resolvedEgId ? `eg::${resolvedEgId}` : group?.id,
      sharedGroupIds: resolvedEgId ? [] : sec.sharedGroupIds,
      isElectiveGroup: Boolean(resolvedEgId),
      electiveGroupId: resolvedEgId,
      electiveGroupName: sec.electiveGroupName || electiveGroup?.name,
      electiveGroupCode: sec.electiveGroupCode || electiveGroup?.groupCode,
      enrolledCount: resolvedEgId ? (sec.enrolledCount ?? electiveGroup?.enrolledCount ?? 0) : undefined,
      enrolledStudentIds: resolvedEgId
        ? ((sec.enrolledStudentIds && sec.enrolledStudentIds.length > 0
            ? sec.enrolledStudentIds
            : electiveGroup?.enrolledStudentIds) || [])
        : undefined,
      sourceSectionsSummary:
        sec.sourceSectionsSummary ||
        (typeof electiveGroup?.sourceSectionsSummary === 'string'
          ? electiveGroup.sourceSectionsSummary
          : undefined),
      departmentId: dept?.id,
      departmentName: dept?.name || 'General Sciences',
      sectionNumber: resolvedEgId
        ? (sec.electiveGroupCode || electiveGroup?.groupCode || sec.sectionNumber)
        : sec.sectionNumber,
      capacity,
      enrolled,
      time: timeSlot,
      effectiveTime: effectiveDisplayTime,
      startTime24,
      endTime24,
      startMinutes,
      endMinutes,
      isSplitLab: isLab ? sec.assignedSlot.isSplitLab : false,
      isExtendedLecture,
      isSplitExtendedLecture:
        Boolean(sec.assignedSlot.isSplitExtendedLecture) ||
        (isExtendedLecture && resolvedDurationMinutes < 180),
      slotSource: sec.assignedSlot.slotSource,
      day,
      type: sessionType,
      sessionType,
      componentType,
      spanSlots,
      durationMinutes: resolvedDurationMinutes,
      continuousTimeLabel,
      credits: course?.creditHours || 3,
      accent: getDepartmentAccent(code),
      isLocked: sec.isLocked,
      hasConflict,
      constraintStatus: hasConflict ? 'Soft Penalty Resolved' : 'Optimal'
    };

    scheduleData[timeSlot][day].push(classItem);
  });

  return { scheduleData, conflicts };
}

