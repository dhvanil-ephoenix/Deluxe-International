import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      screens: {
        xs: "360px",
      },
      colors: {
        primary: "#142B4A",
        "primary-hover": "#0B1F36",
        accent: "#3478F6",
        page: "#F5F7FA",
        surface: "#FFFFFF",
        "surface-muted": "#F1F5F9",
        ink: "#1E293B",
        muted: "#64748B",
        border: "#E8EDF3",
      },
      borderRadius: { card: "12px", control: "8px" },
      boxShadow: { card: "0 2px 8px rgba(20, 43, 74, 0.04)" },
      fontFamily: { sans: ["var(--font-inter)", "Arial", "sans-serif"] },
    },
  },
  plugins: [],
};

export default config;
