import React, { useEffect, useRef } from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";
import "./styles/tokens.css";
import "./styles/studio-components.css";
import "./styles/screenrec-editor-reference.css";
import { BrowserRouter, HashRouter } from "react-router-dom";

const rawBase = import.meta.env.BASE_URL;
const basename = rawBase.startsWith("/") ? rawBase : "/";
const usesFileProtocol = window.location.protocol === "file:";

function SmokeReadySignal() {
  const sentRef = useRef(false);

  useEffect(() => {
    if (sentRef.current) return;

    let attempts = 0;
    let retryTimer = 0;
    const reportWhenVisible = () => {
      const root = document.getElementById("root");
      const visibleText = root?.innerText.trim() ?? "";
      const hasVisibleElement = Array.from(root?.querySelectorAll<HTMLElement>("*") ?? []).some((element) => {
        const bounds = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return bounds.width > 0 && bounds.height > 0 && style.display !== "none" && style.visibility !== "hidden";
      });

      if (document.readyState === "complete" && root?.childElementCount && (visibleText || hasVisibleElement)) {
        sentRef.current = true;
        window.electronBridge?.notifySmokeReady({
          href: window.location.href,
          pathname: window.location.pathname,
          readyState: document.readyState,
          rootChildCount: root.childElementCount,
          visibleText: visibleText.slice(0, 400),
          hasVisibleElement,
          ts: Date.now(),
        });
        return;
      }

      attempts += 1;
      if (attempts < 150) retryTimer = window.setTimeout(reportWhenVisible, 100);
    };

    retryTimer = window.setTimeout(reportWhenVisible, 0);
    return () => window.clearTimeout(retryTimer);
  }, []);

  return null;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {usesFileProtocol ? (
      <HashRouter>
        <SmokeReadySignal />
        <App />
      </HashRouter>
    ) : (
      <BrowserRouter basename={basename}>
        <SmokeReadySignal />
        <App />
      </BrowserRouter>
    )}
  </React.StrictMode>,
);
