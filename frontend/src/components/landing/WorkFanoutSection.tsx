import React, { useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { motion, useScroll, useTransform, useReducedMotion } from 'motion/react';
import { FlowerMark } from './JeminiPrimitives';
import campusDaylightImg from '../../../../src/assets/images/campus_architecture_daylight_1796491059751.jpg';
import lectureSpaceImg from '../../../../src/assets/images/university_lecture_space_1796491062197.jpg';
import workshopImg from '../../../../src/assets/images/campus_scheduling_workshop_1796491867087.jpg';

interface WorkFanoutSectionProps {
  onOpenLiveMatrix: () => void;
  onJumpToOptimization: () => void;
}

const CAPABILITY_MARQUEE = [
  'DSATUR GRAPH COLORING',
  'CONSTRAINT SATISFACTION',
  'GENETIC ALGORITHM',
  'SIMULATED ANNEALING',
  'TABU SEARCH REPAIR',
  'STUDENT PREFERENCES',
  'FACULTY AVAILABILITY',
  'CONTINUOUS LAB BLOCKS'
];

export const WorkFanoutSection: React.FC<WorkFanoutSectionProps> = ({
  onOpenLiveMatrix,
  onJumpToOptimization
}) => {
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const [hoveredCard, setHoveredCard] = useState<number | null>(null);

  // Track scroll across the tall sticky stage so cards fan smoothly outward along arcs while pinned
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'end end']
  });

  // Left card: tightly stacked -> fanned arc left
  const leftCardX = useTransform(
    scrollYProgress,
    [0.12, 0.58],
    [0, shouldReduceMotion ? -160 : -310]
  );
  const leftCardY = useTransform(
    scrollYProgress,
    [0.12, 0.58],
    [10, shouldReduceMotion ? 12 : 30]
  );
  const leftCardRotate = useTransform(
    scrollYProgress,
    [0.12, 0.58],
    [-1.5, shouldReduceMotion ? -4 : -9.5]
  );
  const leftCardScale = useTransform(scrollYProgress, [0.12, 0.58], [0.94, 1]);

  // Right card: tightly stacked -> fanned arc right
  const rightCardX = useTransform(
    scrollYProgress,
    [0.12, 0.58],
    [0, shouldReduceMotion ? 160 : 310]
  );
  const rightCardY = useTransform(
    scrollYProgress,
    [0.12, 0.58],
    [10, shouldReduceMotion ? 12 : 30]
  );
  const rightCardRotate = useTransform(
    scrollYProgress,
    [0.12, 0.58],
    [1.5, shouldReduceMotion ? 4 : 9.5]
  );
  const rightCardScale = useTransform(scrollYProgress, [0.12, 0.58], [0.94, 1]);

  // Center card lifts subtly and angles into focal tilt
  const centerCardY = useTransform(scrollYProgress, [0.14, 0.72], [12, shouldReduceMotion ? 0 : -6]);
  const centerCardRotate = useTransform(
    scrollYProgress,
    [0.14, 0.72],
    [0, shouldReduceMotion ? -1.5 : -2.2]
  );

  // Giant backdrop GR / ID parts slightly apart as fanout unfolds
  const grX = useTransform(scrollYProgress, [0.14, 0.75], [0, shouldReduceMotion ? 0 : -18]);
  const idX = useTransform(scrollYProgress, [0.14, 0.75], [0, shouldReduceMotion ? 0 : 18]);

  return (
    <section
      id="how-it-works"
      ref={sectionRef}
      className="relative z-10 -mt-8 rounded-t-[32px] bg-[#ff4a22] text-[#f9f0e5] overflow-x-clip scroll-mt-12 md:h-[178vh]"
    >
      {/* Sticky Pinned Stage on desktop matching Jemini's scroll-pinned CASE STUDIES fanout */}
      <div className="md:sticky md:top-0 md:min-h-screen flex flex-col justify-between">
        <div className="max-w-[1440px] w-full mx-auto px-5 sm:px-8 lg:px-12 pt-16 sm:pt-24 pb-8 sm:pb-12">
          {/* Top Centered Flower Kicker */}
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.35 }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-center text-center space-y-5"
          >
            <div className="inline-flex items-center gap-2 text-[12px] tracking-[0.14em] uppercase sg-jm-sans font-medium text-[#f9f0e5]">
              <motion.span
                animate={shouldReduceMotion ? undefined : { rotate: 360 }}
                transition={{ duration: 14, repeat: Infinity, ease: 'linear' }}
                className="inline-flex"
              >
                <FlowerMark className="w-3.5 h-3.5 text-white" />
              </motion.span>
              <span>HOW IT WORKS</span>
            </div>

            <h2 className="sg-jm-serif text-[28px] sm:text-[36px] lg:text-[42px] leading-[1.1] tracking-[-0.04em] text-[#f9f0e5] max-w-[660px]">
              We turn university requirements, faculty constraints, and student preferences into equilibrium
            </h2>
          </motion.div>

          {/* Monumental Cream Backdrop Typography + Interactive Fanned Card Deck */}
          <div className="relative mt-12 sm:mt-16 pb-6 sm:pb-10 flex items-center justify-center min-h-[430px] sm:min-h-[500px]">
            {/* Giant GR / ID split backdrop typography */}
            <div
              aria-hidden="true"
              className="w-full flex items-center justify-between select-none pointer-events-none px-1 sm:px-4"
            >
              <motion.span
                style={{ x: grX }}
                className="sg-jm-condensed text-[clamp(5.5rem,19.5vw,19.5rem)] leading-[0.8] text-[#f9f0e5] tracking-[-0.03em]"
              >
                GR
              </motion.span>
              <motion.span
                style={{ x: idX }}
                className="sg-jm-condensed text-[clamp(5.5rem,19.5vw,19.5rem)] leading-[0.8] text-[#f9f0e5] tracking-[-0.03em]"
              >
                ID
              </motion.span>
            </div>

            {/* 3-Card Fanned Interactive Deck */}
            <div className="absolute inset-0 flex items-center justify-center">
              {/* Left Fanned Card: Hybrid AI Engine */}
              <motion.button
                type="button"
                onClick={onJumpToOptimization}
                onMouseEnter={() => setHoveredCard(0)}
                onMouseLeave={() => setHoveredCard(null)}
                style={{
                  x: leftCardX,
                  y: leftCardY,
                  rotate: leftCardRotate,
                  scale: leftCardScale
                }}
                whileHover={shouldReduceMotion ? undefined : { y: -14, scale: 1.03 }}
                whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
                transition={{ type: 'spring', stiffness: 290, damping: 22 }}
                className={`group absolute w-[250px] sm:w-[320px] h-[340px] sm:h-[420px] rounded-[24px] overflow-hidden bg-[#111111] shadow-2xl text-left cursor-pointer border border-black/15 ${
                  hoveredCard === 0 ? 'z-30' : 'z-10'
                }`}
              >
                <img
                  src={workshopImg}
                  alt="Academic scheduling planning and optimization board"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
                />
                <div className="absolute inset-x-3 bottom-3 rounded-[18px] bg-[#f9f0e5] p-4 sm:p-5 flex items-end justify-between gap-3">
                  <div className="space-y-1">
                    <div className="sg-jm-serif text-[23px] sm:text-[26px] leading-none text-[#ff4a22]">
                      Hybrid Solver
                    </div>
                    <p className="text-[12.5px] leading-[1.35] text-[#ff4a22]">
                      DSatur coloring + Genetic &amp; Annealing optimization
                    </p>
                  </div>
                  <span className="w-9 h-9 rounded-full bg-[#ff4a22] group-hover:bg-[#5300ff] text-[#f9f0e5] flex items-center justify-center shrink-0 transition-colors duration-300">
                    <ArrowUpRight className="w-4 h-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </span>
                </div>
              </motion.button>

              {/* Right Fanned Card: Adaptive Tabu Repair */}
              <motion.button
                type="button"
                onClick={onOpenLiveMatrix}
                onMouseEnter={() => setHoveredCard(2)}
                onMouseLeave={() => setHoveredCard(null)}
                style={{
                  x: rightCardX,
                  y: rightCardY,
                  rotate: rightCardRotate,
                  scale: rightCardScale
                }}
                whileHover={shouldReduceMotion ? undefined : { y: -14, scale: 1.03 }}
                whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
                transition={{ type: 'spring', stiffness: 290, damping: 22 }}
                className={`group hidden sm:block absolute w-[250px] sm:w-[320px] h-[340px] sm:h-[420px] rounded-[24px] overflow-hidden bg-[#062b42] shadow-2xl text-left cursor-pointer border border-black/15 ${
                  hoveredCard === 2 ? 'z-30' : 'z-10'
                }`}
              >
                <img
                  src={lectureSpaceImg}
                  alt="University computing lab and seminar classroom allocation"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
                />
                <div className="absolute inset-x-3 bottom-3 rounded-[18px] bg-[#f9f0e5] p-4 sm:p-5 flex items-end justify-between gap-3">
                  <div className="space-y-1">
                    <div className="sg-jm-serif text-[23px] sm:text-[26px] leading-none text-[#ff4a22]">
                      Tabu Repair
                    </div>
                    <p className="text-[12.5px] leading-[1.35] text-[#ff4a22]">
                      Resolving live disruptions with minimal campus change
                    </p>
                  </div>
                  <span className="w-9 h-9 rounded-full bg-[#ff4a22] group-hover:bg-[#5300ff] text-[#f9f0e5] flex items-center justify-center shrink-0 transition-colors duration-300">
                    <ArrowUpRight className="w-4 h-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </span>
                </div>
              </motion.button>

              {/* Center Front Card: Conflict-Free Matrix */}
              <motion.button
                type="button"
                onClick={onOpenLiveMatrix}
                onMouseEnter={() => setHoveredCard(1)}
                onMouseLeave={() => setHoveredCard(null)}
                style={{ y: centerCardY, rotate: centerCardRotate }}
                whileHover={shouldReduceMotion ? undefined : { y: -16, scale: 1.03 }}
                whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
                transition={{ type: 'spring', stiffness: 290, damping: 22 }}
                className={`group relative w-[270px] sm:w-[340px] h-[360px] sm:h-[445px] rounded-[24px] overflow-hidden bg-[#111111] shadow-[0_30px_60px_-20px_rgba(0,0,0,0.45)] text-left cursor-pointer border border-black/20 ${
                  hoveredCard === 0 || hoveredCard === 2 ? 'z-20' : 'z-30'
                }`}
              >
                <img
                  src={campusDaylightImg}
                  alt="Conflict-free university campus schedule preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
                />
                <div className="absolute inset-x-3 bottom-3 rounded-[18px] bg-[#f9f0e5] p-4 sm:p-5 flex items-end justify-between gap-3">
                  <div className="space-y-1">
                    <div className="sg-jm-serif text-[25px] sm:text-[28px] leading-none text-[#ff4a22]">
                      Live Matrix
                    </div>
                    <p className="text-[13px] leading-[1.35] text-[#ff4a22]">
                      Inspect conflict-free lectures, labs &amp; cohorts directly
                    </p>
                  </div>
                  <span className="w-9 h-9 rounded-full bg-[#ff4a22] group-hover:bg-[#062b42] text-[#f9f0e5] flex items-center justify-center shrink-0 transition-colors duration-300">
                    <ArrowUpRight className="w-4 h-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </span>
                </div>
              </motion.button>
            </div>
          </div>
        </div>

        {/* Bottom Monochrome Horizontal Marquee Row */}
        <div className="pb-12 sm:pb-16 overflow-hidden select-none">
          <div className="jm-marquee-track items-center gap-12 sm:gap-16">
            {[...CAPABILITY_MARQUEE, ...CAPABILITY_MARQUEE].map((item, idx) => (
              <div
                key={`${item}-${idx}`}
                className="flex items-center gap-12 sm:gap-16 text-white/95 whitespace-nowrap"
              >
                <span className="sg-jm-condensed text-[20px] sm:text-[24px] tracking-[0.04em]">
                  {item}
                </span>
                <FlowerMark className="w-3.5 h-3.5 text-white/75" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
