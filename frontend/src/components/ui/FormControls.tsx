import React, { useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Eye, EyeOff, Minus, Search, X } from 'lucide-react';
import { motion } from 'motion/react';

export interface FormFieldProps {
  label?: string;
  htmlFor?: string;
  required?: boolean;
  hint?: string;
  error?: string;
  rightLabelSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  htmlFor,
  required,
  hint,
  error,
  rightLabelSlot,
  children,
  className = ''
}) => (
  <div className={`space-y-1.5 ${className}`}>
    {(label || rightLabelSlot) && (
      <div className="flex items-center justify-between gap-2">
        {label && (
          <label
            htmlFor={htmlFor}
            className="block text-[12px] font-semibold text-[#062b42] tracking-[-0.01em]"
          >
            {label}
            {required && (
              <span className="text-[#ff4a22] ml-0.5" aria-hidden="true">
                *
              </span>
            )}
          </label>
        )}
        {rightLabelSlot}
      </div>
    )}
    {children}
    {error ? (
      <p role="alert" className="text-[11.5px] font-medium text-[#991b1b] leading-snug">
        {error}
      </p>
    ) : hint ? (
      <p className="text-[11.5px] text-[#062b42]/60 leading-snug">{hint}</p>
    ) : null}
  </div>
);

function shellClasses(hasError?: boolean, disabled?: boolean, size: 'sm' | 'md' | 'lg' = 'md') {
  const height = size === 'sm' ? 'h-9 px-3' : size === 'lg' ? 'h-12 px-4' : 'h-[42px] px-3.5';
  return `w-full flex items-center gap-2 rounded-2xl border transition-all duration-200 ${height} ${
    disabled
      ? 'bg-[#f3e6d6]/55 border-[#062b42]/12 opacity-65 cursor-not-allowed'
      : hasError
      ? 'bg-[#FEE2E2]/45 border-[#DC2626] focus-within:bg-white focus-within:border-[#DC2626] focus-within:ring-2 focus-within:ring-[#DC2626]/20'
      : 'bg-[#fcf7f1] border-[#062b42]/18 hover:border-[#062b42]/32 focus-within:bg-white focus-within:border-[#ff4a22] focus-within:ring-2 focus-within:ring-[#ff4a22]/18'
  }`;
}

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: 'sm' | 'md' | 'lg';
  error?: boolean;
  leftIcon?: React.ReactNode;
  rightSlot?: React.ReactNode;
  allowPasswordToggle?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      size = 'md',
      error = false,
      disabled,
      leftIcon,
      rightSlot,
      allowPasswordToggle = false,
      type = 'text',
      className = '',
      ...rest
    },
    ref
  ) => {
    const [showPwd, setShowPwd] = useState(false);
    const effectiveType =
      type === 'password' && allowPasswordToggle ? (showPwd ? 'text' : 'password') : type;

    return (
      <div className={`${shellClasses(error, disabled, size)} ${className}`}>
        {leftIcon && <span className="text-[#062b42]/55 shrink-0 inline-flex">{leftIcon}</span>}
        <input
          ref={ref}
          type={effectiveType}
          disabled={disabled}
          aria-invalid={error || undefined}
          className="flex-1 min-w-0 h-full bg-transparent text-[13.5px] text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none disabled:cursor-not-allowed"
          {...rest}
        />
        {type === 'password' && allowPasswordToggle && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setShowPwd(prev => !prev)}
            aria-label={showPwd ? 'Hide password' : 'Show password'}
            className="p-1 rounded-lg text-[#062b42]/60 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer shrink-0 transition-colors"
          >
            {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        )}
        {rightSlot}
      </div>
    );
  }
);
Input.displayName = 'Input';

export interface SearchInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  value: string;
  onValueChange: (next: string) => void;
  size?: 'sm' | 'md' | 'lg';
  shortcutHint?: string;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onValueChange,
  size = 'md',
  shortcutHint,
  placeholder = 'Search...',
  className = '',
  ...rest
}) => (
  <Input
    type="search"
    size={size}
    value={value}
    onChange={e => onValueChange(e.target.value)}
    placeholder={placeholder}
    leftIcon={<Search className="w-4 h-4" />}
    rightSlot={
      value ? (
        <button
          type="button"
          onClick={() => onValueChange('')}
          aria-label="Clear search"
          className="p-1 rounded-full text-[#062b42]/55 hover:text-[#062b42] hover:bg-[#f9f0e5] cursor-pointer shrink-0 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      ) : shortcutHint ? (
        <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-white border border-[#062b42]/14 text-[10px] font-mono-tabular font-semibold text-[#062b42]/55 shrink-0">
          {shortcutHint}
        </kbd>
      ) : null
    }
    className={className}
    {...rest}
  />
);

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ error = false, disabled, className = '', rows = 3, ...rest }, ref) => (
    <textarea
      ref={ref}
      rows={rows}
      disabled={disabled}
      aria-invalid={error || undefined}
      className={`w-full rounded-2xl border px-3.5 py-2.5 text-[13.5px] text-[#062b42] placeholder:text-[#062b42]/40 transition-all duration-200 focus:outline-none ${
        disabled
          ? 'bg-[#f3e6d6]/55 border-[#062b42]/12 opacity-65 cursor-not-allowed'
          : error
          ? 'bg-[#FEE2E2]/45 border-[#DC2626] focus:bg-white focus:border-[#DC2626] focus:ring-2 focus:ring-[#DC2626]/20'
          : 'bg-[#fcf7f1] border-[#062b42]/18 hover:border-[#062b42]/32 focus:bg-white focus:border-[#ff4a22] focus:ring-2 focus:ring-[#ff4a22]/18'
      } ${className}`}
      {...rest}
    />
  )
);
Textarea.displayName = 'Textarea';

export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: 'sm' | 'md' | 'lg';
  error?: boolean;
  searchable?: boolean;
  placeholder?: string;
}

interface ParsedSelectOption {
  value: string;
  label: string;
  disabled: boolean;
  groupLabel?: string;
}

function flattenReactText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenReactText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return flattenReactText(node.props?.children);
  }
  return '';
}

function extractSelectOptions(
  children: React.ReactNode,
  groupLabel?: string,
  groupDisabled?: boolean
): ParsedSelectOption[] {
  const results: ParsedSelectOption[] = [];
  React.Children.forEach(children, child => {
    if (child === null || child === undefined || typeof child === 'boolean') return;
    if (Array.isArray(child)) {
      results.push(...extractSelectOptions(child, groupLabel, groupDisabled));
      return;
    }
    if (!React.isValidElement<Record<string, unknown>>(child)) return;

    if (child.type === React.Fragment) {
      results.push(...extractSelectOptions(child.props.children as React.ReactNode, groupLabel, groupDisabled));
      return;
    }

    if (child.type === 'optgroup') {
      const nextGroupLabel = typeof child.props.label === 'string' ? child.props.label : groupLabel;
      const nextGroupDisabled = Boolean(groupDisabled || child.props.disabled);
      results.push(...extractSelectOptions(child.props.children as React.ReactNode, nextGroupLabel, nextGroupDisabled));
      return;
    }

    if (child.type === 'option') {
      const labelText = flattenReactText(child.props.children as React.ReactNode).replace(/\s+/g, ' ').trim();
      const rawVal = child.props.value;
      const value = rawVal !== undefined && rawVal !== null ? String(rawVal) : labelText;
      results.push({
        value,
        label: labelText || value,
        disabled: Boolean(groupDisabled || child.props.disabled),
        groupLabel
      });
      return;
    }

    if (child.props && 'children' in child.props) {
      results.push(...extractSelectOptions(child.props.children as React.ReactNode, groupLabel, groupDisabled));
    }
  });
  return results;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      size = 'md',
      error = false,
      disabled = false,
      searchable,
      placeholder = 'Select an option...',
      children,
      className = '',
      value,
      defaultValue,
      onChange,
      onBlur,
      onFocus,
      id,
      name,
      title,
      'aria-label': ariaLabel,
      'aria-labelledby': ariaLabelledBy,
      'aria-describedby': ariaDescribedBy
    },
    ref
  ) => {
    const autoId = useId();
    const triggerId = id || `sg-select-${autoId}`;
    const listboxId = `${triggerId}-listbox`;
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const typeaheadRef = useRef<{ buffer: string; timer: number | null }>({ buffer: '', timer: null });

    useImperativeHandle(
      ref,
      () => (triggerRef.current as unknown as HTMLSelectElement),
      []
    );

    const options = useMemo(() => extractSelectOptions(children), [children]);
    const isControlled = value !== undefined;
    const [uncontrolledValue, setUncontrolledValue] = useState<string>(() => {
      if (defaultValue !== undefined) return String(defaultValue);
      const firstEnabled = options.find(opt => !opt.disabled) || options[0];
      return firstEnabled ? firstEnabled.value : '';
    });

    const currentValue = isControlled ? String(value ?? '') : uncontrolledValue;
    const selectedIndex = useMemo(
      () => options.findIndex(opt => opt.value === currentValue),
      [options, currentValue]
    );
    const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [activeIdx, setActiveIdx] = useState<number>(-1);
    const [menuRect, setMenuRect] = useState<{
      top?: number;
      bottom?: number;
      left: number;
      minWidth: number;
      maxWidth: number;
      maxListHeight: number;
      openUpward: boolean;
    } | null>(null);

    const showSearch = searchable ?? options.length >= 10;

    const filteredOptions = useMemo(() => {
      const q = query.trim().toLowerCase();
      if (!q) return options;
      return options.filter(
        opt =>
          opt.label.toLowerCase().includes(q) ||
          opt.value.toLowerCase().includes(q) ||
          (opt.groupLabel ? opt.groupLabel.toLowerCase().includes(q) : false)
      );
    }, [options, query]);

    const updatePosition = useCallback(() => {
      const el = triggerRef.current;
      if (!el || typeof window === 'undefined') return;
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const spaceBelow = Math.max(0, vh - rect.bottom - 12);
      const spaceAbove = Math.max(0, rect.top - 12);
      const openUpward = spaceBelow < 210 && spaceAbove > spaceBelow;
      const availableVertical = openUpward ? spaceAbove : spaceBelow;
      const maxListHeight = Math.max(130, Math.min(272, availableVertical - (showSearch ? 56 : 16)));
      const minWidth = Math.max(rect.width, 196);
      const maxWidth = Math.min(Math.max(rect.width + 72, 340), vw - 16);
      const clampedLeft = Math.max(8, Math.min(rect.left, vw - minWidth - 8));

      setMenuRect({
        top: openUpward ? undefined : rect.bottom + 6,
        bottom: openUpward ? vh - rect.top + 6 : undefined,
        left: clampedLeft,
        minWidth,
        maxWidth,
        maxListHeight,
        openUpward
      });
    }, [showSearch]);

    const closeMenu = useCallback((restoreFocus = false) => {
      setOpen(false);
      setQuery('');
      if (restoreFocus) {
        requestAnimationFrame(() => triggerRef.current?.focus());
      }
    }, []);

    const commitValue = useCallback(
      (opt: ParsedSelectOption) => {
        if (opt.disabled) return;
        if (!isControlled) {
          setUncontrolledValue(opt.value);
        }
        const syntheticEvent = {
          target: { value: opt.value, name: name ?? '', id: triggerId },
          currentTarget: { value: opt.value, name: name ?? '', id: triggerId },
          preventDefault: () => {},
          stopPropagation: () => {}
        } as unknown as React.ChangeEvent<HTMLSelectElement>;
        onChange?.(syntheticEvent);
        closeMenu(true);
      },
      [closeMenu, isControlled, name, onChange, triggerId]
    );

    useEffect(() => {
      if (!open) return;
      updatePosition();
      const selInFiltered = filteredOptions.findIndex(o => o.value === currentValue && !o.disabled);
      const firstEnabled = filteredOptions.findIndex(o => !o.disabled);
      setActiveIdx(selInFiltered >= 0 ? selInFiltered : firstEnabled);

      if (showSearch) {
        requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    }, [open]);

    useEffect(() => {
      if (!open) return;
      const handlePointerDown = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (!target) return;
        if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
        closeMenu(false);
      };
      const handleResizeOrScroll = (e: Event) => {
        const target = e.target as Node | null;
        if (target && menuRef.current?.contains(target)) return;
        updatePosition();
      };
      document.addEventListener('mousedown', handlePointerDown, true);
      window.addEventListener('resize', handleResizeOrScroll);
      window.addEventListener('scroll', handleResizeOrScroll, true);
      return () => {
        document.removeEventListener('mousedown', handlePointerDown, true);
        window.removeEventListener('resize', handleResizeOrScroll);
        window.removeEventListener('scroll', handleResizeOrScroll, true);
      };
    }, [closeMenu, open, updatePosition]);

    useEffect(() => {
      if (!open || activeIdx < 0) return;
      optionRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
    }, [activeIdx, open]);

    const moveActive = useCallback(
      (dir: 1 | -1) => {
        if (filteredOptions.length === 0) return;
        let idx = activeIdx;
        for (let step = 0; step < filteredOptions.length; step++) {
          idx = (idx + dir + filteredOptions.length) % filteredOptions.length;
          if (!filteredOptions[idx].disabled) {
            setActiveIdx(idx);
            return;
          }
        }
      },
      [activeIdx, filteredOptions]
    );

    const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!open) {
          setOpen(true);
        } else {
          moveActive(e.key === 'ArrowDown' ? 1 : -1);
        }
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!open) {
          setOpen(true);
        } else if (activeIdx >= 0 && filteredOptions[activeIdx]) {
          commitValue(filteredOptions[activeIdx]);
        }
        return;
      }
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        closeMenu(true);
        return;
      }
      if (e.key === 'Tab' && open) {
        closeMenu(false);
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (typeaheadRef.current.timer) {
          window.clearTimeout(typeaheadRef.current.timer);
        }
        typeaheadRef.current.buffer += e.key.toLowerCase();
        typeaheadRef.current.timer = window.setTimeout(() => {
          typeaheadRef.current.buffer = '';
        }, 500);
        const term = typeaheadRef.current.buffer;
        const matchIdx = options.findIndex(o => !o.disabled && o.label.toLowerCase().startsWith(term));
        if (matchIdx >= 0) {
          if (open) {
            setActiveIdx(matchIdx);
          } else {
            commitValue(options[matchIdx]);
          }
        }
      }
    };

    const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveActive(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveActive(-1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        const first = filteredOptions.findIndex(o => !o.disabled);
        if (first >= 0) setActiveIdx(first);
      } else if (e.key === 'End') {
        e.preventDefault();
        for (let i = filteredOptions.length - 1; i >= 0; i--) {
          if (!filteredOptions[i].disabled) {
            setActiveIdx(i);
            break;
          }
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (activeIdx >= 0 && filteredOptions[activeIdx]) {
          commitValue(filteredOptions[activeIdx]);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      } else if (e.key === 'Tab') {
        closeMenu(false);
      }
    };

    const displayLabel = selectedOption ? selectedOption.label : placeholder;
    const isPlaceholder = !selectedOption || selectedOption.value === '';

    return (
      <>
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-invalid={error || undefined}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={ariaDescribedBy}
          title={title || (selectedOption ? selectedOption.label : undefined)}
          disabled={disabled}
          onClick={() => {
            if (!disabled) setOpen(prev => !prev);
          }}
          onKeyDown={handleTriggerKeyDown}
          onFocus={onFocus as unknown as React.FocusEventHandler<HTMLButtonElement>}
          onBlur={onBlur as unknown as React.FocusEventHandler<HTMLButtonElement>}
          className={`justify-between text-left focus:outline-none ${
            shellClasses(error, disabled, size)
          } ${
            open && !disabled && !error
              ? '!bg-white !border-[#ff4a22] ring-2 ring-[#ff4a22]/18'
              : ''
          } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'} ${className}`}
        >
          <span
            className={`min-w-0 flex-1 truncate text-[13.5px] font-medium ${
              isPlaceholder ? 'text-[#062b42]/65' : 'text-[#062b42]'
            }`}
          >
            {displayLabel}
          </span>
          <ChevronDown
            className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180 text-[#ff4a22]' : 'text-[#062b42]/55'
            }`}
            aria-hidden="true"
          />
        </button>

        {name ? <input type="hidden" name={name} value={currentValue} disabled={disabled} /> : null}

        {open &&
          menuRect &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={menuRef}
              onKeyDown={handleMenuKeyDown}
              style={{
                position: 'fixed',
                top: menuRect.top,
                bottom: menuRect.bottom,
                left: menuRect.left,
                minWidth: menuRect.minWidth,
                maxWidth: menuRect.maxWidth
              }}
              className="z-[220] rounded-2xl bg-white border border-[#062b42]/18 shadow-[0_20px_50px_-14px_rgba(6,43,66,0.26)] overflow-hidden"
            >
              {showSearch && (
                <div className="p-2 border-b border-[#062b42]/10 bg-[#fcf7f1]">
                  <div className="flex items-center gap-2 px-2.5 h-8 rounded-xl bg-white border border-[#062b42]/15 focus-within:border-[#ff4a22] focus-within:ring-2 focus-within:ring-[#ff4a22]/15">
                    <Search className="w-3.5 h-3.5 text-[#062b42]/45 shrink-0" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={query}
                      onChange={e => {
                        setQuery(e.target.value);
                        setActiveIdx(0);
                      }}
                      placeholder="Filter options..."
                      className="w-full bg-transparent text-[12.5px] text-[#062b42] placeholder:text-[#062b42]/40 focus:outline-none"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => setQuery('')}
                        aria-label="Clear filter"
                        className="p-0.5 rounded text-[#062b42]/45 hover:text-[#062b42] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div
                id={listboxId}
                role="listbox"
                aria-labelledby={triggerId}
                style={{ maxHeight: menuRect.maxListHeight }}
                className="overflow-y-auto p-1.5 space-y-0.5 overscroll-contain"
              >
                {filteredOptions.length === 0 ? (
                  <div className="px-3 py-4 text-center text-[12px] text-[#062b42]/55">
                    No matching options
                  </div>
                ) : (
                  filteredOptions.map((opt, idx) => {
                    const prevGroup = idx > 0 ? filteredOptions[idx - 1].groupLabel : undefined;
                    const showGroupHeader = Boolean(opt.groupLabel && opt.groupLabel !== prevGroup);
                    const isSelected = opt.value === currentValue;
                    const isActive = idx === activeIdx;

                    return (
                      <React.Fragment key={`${opt.groupLabel || 'g'}::${opt.value}::${idx}`}>
                        {showGroupHeader && (
                          <div className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[#062b42]/45 select-none">
                            {opt.groupLabel}
                          </div>
                        )}
                        <button
                          ref={el => {
                            optionRefs.current[idx] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onMouseEnter={() => {
                            if (!opt.disabled) setActiveIdx(idx);
                          }}
                          onClick={() => commitValue(opt)}
                          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-left text-[13px] transition-colors ${
                            opt.disabled
                              ? 'opacity-45 cursor-not-allowed text-[#062b42]/55'
                              : isSelected
                              ? 'bg-[#f9f0e5] text-[#062b42] font-semibold cursor-pointer'
                              : isActive
                              ? 'bg-[#fcf7f1] text-[#062b42] cursor-pointer'
                              : 'text-[#062b42]/85 hover:bg-[#fcf7f1] cursor-pointer'
                          }`}
                        >
                          <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-[#ff4a22] shrink-0" />}
                        </button>
                      </React.Fragment>
                    );
                  })
                )}
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }
);
Select.displayName = 'Select';

export interface CheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  description?: string;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  className?: string;
}

export const Checkbox: React.FC<CheckboxProps> = ({
  checked,
  indeterminate = false,
  onChange,
  label,
  description,
  disabled = false,
  id,
  ariaLabel,
  className = ''
}) => {
  const autoId = useId();
  const inputId = id || autoId;
  const isVisualActive = checked || indeterminate;

  return (
    <label
      htmlFor={inputId}
      className={`inline-flex items-start ${label || description ? 'gap-2.5' : ''} select-none ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
    >
      <span className={`relative flex items-center justify-center ${label || description ? 'mt-0.5' : ''} shrink-0`}>
        <input
          id={inputId}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={e => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className={`w-[18px] h-[18px] rounded-[6px] border flex items-center justify-center transition-all duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-[#062b42] peer-focus-visible:ring-offset-1 ${
            isVisualActive
              ? 'bg-[#ff4a22] border-[#ff4a22] text-[#f9f0e5]'
              : 'bg-white border-[#062b42]/28 hover:border-[#062b42]/55'
          }`}
        >
          {checked ? (
            <Check className="w-3 h-3 stroke-[3]" />
          ) : indeterminate ? (
            <Minus className="w-3 h-3 stroke-[3]" />
          ) : null}
        </span>
      </span>
      {(label || description) && (
        <span className="space-y-0.5 text-left">
          {label && <span className="block text-[13px] font-medium text-[#062b42]">{label}</span>}
          {description && (
            <span className="block text-[12px] text-[#062b42]/65">{description}</span>
          )}
        </span>
      )}
    </label>
  );
};

export interface RadioOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string = string> {
  name: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<RadioOption<T>>;
  orientation?: 'vertical' | 'horizontal';
  className?: string;
}

export function RadioGroup<T extends string = string>({
  name,
  value,
  onChange,
  options,
  orientation = 'vertical',
  className = ''
}: RadioGroupProps<T>) {
  return (
    <div
      role="radiogroup"
      className={`flex ${
        orientation === 'horizontal' ? 'flex-wrap gap-3' : 'flex-col gap-2.5'
      } ${className}`}
    >
      {options.map(opt => {
        const selected = value === opt.value;
        return (
          <label
            key={opt.value}
            className={`inline-flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 transition-all select-none ${
              opt.disabled
                ? 'opacity-50 cursor-not-allowed bg-[#f3e6d6]/40 border-[#062b42]/12'
                : selected
                ? 'bg-[#f9f0e5] border-[#ff4a22] cursor-pointer shadow-[0_4px_14px_-8px_rgba(255,74,34,0.4)]'
                : 'bg-white border-[#062b42]/14 hover:border-[#062b42]/30 cursor-pointer'
            }`}
          >
            <input
              type="radio"
              name={name}
              value={opt.value}
              checked={selected}
              disabled={opt.disabled}
              onChange={() => onChange(opt.value)}
              className="sr-only"
            />
            <span
              aria-hidden="true"
              className={`w-4 h-4 mt-0.5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                selected ? 'border-[#ff4a22] bg-white' : 'border-[#062b42]/30 bg-white'
              }`}
            >
              {selected && <span className="w-2 h-2 rounded-full bg-[#ff4a22]" />}
            </span>
            <span className="space-y-0.5">
              <span className="block text-[13px] font-semibold text-[#062b42]">{opt.label}</span>
              {opt.description && (
                <span className="block text-[12px] text-[#062b42]/68">{opt.description}</span>
              )}
            </span>
          </label>
        );
      })}
    </div>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export const Switch: React.FC<SwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  id,
  className = ''
}) => {
  const autoId = useId();
  const switchId = id || autoId;

  return (
    <div className={`inline-flex items-center justify-between gap-3 ${className}`}>
      {(label || description) && (
        <label
          htmlFor={switchId}
          className={`space-y-0.5 ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          {label && <span className="block text-[13px] font-medium text-[#062b42]">{label}</span>}
          {description && (
            <span className="block text-[12px] text-[#062b42]/65">{description}</span>
          )}
        </label>
      )}
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#062b42] focus-visible:ring-offset-2 ${
          disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
        } ${
          checked
            ? 'bg-[#ff4a22] border-[#ff4a22]'
            : 'bg-[#f3e6d6] border-[#062b42]/20'
        }`}
      >
        <motion.span
          layout
          transition={{ type: 'spring', stiffness: 500, damping: 32 }}
          className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs ${
            checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
          }`}
        />
      </button>
    </div>
  );
};
