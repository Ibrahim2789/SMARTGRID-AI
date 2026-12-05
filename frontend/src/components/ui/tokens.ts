/**
 * SmartGrid AI — Centralized TypeScript Design Tokens
 * Mirrors the CSS custom properties defined in frontend/src/index.css.
 */

export const SG_COLORS = {
  orange: '#ff4a22',
  orangeHover: '#e63b14',
  navy: '#062b42',
  navyElevated: '#0a3652',
  navyHover: '#0d4163',
  violet: '#5300ff',
  cyan: '#c9fcff',
  pink: '#ff9cdd',
  lavender: '#dddcff',
  teal: '#22595c',
  cream: '#f9f0e5',
  creamMuted: '#f3e6d6',
  creamSurface: '#fcf7f1',
  white: '#ffffff',

  textPrimary: '#062b42',
  textSecondary: 'rgba(6, 43, 66, 0.74)',
  textMuted: 'rgba(6, 43, 66, 0.56)',
  textInverse: '#f9f0e5',

  borderSubtle: 'rgba(6, 43, 66, 0.12)',
  borderDefault: 'rgba(6, 43, 66, 0.18)',
  borderStrong: 'rgba(6, 43, 66, 0.30)',

  successBg: '#dcfce7',
  successBorder: 'rgba(22, 163, 74, 0.36)',
  successText: '#14532d',
  successSolid: '#16a34a',

  warningBg: '#fef3c7',
  warningBorder: 'rgba(217, 119, 6, 0.40)',
  warningText: '#92400e',
  warningSolid: '#d97706',

  errorBg: '#fee2e2',
  errorBorder: 'rgba(220, 38, 38, 0.38)',
  errorText: '#991b1b',
  errorSolid: '#dc2626',

  infoBg: '#dddcff',
  infoBorder: 'rgba(83, 0, 255, 0.25)',
  infoText: '#062b42',
  infoSolid: '#5300ff'
} as const;

export const SG_RADII = {
  xs: '8px',
  sm: '12px',
  md: '16px',
  lg: '22px',
  xl: '28px',
  pill: '9999px'
} as const;

export const SG_SHADOWS = {
  xs: '0 2px 10px -4px rgba(6, 43, 66, 0.10)',
  sm: '0 8px 24px -12px rgba(6, 43, 66, 0.14)',
  md: '0 18px 44px -20px rgba(6, 43, 66, 0.20)',
  lg: '0 28px 72px -28px rgba(6, 43, 66, 0.26)',
  floating: '0 6px 22px rgba(6, 43, 66, 0.08)'
} as const;

export const SG_Z = {
  sidebar: 30,
  rail: 40,
  dropdown: 50,
  modal: 90,
  toast: 140
} as const;
