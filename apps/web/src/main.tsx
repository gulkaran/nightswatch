import { App } from "@/App";
import { initAppearanceFromStorage } from "@/lib/appearance";
import { insetTitleBar } from "@/lib/desktop";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/globals.css";

initAppearanceFromStorage();
if (insetTitleBar) {
  document.documentElement.dataset.titlebar = "inset";
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root container #root not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
