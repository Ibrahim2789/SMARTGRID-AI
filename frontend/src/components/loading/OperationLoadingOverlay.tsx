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
          className="fixed inset-0 z-50 bg-[#F7F6EF]/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="bg-white border border-[#E4E2DA] rounded-2xl shadow-lg px-6 py-5 max-w-sm w-full flex items-center gap-3.5"
          >
            <div className="w-9 h-9 rounded-xl bg-[#171717] text-white flex items-center justify-center shrink-0">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#171717] truncate">
                {title}
              </div>
              {detail && (
                <div className="text-xs text-[#77766F] truncate mt-0.5">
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
