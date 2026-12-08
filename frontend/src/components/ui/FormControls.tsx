import React, { useId, useState } from 'react';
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
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ size = 'md', error = false, disabled, children, className = '', ...rest }, ref) => (
    <div className={`relative ${shellClasses(error, disabled, size)} ${className}`}>
      <select
        ref={ref}
        disabled={disabled}
        aria-invalid={error || undefined}
        className="w-full h-full pr-6 bg-transparent text-[13.5px] font-medium text-[#062b42] appearance-none focus:outline-none cursor-pointer disabled:cursor-not-allowed truncate"
        {...rest}
      >
        {children}
      </select>
      <ChevronDown
        className="w-4 h-4 text-[#062b42]/55 pointer-events-none shrink-0 absolute right-3"
        aria-hidden="true"
      />
    </div>
  )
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
