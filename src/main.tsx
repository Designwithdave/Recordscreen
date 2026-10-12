import React, { useEffect, useRef } from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { BrowserRouter } from "react-router-dom";
import {
  runCursorSelfCheck,
  runBuiltinCursorSelfCheck,
  registeredPackSummary,
} from "./lib/cursorSelfCheck";

const rawBase = import.meta.env.BASE_URL;
const basename = rawBase.startsWith("/") ? rawBase : "/";

/**
 * Reports readiness to the main process, and — during a smoke run — actually
 * exercises the cursor pipeline before saying so.
 *
 * The handshake used to be unconditional: the renderer said "ready", main
 * reported success, and nothing was ever checked. That let a cursor pack whose
 * artwork fails to rasterise pass CI indefinitely, because the symptom is a
 * silently missing cursor rather than a crash.
 *
 * `createImageBitmap` only exists in a real renderer, so this is the only place
 * rasterisation can be verified at all.
 */
function SmokeReadySignal() {
  const sentRef = useRef(false);

  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;

    const bridge = window.electronBridge;
    if (!bridge) return;

    const isSmoke =
      typeof window.electronBridge?.isSmokeRun === "function"
        ? window.electronBridge.isSmokeRun()
        : false;

    if (!isSmoke) {
      bridge.notifySmokeReady({
        href: window.location.href,
        pathname: window.location.pathname,
        readyState: document.readyState,
        ts: Date.now(),
      });
      return;
    }

    void (async () => {
      const [packs, builtin] = await Promise.all([
        runCursorSelfCheck(),
        runBuiltinCursorSelfCheck(),
      ]);
      const summary = registeredPackSummary();

      bridge.notifySmokeReady({
        href: window.location.href,
        pathname: window.location.pathname,
        readyState: document.readyState,
        ts: Date.now(),
        cursorSelfCheck: {
          packs: { ...packs, packsRegistered: summary.total },
          builtin,
          // Both must pass; either failing means a cursor would not draw.
          ok: packs.ok && builtin.ok,
        },
      });
    })();
  }, []);

  return null;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter basename={basename}>
      <SmokeReadySignal />
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
