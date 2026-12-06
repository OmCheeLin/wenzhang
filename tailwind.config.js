/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./assets/app.js"],
  theme: {
    extend: {
      colors: {
        paper: "#f7f4ed",
        card: "#fffdf8",
        ink: "#2c2823",
        muted: "#7a6f61",
        line: "#e3dccd",
        accent: "#8a3b2c",
        "accent-soft": "#f1e5da",
      },
      fontFamily: {
        serif: ["Songti SC", "SimSun", "Noto Serif CJK SC", "Georgia", "serif"],
        sans: [
          "-apple-system", "BlinkMacSystemFont", "PingFang SC",
          "Microsoft YaHei", "Noto Sans CJK SC", "system-ui", "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
