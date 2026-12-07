import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence, useScroll, useReducedMotion } from 'motion/react';
import { JeminiActionPill, JeminiButtonTone, useScrubTransform } from './JeminiPrimitives';

interface SolutionsMorphSectionProps {
  onOpenLiveMatrix: () => void;
}

type CardArtifactKind = 'flower' | 'clover' | 'arch' | 'stack' | 'gem';

interface SolutionBand {
  id: string;
  label: string;
  description: string;
  bg: string;
  activeText: string;
  mutedText: string;
  pillTone: JeminiButtonTone;
  cardTilt: number;
  swatchBg: string;
  proseBg: string;
  proseText: string;
  artifact: CardArtifactKind;
  artifactColors: [string, string];
}

const SOLUTION_BANDS: SolutionBand[] = [
  {
    id: 'graph-coloring',
    label: 'GRAPH COLORING',
    description:
      'DSatur vertex ordering resolves shared-instructor, lab-engineer, and multi-cohort conflicts before heuristic search begins.',
    bg: '#f9f0e5',
    activeText: '#ff4a22',
    mutedText: 'rgba(255, 74, 34, 0.25)',
    pillTone: 'orange',
    cardTilt: -2.4,
    swatchBg: '#c9fcff',
    proseBg: '#f9f0e5',
    proseText: '#062b42',
    artifact: 'flower',
    artifactColors: ['#c2d9ff', '#806bff']
  },
  {
    id: 'constraint-engine',
    label: 'CONSTRAINT ENGINE',
    description:
      'Enforces zero room, faculty, laboratory, and batch overlaps while honoring room equipment, capacity, and Friday schedules.',
    bg: '#5300ff',
    activeText: '#f9f0e5',
    mutedText: 'rgba(221, 220, 255, 0.26)',
    pillTone: 'white',
    cardTilt: 2.3,
    swatchBg: '#062b42',
    proseBg: '#dddcff',
    proseText: '#062b42',
    artifact: 'clover',
    artifactColors: ['#ff9cdd', '#ff4a22']
  },
  {
    id: 'genetic-evolution',
    label: 'GENETIC EVOLUTION',
    description:
      'Evolves multi-objective candidate schedules to improve room fit, reduce idle batch gaps, and align preferred teaching windows.',
    bg: '#c9fcff',
    activeText: '#062b42',
    mutedText: 'rgba(6, 43, 66, 0.22)',
    pillTone: 'navy',
    cardTilt: -2.1,
    swatchBg: '#22595c',
    proseBg: '#f9f0e5',
    proseText: '#062b42',
    artifact: 'arch',
    artifactColors: ['#dddcff', '#7467ff']
  },
  {
    id: 'simulated-annealing',
    label: 'SIMULATED ANNEALING',
    description:
      'Temperature-guided schedule polishing escapes local plateaus to balance daily student and faculty workloads across Monday through Friday.',
    bg: '#ff9cdd',
    activeText: '#062b42',
    mutedText: 'rgba(6, 43, 66, 0.22)',
    pillTone: 'navy',
    cardTilt: 2.4,
    swatchBg: '#ff4a22',
    proseBg: '#f9f0e5',
    proseText: '#062b42',
    artifact: 'stack',
    artifactColors: ['#b5c4ff', '#c9fcff']
  },
  {
    id: 'tabu-rescheduling',
    label: 'TABU RESCHEDULING',
    description:
      'Repairs unexpected mid-semester faculty absences or room outages by shifting only impacted sessions while keeping the rest of campus pinned.',
    bg: '#dddcff',
    activeText: '#062b42',
    mutedText: 'rgba(6, 43, 66, 0.22)',
    pillTone: 'violet',
    cardTilt: -2.2,
    swatchBg: '#ff9cdd',
    proseBg: '#f9f0e5',
    proseText: '#062b42',
    artifact: 'gem',
    artifactColors: ['#ff8066', '#8d82ff']
  }
];

const FloatingCardArtifact: React.FC<{
  kind: CardArtifactKind;
  colors: [string, string];
  uid: string;
}> = ({ kind, colors, uid }) => {
  const gradId = `sol-art-${uid}`;
  const grainId = `sol-grain-${uid}`;

  return (
    <svg viewBox="0 0 120 120" className="w-[92px] h-[92px] sm:w-[114px] sm:h-[114px] drop-shadow-sm">
      <defs>
        <linearGradient id={gradId} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor={colors[0]} />
          <stop offset="100%" stopColor={colors[1]} />
        </linearGradient>
        <pattern id={grainId} width="5" height="5" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r="0.6" fill="rgba(255,255,255,0.28)" />
        </pattern>
      </defs>

      {kind === 'flower' && (
        <g fill={`url(#${gradId})`}>
          <circle cx="60" cy="28" r="22" />
          <circle cx="88" cy="44" r="22" />
          <circle cx="88" cy="76" r="22" />
          <circle cx="60" cy="92" r="22" />
          <circle cx="32" cy="76" r="22" />
          <circle cx="32" cy="44" r="22" />
          <circle cx="60" cy="60" r="25" />
        </g>
      )}

      {kind === 'clover' && (
        <g fill={`url(#${gradId})`}>
          <circle cx="44" cy="44" r="26" />
          <circle cx="76" cy="44" r="26" />
          <circle cx="44" cy="76" r="26" />
          <circle cx="76" cy="76" r="26" />
          <rect x="34" y="34" width="52" height="52" rx="14" />
        </g>
      )}

      {kind === 'arch' && (
        <path
          d="M22,102 L22,56 C22,30 39,14 60,14 C81,14 98,30 98,56 L98,102 C98,106 94,108 88,108 L32,108 C26,108 22,106 22,102 Z"
          fill={`url(#${gradId})`}
        />
      )}

      {kind === 'stack' && (
        <path
          d="M60,12 C86,12 100,23 100,37 C100,44 95,49 88,53 C96,56 102,62 102,69 C102,76 96,82 88,85 C95,88 100,94 100,101 C100,113 84,116 60,116 C36,116 20,113 20,101 C20,94 25,88 32,85 C24,82 18,76 18,69 C18,62 24,56 32,53 C25,49 20,44 20,37 C20,23 34,12 60,12 Z"
          fill={`url(#${gradId})`}
        />
      )}

      {kind === 'gem' && (
        <path
          d="M22,52 C22,26 40,14 60,14 C80,14 98,26 98,52 L98,94 C98,102 91,106 82,106 L38,106 C29,106 22,102 22,94 Z"
          fill={`url(#${gradId})`}
        />
      )}

      <rect width="120" height="120" fill={`url(#${grainId})`} opacity="0.45" />
    </svg>
  );
};

export const SolutionsMorphSection: React.FC<SolutionsMorphSectionProps> = ({
  onOpenLiveMatrix
}) => {
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [manualOverride, setManualOverride] = useState<boolean>(false);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start center', 'end center']
  });

  // Reversible continuous heading vertical glide linked directly to scroll progress
  const subheadY = useScrubTransform(scrollYProgress, [0, 0.25], shouldReduceMotion ? [0, 0] : [22, 0]);
  const subheadOpacity = useScrubTransform(scrollYProgress, [0, 0.2], shouldReduceMotion ? [1, 1] : [0.35, 1]);

  // Continuous bidirectional scroll-driven band progression
  useEffect(() => {
    if (shouldReduceMotion || manualOverride) return;
    return scrollYProgress.on('change', latest => {
      const clamped = Math.max(0, Math.min(0.9999, latest));
      const idx = Math.min(SOLUTION_BANDS.length - 1, Math.floor(clamped * SOLUTION_BANDS.length));
      setActiveIndex(prev => (prev === idx ? prev : idx));
    });
  }, [scrollYProgress, shouldReduceMotion, manualOverride]);

  const effectiveIdx = hoveredIndex !== null ? hoveredIndex : activeIndex;
  const currentBand = SOLUTION_BANDS[effectiveIdx] || SOLUTION_BANDS[0];

  return (
    <section
      id="platform"
      ref={sectionRef}
      style={{
        backgroundColor: currentBand.bg,
        transition: shouldReduceMotion
          ? 'none'
          : 'background-color 500ms cubic-bezier(0.22, 1, 0.36, 1)'
      }}
      className="relative z-10 py-20 sm:py-28 lg:py-36 px-4 sm:px-8 scroll-mt-12 overflow-x-clip"
      onMouseLeave={() => {
        setHoveredIndex(null);
        setManualOverride(false);
      }}
    >
      <div className="max-w-[1380px] mx-auto text-center">
        {/* Scroll-linked Editorial Serif Subheading */}
        <motion.h2
          style={{
            color: currentBand.activeText,
            y: subheadY,
            opacity: subheadOpacity,
            transition: shouldReduceMotion ? 'none' : 'color 360ms ease'
          }}
          className="sg-jm-serif text-[28px] sm:text-[36px] lg:text-[42px] leading-[1.1] tracking-[-0.04em] max-w-[680px] mx-auto mb-12 sm:mb-16 will-change-transform"
        >
          With optimization intelligence that turns academic constraints into clarity
        </motion.h2>

        {/* 5 Stacked Monumental Condensed Titles with Jemini Tilted Dual-Pane Floating Hover Card */}
        <div
          className="space-y-1 sm:space-y-2 relative"
          onMouseLeave={() => setHoveredIndex(null)}
        >
          {SOLUTION_BANDS.map((band, idx) => {
            const isActive = idx === effectiveIdx;
            return (
              <div key={band.id} className="relative flex flex-col items-center">
                <button
                  type="button"
                  onMouseEnter={() => {
                    setManualOverride(true);
                    setHoveredIndex(idx);
                    setActiveIndex(idx);
                  }}
                  onFocus={() => {
                    setManualOverride(true);
                    setHoveredIndex(idx);
                    setActiveIndex(idx);
                  }}
                  onClick={() => {
                    setManualOverride(true);
                    setHoveredIndex(hoveredIndex === idx ? null : idx);
                    setActiveIndex(idx);
                  }}
                  style={{
                    color: isActive ? currentBand.activeText : currentBand.mutedText,
                    transition: shouldReduceMotion
                      ? 'none'
                      : 'color 320ms ease, transform 280ms cubic-bezier(0.22, 1, 0.36, 1)'
                  }}
                  className={`sg-jm-condensed relative z-10 w-full text-center text-[clamp(2.55rem,7.2vw,6.8rem)] leading-[0.86] tracking-[-0.025em] cursor-pointer rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42] ${
                    isActive ? 'scale-[1.018]' : 'hover:scale-[1.01]'
                  }`}
                >
                  {band.label}
                </button>

                <AnimatePresence>
                  {hoveredIndex === idx && (
                    <motion.div
                      key={`floating-${band.id}`}
                      initial={
                        shouldReduceMotion
                          ? { opacity: 1 }
                          : { opacity: 0, scale: 0.9, y: 12, rotate: 0 }
                      }
                      animate={{
                        opacity: 1,
                        scale: 1,
                        y: 0,
                        rotate: band.cardTilt
                      }}
                      exit={
                        shouldReduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, scale: 0.92, y: 8, rotate: 0 }
                      }
                      transition={{ type: 'spring', stiffness: 320, damping: 24 }}
                      className="pointer-events-none relative md:absolute md:top-[68%] md:left-1/2 md:-translate-x-1/2 z-30 my-3 md:my-0 w-[92vw] max-w-[440px] sm:w-[460px] rounded-[22px] overflow-hidden shadow-[0_28px_60px_-16px_rgba(6,43,66,0.38)] grid grid-cols-12 text-left"
                    >
                      <div
                        style={{ backgroundColor: band.swatchBg }}
                        className="col-span-5 flex items-center justify-center p-5 min-h-[168px] sm:min-h-[192px]"
                      >
                        <FloatingCardArtifact
                          kind={band.artifact}
                          colors={band.artifactColors}
                          uid={band.id}
                        />
                      </div>

                      <div
                        style={{
                          backgroundColor: band.proseBg,
                          color: band.proseText
                        }}
                        className="col-span-7 p-5 sm:p-6 flex items-center"
                      >
                        <p className="sg-jm-sans text-[14.5px] sm:text-[15.5px] leading-[1.42] tracking-[-0.015em] font-normal">
                          {band.description}
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>

        {/* Concise Active Capability Detail */}
        <div className="min-h-[76px] mt-8 sm:mt-10 flex items-center justify-center px-2">
          <AnimatePresence mode="wait">
            <motion.p
              key={currentBand.id}
              initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.22 }}
              style={{ color: currentBand.activeText }}
              className="sg-jm-sans text-[16px] sm:text-[18px] leading-[1.45] max-w-[640px]"
            >
              {currentBand.description}
            </motion.p>
          </AnimatePresence>
        </div>

        {/* Jemini Horizontal Ink-Fill CTA */}
        <div className="mt-7 sm:mt-9 flex justify-center">
          <JeminiActionPill
            label="Explore live matrix"
            onClick={onOpenLiveMatrix}
            tone={currentBand.pillTone}
            size="lg"
          />
        </div>
      </div>
    </section>
  );
};
