import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { JeminiActionPill } from './JeminiPrimitives';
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
  delay?: number;
}

const ArchPortal: React.FC<ArchPortalProps> = ({ src, alt, bgTint, delay = 0 }) => {
  const shouldReduceMotion = useReducedMotion();

  return (
    <motion.span
      initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.72, y: 14 }}
      whileInView={{ opacity: 1, scale: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.55, delay, ease: [0.22, 1, 0.36, 1] }}
      whileHover={shouldReduceMotion ? undefined : { scale: 1.09, y: -4, rotate: -2 }}
      style={{ backgroundColor: bgTint }}
      className="inline-block align-baseline w-[54px] h-[68px] sm:w-[86px] sm:h-[106px] lg:w-[110px] lg:h-[132px] rounded-t-full rounded-b-[10px] overflow-hidden mx-1.5 sm:mx-3 translate-y-[4px] shadow-md cursor-default"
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
  const shouldReduceMotion = useReducedMotion();

  return (
    <section
      id="about"
      className="bg-[#f9f0e5] text-[#ff4a22] pt-20 pb-28 sm:pt-28 sm:pb-36 px-4 sm:px-8 lg:px-12 scroll-mt-16"
    >
      <div className="max-w-[1380px] mx-auto">
        {/* Giant Condensed Editorial Block with Inline Arch-Top Photo Portals */}
        <h2 className="sg-jm-condensed text-[clamp(2.9rem,9.8vw,9.4rem)] leading-[0.88] tracking-[-0.025em] text-[#ff4a22]">
          <motion.span
            initial={shouldReduceMotion ? false : { opacity: 0, y: 26 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            className="block"
          >
            SMARTGRID
            <ArchPortal
              src={facultyPortraitImg}
              alt="University faculty member in modern hallway"
              bgTint="#e8dcca"
              delay={0.12}
            />
            HARMONIZES
          </motion.span>
          <motion.span
            initial={shouldReduceMotion ? false : { opacity: 0, y: 26 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.6, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="block"
          >
            FACULTY
            <ArchPortal
              src={studentsCollabImg}
              alt="Computer science students collaborating"
              bgTint="#ff9cdd"
              delay={0.2}
            />
            CLASSROOMS
          </motion.span>
          <motion.span
            initial={shouldReduceMotion ? false : { opacity: 0, y: 26 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.6, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="block"
          >
            LABS AND STUDENT
          </motion.span>
          <motion.span
            initial={shouldReduceMotion ? false : { opacity: 0, y: 26 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.6, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="inline-flex flex-wrap items-center gap-y-4"
          >
            <span>
              COHORTS
              <ArchPortal
                src={labStudentsImg}
                alt="Engineering lab students working together"
                bgTint="#dddcff"
                delay={0.26}
              />
              <ArchPortal
                src={campusDaylightImg}
                alt="Sunlit university atrium"
                bgTint="#c9fcff"
                delay={0.34}
              />
            </span>
            <span className="inline-flex items-center ml-1 sm:ml-4 align-middle">
              <JeminiActionPill
                label="Explore live matrix"
                onClick={onOpenLiveMatrix}
                tone="orange"
                variant="filled"
                size="lg"
              />
            </span>
          </motion.span>
        </h2>
      </div>
    </section>
  );
};
