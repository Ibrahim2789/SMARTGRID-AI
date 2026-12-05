import React, { useState } from 'react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { FlowerMark, RollingNavText } from './JeminiPrimitives';

export const PUBLIC_NAV_ITEMS = [
  { id: 'platform', label: 'Platform' },
  { id: 'how-it-works', label: 'How It Works' },
  { id: 'our-approach', label: 'Our Approach' },
  { id: 'about', label: 'About' }
] as const;

interface PublicNavbarProps {
  activeSection: string;
  onNavigateSection: (sectionId: string) => void;
  onScrollTop: () => void;
  onOpenAuth: (mode?: 'signin' | 'signup') => void;
}

export const PublicNavbar: React.FC<PublicNavbarProps> = ({
  activeSection,
  onNavigateSection,
  onScrollTop,
  onOpenAuth
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const shouldReduceMotion = useReducedMotion();

  const handleNav = (id: string) => {
    setMobileMenuOpen(false);
    onNavigateSection(id);
  };

  return (
    <header className="fixed top-0 left-0 right-0 z-50 pointer-events-none">
      <motion.div
        initial={shouldReduceMotion ? false : { opacity: 0, y: -14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
        className="max-w-[1440px] mx-auto px-4 sm:px-7 lg:px-9 pt-4 sm:pt-5 flex items-center justify-between gap-4"
      >
        {/* Zone 1: Floating White Pill Logo */}
        <motion.button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onScrollTop();
          }}
          whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
          className="group pointer-events-auto inline-flex items-center gap-2 h-[42px] px-4 sm:px-5 rounded-full bg-white text-[#ff4a22] shadow-[0_6px_24px_-12px_rgba(6,43,66,0.2)] cursor-pointer hover:scale-[1.02] transition-transform duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          aria-label="SmartGrid AI Home"
        >
          <FlowerMark className="w-3.5 h-3.5 text-[#ff4a22] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:rotate-90" />
          <span className="sg-jm-condensed text-[20px] tracking-[0.01em] leading-none pt-0.5 text-[#ff4a22]">
            SMARTGRID AI
          </span>
        </motion.button>

        {/* Zone 2: Center Floating White Pill Navigation Links */}
        <nav
          aria-label="Primary navigation"
          className="pointer-events-auto hidden md:flex items-center gap-5 lg:gap-7 h-[42px] px-7 rounded-full bg-white shadow-[0_6px_24px_-12px_rgba(6,43,66,0.2)]"
        >
          {PUBLIC_NAV_ITEMS.map(item => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`group text-[16px] sg-jm-sans font-normal tracking-[-0.03em] whitespace-nowrap cursor-pointer transition-colors focus:outline-none focus-visible:underline ${
                  isActive ? 'text-[#062b42] font-medium' : 'text-[#ff4a22]'
                }`}
              >
                <RollingNavText label={item.label} />
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Right Floating Auth Entry Points with Jemini Horizontal Left-to-Right Fill Sweep */}
        <div className="pointer-events-auto hidden md:flex items-center gap-1.5">
          {/* Log In: Crisp White Pill -> Horizontal #062b42 Navy Fill */}
          <motion.button
            type="button"
            onClick={() => onOpenAuth('signin')}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
            className="group relative overflow-hidden inline-flex items-center justify-center h-[42px] px-4 rounded-full bg-white text-[15px] sg-jm-sans font-normal tracking-[-0.025em] whitespace-nowrap shadow-[0_6px_24px_-12px_rgba(6,43,66,0.22)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] bg-[#062b42] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
            />
            <span className="relative z-10 grid place-items-center overflow-hidden">
              <span className="col-start-1 row-start-1 text-[#ff4a22] transition-all duration-[350ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-[140%] group-hover:opacity-0 group-focus-visible:-translate-y-[140%] group-focus-visible:opacity-0">
                Log In
              </span>
              <span
                aria-hidden="true"
                className="col-start-1 row-start-1 text-[#f9f0e5] translate-y-[140%] opacity-0 transition-all duration-[370ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
              >
                Log In
              </span>
            </span>
          </motion.button>

          {/* Get Started + Companion Capsule: White with crisp #ff4a22 outline at idle -> Sweeps Solid #ff4a22 Orange on Hover */}
          <motion.button
            type="button"
            onClick={() => onOpenAuth('signup')}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
            className="group inline-flex items-center gap-1.5 rounded-full cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42]"
          >
            <span className="relative overflow-hidden inline-flex items-center justify-center h-[42px] px-5 rounded-full bg-white text-[15px] sg-jm-sans font-normal tracking-[-0.025em] whitespace-nowrap shadow-[0_6px_24px_-12px_rgba(6,43,66,0.22)]">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full z-20 shadow-[inset_0_0_0_1px_#ff4a22]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] bg-[#ff4a22] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              />
              <span className="relative z-10 grid place-items-center overflow-hidden">
                <span className="col-start-1 row-start-1 text-[#ff4a22] transition-all duration-[350ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-[140%] group-hover:opacity-0 group-focus-visible:-translate-y-[140%] group-focus-visible:opacity-0">
                  Get Started
                </span>
                <span
                  aria-hidden="true"
                  className="col-start-1 row-start-1 text-[#f9f0e5] translate-y-[140%] opacity-0 transition-all duration-[370ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
                >
                  Get Started
                </span>
              </span>
            </span>

            <span
              className="relative overflow-hidden inline-flex items-center justify-center gap-1.5 h-[42px] px-3.5 rounded-full bg-white shadow-[0_6px_24px_-12px_rgba(6,43,66,0.22)]"
              aria-hidden="true"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full z-20 shadow-[inset_0_0_0_1px_#ff4a22]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-[112%] z-[1] bg-[#ff4a22] -translate-x-[104%] group-hover:translate-x-0 group-focus-visible:translate-x-0 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              />
              <span className="relative z-10 w-4 h-4 inline-flex items-center justify-center">
                <ArrowUpRight className="absolute inset-0 w-4 h-4 text-[#ff4a22] origin-top-right transition-all duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-0 group-hover:opacity-0 group-focus-visible:scale-0 group-focus-visible:opacity-0" />
                <ArrowUpRight className="absolute inset-0 w-4 h-4 text-[#f9f0e5] origin-bottom-left scale-0 opacity-0 transition-all duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100" />
              </span>
              <span className="relative z-10 inline-flex transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:rotate-180 group-focus-visible:rotate-180">
                <FlowerMark className="w-3.5 h-3.5 text-[#ff4a22] group-hover:text-[#f9f0e5] group-focus-visible:text-[#f9f0e5] transition-colors duration-300" />
              </span>
            </span>
          </motion.button>
        </div>

        {/* Mobile Menu Trigger Pill */}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(prev => !prev)}
          className="pointer-events-auto md:hidden inline-flex items-center gap-2 h-[42px] px-4 rounded-full bg-white text-[#ff4a22] text-[14px] font-medium shadow-[0_6px_24px_-12px_rgba(6,43,66,0.2)] cursor-pointer"
          aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileMenuOpen}
        >
          <span>{mobileMenuOpen ? 'Close' : 'Menu'}</span>
          {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
        </button>
      </motion.div>

      {/* Fullscreen Mobile Menu Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: -18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={shouldReduceMotion ? undefined : { opacity: 0, y: -14, scale: 0.98 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto md:hidden fixed inset-x-3 top-[68px] rounded-[24px] bg-[#5300ff] text-[#f9f0e5] p-6 shadow-2xl border border-white/15"
          >
            <div className="space-y-1.5">
              {PUBLIC_NAV_ITEMS.map((item, idx) => (
                <motion.button
                  key={item.id}
                  type="button"
                  initial={shouldReduceMotion ? false : { opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.25, delay: idx * 0.05 }}
                  onClick={() => handleNav(item.id)}
                  className="w-full text-left py-2.5 sg-jm-condensed text-[34px] leading-[0.95] text-[#f9f0e5] hover:text-[#c9fcff] transition-colors cursor-pointer"
                >
                  {item.label}
                </motion.button>
              ))}
            </div>

            <div className="mt-6 pt-5 border-t border-white/20 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuth('signin');
                }}
                className="h-11 rounded-full bg-white text-[#062b42] text-[14px] font-medium cursor-pointer"
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuth('signup');
                }}
                className="h-11 rounded-full border border-[#f9f0e5] text-[#f9f0e5] hover:bg-[#ff4a22] hover:border-[#ff4a22] text-[14px] font-medium transition-colors cursor-pointer"
              >
                Get Started
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
};
