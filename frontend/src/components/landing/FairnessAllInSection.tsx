import React, { useRef } from 'react';
import { motion, useScroll, useTransform, useReducedMotion } from 'motion/react';
import { FlowerClipPhoto, FlowerMark, JeminiActionPill } from './JeminiPrimitives';
import studentsCollabImg from '../../../../src/assets/images/university_students_collab_1796491865644.jpg';
import facultyPortraitImg from '../../../../src/assets/images/university_faculty_portrait_1796491866240.jpg';
import labStudentsImg from '../../../../src/assets/images/engineering_lab_students_1796491867438.jpg';
import workshopImg from '../../../../src/assets/images/campus_scheduling_workshop_1796491867087.jpg';

interface FairnessAllInSectionProps {
  onOpenAuth: (mode?: 'signin' | 'signup') => void;
}

export const FairnessAllInSection: React.FC<FairnessAllInSectionProps> = ({ onOpenAuth }) => {
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const shouldReduceMotion = useReducedMotion();

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'end start']
  });

  // Gentle counter-rotation & vertical float on the flower-clipped photos as user scrolls
  const flowerRotateCw = useTransform(scrollYProgress, [0, 1], [-8, shouldReduceMotion ? -8 : 16]);
  const flowerRotateCcw = useTransform(scrollYProgress, [0, 1], [8, shouldReduceMotion ? 8 : -16]);
  const rowFloatUp = useTransform(scrollYProgress, [0, 1], [16, shouldReduceMotion ? 16 : -14]);

  return (
    <section
      id="our-approach"
      ref={sectionRef}
      className="relative z-20 -mt-8 rounded-t-[32px] bg-[#062b42] text-[#f9f0e5] pt-16 sm:pt-24 pb-20 sm:pb-28 px-4 sm:px-8 lg:px-12 scroll-mt-12"
    >
      <div className="max-w-[1380px] mx-auto">
        {/* Top Centered Header */}
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 22 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          className="flex flex-col items-center text-center space-y-5 mb-12 sm:mb-16"
        >
          <div className="inline-flex items-center gap-2 text-[12px] tracking-[0.14em] uppercase sg-jm-sans font-medium text-[#c9fcff]">
            <FlowerMark className="w-3.5 h-3.5 text-[#c9fcff]" />
            <span>OUR APPROACH</span>
          </div>

          <h2 className="sg-jm-serif text-[28px] sm:text-[38px] lg:text-[44px] leading-[1.1] tracking-[-0.04em] text-[#f9f0e5] max-w-[680px]">
            Bringing human fairness to institutional scheduling
          </h2>
        </motion.div>

        {/* 50/50 Split Violet (#5300ff) + Ice Cyan (#c9fcff) Card */}
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 32, scale: 0.98 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.68, ease: [0.22, 1, 0.36, 1] }}
          className="grid grid-cols-1 lg:grid-cols-2 rounded-[28px] overflow-hidden shadow-[0_32px_70px_-28px_rgba(0,0,0,0.45)]"
        >
          {/* Left Half: Solid #5300ff Violet with Cyan Display Typography + Embedded Flower Photo */}
          <div className="bg-[#5300ff] p-7 sm:p-11 lg:p-14 flex flex-col justify-between min-h-[420px] sm:min-h-[540px]">
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              <span className="sg-jm-condensed text-[clamp(3.75rem,7.2vw,6.8rem)] leading-[0.84] text-[#c9fcff]">
                BUILT
              </span>
              <motion.span style={{ rotate: flowerRotateCw }} className="inline-flex">
                <FlowerClipPhoto
                  src={workshopImg}
                  alt="Faculty and planners mapping university timetable preferences"
                  className="w-16 h-16 sm:w-24 sm:h-24 shrink-0"
                />
              </motion.span>
              <span className="sg-jm-condensed text-[clamp(3.75rem,7.2vw,6.8rem)] leading-[0.84] text-[#c9fcff]">
                FAIR!
              </span>
            </div>

            <div className="mt-10 space-y-7 max-w-[460px]">
              <p className="sg-jm-sans text-[19px] sm:text-[23px] leading-[1.32] tracking-[-0.02em] text-white">
                SmartGrid AI weighs student preference polls, Batch Representative feedback, and faculty availability windows alongside room capacity and continuous 3-hour lab rules.
              </p>

              <JeminiActionPill
                label="Get Started"
                onClick={() => onOpenAuth('signup')}
                tone="cyan"
                variant="filled"
              />
            </div>
          </div>

          {/* Right Half: Solid #c9fcff Ice Cyan with Scroll-Parallax Flower-Clipped Campus Cutouts */}
          <div className="bg-[#c9fcff] p-6 sm:p-10 relative min-h-[380px] sm:min-h-[540px] flex items-center justify-center overflow-hidden">
            <motion.div
              style={{ y: rowFloatUp }}
              className="grid grid-cols-2 gap-4 sm:gap-7 w-full max-w-[520px] items-center"
            >
              <motion.div
                style={{ rotate: flowerRotateCw }}
                whileHover={shouldReduceMotion ? undefined : { scale: 1.07 }}
                transition={{ duration: 0.25 }}
                className="flex justify-center"
              >
                <FlowerClipPhoto
                  src={studentsCollabImg}
                  alt="University students collaborating around study table"
                  className="w-36 h-36 sm:w-52 sm:h-52"
                />
              </motion.div>

              <motion.div
                style={{ rotate: flowerRotateCcw }}
                whileHover={shouldReduceMotion ? undefined : { scale: 1.07 }}
                transition={{ duration: 0.25 }}
                className="flex justify-center translate-y-6"
              >
                <FlowerClipPhoto
                  src={facultyPortraitImg}
                  alt="University faculty instructor in campus hallway"
                  className="w-36 h-36 sm:w-52 sm:h-52"
                />
              </motion.div>

              <motion.div
                style={{ rotate: flowerRotateCcw }}
                whileHover={shouldReduceMotion ? undefined : { scale: 1.07 }}
                transition={{ duration: 0.25 }}
                className="flex justify-center -translate-y-2"
              >
                <FlowerClipPhoto
                  src={labStudentsImg}
                  alt="Engineering laboratory students collaborating"
                  className="w-36 h-36 sm:w-52 sm:h-52"
                />
              </motion.div>

              <motion.div
                style={{ rotate: flowerRotateCw }}
                whileHover={shouldReduceMotion ? undefined : { scale: 1.07 }}
                transition={{ duration: 0.25 }}
                className="flex justify-center translate-y-4"
              >
                <FlowerClipPhoto
                  src={workshopImg}
                  alt="Academic timetable workshop and room layout planning"
                  className="w-36 h-36 sm:w-52 sm:h-52"
                />
              </motion.div>
            </motion.div>
          </div>
        </motion.div>
      </div>
    </section>
  );
};
