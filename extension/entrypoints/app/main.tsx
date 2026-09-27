import React from "react";
import ReactDOM from "react-dom/client";
import { applyInitialTheme } from "@/src/ui/useTheme";
import App from "./App";
import "@/assets/tailwind.css";

// Set the theme before React mounts, so the page does not flash the wrong one.
applyInitialTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
