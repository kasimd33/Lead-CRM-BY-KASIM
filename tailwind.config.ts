import type { Config } from 'tailwindcss'

/*
 * Design tokens — Lead CRM
 * Single accent (#3E63DD) used sparingly: primary buttons, active nav, focus rings.
 * All surface/text colors are CSS variables (rgb triplets) so dark mode flips
 * via `html.dark` without touching component code. Alpha modifiers work because
 * every color is declared as `rgb(var(--x-rgb) / <alpha-value>)`.
 */
const config: Config = {
  darkMode: 'class',
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        canvas: 'rgb(var(--bg-rgb) / <alpha-value>)',
        surface: 'rgb(var(--surface-rgb) / <alpha-value>)',
        hairline: 'rgb(var(--line-rgb) / <alpha-value>)',
        'line-strong': 'rgb(var(--line-strong-rgb) / <alpha-value>)',
        gray: {
          100: 'rgb(var(--gray100-rgb) / <alpha-value>)',
          200: 'rgb(var(--gray200-rgb) / <alpha-value>)',
          300: 'rgb(var(--gray300-rgb) / <alpha-value>)',
          400: 'rgb(var(--gray400-rgb) / <alpha-value>)',
          500: 'rgb(var(--gray500-rgb) / <alpha-value>)',
          600: 'rgb(var(--gray600-rgb) / <alpha-value>)',
          700: 'rgb(var(--gray700-rgb) / <alpha-value>)',
          900: 'rgb(var(--gray900-rgb) / <alpha-value>)',
        },
        primary: {
          DEFAULT: 'rgb(var(--accent-rgb) / <alpha-value>)',
          hover: 'rgb(var(--accent-hover-rgb) / <alpha-value>)',
          soft: 'rgb(var(--accent-soft-rgb) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'rgb(var(--ink-rgb) / <alpha-value>)',
          soft: 'rgb(var(--ink-soft-rgb) / <alpha-value>)',
          faint: 'rgb(var(--ink-faint-rgb) / <alpha-value>)',
        },
        success: 'rgb(var(--success-rgb) / <alpha-value>)',
        successBg: 'rgb(var(--success-bg-rgb) / <alpha-value>)',
        warning: 'rgb(var(--warning-rgb) / <alpha-value>)',
        warningBg: 'rgb(var(--warning-bg-rgb) / <alpha-value>)',
        error: 'rgb(var(--error-rgb) / <alpha-value>)',
        errorBg: 'rgb(var(--error-bg-rgb) / <alpha-value>)',
        info: 'rgb(var(--info-rgb) / <alpha-value>)',
        infoBg: 'rgb(var(--info-bg-rgb) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      /* 6-8px radius max */
      borderRadius: {
        xl: '8px',
        '2xl': '8px',
      },
      /* quiet, 1px-border-friendly elevation */
      boxShadow: {
        card: '0 1px 2px 0 rgb(28 25 23 / 0.05)',
        pop: '0 4px 12px 0 rgb(28 25 23 / 0.08)',
        drawer: '-8px 0 24px 0 rgb(28 25 23 / 0.10)',
        modal: '0 8px 32px 0 rgb(28 25 23 / 0.16)',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'slide-in': {
          from: { transform: 'translateX(24px)', opacity: '0.4' },
          to: { transform: 'translateX(0)', opacity: '1' },
        },
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.15s ease-out both',
        'slide-in': 'slide-in 0.16s cubic-bezier(0.2, 0.8, 0.2, 1) both',
        'fade-in': 'fade-in 0.14s ease-out both',
      },
    },
  },
  plugins: [],
}
export default config
