/** @type {import('tailwindcss').Config} */
const tokenColor = (name) => `rgb(from var(--${name}) r g b / <alpha-value>)`;

module.exports = {
  darkMode: ["class"],
  content: [
    './pages/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './app/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      colors: {
        "studio-bg": tokenColor("bg"),
        "studio-panel": tokenColor("panel"),
        surface: tokenColor("surface"),
        "surface-2": tokenColor("surface-2"),
        field: tokenColor("field"),
        line: tokenColor("line"),
        "line-2": tokenColor("line-2"),
        "line-strong": tokenColor("line-strong"),
        track: tokenColor("track"),
        "off-token": tokenColor("off"),
        "studio-text": tokenColor("text"),
        "studio-text-2": tokenColor("text-2"),
        "studio-text-3": tokenColor("text-3"),
        "accent-token": tokenColor("accent"),
        "accent-text": tokenColor("accent-text"),
        "accent-soft": tokenColor("accent-soft"),
        "accent-soft-2": tokenColor("accent-soft-2"),
        "accent-line": tokenColor("accent-line"),
        btn: tokenColor("btn"),
        "on-btn": tokenColor("on-btn"),
        "ok-token": tokenColor("ok"),
        "ok-text": tokenColor("ok-text"),
        "ok-bg": tokenColor("ok-bg"),
        stage: tokenColor("stage"),
        record: tokenColor("record"),
        border: tokenColor("line"),
        input: tokenColor("field"),
        ring: tokenColor("accent-text"),
        background: tokenColor("bg"),
        foreground: tokenColor("text"),
        primary: {
          DEFAULT: tokenColor("btn"),
          foreground: tokenColor("on-btn"),
        },
        secondary: {
          DEFAULT: tokenColor("surface-2"),
          foreground: tokenColor("text"),
        },
        destructive: {
          DEFAULT: tokenColor("accent"),
          foreground: tokenColor("on-accent"),
        },
        muted: {
          DEFAULT: tokenColor("field"),
          foreground: tokenColor("text-3"),
        },
        accent: {
          DEFAULT: tokenColor("accent-soft"),
          foreground: tokenColor("accent-text"),
        },
        popover: {
          DEFAULT: tokenColor("panel"),
          foreground: tokenColor("text"),
        },
        card: {
          DEFAULT: tokenColor("surface"),
          foreground: tokenColor("text"),
        },
      },
      borderRadius: {
        none: "0",
        DEFAULT: "8px",
        sm: "6px",
        md: "8px",
        lg: "8px",
        xl: "12px",
        "2xl": "16px",
        "3xl": "20px",
        full: "9999px",
      },
      transitionTimingFunction: {
        "ease-out-strong": "cubic-bezier(0.23, 1, 0.32, 1)",
        "ease-in-out-strong": "cubic-bezier(0.77, 0, 0.175, 1)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "toast-swipe-out": {
          from: { transform: "translateX(0)" },
          to: { transform: "translateX(100%)" },
        },
        "toast-in": {
          from: { transform: "translateY(100%)", opacity: "0" },
          to: { transform: "translateY(0)", opacity: "1" },
        },
        "toast-out": {
          from: { transform: "translateY(0)", opacity: "1" },
          to: { transform: "translateY(100%)", opacity: "0" },
        },
        "fade-in-up": {
          from: { transform: "translateY(8px)", opacity: "0" },
          to: { transform: "translateY(0)", opacity: "1" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out-strong",
        "accordion-up": "accordion-up 0.2s ease-out-strong",
        "toast-swipe-out": "toast-swipe-out 0.15s ease-out-strong",
        "toast-in": "toast-in 0.2s ease-out-strong",
        "toast-out": "toast-out 0.15s ease-out-strong",
        "fade-in-up": "fade-in-up 0.3s ease-out-strong forwards",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
