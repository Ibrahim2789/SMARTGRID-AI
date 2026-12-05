import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, X, ArrowRight } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useInstitutionalData } from '../../data/store';
import { buildMatrixSchedule } from '../../data/solverAdapter';
import { UNIVERSITY_SLOTS, getLabBlockByStartPeriod } from '../../types/institutional';
import { ClassItem } from '../ClassDetailsModal';
import { exportTimetableToGoogleSheetsWorkbook } from '../../utils/googleSheetsExport';

interface LiveMatrixModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectClass: (cls: ClassItem) => void;
  onOpenAuth: (mode?: 'signin' | 'signup') => void;
}

const BLUEPRINT_SESSIONS: Record<
  string,
  { code: string; title: string; room: string; type: 'Lecture' | 'Lab'; accent: 'navy' | 'violet' }
> = {
  'Mon__1': { code: 'CS-301', title: 'Operating Systems', room: 'LH-204', type: 'Lecture', accent: 'navy' },
  'Mon__3': { code: 'AI-402', title: 'Machine Intelligence', room: 'LH-108', type: 'Lecture', accent: 'navy' },
  'Tue__1': { code: 'CS-301L', title: 'Operating Systems Lab', room: 'CL-03', type: 'Lab', accent: 'violet' },
  'Wed__2': { code: 'SE-205', title: 'Software Architecture', room: 'CR-12', type: 'Lecture', accent: 'navy' },
  'Thu__1': { code: 'CS-304', title: 'Database Systems', room: 'LH-204', type: 'Lecture', accent: 'navy' },
  'Thu__5': { code: 'CS-304L', title: 'Database Systems Lab', room: 'CL-01', type: 'Lab', accent: 'violet' },
  'Fri__1': { code: 'MATH-211', title: 'Discrete Structures', room: 'CR-08', type: 'Lecture', accent: 'navy' }
};

export const LiveMatrixModal: React.FC<LiveMatrixModalProps> = ({
  isOpen,
  onClose,
  onSelectClass,
  onOpenAuth
}) => {
  const store = useInstitutionalData();
  const { scheduleData } = useMemo(() => buildMatrixSchedule(store), [store]);

  const [previewDeptFilter, setPreviewDeptFilter] = useState<string>('ALL');
  const [activeGroupId, setActiveGroupId] = useState<string>(store.studentGroups[0]?.id || '');
  const [isExporting, setIsExporting] = useState(false);

  const availableGroups = store.studentGroups;
  const deptCodes = useMemo(() => {
    const codes = new Set<string>();
    store.departments.forEach(d => {
      if (d.code) codes.add(d.code);
    });
    return ['ALL', ...Array.from(codes).slice(0, 5)];
  }, [store.departments]);

  const visibleGroups = useMemo(() => {
    if (previewDeptFilter === 'ALL') return availableGroups.slice(0, 4);
    const matching = availableGroups.filter(
      g => g.departmentCode === previewDeptFilter || g.code.includes(`-${previewDeptFilter}-`)
    );
    return matching.length > 0 ? matching.slice(0, 4) : availableGroups.slice(0, 4);
  }, [previewDeptFilter, availableGroups]);

  const activeGroup =
    availableGroups.find(g => g.id === activeGroupId) || visibleGroups[0] || availableGroups[0];
  const hasLiveSchedule = Boolean(activeGroup && store.sections.some(s => Boolean(s.assignedSlot)));

  const handleSelectDept = (dept: string) => {
    setPreviewDeptFilter(dept);
    if (dept === 'ALL') {
      if (availableGroups[0] && !availableGroups.some(g => g.id === activeGroupId)) {
        setActiveGroupId(availableGroups[0].id);
      }
      return;
    }
    const matching = availableGroups.filter(
      g => g.departmentCode === dept || g.code.includes(`-${dept}-`)
    );
    if (matching.length > 0 && !matching.some(g => g.id === activeGroupId)) {
      setActiveGroupId(matching[0].id);
    }
  };

  const handleDownloadExcel = async () => {
    if (!activeGroup || !hasLiveSchedule) return;
    try {
      setIsExporting(true);
      await exportTimetableToGoogleSheetsWorkbook({
        store,
        scheduleData,
        filterClass: cls => cls.studentGroupId === activeGroup.id,
        scope: 'filtered',
        scopeLabel: `Class_${activeGroup.code}`,
        studentOrUserName: store.institutionProfile?.name || 'University Timetable'
      });
    } finally {
      setIsExporting(false);
    }
  };

  const previewDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const skippedCells = new Set<string>();
  const labSpanByCell = new Map<string, { labItem: ClassItem; continuousWindow: string }>();

  if (hasLiveSchedule && activeGroup) {
    previewDays.forEach(day => {
      UNIVERSITY_SLOTS.forEach((slotMeta, sIdx) => {
        const cellKey = `${day}__${slotMeta.slotNumber}`;
        if (skippedCells.has(cellKey)) return;
        const classesAtStart = (scheduleData[slotMeta.period]?.[day] || []).filter(
          c => c.studentGroupId === activeGroup.id
        );
        const labItem = classesAtStart.find(c => c.sessionType === 'Lab' || c.spanSlots === 3);
        const canSpanThree =
          Boolean(labItem) &&
          ((slotMeta.slotNumber >= 1 && slotMeta.slotNumber <= 2) || slotMeta.slotNumber === 5) &&
          sIdx + 2 < UNIVERSITY_SLOTS.length;

        if (labItem && canSpanThree) {
          const s2 = UNIVERSITY_SLOTS[sIdx + 1];
          const s3 = UNIVERSITY_SLOTS[sIdx + 2];
          skippedCells.add(`${day}__${s2.slotNumber}`);
          skippedCells.add(`${day}__${s3.slotNumber}`);
          const labBlock = getLabBlockByStartPeriod(slotMeta.period);
          labSpanByCell.set(cellKey, {
            labItem,
            continuousWindow:
              labItem.continuousTimeLabel ||
              labBlock?.continuousLabel ||
              (day === 'Fri' && slotMeta.slotNumber === 5
                ? '2:30 PM – 4:55 PM'
                : '9:00 AM – 11:50 AM')
          });
        }
      });
    });
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#062b42]/70 backdrop-blur-sm"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Conflict-Free Academic Lattice"
            initial={{ opacity: 0, scale: 0.96, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            onClick={e => e.stopPropagation()}
            className="relative z-10 w-full max-w-[1160px] max-h-[90vh] flex flex-col rounded-[28px] bg-[#f9f0e5] text-[#062b42] shadow-2xl overflow-hidden border border-[#062b42]/15"
          >
            {/* Header */}
            <div className="px-6 sm:px-8 py-5 bg-[#ff4a22] text-[#f9f0e5] flex items-center justify-between gap-4">
              <div>
                <div className="text-[11px] uppercase tracking-[0.14em] opacity-90">
                  {hasLiveSchedule ? 'Live Institutional Timetable' : 'SmartGrid Matrix Blueprint'}
                </div>
                <h3 className="sg-jm-serif text-[26px] sm:text-[32px] leading-none text-[#f9f0e5] mt-1">
                  Conflict-Free Academic Lattice
                </h3>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-full bg-white text-[#ff4a22] flex items-center justify-center hover:scale-105 transition-transform cursor-pointer"
                aria-label="Close live timetable matrix"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filter Toolbar */}
            <div className="px-6 sm:px-8 py-4 border-b border-[#062b42]/12 flex flex-wrap items-center justify-between gap-3 bg-white/60">
              <div className="flex flex-wrap items-center gap-2">
                {hasLiveSchedule ? (
                  <>
                    {deptCodes.map(dept => (
                      <button
                        key={dept}
                        type="button"
                        onClick={() => handleSelectDept(dept)}
                        className={`px-3 py-1 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                          previewDeptFilter === dept
                            ? 'bg-[#ff4a22] text-[#f9f0e5]'
                            : 'bg-white text-[#062b42] border border-[#062b42]/15'
                        }`}
                      >
                        {dept}
                      </button>
                    ))}
                    {visibleGroups.map(grp => (
                      <button
                        key={grp.id}
                        type="button"
                        onClick={() => setActiveGroupId(grp.id)}
                        className={`px-3 py-1 rounded-full font-mono-tabular text-[12px] font-semibold transition-colors cursor-pointer ${
                          activeGroup?.id === grp.id
                            ? 'bg-[#062b42] text-white'
                            : 'bg-white text-[#062b42] border border-[#062b42]/15'
                        }`}
                      >
                        {grp.code}
                      </button>
                    ))}
                  </>
                ) : (
                  <p className="text-[13.5px] text-[#062b42]/80">
                    Click any scheduled lecture or continuous 3-hour laboratory block to inspect session details.
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                {hasLiveSchedule && (
                  <button
                    type="button"
                    onClick={handleDownloadExcel}
                    disabled={isExporting}
                    className="inline-flex items-center gap-2 h-9 px-4 rounded-full bg-white border border-[#062b42]/20 text-[12.5px] font-semibold text-[#062b42] hover:bg-[#062b42] hover:text-white transition-colors cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{isExporting ? 'Exporting...' : 'Export Excel'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAuth('signup');
                  }}
                  className="group relative overflow-hidden inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#5300ff] text-white text-[12.5px] font-semibold cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] bg-[#062b42] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
                  />
                  <span className="relative z-10">Sign Up to Generate</span>
                  <ArrowRight className="relative z-10 w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-0.5" />
                </button>
              </div>
            </div>

            {/* Matrix Grid */}
            <div className="p-5 sm:p-7 overflow-auto flex-1">
              <div className="overflow-x-auto bg-white rounded-[20px] border border-[#062b42]/12">
                <table className="w-full min-w-[740px] border-collapse text-left">
                  <thead>
                    <tr className="bg-[#062b42] text-[#f9f0e5]">
                      <th className="w-[155px] py-3 px-4 font-mono-tabular text-[11px] uppercase tracking-wider">
                        Time Slot
                      </th>
                      {previewDays.map(day => (
                        <th key={day} className="py-3 px-3 text-[12.5px] font-semibold">
                          {day}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#062b42]/10">
                    {UNIVERSITY_SLOTS.slice(0, 6).map(slotMeta => (
                      <tr key={slotMeta.slotNumber} className="align-top">
                        <td className="py-3 px-4 font-mono-tabular text-[11.5px] text-[#062b42]/75 bg-[#f9f0e5]/55 border-r border-[#062b42]/10 whitespace-nowrap">
                          <div className="font-semibold text-[#062b42]">{slotMeta.period}</div>
                          <div className="text-[10px]">Slot {slotMeta.slotNumber}</div>
                        </td>

                        {previewDays.map(day => {
                          const cellKey = `${day}__${slotMeta.slotNumber}`;

                          if (hasLiveSchedule && activeGroup) {
                            if (skippedCells.has(cellKey)) return null;
                            const labSpan = labSpanByCell.get(cellKey);
                            if (labSpan) {
                              return (
                                <td key={cellKey} rowSpan={3} className="p-2 border-r last:border-r-0 border-[#062b42]/10">
                                  <button
                                    type="button"
                                    onClick={() => onSelectClass(labSpan.labItem)}
                                    className="w-full h-full min-h-[150px] p-3 rounded-xl bg-[#5300ff] text-white text-left flex flex-col justify-between hover:bg-[#062b42] transition-colors cursor-pointer"
                                  >
                                    <div>
                                      <div className="font-mono-tabular text-[11px] font-bold text-[#c9fcff]">
                                        {labSpan.labItem.code} · LAB
                                      </div>
                                      <div className="text-[12.5px] font-semibold mt-1">
                                        {labSpan.labItem.title}
                                      </div>
                                    </div>
                                    <div className="text-[11px] text-white/80 font-mono-tabular pt-2 border-t border-white/20">
                                      {labSpan.labItem.room} · {labSpan.continuousWindow}
                                    </div>
                                  </button>
                                </td>
                              );
                            }

                            const items = (scheduleData[slotMeta.period]?.[day] || []).filter(
                              c => c.studentGroupId === activeGroup.id
                            );

                            return (
                              <td key={cellKey} className="p-2 border-r last:border-r-0 border-[#062b42]/10">
                                {items.map(cls => (
                                  <button
                                    key={cls.id}
                                    type="button"
                                    onClick={() => onSelectClass(cls)}
                                    className="w-full p-2.5 rounded-xl bg-[#062b42] text-[#f9f0e5] text-left hover:bg-[#ff4a22] transition-colors cursor-pointer"
                                  >
                                    <div className="font-mono-tabular text-[11px] font-bold">{cls.code}</div>
                                    <div className="text-[11.5px] truncate mt-0.5">{cls.title}</div>
                                    <div className="font-mono-tabular text-[10px] opacity-75 mt-1">{cls.room}</div>
                                  </button>
                                ))}
                              </td>
                            );
                          }

                          if (
                            (day === 'Tue' && (slotMeta.slotNumber === 2 || slotMeta.slotNumber === 3)) ||
                            (day === 'Thu' && slotMeta.slotNumber === 6)
                          ) {
                            return null;
                          }

                          const bp = BLUEPRINT_SESSIONS[cellKey];
                          const isBpLab = bp?.type === 'Lab';

                          return (
                            <td
                              key={cellKey}
                              rowSpan={isBpLab ? (slotMeta.slotNumber === 5 ? 2 : 3) : 1}
                              className="p-2 border-r last:border-r-0 border-[#062b42]/10"
                            >
                              {bp ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSelectClass({
                                      id: `bp-${cellKey}`,
                                      code: bp.code,
                                      title: bp.title,
                                      room: bp.room,
                                      prof: isBpLab ? 'Assigned Lab Engineer & Instructor' : 'Assigned Faculty',
                                      cohort: 'Academic Cohort Preview',
                                      day,
                                      time: slotMeta.period,
                                      sessionType: bp.type,
                                      spanSlots: isBpLab ? 3 : 1,
                                      accent: 'plum'
                                    })
                                  }
                                  className={`w-full h-full p-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                                    bp.accent === 'violet'
                                      ? 'bg-[#5300ff] text-white hover:bg-[#062b42] min-h-[120px] flex flex-col justify-between'
                                      : 'bg-[#062b42] text-[#f9f0e5] hover:bg-[#ff4a22]'
                                  }`}
                                >
                                  <div>
                                    <div className="font-mono-tabular text-[11px] font-bold">
                                      {bp.code} · {bp.type}
                                    </div>
                                    <div className="text-[12px] font-medium mt-0.5">{bp.title}</div>
                                  </div>
                                  <div className="font-mono-tabular text-[10.5px] opacity-80 mt-2">
                                    {bp.room}
                                  </div>
                                </button>
                              ) : (
                                <div className="h-12 rounded-lg bg-[#f9f0e5]/45" />
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
