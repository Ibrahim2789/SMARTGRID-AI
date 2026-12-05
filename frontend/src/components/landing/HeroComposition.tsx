import React, { useRef, useState, useEffect } from 'react';
import {
  motion,
  useScroll,
  useTransform,
  useMotionValue,
  useSpring,
  useReducedMotion,
  AnimatePresence
} from 'motion/react';
import { JeminiActionPill, JeminiFilledButton } from './JeminiPrimitives';

interface HeroCompositionProps {
  onOpenAuth: (mode?: 'signin' | 'signup') => void;
  onExplorePlatform: () => void;
}

const HEADLINE_LINES = [
  'OPTIMIZING ACADEMIC',
  'SCHEDULING FROM',
  'CHAOS TO CLARITY'
] as const;

/**
 * 3 iconic Jemini organic silhouettes matching the Hero video morpher:
 * 0 -> 3-lobe vertical stacked gradient blob (as captured on jemini.co)
 * 1 -> 6-petal scalloped flower
 * 2 -> Rounded 4-lobe clover
 */
const SILHOUETTES = [
  {
    name: 'equilibrium-stack',
    gradient: ['#a8c3ff', '#b5b8ff', '#9c6eff'] as const
  },
  {
    name: 'bloom-flower',
    gradient: ['#ffd0eb', '#ff7a59', '#ff4a22'] as const
  },
  {
    name: 'crystal-clover',
    gradient: ['#c9fcff', '#93c5fd', '#5300ff'] as const
  }
] as const;

export const HeroComposition: React.FC<HeroCompositionProps> = ({
  onOpenAuth,
  onExplorePlatform
}) => {
  const heroRef = useRef<HTMLDivElement | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const [shapeIndex, setShapeIndex] = useState<number>(0);

  // Subtle ambient morph cycle matching Jemini's evolving centerpiece
  useEffect(() => {
    if (shouldReduceMotion) return;
    const timer = window.setInterval(() => {
      setShapeIndex(prev => (prev + 1) % SILHOUETTES.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [shouldReduceMotion]);

  // Smooth spring cursor parallax for the morphing hero artifact
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const springX = useSpring(mouseX, { stiffness: 120, damping: 20 });
  const springY = useSpring(mouseY, { stiffness: 120, damping: 20 });

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (shouldReduceMotion || !heroRef.current) return;
    const rect = heroRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    mouseX.set(nx * 24);
    mouseY.set(ny * 18);
  };

  const handlePointerLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
  };

  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start']
  });

  const shapeScrollY = useTransform(scrollYProgress, [0, 1], [0, shouldReduceMotion ? 0 : -55]);
  const shapeScale = useTransform(scrollYProgress, [0, 0.85], [1, shouldReduceMotion ? 1 : 1.09]);
  const shapeRotate = useTransform(scrollYProgress, [0, 1], [0, shouldReduceMotion ? 0 : 18]);

  const activeShape = SILHOUETTES[shapeIndex];

  return (
    <section
      ref={heroRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative min-h-[820px] lg:min-h-[94vh] flex flex-col items-center justify-center overflow-x-clip pt-20 pb-14 sm:pt-24 sm:pb-16 px-4 sm:px-8"
      style={{
        backgroundColor: '#f9f0e5',
        backgroundImage: [
          'radial-gradient(circle at 86% 24%, rgba(255, 74, 34, 0.28) 0%, rgba(255, 156, 221, 0.18) 28%, rgba(249, 240, 229, 0) 60%)',
          'radial-gradient(circle at 82% 84%, rgba(83, 0, 255, 0.24) 0%, rgba(221, 220, 255, 0.30) 28%, rgba(249, 240, 229, 0) 62%)',
          'radial-gradient(circle at 14% 72%, rgba(255, 156, 221, 0.16) 0%, rgba(249, 240, 229, 0) 52%)'
        ].join(', ')
      }}
    >
      <div className="relative z-10 max-w-[1380px] mx-auto w-full text-center">
        {/* Monumental 3-line Condensed Display Centerpiece with staggered line mask reveal */}
        <h1 className="sg-jm-condensed text-[clamp(2.95rem,10vw,9.6rem)] leading-[0.88] sm:leading-[0.82] tracking-[-0.025em] text-[#ff4a22] select-none">
          {HEADLINE_LINES.map((line, i) => (
            <span key={line} className="block overflow-hidden py-[0.03em]">
              <motion.span
                className="block"
                initial={
                  shouldReduceMotion
                    ? false
                    : { y: '105%', opacity: 0.2 }
                }
                animate={{ y: '0%', opacity: 1 }}
                transition={{
                  duration: 0.72,
                  delay: shouldReduceMotion ? 0 : 0.28 + i * 0.1,
                  ease: [0.22, 1, 0.36, 1]
                }}
              >
                {line}
              </motion.span>
            </span>
          ))}
        </h1>

        {/* Central Morphing Textured Gradient Silhouette overlapping bottom baseline of headline */}
        <div className="relative flex flex-col items-center -mt-4 sm:-mt-8 lg:-mt-10 z-20">
          <motion.div
            style={{
              x: shouldReduceMotion ? 0 : springX,
              y: shapeScrollY,
              scale: shapeScale,
              rotate: shapeRotate
            }}
            initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.76, y: 26 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.75, delay: 0.42, ease: [0.22, 1, 0.36, 1] }}
          >
            <motion.button
              type="button"
              onClick={() => setShapeIndex(prev => (prev + 1) % SILHOUETTES.length)}
              style={{ y: shouldReduceMotion ? 0 : springY }}
              whileHover={shouldReduceMotion ? undefined : { scale: 1.07, rotate: 6 }}
              whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
              transition={{ type: 'spring', stiffness: 260, damping: 20 }}
              aria-label="Morph SmartGrid AI optimization equilibrium shape"
              className="w-[150px] h-[168px] sm:w-[186px] sm:h-[208px] lg:w-[216px] lg:h-[238px] cursor-pointer focus:outline-none relative flex items-center justify-center"
            >
              <AnimatePresence mode="wait">
                <motion.svg
                  key={activeShape.name}
                  viewBox="0 0 220 240"
                  initial={shouldReduceMotion ? false : { opacity: 0.5, scale: 0.88, rotate: -10 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  exit={shouldReduceMotion ? undefined : { opacity: 0.4, scale: 0.9, rotate: 10 }}
                  transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                  className="w-full h-full drop-shadow-[0_26px_45px_rgba(83,0,255,0.28)]"
                >
                  <defs>
                    <linearGradient id={`heroMorphGrad-${shapeIndex}`} x1="0.2" y1="0" x2="0.8" y2="1">
                      <stop offset="0%" stopColor={activeShape.gradient[0]} />
                      <stop offset="50%" stopColor={activeShape.gradient[1]} />
                      <stop offset="100%" stopColor={activeShape.gradient[2]} />
                    </linearGradient>
                    <pattern id={`heroGrain-${shapeIndex}`} width="6" height="6" patternUnits="userSpaceOnUse">
                      <circle cx="1.5" cy="1.5" r="0.7" fill="rgba(255,255,255,0.28)" />
                      <circle cx="4.5" cy="4.5" r="0.6" fill="rgba(6,43,66,0.08)" />
                    </pattern>
                  </defs>

                  {shapeIndex === 0 && (
                    /* Exact Jemini 3-tier vertical stacked scalloped silhouette */
                    <g>
                      <path
                        d="M110,16 C158,16 184,38 184,66 C184,78 176,88 164,94 C178,100 188,112 188,126 C188,140 178,151 164,157 C176,163 184,174 184,186 C184,212 156,228 110,228 C64,228 36,212 36,186 C36,174 44,163 56,157 C42,151 32,140 32,126 C32,112 42,100 56,94 C44,88 36,78 36,66 C36,38 62,16 110,16 Z"
                        fill={`url(#heroMorphGrad-${shapeIndex})`}
                      />
                      <path
                        d="M110,16 C158,16 184,38 184,66 C184,78 176,88 164,94 C178,100 188,112 188,126 C188,140 178,151 164,157 C176,163 184,174 184,186 C184,212 156,228 110,228 C64,228 36,212 36,186 C36,174 44,163 56,157 C42,151 32,140 32,126 C32,112 42,100 56,94 C44,88 36,78 36,66 C36,38 62,16 110,16 Z"
                        fill={`url(#heroGrain-${shapeIndex})`}
                      />
                    </g>
                  )}

                  {shapeIndex === 1 && (
                    /* 6-petal Jemini flower morph */
                    <g>
                      <g fill={`url(#heroMorphGrad-${shapeIndex})`}>
                        <circle cx="110" cy="54" r="46" />
                        <circle cx="158" cy="84" r="46" />
                        <circle cx="158" cy="144" r="46" />
                        <circle cx="110" cy="174" r="46" />
                        <circle cx="62" cy="144" r="46" />
                        <circle cx="62" cy="84" r="46" />
                        <circle cx="110" cy="114" r="54" />
                      </g>
                      <circle cx="110" cy="114" r="90" fill={`url(#heroGrain-${shapeIndex})`} opacity="0.5" />
                    </g>
                  )}

                  {shapeIndex === 2 && (
                    /* 4-lobe organic clover */
                    <g fill={`url(#heroMorphGrad-${shapeIndex})`}>
                      <circle cx="80" cy="86" r="54" />
                      <circle cx="140" cy="86" r="54" />
                      <circle cx="80" cy="150" r="54" />
                      <circle cx="140" cy="150" r="54" />
                      <rect x="64" y="70" width="92" height="96" rx="28" />
                    </g>
                  )}
                </motion.svg>
              </AnimatePresence>
            </motion.button>
          </motion.div>

          {/* Editorial Subline + Color-Filled CTA Actions */}
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.56, ease: [0.22, 1, 0.36, 1] }}
            className="mt-4 sm:mt-5 flex flex-col items-center gap-4"
          >
            <p className="sg-jm-serif text-[19px] sm:text-[23px] text-[#062b42] max-w-[620px] text-center">
              Intelligent university timetable optimization powered by graph coloring, constraint satisfaction, and evolutionary search.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3.5">
              <JeminiActionPill
                label="Explore Live Matrix"
                onClick={onExplorePlatform}
                tone="orange"
              />
              <JeminiFilledButton
                label="Get Started"
                onClick={() => onOpenAuth('signup')}
                tone="orange"
              />
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
};
