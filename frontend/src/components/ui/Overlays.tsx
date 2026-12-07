import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle, X } from 'lucide-react';
import { Button } from './Button';
import { sgModalVariants, sgOverlayVariants, sgPopoverVariants } from './motion';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  footer?: React.ReactNode;
  closeOnBackdrop?: boolean;
  children: React.ReactNode;
}

const MODAL_WIDTH: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl'
};

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  footer,
  closeOnBackdrop = true,
  children
}) => {
  const shouldReduceMotion = useReducedMotion();
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
        >
          <motion.div
            variants={shouldReduceMotion ? undefined : sgOverlayVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={() => closeOnBackdrop && onClose()}
            className="fixed inset-0 bg-[#062b42]/45 backdrop-blur-[3px]"
          />

          <motion.div
            variants={shouldReduceMotion ? undefined : sgModalVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={e => e.stopPropagation()}
            className={`relative z-10 w-full ${MODAL_WIDTH[size]} bg-white border border-[#062b42]/14 rounded-[26px] shadow-[0_32px_80px_-24px_rgba(6,43,66,0.42)] overflow-hidden`}
          >
            {(title || subtitle) && (
              <div className="px-6 pt-5 pb-4 border-b border-[#062b42]/10 flex items-start justify-between gap-4">
                <div className="space-y-0.5 min-w-0">
                  {title && (
                    <h3
                      id={titleId}
                      className="font-serif-editorial text-[22px] sm:text-[24px] font-normal text-[#062b42] tracking-[-0.02em] leading-snug"
                    >
                      {title}
                    </h3>
                  )}
                  {subtitle && (
                    <p className="text-[12.5px] text-[#062b42]/68 leading-relaxed">{subtitle}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close dialog"
                  className="p-2 -mr-1 rounded-full text-[#062b42]/60 hover:text-[#062b42] hover:bg-[#f9f0e5] transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="px-6 py-5 max-h-[75vh] overflow-y-auto">{children}</div>

            {footer && (
              <div className="px-6 py-4 border-t border-[#062b42]/10 bg-[#fcf7f1] flex flex-wrap items-center justify-end gap-2.5">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  loading = false
}) => (
  <Modal
    open={open}
    onClose={onClose}
    title={title}
    size="sm"
    footer={
      <>
        <Button variant="secondary" size="sm" onClick={onClose} disabled={loading}>
          {cancelLabel}
        </Button>
        <Button
          variant={destructive ? 'destructive' : 'primary'}
          size="sm"
          loading={loading}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </>
    }
  >
    <p className="text-[13.5px] text-[#062b42]/78 leading-relaxed">{description}</p>
  </Modal>
);

export interface DropdownMenuItem {
  id: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface DropdownMenuProps {
  trigger: React.ReactNode;
  items: DropdownMenuItem[];
  align?: 'left' | 'right';
  className?: string;
}

export const DropdownMenu: React.FC<DropdownMenuProps> = ({
  trigger,
  items,
  align = 'right',
  className = ''
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; openUp: boolean } | null>(null);

  const updatePosition = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = 224; // w-56
    const estimatedHeight = Math.min(280, items.length * 42 + 16);
    const openUp =
      window.innerHeight - rect.bottom < estimatedHeight + 12 && rect.top > estimatedHeight;
    const rawLeft = align === 'right' ? rect.right - menuWidth : rect.left;
    const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, rawLeft));
    const top = openUp ? rect.top - 8 : rect.bottom + 8;
    setMenuPos({ top, left, openUp });
  }, [align, items.length]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onReposition = () => updatePosition();
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onReposition, true);
    window.addEventListener('resize', onReposition);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition);
    };
  }, [open, updatePosition]);

  const menuNode = (
    <AnimatePresence>
      {open && menuPos && (
        <motion.div
          ref={menuRef}
          variants={sgPopoverVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="menu"
          style={{
            top: menuPos.top,
            left: menuPos.left,
            transform: menuPos.openUp ? 'translateY(-100%)' : undefined
          }}
          className="fixed w-56 rounded-2xl bg-white border border-[#062b42]/14 shadow-[0_20px_50px_-16px_rgba(6,43,66,0.28)] p-1.5 z-[95]"
        >
          {items.map(item => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return;
                setOpen(false);
                item.onSelect();
              }}
              className={`w-full flex items-start gap-2.5 px-3 py-2 rounded-xl text-left text-[13px] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                item.destructive
                  ? 'text-[#dc2626] hover:bg-[#fee2e2]/70'
                  : 'text-[#062b42] hover:bg-[#f9f0e5]'
              }`}
            >
              {item.icon && <span className="mt-0.5 shrink-0">{item.icon}</span>}
              <span className="min-w-0">
                <span className="block font-medium truncate">{item.label}</span>
                {item.description && (
                  <span className="block text-[11px] opacity-70 truncate">
                    {item.description}
                  </span>
                )}
              </span>
            </button>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <div
        onClick={() => {
          if (!open) updatePosition();
          setOpen(prev => !prev);
        }}
      >
        {trigger}
      </div>
      {typeof document !== 'undefined' ? createPortal(menuNode, document.body) : null}
    </div>
  );
};

export interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: 'left' | 'right';
  widthClass?: string;
}

export const Popover: React.FC<PopoverProps> = ({
  open,
  onOpenChange,
  trigger,
  children,
  align = 'right',
  widthClass = 'w-72'
}) => {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onOpenChange]);

  return (
    <div ref={rootRef} className="relative inline-block">
      <div onClick={() => onOpenChange(!open)}>{trigger}</div>
      <AnimatePresence>
        {open && (
          <motion.div
            variants={sgPopoverVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={`absolute ${
              align === 'right' ? 'right-0' : 'left-0'
            } top-full mt-2 ${widthClass} rounded-2xl bg-white border border-[#062b42]/14 shadow-[0_24px_60px_-20px_rgba(6,43,66,0.3)] p-4 z-[55]`}
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export interface TooltipProps {
  content: string;
  side?: 'top' | 'bottom' | 'right';
  children: React.ReactNode;
}

export const Tooltip: React.FC<TooltipProps> = ({ content, side = 'top', children }) => {
  const [visible, setVisible] = useState(false);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (side === 'right') {
      setCoords({ top: rect.top + rect.height / 2, left: rect.right + 10 });
    } else if (side === 'top') {
      setCoords({ top: rect.top - 8, left: rect.left + rect.width / 2 });
    } else {
      setCoords({ top: rect.bottom + 8, left: rect.left + rect.width / 2 });
    }
  }, [side]);

  const showTooltip = () => {
    updatePosition();
    setVisible(true);
  };

  useEffect(() => {
    if (!visible) return;
    const handleReposition = () => updatePosition();
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [visible, updatePosition]);

  const motionInitial =
    side === 'right' ? { opacity: 0, x: -4 } : { opacity: 0, y: side === 'top' ? 4 : -4 };

  const transformClass =
    side === 'right'
      ? '-translate-y-1/2'
      : side === 'top'
      ? '-translate-x-1/2 -translate-y-full'
      : '-translate-x-1/2';

  const tooltipNode = (
    <AnimatePresence>
      {visible && coords && (
        <motion.span
          role="tooltip"
          initial={motionInitial}
          animate={{ opacity: 1, x: 0, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          style={{ top: coords.top, left: coords.left }}
          className={`pointer-events-none fixed ${transformClass} px-2.5 py-1 rounded-lg bg-[#062b42] border border-white/15 text-[#f9f0e5] text-[11px] font-medium whitespace-nowrap shadow-[0_12px_30px_-8px_rgba(6,43,66,0.45)] z-[90]`}
        >
          {content}
        </motion.span>
      )}
    </AnimatePresence>
  );

  return (
    <span
      ref={triggerRef}
      className="relative inline-flex"
      onMouseEnter={showTooltip}
      onMouseLeave={() => setVisible(false)}
      onFocus={showTooltip}
      onBlur={() => setVisible(false)}
    >
      {children}
      {typeof document !== 'undefined' ? createPortal(tooltipNode, document.body) : null}
    </span>
  );
};

export interface AlertProps {
  variant?: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const ALERT_VARIANTS = {
  info: {
    box: 'bg-[#dddcff]/65 border-[#5300ff]/28 text-[#062b42]',
    icon: 'text-[#5300ff]',
    Icon: Info
  },
  success: {
    box: 'bg-[#dcfce7] border-[#16a34a]/35 text-[#14532d]',
    icon: 'text-[#16a34a]',
    Icon: CheckCircle2
  },
  warning: {
    box: 'bg-[#fef3c7] border-[#d97706]/40 text-[#92400e]',
    icon: 'text-[#d97706]',
    Icon: AlertTriangle
  },
  error: {
    box: 'bg-[#fee2e2] border-[#dc2626]/38 text-[#991b1b]',
    icon: 'text-[#dc2626]',
    Icon: AlertCircle
  }
} as const;

export const Alert: React.FC<AlertProps> = ({
  variant = 'info',
  title,
  children,
  action,
  onDismiss,
  className = ''
}) => {
  const v = ALERT_VARIANTS[variant];
  const Icon = v.Icon;

  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`rounded-2xl border p-3.5 sm:p-4 flex items-start justify-between gap-3 ${v.box} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${v.icon}`} />
        <div className="min-w-0 space-y-0.5 text-[12.5px] leading-relaxed">
          {title && <div className="font-semibold">{title}</div>}
          <div>{children}</div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {action}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss alert"
            className="p-1 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
