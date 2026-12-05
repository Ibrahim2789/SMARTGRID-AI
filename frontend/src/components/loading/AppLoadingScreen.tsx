import React from 'react';
import { motion } from 'motion/react';
import { SmartGridLogo } from '../SmartGridLogo';

interface AppLoadingScreenProps {
  statusLabel?: string;
}

export const AppLoadingScreen: React.FC<AppLoadingScreenProps> = ({
  statusLabel = 'Loading workspace...'
}) => {
  return (
    <motion.div
      key="sg-app-loading-screen"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="fixed inset-0 z-50 bg-[#f9f0e5] flex flex-col items-center justify-center px-6"
    >
      <motion.div
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-xs flex flex-col items-center text-center space-y-6"
      >
        <SmartGridLogo size="lg" theme="light" />

        <div className="w-full space-y-2.5">
          <div className="w-full h-1.5 rounded-full bg-[#062b42]/12 overflow-hidden">
            <div className="h-full rounded-full bg-[#ff4a22] sg-indeterminate-bar" />
          </div>
          <p className="text-xs font-medium text-[#062b42]/65 tracking-tight">
            {statusLabel}
          </p>
        </div>
      </motion.div>
    </motion.div>
  );
};
