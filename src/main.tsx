import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import App from "./App";

// macOS hides the native title bar (titleBarStyle: Overlay in tauri.conf.json)
// and draws the traffic lights over the first row of the app instead.
document.documentElement.dataset.os = /Mac/.test(navigator.platform)
  ? "mac"
  : "other";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
