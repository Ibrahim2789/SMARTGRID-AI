import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Loader2 } from 'lucide-react';

interface OperationLoadingOverlayProps {
  visible: boolean;
  title: string;
  detail?: string;
}

export const OperationLoadingOverlay: React.FC<OperationLoadingOverlayProps> = ({
  visible,
  title,
  detail
}) => {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          role="status"
          aria-live="polite"
          aria-busy="true"
          className="fixed inset-0 z-50 bg-[#f9f0e5]/82 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="bg-white border border-[#062b42]/14 rounded-2xl shadow-[0_24px_60px_-20px_rgba(6,43,66,0.22)] px-6 py-5 max-w-sm w-full flex items-center gap-3.5"
          >
            <div className="w-9 h-9 rounded-xl bg-[#062b42] text-[#c9fcff] flex items-center justify-center shrink-0">
              <Loader2 className="w-4 h-4 animate-spin text-[#ff4a22]" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#062b42] truncate">
                {title}
              </div>
              {detail && (
                <div className="text-xs text-[#062b42]/60 truncate mt-0.5">
                  {detail}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
