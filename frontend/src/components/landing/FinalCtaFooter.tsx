import React, { useRef } from 'react';
import { motion, useScroll, useTransform, useReducedMotion } from 'motion/react';
import { FlowerMark, JeminiActionPill, JeminiFilledButton } from './JeminiPrimitives';

interface FinalCtaFooterProps {
  onOpenAuth: (mode?: 'signin' | 'signup') => void;
  onOpenLiveMatrix: () => void;
  onNavigateSection: (sectionId: string) => void;
  onScrollTop: () => void;
}

export const FinalCtaFooter: React.FC<FinalCtaFooterProps> = ({
  onOpenAuth,
  onOpenLiveMatrix,
  onNavigateSection,
  onScrollTop
}) => {
  const footerRef = useRef<HTMLElement | null>(null);
  const shouldReduceMotion = useReducedMotion();

  const { scrollYProgress } = useScroll({
    target: footerRef,
    offset: ['start end', 'end end']
  });

  // Signature bottom twin cream-peach arches rise smoothly upward as footer enters viewport
  const archY = useTransform(scrollYProgress, [0.15, 0.95], [shouldReduceMotion ? 0 : 64, 0]);
  const archOpacity = useTransform(scrollYProgress, [0.1, 0.6], [0.45, 1]);

  return (
    <footer
      ref={footerRef}
      className="relative z-30 -mt-8 rounded-t-[32px] bg-[#ff4a22] text-[#f9f0e5] overflow-hidden"
    >
      {/* Top Centered Monumental CTA */}
      <div className="max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pt-20 sm:pt-28 pb-16 sm:pb-24 text-center">
        <motion.h2
          initial={shouldReduceMotion ? false : { opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.35 }}
          transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          className="sg-jm-condensed text-[clamp(3.2rem,9.2vw,8.6rem)] leading-[0.84] tracking-[-0.025em] text-[#f9f0e5] max-w-[1000px] mx-auto"
        >
          <span className="block">READY TO SCHEDULE</span>
          <span className="block">WHAT&apos;S NEXT?</span>
        </motion.h2>

        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.35 }}
          transition={{ duration: 0.55, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
          className="mt-8 sm:mt-10 flex flex-wrap items-center justify-center gap-3.5"
        >
          <JeminiActionPill
            label="Get Started"
            onClick={() => onOpenAuth('signup')}
            tone="cream"
            variant="filled"
            size="lg"
          />
          <JeminiFilledButton
            label="Log In"
            onClick={() => onOpenAuth('signin')}
            tone="navy"
            size="lg"
          />
        </motion.div>
      </div>

      {/* Hairline Horizontal Rule */}
      <div className="max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12">
        <div className="border-t border-[#f9f0e5]/40 pt-12 sm:pt-14 pb-24 sm:pb-36 grid grid-cols-1 md:grid-cols-12 gap-10 relative z-10">
          {/* Left: Brand Wordmark */}
          <div className="md:col-span-3">
            <button
              type="button"
              onClick={onScrollTop}
              className="group inline-flex items-center gap-2 text-[#f9f0e5] hover:opacity-90 transition-opacity cursor-pointer"
              aria-label="Scroll to top"
            >
              <FlowerMark className="w-4 h-4 text-[#f9f0e5] transition-transform duration-500 group-hover:rotate-90" />
              <span className="sg-jm-condensed text-[24px] tracking-[0.01em]">
                SMARTGRID AI
              </span>
            </button>
          </div>

          {/* Center-Left: Editorial Serif Descriptor */}
          <div className="md:col-span-4">
            <p className="sg-jm-serif text-[26px] sm:text-[32px] leading-[1.08] tracking-[-0.035em] text-[#f9f0e5] max-w-[300px]">
              An intelligent university timetable platform
            </p>
          </div>

          {/* Right Link Column 1 */}
          <div className="md:col-span-3 space-y-2.5 text-[15px] sg-jm-sans">
            <button
              type="button"
              onClick={() => onNavigateSection('platform')}
              className="block text-[#f9f0e5] hover:underline cursor-pointer"
            >
              Platform
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('how-it-works')}
              className="block text-[#f9f0e5] hover:underline cursor-pointer"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('our-approach')}
              className="block text-[#f9f0e5] hover:underline cursor-pointer"
            >
              Our Approach
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('about')}
              className="block text-[#f9f0e5] hover:underline cursor-pointer"
            >
              About SmartGrid AI
            </button>

            <div className="pt-8 text-[11px] uppercase tracking-[0.1em] text-[#f9f0e5]/85">
              CONFLICT-FREE BY DESIGN
            </div>
          </div>

          {/* Right Link Column 2 */}
          <div className="md:col-span-2 space-y-2.5 text-[15px] sg-jm-sans">
            <button
              type="button"
              onClick={onOpenLiveMatrix}
              className="block text-[#f9f0e5] hover:underline cursor-pointer"
            >
              Live Matrix
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('signin')}
              className="block text-[#f9f0e5] hover:underline cursor-pointer"
            >
              Log In
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('signup')}
              className="block text-[#f9f0e5] hover:underline cursor-pointer"
            >
              Get Started
            </button>

            <div className="pt-14 text-[11px] uppercase tracking-[0.1em] text-[#f9f0e5]/85">
              ©{new Date().getFullYear()} SMARTGRID AI
            </div>
          </div>
        </div>
      </div>

      {/* Signature Twin Curved Cream-Peach Gradient Semi-Arches Rising on Scroll */}
      <motion.div
        aria-hidden="true"
        style={{ y: archY, opacity: archOpacity }}
        className="w-full h-[140px] sm:h-[220px] lg:h-[270px] relative overflow-hidden pointer-events-none select-none -mt-10 sm:-mt-20"
      >
        <svg
          viewBox="0 0 1440 280"
          preserveAspectRatio="none"
          className="w-full h-full block"
        >
          <defs>
            <linearGradient id="jmArchLeft" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f9f0e5" stopOpacity="0.92" />
              <stop offset="65%" stopColor="#ff9478" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#ff4a22" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="jmArchRight" x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f9f0e5" stopOpacity="0.92" />
              <stop offset="65%" stopColor="#ff9478" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#ff4a22" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M0,0 C190,0 335,115 360,280 L0,280 Z"
            fill="url(#jmArchLeft)"
          />
          <path
            d="M360,280 C385,115 530,0 720,0 L720,280 Z"
            fill="url(#jmArchRight)"
          />
          <path
            d="M720,0 C910,0 1055,115 1080,280 L720,280 Z"
            fill="url(#jmArchLeft)"
          />
          <path
            d="M1080,280 C1105,115 1250,0 1440,0 L1440,280 Z"
            fill="url(#jmArchRight)"
          />
        </svg>
      </motion.div>
    </footer>
  );
};
