import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { RouteType } from './SmartGridNav';
import { useInstitutionalData, institutionalStore } from '../data/store';
import { Search, X } from 'lucide-react';

interface GlobalSearchProps {
  onNavigate: (route: RouteType) => void;
  onOpenSetupStep?: (stepIdx: number) => void;
  variant?: 'topbar' | 'compact';
}

type SearchCategory = 'pages' | 'cohorts' | 'departments' | 'courses' | 'faculty' | 'rooms';

interface SearchResultItem {
  id: string;
  category: SearchCategory;
  categoryLabel: string;
  title: string;
  subtitle: string;
  onSelect: () => void;
}

const CALM_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const GlobalSearch: React.FC<GlobalSearchProps> = ({
  onNavigate,
  onOpenSetupStep,
  variant = 'topbar'
}) => {
  const store = useInstitutionalData();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Global keyboard shortcuts: Cmd+K / Ctrl+K / '/' focuses inline input directly
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen(true);
        requestAnimationFrame(() => inputRef.current?.focus());
      } else if (
        e.key === '/' &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)
      ) {
        e.preventDefault();
        setIsOpen(true);
        requestAnimationFrame(() => inputRef.current?.focus());
      } else if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        setIsOpen(false);
        inputRef.current?.blur();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Focus compact mobile input when toggled open
  useEffect(() => {
    if (variant === 'compact' && isOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [variant, isOpen]);

  // Close anchored dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Live filtered results across workspace pages, cohorts, departments, courses, faculty, and rooms
  const searchResults: SearchResultItem[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items: SearchResultItem[] = [];

    // 0. Quick Workspace Destinations (Analytics, Validation & Reports, History, Generate)
    const quickDestinations: Array<{
      id: string;
      title: string;
      subtitle: string;
      keywords: string;
      route: RouteType;
      insightTab?: 'analytics' | 'history';
    }> = [
      {
        id: 'page-schedule-analytics',
        title: 'Schedule Analytics',
        subtitle: 'Quality metrics, room & lab utilization, fairness',
        keywords: 'analytics quality fairness satisfaction utilization gaps density workload',
        route: 'feedback',
        insightTab: 'analytics'
      },
      {
        id: 'page-validation-reports',
        title: 'Validation & Reports',
        subtitle: 'Hard constraints, conflicts, credit fulfillment & exports',
        keywords: 'validation quality report audit clash conflict compliance pdf csv publish readiness',
        route: 'validation-reports'
      },
      {
        id: 'page-schedule-history',
        title: 'Schedule History',
        subtitle: 'Past generation runs, drafts, versions & rescheduling',
        keywords: 'history runs versions optimization archive rescheduling diff baseline',
        route: 'feedback',
        insightTab: 'history'
      },
      {
        id: 'page-generate',
        title: 'Generate Schedule',
        subtitle: 'Automatic scheduling',
        keywords: 'generate optimize solver schedule automatic',
        route: 'generate'
      }
    ];
    quickDestinations.forEach(dest => {
      if (
        !q ||
        dest.title.toLowerCase().includes(q) ||
        dest.subtitle.toLowerCase().includes(q) ||
        dest.keywords.includes(q)
      ) {
        if (q || dest.id === 'page-validation-reports' || dest.id === 'page-schedule-analytics') {
          items.push({
            id: dest.id,
            category: 'pages',
            categoryLabel: 'Workspace',
            title: dest.title,
            subtitle: dest.subtitle,
            onSelect: () => {
              if (dest.insightTab) {
                try {
                  sessionStorage.setItem('smartgrid_insight_tab', dest.insightTab);
                  window.dispatchEvent(new CustomEvent('smartgrid:insight-tab', { detail: dest.insightTab }));
                } catch {}
              }
              onNavigate(dest.route);
              setIsOpen(false);
              inputRef.current?.blur();
            }
          });
        }
      }
    });

    // 1. Batches & Sections
    store.studentGroups.forEach(group => {
      const match =
        !q ||
        group.code.toLowerCase().includes(q) ||
        group.name.toLowerCase().includes(q) ||
        (group.batchCode && group.batchCode.toLowerCase().includes(q)) ||
        (group.semester && `semester ${group.semester}`.includes(q));

      if (match) {
        const prog = store.programs.find(p => p.id === group.programId);
        const dept = store.departments.find(d => d.id === prog?.departmentId);
        items.push({
          id: `group-${group.id}`,
          category: 'cohorts',
          categoryLabel: 'Cohort',
          title: group.code,
          subtitle: `${group.name}${dept ? ` · ${dept.code}` : ''}${group.semester ? ` · Sem ${group.semester}` : ''}`,
          onSelect: () => {
            institutionalStore.setSelectedClassGroupId(group.id);
            onNavigate('timetables');
            setIsOpen(false);
            inputRef.current?.blur();
          }
        });
      }
    });

    // 2. Departments
    store.departments.forEach(dept => {
      const match =
        !q ||
        dept.name.toLowerCase().includes(q) ||
        dept.code.toLowerCase().includes(q);

      if (match) {
        const deptSectionsCount = store.studentGroups.filter(g => {
          const prog = store.programs.find(p => p.id === g.programId);
          return prog?.departmentId === dept.id;
        }).length;

        items.push({
          id: `dept-${dept.id}`,
          category: 'departments',
          categoryLabel: 'Department',
          title: `${dept.code} — ${dept.name}`,
          subtitle: `${deptSectionsCount} ${deptSectionsCount === 1 ? 'Section' : 'Sections'}${dept.school ? ` · ${dept.school}` : ''}`,
          onSelect: () => {
            const firstGroupInDept = store.studentGroups.find(g => {
              const prog = store.programs.find(p => p.id === g.programId);
              return prog?.departmentId === dept.id;
            });
            if (firstGroupInDept) {
              institutionalStore.setSelectedClassGroupId(firstGroupInDept.id);
            }
            onNavigate('timetables');
            setIsOpen(false);
            inputRef.current?.blur();
          }
        });
      }
    });

    // 3. Courses
    store.courses.forEach(course => {
      const match =
        !q ||
        course.code.toLowerCase().includes(q) ||
        (course.title && course.title.toLowerCase().includes(q));

      if (match) {
        const isExtendedLecture = course.courseType === 'extended_lecture';
        const isLabCourse = !isExtendedLecture && course.requiredRoomType === 'lab';
        const dept = store.departments.find(d => d.id === course.departmentId);
        items.push({
          id: `course-${course.id}`,
          category: 'courses',
          categoryLabel: 'Course',
          title: `${course.code} — ${course.title}`,
          subtitle: `${course.creditHours} Credits${dept ? ` · ${dept.code}` : ''}${
            isExtendedLecture ? ' · Extended Lecture' : isLabCourse ? ' · Lab-Integrated' : ''
          }`,
          onSelect: () => {
            if (onOpenSetupStep) {
              onOpenSetupStep(2);
            } else {
              onNavigate('setup');
            }
            setIsOpen(false);
            inputRef.current?.blur();
          }
        });
      }
    });

    // 4. Faculty & Instructors
    store.instructors.forEach(inst => {
      const match =
        !q ||
        inst.name.toLowerCase().includes(q) ||
        (inst.title && inst.title.toLowerCase().includes(q)) ||
        (inst.email && inst.email.toLowerCase().includes(q));

      if (match) {
        const dept = store.departments.find(d => d.id === inst.departmentId);
        items.push({
          id: `inst-${inst.id}`,
          category: 'faculty',
          categoryLabel: 'Faculty',
          title: inst.name,
          subtitle: `${inst.title || 'Faculty'}${dept ? ` · ${dept.code}` : ''}`,
          onSelect: () => {
            onNavigate('timetables');
            setIsOpen(false);
            inputRef.current?.blur();
          }
        });
      }
    });

    // 5. Classrooms & Laboratories
    store.rooms.forEach(room => {
      const match =
        !q ||
        room.code.toLowerCase().includes(q) ||
        room.name.toLowerCase().includes(q) ||
        (room.type && room.type.toLowerCase().includes(q));

      if (match) {
        items.push({
          id: `room-${room.id}`,
          category: 'rooms',
          categoryLabel: room.type === 'lab' ? 'Lab' : 'Room',
          title: room.code,
          subtitle: `${room.name} · ${room.capacity} seats`,
          onSelect: () => {
            onNavigate('timetables');
            setIsOpen(false);
            inputRef.current?.blur();
          }
        });
      }
    });

    return items.slice(0, 10);
  }, [query, store, onNavigate, onOpenSetupStep]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [searchResults]);

  const handleKeyDownInput = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) setIsOpen(true);
      setSelectedIndex(prev => (prev < searchResults.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) setIsOpen(true);
      setSelectedIndex(prev => (prev > 0 ? prev - 1 : Math.max(0, searchResults.length - 1)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (searchResults[selectedIndex]) {
        searchResults[selectedIndex].onSelect();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      inputRef.current?.blur();
    }
  };

  const renderDropdownResults = () => (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, y: -4, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.99 }}
          transition={{ duration: 0.16, ease: CALM_EASE }}
          role="listbox"
          aria-label="Search suggestions"
          className={
            variant === 'compact'
              ? 'fixed left-4 right-4 top-16 z-50 bg-white border border-[#062b42]/14 rounded-2xl shadow-[0_24px_60px_-18px_rgba(6,43,66,0.28)] overflow-hidden'
              : 'absolute left-0 right-0 top-full mt-2 z-50 bg-white border border-[#062b42]/14 rounded-2xl shadow-[0_24px_60px_-18px_rgba(6,43,66,0.24)] overflow-hidden'
          }
        >
          {variant === 'compact' && (
            <div className="px-3.5 py-2.5 border-b border-[#062b42]/10 bg-[#f9f0e5]/75 flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-[#062b42]/55 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={handleKeyDownInput}
                placeholder="Search departments, cohorts, courses, faculty..."
                className="w-full bg-transparent text-xs font-medium text-[#062b42] placeholder:text-[#062b42]/45 focus:outline-hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="p-0.5 text-[#062b42]/50 hover:text-[#062b42] cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <div className="max-h-72 overflow-y-auto divide-y divide-[#062b42]/8">
            {searchResults.length > 0 ? (
              searchResults.map((item, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={e => {
                      // Trigger before input blur closes dropdown
                      e.preventDefault();
                      item.onSelect();
                    }}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#f9f0e5]/85' : 'bg-white hover:bg-[#f9f0e5]/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#062b42] truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-[#062b42]/60 truncate mt-0.5">
                        {item.subtitle}
                      </div>
                    </div>
                    <span
                      className={`text-[10.5px] font-mono-tabular font-medium px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap ${
                        isSelected
                          ? 'bg-[#dddcff]/75 text-[#5300ff]'
                          : 'bg-[#f9f0e5] text-[#062b42]/65'
                      }`}
                    >
                      {item.categoryLabel}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="px-4 py-6 text-center">
                <div className="text-xs font-medium text-[#062b42]">
                  {query.trim()
                    ? `No matching records for "${query.trim()}"`
                    : 'No catalog records yet'}
                </div>
                <div className="text-[11px] text-[#062b42]/55 mt-1">
                  {query.trim()
                    ? 'Try a department, cohort, course, instructor, or room.'
                    : 'Add or import academic data to search.'}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (variant === 'compact') {
    return (
      <MotionConfig reducedMotion="user">
        <div ref={containerRef} className="relative z-40">
          <button
            type="button"
            onClick={() => setIsOpen(prev => !prev)}
            className="w-8.5 h-8.5 rounded-lg bg-white hover:bg-[#f3e6d6] border border-[#062b42]/14 text-[#062b42] flex items-center justify-center transition-colors cursor-pointer"
            title="Search academic records"
            aria-label="Search academic records"
            aria-expanded={isOpen}
          >
            <Search className="w-4 h-4" />
          </button>
          {renderDropdownResults()}
        </div>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        ref={containerRef}
        onBlur={e => {
          if (containerRef.current && !containerRef.current.contains(e.relatedTarget as Node)) {
            setIsOpen(false);
          }
        }}
        className="relative z-40 w-full max-w-sm"
      >
        <div
          className={`h-9 px-3 w-full rounded-lg border flex items-center gap-2 transition-colors duration-150 ${
            isOpen
              ? 'bg-white border-[#ff4a22] ring-2 ring-[#ff4a22]/15'
              : 'bg-white/85 hover:bg-white border-[#062b42]/14'
          }`}
        >
          <Search
            className={`w-3.5 h-3.5 shrink-0 transition-colors ${
              isOpen ? 'text-[#ff4a22]' : 'text-[#062b42]/50'
            }`}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setIsOpen(true)}
            onChange={e => {
              setQuery(e.target.value);
              if (!isOpen) setIsOpen(true);
            }}
            onKeyDown={handleKeyDownInput}
            placeholder="Search courses, cohorts, faculty..."
            aria-label="Search institutional catalog"
            aria-expanded={isOpen}
            className="w-full bg-transparent text-xs font-medium text-[#062b42] placeholder:text-[#062b42]/45 focus:outline-hidden"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="p-0.5 text-[#062b42]/50 hover:text-[#062b42] rounded-md cursor-pointer shrink-0"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-[#f9f0e5] border border-[#062b42]/10 text-[10px] font-mono-tabular font-medium text-[#062b42]/55 shrink-0">
              ⌘K
            </kbd>
          )}
        </div>

        {renderDropdownResults()}
      </div>
    </MotionConfig>
  );
};
