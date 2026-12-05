import { App } from "@/App";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/globals.css";

const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
const applyThemeClass = () => {
  const stored = localStorage.getItem("nightswatch:theme");
  const isDark = stored === "dark" || (stored !== "light" && mediaQuery.matches);
  document.documentElement.classList.toggle("dark", isDark);
};
applyThemeClass();
mediaQuery.addEventListener("change", applyThemeClass);

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root container #root not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
