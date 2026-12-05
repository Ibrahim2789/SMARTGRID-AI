import React, { useRef } from 'react';
import { motion, useScroll, useReducedMotion } from 'motion/react';
import { FlowerMark, JeminiActionPill, JeminiFilledButton, useScrubTransform } from './JeminiPrimitives';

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

  // Progressive scroll emergence clamped solidly at 1.0 once headline & CTA enter focal zone
  const ctaHeadlineOpacity = useScrubTransform(scrollYProgress, [0.06, 0.44], shouldReduceMotion ? [1, 1] : [0.22, 1]);
  const ctaHeadlineY = useScrubTransform(scrollYProgress, [0.06, 0.44], shouldReduceMotion ? [0, 0] : [44, 0]);
  const ctaHeadlineScale = useScrubTransform(scrollYProgress, [0.06, 0.44], shouldReduceMotion ? [1, 1] : [0.95, 1]);

  const ctaActionsOpacity = useScrubTransform(scrollYProgress, [0.14, 0.50], shouldReduceMotion ? [1, 1] : [0.28, 1]);
  const ctaActionsY = useScrubTransform(scrollYProgress, [0.14, 0.50], shouldReduceMotion ? [0, 0] : [28, 0]);

  // Twin sweeping bottom cream-peach arches rise smoothly as footer settles
  const archY = useScrubTransform(scrollYProgress, [0.22, 0.94], shouldReduceMotion ? [0, 0] : [84, 0]);
  const archOpacity = useScrubTransform(scrollYProgress, [0.18, 0.72], shouldReduceMotion ? [1, 1] : [0.35, 1]);

  return (
    <footer
      ref={footerRef}
      className="relative z-30 -mt-8 rounded-t-[32px] bg-[#ff4a22] text-[#f9f0e5] overflow-hidden"
    >
      {/* Top Centered Monumental CTA scrubbed progressively via scrollYProgress */}
      <div className="max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pt-20 sm:pt-28 pb-16 sm:pb-24 text-center">
        <motion.h2
          style={{
            opacity: ctaHeadlineOpacity,
            y: ctaHeadlineY,
            scale: ctaHeadlineScale
          }}
          className="sg-jm-condensed text-[clamp(3.2rem,9.2vw,8.6rem)] leading-[0.84] tracking-[-0.025em] text-[#f9f0e5] max-w-[1000px] mx-auto will-change-transform"
        >
          <span className="block">READY TO SCHEDULE</span>
          <span className="block">WHAT&apos;S NEXT?</span>
        </motion.h2>

        <motion.div
          style={{ opacity: ctaActionsOpacity, y: ctaActionsY }}
          className="mt-8 sm:mt-10 flex flex-wrap items-center justify-center gap-3.5 will-change-transform"
        >
          <JeminiActionPill
            label="Get Started"
            onClick={() => onOpenAuth('signup')}
            tone="cream"
            variant="outline"
            size="lg"
          />
          <JeminiFilledButton
            label="Log In"
            onClick={() => onOpenAuth('signin')}
            tone="cream"
            variant="outline"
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
        className="w-full h-[140px] sm:h-[220px] lg:h-[270px] relative overflow-hidden pointer-events-none select-none -mt-10 sm:-mt-20 will-change-transform"
      >
        <svg
          viewBox="0 0 1440 280"
          preserveAspectRatio="none"
          className="w-full h-full block"
        >
          <defs>
            <linearGradient id="jmArchLeft" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f9f0e5" stopOpacity="0.94" />
              <stop offset="62%" stopColor="#ff9478" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#ff4a22" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="jmArchRight" x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f9f0e5" stopOpacity="0.94" />
              <stop offset="62%" stopColor="#ff9478" stopOpacity="0.4" />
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
