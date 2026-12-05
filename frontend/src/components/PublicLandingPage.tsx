import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ClassDetailsModal, ClassItem } from './ClassDetailsModal';
import { FlowerMark } from './landing/JeminiPrimitives';
import { PublicNavbar } from './landing/PublicNavbar';
import { HeroComposition } from './landing/HeroComposition';
import { WorkFanoutSection } from './landing/WorkFanoutSection';
import { SolutionsMorphSection } from './landing/SolutionsMorphSection';
import { FairnessAllInSection } from './landing/FairnessAllInSection';
import { TeamPathsSection } from './landing/TeamPathsSection';
import { FinalCtaFooter } from './landing/FinalCtaFooter';
import { LiveMatrixModal } from './landing/LiveMatrixModal';

export interface PublicLandingPageProps {
  onOpenAuth: (mode?: 'signin' | 'signup') => void;
}

const ORDERED_SECTION_IDS = ['how-it-works', 'platform', 'our-approach', 'about'] as const;

export const PublicLandingPage: React.FC<PublicLandingPageProps> = ({ onOpenAuth }) => {
  const prefersReducedMotion = useReducedMotion();
  const [selectedClass, setSelectedClass] = useState<ClassItem | null>(null);
  const [liveMatrixOpen, setLiveMatrixOpen] = useState<boolean>(false);
  const [activeSection, setActiveSection] = useState<string>('');
  const [showPreloader, setShowPreloader] = useState<boolean>(() => !prefersReducedMotion);
  const manualScrollLockRef = useRef<{ target: string; until: number } | null>(null);

  // Brief #5300ff Violet entrance curtain with rotating white FlowerMark matching jemini.co load
  useEffect(() => {
    if (prefersReducedMotion) {
      setShowPreloader(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowPreloader(false);
    }, 520);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion]);

  useEffect(() => {
    const detectActiveSection = () => {
      if (manualScrollLockRef.current) {
        if (Date.now() < manualScrollLockRef.current.until) {
          return;
        }
        manualScrollLockRef.current = null;
      }

      if (window.scrollY < 180) {
        setActiveSection('');
        return;
      }

      const nearBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
      if (nearBottom) {
        setActiveSection('about');
        return;
      }

      const threshold = Math.min(340, Math.max(180, window.innerHeight * 0.42));
      let nextActive = '';

      for (const id of ORDERED_SECTION_IDS) {
        const el = document.getElementById(id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= threshold) {
          nextActive = id;
        }
      }

      setActiveSection(prev => (prev === nextActive ? prev : nextActive));
    };

    detectActiveSection();
    window.addEventListener('scroll', detectActiveSection, { passive: true });
    window.addEventListener('resize', detectActiveSection, { passive: true });
    return () => {
      window.removeEventListener('scroll', detectActiveSection);
      window.removeEventListener('resize', detectActiveSection);
    };
  }, []);

  const scrollToSection = useCallback(
    (sectionId: string) => {
      setActiveSection(sectionId);
      manualScrollLockRef.current = {
        target: sectionId,
        until: Date.now() + (prefersReducedMotion ? 100 : 850)
      };
      const el = document.getElementById(sectionId);
      if (el) {
        el.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'start'
        });
      }
    },
    [prefersReducedMotion]
  );

  const handleScrollTop = useCallback(() => {
    setActiveSection('');
    manualScrollLockRef.current = {
      target: '',
      until: Date.now() + (prefersReducedMotion ? 100 : 700)
    };
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? 'auto' : 'smooth'
    });
  }, [prefersReducedMotion]);

  return (
    <div className="sg-public-surface min-h-screen antialiased selection:bg-[#ff4a22] selection:text-[#f9f0e5]">
      {/* Jemini-exact Electric Violet entrance reveal curtain */}
      <AnimatePresence>
        {showPreloader && (
          <motion.div
            key="jemini-curtain"
            initial={{ y: '0%' }}
            animate={{ y: '0%' }}
            exit={{ y: '-100%' }}
            transition={{ duration: 0.62, ease: [0.76, 0, 0.24, 1] }}
            className="fixed inset-0 z-40 bg-[#5300ff] flex items-center justify-center pointer-events-none"
            aria-hidden="true"
          >
            <motion.div
              animate={{ rotate: 360, scale: [0.92, 1.06, 0.96] }}
              transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
            >
              <FlowerMark className="w-11 h-11 text-white" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ClassDetailsModal
        classItem={selectedClass}
        onClose={() => setSelectedClass(null)}
        canEdit={false}
      />

      <LiveMatrixModal
        isOpen={liveMatrixOpen}
        onClose={() => setLiveMatrixOpen(false)}
        onSelectClass={setSelectedClass}
        onOpenAuth={onOpenAuth}
      />

      <PublicNavbar
        activeSection={activeSection}
        onNavigateSection={scrollToSection}
        onScrollTop={handleScrollTop}
        onOpenAuth={onOpenAuth}
      />

      <main>
        <HeroComposition
          onOpenAuth={onOpenAuth}
          onExplorePlatform={() => setLiveMatrixOpen(true)}
        />

        <WorkFanoutSection
          onOpenLiveMatrix={() => setLiveMatrixOpen(true)}
          onJumpToOptimization={() => scrollToSection('platform')}
        />

        <SolutionsMorphSection
          onOpenLiveMatrix={() => setLiveMatrixOpen(true)}
        />

        <FairnessAllInSection onOpenAuth={onOpenAuth} />

        <TeamPathsSection onOpenLiveMatrix={() => setLiveMatrixOpen(true)} />
      </main>

      <FinalCtaFooter
        onOpenAuth={onOpenAuth}
        onOpenLiveMatrix={() => setLiveMatrixOpen(true)}
        onNavigateSection={scrollToSection}
        onScrollTop={handleScrollTop}
      />
    </div>
  );
};
