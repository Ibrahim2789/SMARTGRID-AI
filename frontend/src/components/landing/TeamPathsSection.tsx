import React, { useRef } from 'react';
import { motion, useScroll, useReducedMotion, MotionValue } from 'motion/react';
import { JeminiActionPill, useScrubTransform } from './JeminiPrimitives';
import facultyPortraitImg from '../../../../src/assets/images/university_faculty_portrait_1796491866240.jpg';
import studentsCollabImg from '../../../../src/assets/images/university_students_collab_1796491865644.jpg';
import labStudentsImg from '../../../../src/assets/images/engineering_lab_students_1796491867438.jpg';
import campusDaylightImg from '../../../../src/assets/images/campus_architecture_daylight_1796491059751.jpg';

interface TeamPathsSectionProps {
  onOpenLiveMatrix: () => void;
}

interface ArchPortalProps {
  src: string;
  alt: string;
  bgTint: string;
  scale: MotionValue<number>;
}

const ArchPortal: React.FC<ArchPortalProps> = ({ src, alt, bgTint, scale }) => {
  const shouldReduceMotion = useReducedMotion();

  return (
    <motion.span
      style={{ backgroundColor: bgTint, scale }}
      whileHover={shouldReduceMotion ? undefined : { scale: 1.09, y: -4, rotate: -2 }}
      transition={{ duration: 0.22 }}
      className="inline-block align-baseline w-[54px] h-[68px] sm:w-[86px] sm:h-[106px] lg:w-[110px] lg:h-[132px] rounded-t-full rounded-b-[10px] overflow-hidden mx-1.5 sm:mx-3 translate-y-[4px] shadow-md cursor-default will-change-transform"
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
      />
    </motion.span>
  );
};

export const TeamPathsSection: React.FC<TeamPathsSectionProps> = ({ onOpenLiveMatrix }) => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const shouldReduceMotion = useReducedMotion();

  // Continuous reversible line-by-line illumination & portal emergence linked to scroll progress
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start 92%', 'start 26%']
  });

  const line1Opacity = useScrubTransform(scrollYProgress, [0.06, 0.36], shouldReduceMotion ? [1, 1] : [0.16, 1]);
  const line1Y = useScrubTransform(scrollYProgress, [0.06, 0.36], shouldReduceMotion ? [0, 0] : [28, 0]);
  const portal1Scale = useScrubTransform(scrollYProgress, [0.1, 0.4], shouldReduceMotion ? [1, 1] : [0.74, 1]);

  const line2Opacity = useScrubTransform(scrollYProgress, [0.22, 0.54], shouldReduceMotion ? [1, 1] : [0.16, 1]);
  const line2Y = useScrubTransform(scrollYProgress, [0.22, 0.54], shouldReduceMotion ? [0, 0] : [32, 0]);
  const portal2Scale = useScrubTransform(scrollYProgress, [0.26, 0.56], shouldReduceMotion ? [1, 1] : [0.74, 1]);

  const line3Opacity = useScrubTransform(scrollYProgress, [0.38, 0.68], shouldReduceMotion ? [1, 1] : [0.16, 1]);
  const line3Y = useScrubTransform(scrollYProgress, [0.38, 0.68], shouldReduceMotion ? [0, 0] : [36, 0]);

  const line4Opacity = useScrubTransform(scrollYProgress, [0.52, 0.84], shouldReduceMotion ? [1, 1] : [0.16, 1]);
  const line4Y = useScrubTransform(scrollYProgress, [0.52, 0.84], shouldReduceMotion ? [0, 0] : [40, 0]);
  const portal3Scale = useScrubTransform(scrollYProgress, [0.54, 0.86], shouldReduceMotion ? [1, 1] : [0.74, 1]);

  return (
    <section
      id="about"
      ref={sectionRef}
      className="bg-[#f9f0e5] text-[#ff4a22] pt-20 pb-28 sm:pt-28 sm:pb-36 px-4 sm:px-8 lg:px-12 scroll-mt-16 overflow-x-clip"
    >
      <div className="max-w-[1380px] mx-auto">
        <h2 className="sg-jm-condensed text-[clamp(2.9rem,9.8vw,9.4rem)] leading-[0.88] tracking-[-0.025em] text-[#ff4a22]">
          <motion.span
            style={{ opacity: line1Opacity, y: line1Y }}
            className="block will-change-transform"
          >
            SMARTGRID
            <ArchPortal
              src={facultyPortraitImg}
              alt="University faculty member in modern hallway"
              bgTint="#e8dcca"
              scale={portal1Scale}
            />
            HARMONIZES
          </motion.span>
          <motion.span
            style={{ opacity: line2Opacity, y: line2Y }}
            className="block will-change-transform"
          >
            FACULTY
            <ArchPortal
              src={studentsCollabImg}
              alt="Computer science students collaborating"
              bgTint="#ff9cdd"
              scale={portal2Scale}
            />
            CLASSROOMS
          </motion.span>
          <motion.span
            style={{ opacity: line3Opacity, y: line3Y }}
            className="block will-change-transform"
          >
            LABS AND STUDENT
          </motion.span>
          <motion.span
            style={{ opacity: line4Opacity, y: line4Y }}
            className="inline-flex flex-wrap items-center gap-y-4 will-change-transform"
          >
            <span>
              COHORTS
              <ArchPortal
                src={labStudentsImg}
                alt="Engineering lab students working together"
                bgTint="#dddcff"
                scale={portal3Scale}
              />
              <ArchPortal
                src={campusDaylightImg}
                alt="Sunlit university atrium"
                bgTint="#c9fcff"
                scale={portal3Scale}
              />
            </span>
            <span className="inline-flex items-center ml-1 sm:ml-4 align-middle">
              <JeminiActionPill
                label="Explore live matrix"
                onClick={onOpenLiveMatrix}
                tone="orange"
                variant="outline"
                size="lg"
              />
            </span>
          </motion.span>
        </h2>
      </div>
    </section>
  );
};
