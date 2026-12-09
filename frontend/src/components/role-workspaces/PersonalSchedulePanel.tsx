import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Clock,
  FlaskConical,
  MapPin,
  UserCheck,
  Users
} from 'lucide-react';
import { DayOfWeek } from '../../types/institutional';
import { Badge, Button, Card, EmptyState, SearchInput, SegmentedTabs } from '../ui';
import {
  NormalizedSessionItem,
  findNextUpcomingSession,
  formatChangeTypeBadge,
  getTodayDayOfWeek
} from './roleScheduleHelpers';

export interface PersonalSchedulePanelProps {
  title: string;
  subtitle?: string;
  items: NormalizedSessionItem[];
  workingDays: DayOfWeek[];
  roleKind: 'faculty' | 'student' | 'br';
  isDraftTimetable?: boolean;
  onOpenFullMatrix?: () => void;
  fullMatrixLabel?: string;
  showInstructorNames?: boolean;
  showRoomCodes?: boolean;
  highlightLabSessions?: boolean;
}

type ScheduleTabMode = 'today' | 'day' | 'week';

export const PersonalSchedulePanel: React.FC<PersonalSchedulePanelProps> = ({
  title,
  subtitle,
  items,
  workingDays,
  roleKind,
  isDraftTimetable = false,
  onOpenFullMatrix,
  fullMatrixLabel = 'Open Full Weekly Matrix',
  showInstructorNames = true,
  showRoomCodes = true,
  highlightLabSessions = true
}) => {
  const safeWorkingDays: DayOfWeek[] =
    workingDays.length > 0 ? workingDays : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const todayDay = getTodayDayOfWeek();
  const initialSelectedDay = safeWorkingDays.includes(todayDay) ? todayDay : safeWorkingDays[0];

  const [mode, setMode] = useState<ScheduleTabMode>('today');
  const [selectedDay, setSelectedDay] = useState<DayOfWeek>(initialSelectedDay);
  const [search, setSearch] = useState('');

  const nextUpcoming = useMemo(() => findNextUpcomingSession(items), [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(item => {
      const text = [
        item.course?.code,
        item.course?.title,
        item.cohort?.code,
        item.cohort?.name,
        item.electiveGroupName,
        item.electiveGroupCode,
        item.sourceSectionsSummary,
        item.room?.code,
        item.room?.name,
        item.instructor?.name,
        item.labEngineer?.name,
        item.section.sectionNumber
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return text.includes(q);
    });
  }, [items, search]);

  const todayItems = useMemo(
    () => filteredItems.filter(i => !i.isUnscheduled && i.day === initialSelectedDay),
    [filteredItems, initialSelectedDay]
  );

  const selectedDayItems = useMemo(
    () => filteredItems.filter(i => !i.isUnscheduled && i.day === selectedDay),
    [filteredItems, selectedDay]
  );

  const unscheduledItems = useMemo(
    () => filteredItems.filter(i => i.isUnscheduled || i.changeMeta?.changeType === 'unplaced'),
    [filteredItems]
  );

  const renderSessionRow = (item: NormalizedSessionItem) => {
    const changeBadge = formatChangeTypeBadge(item.changeMeta?.changeType);
    const labBg =
      item.isLab && highlightLabSessions
        ? 'bg-[#dddcff]/38 border-[#5300ff]/25'
        : 'bg-[#fcf7f1] border-[#062b42]/12';

    return (
      <div
        key={item.section.id}
        className={`rounded-[18px] border p-4 transition-colors hover:border-[#062b42]/28 ${labBg}`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-tabular text-[12px] font-bold text-[#062b42]">
                {item.course?.code || item.section.courseId}
              </span>
              <Badge tone={item.isExtendedLecture ? 'navy' : item.isLab ? 'violet' : 'cyan'}>
                {item.isExtendedLecture ? (
                  <span>Extended Lecture · {item.durationLabel}</span>
                ) : item.isLab ? (
                  <span className="inline-flex items-center gap-1">
                    <FlaskConical className="w-3 h-3" />
                    <span>Continuous Lab · {item.durationLabel}</span>
                  </span>
                ) : (
                  <span>Lecture · {item.durationLabel}</span>
                )}
              </Badge>
              {item.isElectiveGroup && (
                <Badge tone="violet">
                  Elective · {item.electiveGroupName || item.electiveGroupCode || 'Group'}
                </Badge>
              )}
              {changeBadge && (
                <Badge tone={changeBadge.tone} dot>
                  {changeBadge.label}
                </Badge>
              )}
              {item.section.isLocked && <Badge tone="neutral">Locked</Badge>}
            </div>

            <div className="font-serif-editorial text-[18px] text-[#062b42] leading-snug">
              {item.course?.title || 'Academic Course'}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#062b42]/74">
              {showRoomCodes && (
                <span className="inline-flex items-center gap-1.5 font-mono-tabular">
                  <MapPin className="w-3.5 h-3.5 text-[#ff4a22]" />
                  <span>
                    {item.room ? `${item.room.code} · ${item.room.name}` : 'Room Pending'}
                  </span>
                </span>
              )}

              {roleKind === 'faculty' ? (
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#5300ff]" />
                  <span>
                    {item.isElectiveGroup
                      ? `${item.electiveGroupName || 'Elective Group'} (${item.enrolledCount ?? 0} enrolled)${
                          item.sourceSectionsSummary ? ` · ${item.sourceSectionsSummary}` : ''
                        }`
                      : `${item.cohort?.code || item.section.studentGroupId} · Sec ${item.section.sectionNumber}`}
                  </span>
                </span>
              ) : (
                showInstructorNames && (
                  <span className="inline-flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-[#5300ff]" />
                    <span>
                      {item.isLab && item.labEngineer
                        ? `Lab Eng: ${item.labEngineer.name}`
                        : item.instructor?.name || 'TBA'}
                    </span>
                  </span>
                )
              )}
            </div>

            {item.changeMeta?.reason && (
              <div className="text-[11.5px] text-[#92400e] bg-[#fef3c7]/75 border border-[#d97706]/25 rounded-xl px-2.5 py-1.5 inline-block">
                Update note: {item.changeMeta.reason}
              </div>
            )}
          </div>

          <div className="shrink-0 sm:text-right flex sm:flex-col items-center sm:items-end justify-between gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#062b42]/10">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#062b42]">
              <Clock className="w-3.5 h-3.5 text-[#ff4a22]" />
              <span className="font-mono-tabular">
                {item.isUnscheduled
                  ? 'Pending Slot'
                  : `${item.startTime24} – ${item.endTime24}`}
              </span>
            </div>
            <span className="text-[11.5px] text-[#062b42]/65 font-mono-tabular">
              {item.day ? `${item.day} · ${item.timeWindowLabel}` : item.timeWindowLabel}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <Card
      title={title}
      subtitle={subtitle}
      action={
        onOpenFullMatrix && (
          <Button
            variant="secondary"
            size="xs"
            onClick={onOpenFullMatrix}
            rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
          >
            {fullMatrixLabel}
          </Button>
        )
      }
    >
      <div className="space-y-4">
        {isDraftTimetable && (
          <div className="rounded-2xl border border-[#d97706]/35 bg-[#fef3c7]/75 px-3.5 py-2.5 text-[12px] text-[#92400e] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Current schedule is in draft review status — timings may adjust until Registrar publication.
            </span>
          </div>
        )}

        {/* Next Upcoming Class Spotlight */}
        {nextUpcoming && (
          <div className="rounded-[18px] bg-[#062b42] text-[#f9f0e5] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.07em] font-semibold text-[#c9fcff]">
                <span>{nextUpcoming.statusText}</span>
                {nextUpcoming.item.isExtendedLecture ? (
                  <span className="px-2 py-0.5 rounded-full bg-[#ff4a22] text-[#f9f0e5] text-[10px]">
                    {nextUpcoming.item.durationLabel} Extended Lecture
                  </span>
                ) : nextUpcoming.item.isLab && (
                  <span className="px-2 py-0.5 rounded-full bg-[#5300ff] text-[#f9f0e5] text-[10px]">
                    {nextUpcoming.item.durationLabel} Lab
                  </span>
                )}
              </div>
              <div className="font-serif-editorial text-[20px] leading-snug text-[#f9f0e5] truncate">
                {nextUpcoming.item.course?.code} — {nextUpcoming.item.course?.title}
              </div>
              <div className="text-[12px] text-[#f9f0e5]/78 flex flex-wrap items-center gap-3">
                <span className="font-mono-tabular">
                  {nextUpcoming.item.room
                    ? `${nextUpcoming.item.room.code} (${nextUpcoming.item.room.name})`
                    : 'Room TBA'}
                </span>
                <span>·</span>
                <span>
                  {roleKind === 'faculty'
                    ? nextUpcoming.item.isElectiveGroup
                      ? `${nextUpcoming.item.electiveGroupName || 'Elective Group'} (${nextUpcoming.item.enrolledCount ?? 0} enrolled)`
                      : `${nextUpcoming.item.cohort?.code || ''} · Sec ${nextUpcoming.item.section.sectionNumber}`
                    : nextUpcoming.item.isLab && nextUpcoming.item.labEngineer
                    ? `${nextUpcoming.item.labEngineer.name}${nextUpcoming.item.isElectiveGroup && nextUpcoming.item.electiveGroupName ? ` · ${nextUpcoming.item.electiveGroupName}` : ''}`
                    : `${nextUpcoming.item.instructor?.name || 'Instructor TBA'}${nextUpcoming.item.isElectiveGroup && nextUpcoming.item.electiveGroupName ? ` · ${nextUpcoming.item.electiveGroupName}` : ''}`}
                </span>
              </div>
            </div>

            <div className="shrink-0 sm:text-right font-mono-tabular">
              <div className="text-[16px] font-bold text-[#c9fcff]">
                {nextUpcoming.item.startTime24} – {nextUpcoming.item.endTime24}
              </div>
              <div className="text-[11px] text-[#f9f0e5]/70">
                {nextUpcoming.item.day} · {nextUpcoming.item.durationLabel}
              </div>
            </div>
          </div>
        )}

        {/* Controls Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <SegmentedTabs<ScheduleTabMode>
            value={mode}
            onChange={setMode}
            layoutId={`schedule-mode-${roleKind}`}
            items={[
              {
                id: 'today',
                label: safeWorkingDays.includes(todayDay) ? `Today (${todayDay})` : `Focus (${initialSelectedDay})`,
                badge: todayItems.length
              },
              { id: 'day', label: 'Day-by-Day' },
              { id: 'week', label: 'Full Week', badge: filteredItems.filter(i => !i.isUnscheduled).length }
            ]}
          />

          <SearchInput
            size="sm"
            value={search}
            onValueChange={setSearch}
            placeholder="Filter course, room, instructor..."
            className="w-full md:w-64"
          />
        </div>

        {/* Day Pills for Day-by-Day mode */}
        {mode === 'day' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {safeWorkingDays.map(day => {
              const count = filteredItems.filter(i => !i.isUnscheduled && i.day === day).length;
              const active = selectedDay === day;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setSelectedDay(day)}
                  className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 border ${
                    active
                      ? 'bg-[#062b42] text-[#f9f0e5] border-[#062b42]'
                      : 'bg-[#fcf7f1] text-[#062b42]/75 border-[#062b42]/12 hover:border-[#062b42]/30'
                  }`}
                >
                  <span>{day}</span>
                  <span
                    className={`font-mono-tabular text-[10.5px] ${
                      active ? 'text-[#c9fcff]' : 'text-[#062b42]/55'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Active View Content */}
        {items.length === 0 ? (
          <EmptyState
            icon={<Calendar className="w-5 h-5" />}
            title="No Assigned Timetable Sessions Yet"
            description={
              roleKind === 'faculty'
                ? 'Assigned courses and generated timetable slots for your instructor profile will appear here automatically.'
                : 'Assigned lectures and continuous laboratory sessions for your section will appear here once published.'
            }
          />
        ) : mode === 'today' ? (
          todayItems.length === 0 ? (
            <EmptyState
              icon={<Calendar className="w-5 h-5" />}
              title={`No Classes Scheduled for ${initialSelectedDay}`}
              description="Switch to Day-by-Day or Full Week to inspect sessions across other working days."
              action={
                <Button variant="secondary" size="xs" onClick={() => setMode('week')}>
                  View Full Week
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">{todayItems.map(renderSessionRow)}</div>
          )
        ) : mode === 'day' ? (
          selectedDayItems.length === 0 ? (
            <EmptyState
              icon={<Calendar className="w-5 h-5" />}
              title={`No Classes on ${selectedDay}`}
              description="Choose another day above or switch to Full Week overview."
            />
          ) : (
            <div className="space-y-3">{selectedDayItems.map(renderSessionRow)}</div>
          )
        ) : (
          <div className="space-y-4">
            {safeWorkingDays.map(day => {
              const dayList = filteredItems.filter(i => !i.isUnscheduled && i.day === day);
              if (dayList.length === 0) return null;
              return (
                <div key={day} className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[#062b42]/70">
                      {day}
                    </span>
                    <span className="text-[11px] font-mono-tabular text-[#062b42]/55">
                      {dayList.length} session{dayList.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="space-y-2.5">{dayList.map(renderSessionRow)}</div>
                </div>
              );
            })}
          </div>
        )}

        {/* Cancelled / Unplaced / Pending Sessions Notice */}
        {unscheduledItems.length > 0 && (
          <div className="pt-3 border-t border-[#062b42]/10 space-y-2.5">
            <div className="text-[11.5px] font-semibold uppercase tracking-[0.07em] text-[#991b1b] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Unplaced or Cancelled Sessions ({unscheduledItems.length})</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {unscheduledItems.map(item => (
                <div
                  key={`unplaced-${item.section.id}`}
                  className="rounded-2xl border border-[#dc2626]/28 bg-[#fee2e2]/45 px-3.5 py-2.5 text-[12px] text-[#991b1b] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-mono-tabular font-bold truncate">
                      {item.course?.code || item.section.courseId} · Sec {item.section.sectionNumber}
                    </div>
                    <div className="truncate opacity-85">
                      {item.course?.title || 'Unscheduled Session'}
                    </div>
                  </div>
                  <Badge tone="error">Pending / Cancelled</Badge>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
};
