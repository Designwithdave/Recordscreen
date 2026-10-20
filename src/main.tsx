import React, { useEffect, useRef } from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { BrowserRouter } from "react-router-dom";
import {
  runCursorSelfCheck,
  runBuiltinCursorSelfCheck,
  registeredPackSummary,
  probeCursorRuntime,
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
      const [packs, builtin, runtime] = await Promise.all([
        runCursorSelfCheck(),
        runBuiltinCursorSelfCheck(),
        probeCursorRuntime(),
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
          runtime,
          // Every one must pass; any failure means a cursor would not draw.
          // The worker check matters most: it is the only one that exercises the
          // export path, where a cursor used to disappear silently.
          //
          // Suppression gates only on an outright *fail*. When the environment
          // cannot capture the desktop at all the probe is inconclusive, and
          // failing the build for that would only teach people to delete the
          // check. A real regression — capture working, cursor still in it — is
          // still a hard failure.
          ok:
            packs.ok &&
            builtin.ok &&
            runtime.workerCursorDrawn &&
            runtime.cursorSuppressionVerdict !== "fail",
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
