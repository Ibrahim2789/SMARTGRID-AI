import React, { useState, useEffect } from 'react';
import { Clock, MapPin, User, Users, CheckCircle, Lock, Unlock, ArrowRightLeft, Check } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  institutionalStore,
  useInstitutionalData,
  buildEntrySlotUpdatePayload
} from '../data/store';
import {
  Course,
  DayOfWeek,
  SessionComponentType,
  SessionKind,
  VALID_CONTINUOUS_LAB_BLOCKS,
  computeAcademicScheduleConfig,
  getContinuousBlocksForDuration,
  getDurationBlockByStartPeriod,
  getLabBlockByStartPeriod,
  getEffectiveSlotDisplayForDay,
  isExtendedLectureSession,
  isLabSession
} from '../types/institutional';
import { showAppPopup } from './ToastPopupHost';
import {
  getStoredUser,
  updateSectionSlotBackend,
  swapSectionsBackend,
  toggleSectionLockBackend,
  patchTimetableEntriesBackend
} from '../services/votingApi';
import { Badge, Button, Modal, Select } from './ui';

export interface ClassItem {
  id: string;
  code: string;
  title: string;
  room: string;
  roomId?: string;
  prof: string;
  instructorId?: string;
  labEngineerId?: string;
  labEngineerName?: string;
  cohort: string;
  studentGroupId?: string;
  sharedGroupIds?: string[];
  isElectiveGroup?: boolean;
  electiveGroupId?: string;
  electiveGroupName?: string;
  electiveGroupCode?: string;
  enrolledCount?: number;
  enrolledStudentIds?: string[];
  sourceSectionsSummary?: string;
  departmentId?: string;
  departmentName?: string;
  sectionNumber?: string;
  capacity?: number;
  enrolled?: number;
  time?: string;
  effectiveTime?: string;
  startTime24?: string;
  endTime24?: string;
  startMinutes?: number;
  endMinutes?: number;
  isSplitLab?: boolean;
  isExtendedLecture?: boolean;
  isSplitExtendedLecture?: boolean;
  courseType?: Course['courseType'];
  slotSource?: 'regular' | 'friday_regular' | 'friday_compressed';
  day?: string;
  type?: 'Lecture' | 'Lab' | 'Extended Lecture' | 'Laboratory' | 'Studio' | 'Recitation';
  sessionType?: SessionKind;
  componentType?: SessionComponentType;
  spanSlots?: number; // 1 for Lecture, N for continuous Lab or Extended Lecture
  durationMinutes?: number;
  continuousTimeLabel?: string; // e.g., '9:00 AM – 12:00 PM' or '2:30 PM – 4:55 PM'
  credits?: number;
  accent: 'plum' | 'terracotta' | 'emerald';
  isLocked?: boolean;
  hasConflict?: boolean;
  constraintStatus?: 'Optimal' | 'Soft Penalty Resolved' | 'Equilibrium Confirmed';
}

interface ClassDetailsModalProps {
  classItem: ClassItem | null;
  onClose: () => void;
  onLocateInMatrix?: (code: string) => void;
  canEdit?: boolean;
}

export const ClassDetailsModal: React.FC<ClassDetailsModalProps> = ({
  classItem,
  onClose,
  onLocateInMatrix,
  canEdit = true
}) => {
  const store = useInstitutionalData();
  const computedTiming = computeAcademicScheduleConfig(store.timeStructure);
  const activeLabBlocks =
    computedTiming.continuousLabBlocks.length > 0
      ? computedTiming.continuousLabBlocks
      : VALID_CONTINUOUS_LAB_BLOCKS;

  const [isReassigning, setIsReassigning] = useState(false);
  const [isSwapping, setIsSwapping] = useState(false);
  const [selectedSwapSectionId, setSelectedSwapSectionId] = useState<string>('');
  const [selectedDay, setSelectedDay] = useState<DayOfWeek>('Mon');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('');
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const isExtLecture = classItem
    ? Boolean(classItem.isExtendedLecture) || isExtendedLectureSession(classItem)
    : false;
  const isLab = classItem ? !isExtLecture && isLabSession(classItem) : false;

  useEffect(() => {
    if (classItem) {
      setIsReassigning(false);
      setIsSwapping(false);
      setSavedNotice(null);
      const validDays = computedTiming.workingDays;
      const initialDay = validDays.includes(classItem.day as DayOfWeek)
        ? (classItem.day as DayOfWeek)
        : validDays[0] || 'Mon';
      setSelectedDay(initialDay);
      setSelectedPeriod(classItem.time || computedTiming.periods[0] || '9:00 – 9:50 AM');
      const eligibleRooms = isExtLecture
        ? store.rooms.filter(r => r.type !== 'lab')
        : store.rooms;
      const matchedRoom = eligibleRooms.find(
        r => r.id === classItem.roomId || r.code === classItem.room
      );
      setSelectedRoomId(matchedRoom?.id || eligibleRooms[0]?.id || store.rooms[0]?.id || '');
    }
  }, [classItem, isExtLecture, store.rooms, store.timeStructure]);

  const isStoreBacked = classItem ? store.sections.some(s => s.id === classItem.id) : false;
  const currentSec = classItem ? store.sections.find(s => s.id === classItem.id) : undefined;
  const isLocked = currentSec ? Boolean(currentSec.isLocked) : Boolean(classItem?.isLocked);
  const effectiveSlotInfo = getEffectiveSlotDisplayForDay(
    classItem?.day || 'Mon',
    classItem?.time || '',
    computedTiming
  );
  const displayDurationMinutes = isExtLecture
    ? classItem?.durationMinutes || computedTiming.labDurationMinutes || 180
    : isLab
    ? classItem?.durationMinutes || computedTiming.labDurationMinutes
    : classItem?.durationMinutes ||
      (effectiveSlotInfo.isOpen
        ? effectiveSlotInfo.durationMinutes
        : computedTiming.periodLengthMinutes);
  const displayTimeWindow = isExtLecture
    ? classItem?.continuousTimeLabel ||
      getDurationBlockByStartPeriod(
        classItem?.time || '',
        displayDurationMinutes,
        store.timeStructure,
        classItem?.day
      )?.continuousLabel ||
      (classItem?.startTime24 && classItem?.endTime24
        ? `${classItem.startTime24} – ${classItem.endTime24}`
        : classItem?.time)
    : isLab
    ? classItem?.continuousTimeLabel ||
      getLabBlockByStartPeriod(classItem?.time || '', store.timeStructure, classItem?.day)
        ?.continuousLabel ||
      (classItem?.startTime24 && classItem?.endTime24
        ? `${classItem.startTime24} – ${classItem.endTime24}`
        : classItem?.time)
    : classItem?.effectiveTime ||
      (effectiveSlotInfo.isOpen ? effectiveSlotInfo.period : classItem?.time) ||
      computedTiming.periods[0] ||
      '9:00 – 9:50 AM';
  const resolvedCourse = currentSec
    ? store.courses.find(c => c.id === currentSec.courseId)
    : undefined;
  const resolvedLabEngId = isExtLecture
    ? undefined
    : classItem?.labEngineerId ||
      currentSec?.labEngineerId ||
      resolvedCourse?.assignedLabEngineerId;
  const resolvedLabEngName = isExtLecture
    ? undefined
    : classItem?.labEngineerName ||
      (resolvedLabEngId ? store.instructors.find(i => i.id === resolvedLabEngId)?.name : undefined);

  const dayLabBlocks =
    selectedDay === 'Fri' ? computedTiming.fridaySchedule.continuousLabBlocks : activeLabBlocks;
  const dayExtBlocks = isExtLecture
    ? getContinuousBlocksForDuration(displayDurationMinutes, store.timeStructure, selectedDay)
    : [];
  const dayLecturePeriods =
    selectedDay === 'Fri' ? computedTiming.fridaySchedule.validBasePeriods : computedTiming.periods;
  const selectableRooms = isExtLecture
    ? store.rooms.filter(r => r.type !== 'lab')
    : store.rooms;

  const handleSaveSlotChange = async () => {
    if (!classItem || !isStoreBacked) return;
    const storedUser = getStoredUser();
    if (!storedUser?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in as an administrator to persist timetable slot edits to Supabase.',
        variant: 'error'
      });
      return;
    }

    const nextSlot = {
      day: selectedDay,
      timeSlot: selectedPeriod,
      roomId: selectedRoomId
    };

    try {
      const fresh = institutionalStore.get();
      const activeVersionId = fresh.scenarios[0]?.id;
      const entryUpdate = buildEntrySlotUpdatePayload(
        classItem.id,
        fresh.sections,
        nextSlot,
        fresh.timeStructure
      );
      if (activeVersionId) {
        await patchTimetableEntriesBackend(storedUser, activeVersionId, {
          updates: [entryUpdate]
        });
      } else {
        await updateSectionSlotBackend(
          storedUser,
          String(entryUpdate.sectionId || classItem.id),
          nextSlot
        );
      }
      institutionalStore.updateSectionSlot(classItem.id, nextSlot);
      const newRoom = store.rooms.find(r => r.id === selectedRoomId);
      const slotWindow = isExtLecture
        ? getDurationBlockByStartPeriod(
            selectedPeriod,
            displayDurationMinutes,
            store.timeStructure,
            selectedDay
          )?.continuousLabel || selectedPeriod
        : isLab
        ? getLabBlockByStartPeriod(selectedPeriod, store.timeStructure, selectedDay)
            ?.continuousLabel || selectedPeriod
        : getEffectiveSlotDisplayForDay(selectedDay, selectedPeriod, computedTiming).period;
      const msg = `Rescheduled ${classItem.code} to ${selectedDay} · ${slotWindow} in ${newRoom?.code || 'selected room'}.`;
      setSavedNotice(msg);
      showAppPopup({ title: 'Session Rescheduled', message: msg, variant: 'success' });
      setIsReassigning(false);
      setTimeout(() => {
        onClose();
      }, 900);
    } catch (err) {
      showAppPopup({
        title: 'Reschedule Failed',
        message:
          err instanceof Error ? err.message : 'Unable to save slot reassignment to Supabase.',
        variant: 'error'
      });
    }
  };

  const otherSections = classItem
    ? store.sections.filter(
        s =>
          s.id !== classItem.id &&
          Boolean(s.assignedSlot) &&
          (s.studentGroupId === classItem.studentGroupId || !classItem.studentGroupId)
      )
    : [];

  const handleExecuteSwap = async () => {
    if (!classItem || !selectedSwapSectionId) return;
    const storedUser = getStoredUser();
    if (!storedUser?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in as an administrator to persist slot swaps to Supabase.',
        variant: 'error'
      });
      return;
    }

    try {
      const fresh = institutionalStore.get();
      const activeVersionId = fresh.scenarios[0]?.id;
      const secA = fresh.sections.find(s => s.id === classItem.id);
      const secB = fresh.sections.find(s => s.id === selectedSwapSectionId);
      if (activeVersionId && secA?.assignedSlot && secB?.assignedSlot) {
        const upA = buildEntrySlotUpdatePayload(
          classItem.id,
          fresh.sections,
          {
            day: secB.assignedSlot.day,
            timeSlot: secB.assignedSlot.timeSlot,
            roomId: secB.assignedSlot.roomId
          },
          fresh.timeStructure
        );
        const upB = buildEntrySlotUpdatePayload(
          selectedSwapSectionId,
          fresh.sections,
          {
            day: secA.assignedSlot.day,
            timeSlot: secA.assignedSlot.timeSlot,
            roomId: secA.assignedSlot.roomId
          },
          fresh.timeStructure
        );
        await patchTimetableEntriesBackend(storedUser, activeVersionId, { updates: [upA, upB] });
      } else {
        await swapSectionsBackend(storedUser, classItem.id, selectedSwapSectionId);
      }
      const res = institutionalStore.swapSectionSlots(classItem.id, selectedSwapSectionId);
      setSavedNotice(res.message);
      showAppPopup({ title: 'Sessions Swapped', message: res.message, variant: 'success' });
      setIsSwapping(false);
      setTimeout(() => {
        onClose();
      }, 1000);
    } catch (err) {
      showAppPopup({
        title: 'Swap Failed',
        message: err instanceof Error ? err.message : 'Unable to persist slot swap to Supabase.',
        variant: 'error'
      });
    }
  };

  const handleToggleLock = async () => {
    if (!classItem || !isStoreBacked) return;
    const storedUser = getStoredUser();
    if (!storedUser?.token) {
      showAppPopup({
        title: 'Sign-In Required',
        message: 'Sign in as an administrator to pin/unpin slots in Supabase.',
        variant: 'error'
      });
      return;
    }

    try {
      const result = await toggleSectionLockBackend(storedUser, classItem.id, !isLocked);
      institutionalStore.toggleSectionLock(classItem.id);
      const msg = result.isLocked
        ? `${classItem.code} locked to current room and slot.`
        : `${classItem.code} unlocked for future solver runs.`;
      setSavedNotice(msg);
      showAppPopup({
        title: result.isLocked ? 'Session Locked' : 'Session Unlocked',
        message: msg,
        variant: 'info'
      });
    } catch (err) {
      showAppPopup({
        title: 'Lock Update Failed',
        message: err instanceof Error ? err.message : 'Unable to update lock state in Supabase.',
        variant: 'error'
      });
    }
  };

  return (
    <Modal
      open={Boolean(classItem)}
      onClose={onClose}
      size="lg"
      title={classItem?.title}
      subtitle={
        classItem ? (
          <div className="space-y-1 pt-0.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#062b42]/70">
              <span className="font-mono-tabular font-bold text-[#062b42]">{classItem.code}</span>
              <span aria-hidden="true">·</span>
              <Badge tone={isExtLecture ? 'warning' : isLab ? 'violet' : 'cyan'}>
                {isExtLecture
                  ? classItem.isSplitExtendedLecture
                    ? `Extended Lecture (${displayDurationMinutes}m Split)`
                    : `Extended Lecture (${displayDurationMinutes}m Continuous)`
                  : isLab
                  ? `Lab (${
                      displayDurationMinutes === computedTiming.labDurationMinutes
                        ? `${computedTiming.labDurationHoursLabel} Continuous`
                        : `${displayDurationMinutes}m Continuous`
                    } / ${displayDurationMinutes}m)`
                  : `Lecture (${displayDurationMinutes} Mins)`}
              </Badge>
              {classItem.isElectiveGroup && (
                <Badge tone="violet">Elective Group</Badge>
              )}
              <span className="font-mono-tabular">{classItem.credits || 4} credits</span>
              {isLocked && (
                <Badge tone="navy">
                  <Lock className="w-3 h-3" />
                  <span>Pinned</span>
                </Badge>
              )}
            </div>
            <div className="text-xs text-[#062b42]/68">
              {classItem.isElectiveGroup ? 'Elective Group:' : 'Cohort Track:'}{' '}
              <span className="font-semibold text-[#062b42] font-mono-tabular">
                {classItem.isElectiveGroup
                  ? classItem.electiveGroupName || classItem.cohort
                  : classItem.cohort}
              </span>
              {classItem.departmentName ? ` · ${classItem.departmentName}` : ''}
            </div>
            {classItem.isElectiveGroup && classItem.sourceSectionsSummary && (
              <div className="text-[11px] text-[#062b42]/68">
                Participating sections:{' '}
                <span className="font-mono-tabular font-medium text-[#062b42]">
                  {classItem.sourceSectionsSummary}
                </span>
              </div>
            )}
          </div>
        ) : undefined
      }
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2.5">
          {canEdit && isStoreBacked ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  setIsReassigning(!isReassigning);
                  setIsSwapping(false);
                }}
                leftIcon={<Clock className="w-3.5 h-3.5" />}
              >
                Move Slot
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  setIsSwapping(!isSwapping);
                  setIsReassigning(false);
                  if (!selectedSwapSectionId && otherSections[0]) {
                    setSelectedSwapSectionId(otherSections[0].id);
                  }
                }}
                leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
              >
                Swap Slot
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={handleToggleLock}
                leftIcon={
                  isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />
                }
              >
                {isLocked ? 'Unlock Slot' : 'Pin Slot'}
              </Button>
            </div>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="xs" onClick={onClose}>
              Close
            </Button>
            {onLocateInMatrix && classItem && (
              <Button
                type="button"
                variant="primary"
                fillStyle="filled"
                size="xs"
                onClick={() => {
                  onLocateInMatrix(classItem.code);
                  onClose();
                }}
              >
                Locate in Calendar
              </Button>
            )}
          </div>
        </div>
      }
    >
      {classItem && (
        <div className="space-y-5">
          {savedNotice && (
            <div className="p-3.5 rounded-2xl bg-[#dcfce7] border border-[#16a34a]/35 text-xs text-[#14532d] flex items-center gap-2.5 font-medium">
              <Check className="w-4 h-4 text-[#16a34a] shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {/* Key Meta Grid — Single Hairline-Divided Container */}
          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x border border-[#062b42]/12 rounded-2xl bg-[#fcf7f1] overflow-hidden">
            <div className="divide-y divide-[#062b42]/10">
              <div className="p-4 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/58 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#ff4a22]" />
                  <span>
                    {isExtLecture
                      ? classItem.isSplitExtendedLecture
                        ? `Split Extended Lecture (${displayDurationMinutes}m)`
                        : `Extended Lecture (${displayDurationMinutes}m Continuous)`
                      : isLab
                      ? classItem.isSplitLab
                        ? `Split Lab (${displayDurationMinutes}m)`
                        : `Continuous ${computedTiming.labDurationHoursLabel} Lab`
                      : `Lecture (${displayDurationMinutes}m)`}
                  </span>
                </div>
                <div className="text-xs font-mono-tabular font-semibold text-[#062b42]">
                  {classItem.day ? `${classItem.day} · ` : ''}
                  {displayTimeWindow}
                </div>
                {classItem.startTime24 && classItem.endTime24 && (
                  <div className="text-[11px] font-mono-tabular text-[#062b42]/60">
                    {classItem.startTime24}–{classItem.endTime24} ({displayDurationMinutes} min)
                  </div>
                )}
              </div>

              <div className="p-4 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/58 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-[#5300ff]" />
                  <span>
                    {isExtLecture
                      ? 'Faculty Instructor'
                      : isLab
                      ? 'Course Instructor'
                      : 'Instructor'}
                  </span>
                </div>
                <div className="text-xs font-semibold text-[#062b42]">{classItem.prof}</div>
                {isLab && !isExtLecture && resolvedLabEngName && (
                  <div className="text-[11px] text-[#062b42]/70 pt-0.5">
                    Lab Engineer:{' '}
                    <strong className="text-[#062b42]">{resolvedLabEngName}</strong>
                  </div>
                )}
              </div>
            </div>

            <div className="divide-y divide-[#062b42]/10">
              <div className="p-4 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/58 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#22595c]" />
                  <span>Assigned Room</span>
                </div>
                <div className="text-xs font-mono-tabular font-semibold text-[#062b42]">
                  {classItem.room}
                </div>
              </div>

              <div className="p-4 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#062b42]/58 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#062b42]" />
                  <span>Enrollment</span>
                </div>
                <div className="text-xs font-mono-tabular font-semibold text-[#062b42]">
                  {classItem.enrolled || 38} / {classItem.capacity || 45} seats
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Slot Reassignment Panel */}
          <AnimatePresence initial={false}>
            {canEdit && isReassigning && isStoreBacked && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="p-4 rounded-2xl bg-[#f9f0e5]/75 border border-[#062b42]/14 space-y-3">
                  <div className="text-xs font-semibold text-[#062b42] flex items-center justify-between">
                    <span>Slot &amp; Room Reassignment</span>
                    <button
                      type="button"
                      onClick={() => setIsReassigning(false)}
                      className="text-[11px] text-[#062b42]/65 hover:text-[#062b42] underline cursor-pointer font-normal"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#062b42]/68 mb-1">
                        Day
                      </label>
                      <Select
                        size="sm"
                        value={selectedDay}
                        onChange={e => {
                          const nextDay = e.target.value as DayOfWeek;
                          setSelectedDay(nextDay);
                          if (isExtLecture) {
                            const nextBlocks = getContinuousBlocksForDuration(
                              displayDurationMinutes,
                              store.timeStructure,
                              nextDay
                            ).map(b => b.startPeriod);
                            if (nextBlocks.length > 0 && !nextBlocks.includes(selectedPeriod)) {
                              setSelectedPeriod(nextBlocks[0]);
                            }
                          } else if (nextDay === 'Fri') {
                            const nextCandidates = isLab
                              ? computedTiming.fridaySchedule.continuousLabBlocks.map(
                                  b => b.startPeriod
                                )
                              : computedTiming.fridaySchedule.validBasePeriods;
                            if (
                              nextCandidates.length > 0 &&
                              !nextCandidates.includes(selectedPeriod)
                            ) {
                              setSelectedPeriod(nextCandidates[0]);
                            }
                          }
                        }}
                      >
                        {computedTiming.workingDays.map(d => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[#062b42]/68 mb-1">
                        {isExtLecture
                          ? `Extended Lecture (${displayDurationMinutes}m)`
                          : isLab
                          ? `Lab Window (${
                              selectedDay === 'Fri'
                                ? 'Friday'
                                : computedTiming.labDurationHoursLabel
                            })`
                          : `Lecture (${
                              selectedDay === 'Fri'
                                ? 'Friday Timing'
                                : `${computedTiming.periodLengthMinutes}m`
                            })`}
                      </label>
                      <Select
                        size="sm"
                        value={selectedPeriod}
                        onChange={e => setSelectedPeriod(e.target.value)}
                        className="font-mono-tabular"
                      >
                        {isExtLecture ? (
                          dayExtBlocks.length > 0 ? (
                            dayExtBlocks.map(b => (
                              <option key={b.startPeriod} value={b.startPeriod}>
                                {b.continuousLabel} ({b.session})
                              </option>
                            ))
                          ) : (
                            <option value="">
                              No {displayDurationMinutes}m blocks fit on {selectedDay}
                            </option>
                          )
                        ) : isLab ? (
                          dayLabBlocks.length > 0 ? (
                            dayLabBlocks.map(b => (
                              <option key={b.startPeriod} value={b.startPeriod}>
                                {b.continuousLabel} ({b.session})
                              </option>
                            ))
                          ) : (
                            <option value="">
                              No continuous lab blocks fit on {selectedDay}
                            </option>
                          )
                        ) : (
                          dayLecturePeriods.map(p => {
                            const eff = getEffectiveSlotDisplayForDay(
                              selectedDay,
                              p,
                              computedTiming
                            );
                            return (
                              <option key={p} value={p}>
                                {eff.period}
                              </option>
                            );
                          })
                        )}
                      </Select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[#062b42]/68 mb-1">
                        {isExtLecture ? 'Classroom / Lecture Hall' : 'Room'}
                      </label>
                      <Select
                        size="sm"
                        value={selectedRoomId}
                        onChange={e => setSelectedRoomId(e.target.value)}
                        className="font-mono-tabular"
                      >
                        {selectableRooms.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.code} ({r.capacity} seats)
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  <div className="flex justify-end pt-1">
                    <Button
                      type="button"
                      variant="primary"
                      fillStyle="filled"
                      size="xs"
                      onClick={handleSaveSlotChange}
                    >
                      Save Changes
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}

            {canEdit && isSwapping && isStoreBacked && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="p-4 rounded-2xl bg-[#f9f0e5]/75 border border-[#062b42]/14 space-y-3">
                  <div className="text-xs font-semibold text-[#062b42] flex items-center justify-between">
                    <span>Swap Timetable Slot</span>
                    <button
                      type="button"
                      onClick={() => setIsSwapping(false)}
                      className="text-[11px] text-[#062b42]/65 hover:text-[#062b42] underline cursor-pointer font-normal"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-[#062b42]/68">
                      Target Session
                    </label>
                    <Select
                      size="sm"
                      value={selectedSwapSectionId}
                      onChange={e => setSelectedSwapSectionId(e.target.value)}
                      className="font-mono-tabular"
                    >
                      <option value="">-- Choose a session to swap with --</option>
                      {otherSections.map(sec => {
                        const course = store.courses.find(c => c.id === sec.courseId);
                        return (
                          <option key={sec.id} value={sec.id}>
                            {course?.code || sec.courseId} · {sec.assignedSlot?.day}{' '}
                            {sec.assignedSlot?.timeSlot} ({sec.sessionType || 'Lecture'})
                          </option>
                        );
                      })}
                    </Select>
                  </div>

                  <div className="flex justify-end pt-1">
                    <Button
                      type="button"
                      variant="primary"
                      fillStyle="filled"
                      size="xs"
                      disabled={!selectedSwapSectionId}
                      onClick={handleExecuteSwap}
                      leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
                    >
                      Execute Swap
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div
            className={`flex items-center gap-2.5 text-xs px-3.5 py-2.5 rounded-xl border ${
              classItem.hasConflict
                ? 'bg-[#fee2e2]/75 border-[#dc2626]/30 text-[#991b1b]'
                : 'bg-[#dcfce7]/55 border-[#16a34a]/28 text-[#14532d]'
            }`}
          >
            <CheckCircle
              className={`w-4 h-4 shrink-0 ${
                classItem.hasConflict ? 'text-[#dc2626]' : 'text-[#16a34a]'
              }`}
            />
            <span>
              {classItem.hasConflict ? (
                <>
                  <strong className="font-semibold">Conflict Detected</strong> · Overlapping
                  resource assignment needs resolution ({classItem.enrolled || 38}/
                  {classItem.capacity || 45} seats)
                </>
              ) : (
                <>
                  Conflict-free assignment · {classItem.enrolled || 38}/
                  {classItem.capacity || 45} seats
                </>
              )}
            </span>
          </div>
        </div>
      )}
    </Modal>
  );
};
