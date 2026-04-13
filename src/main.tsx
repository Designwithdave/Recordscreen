import React, { useEffect, useRef } from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { BrowserRouter } from "react-router-dom";

const rawBase = import.meta.env.BASE_URL;
const basename = rawBase.startsWith("/") ? rawBase : "/";

function SmokeReadySignal() {
  const sentRef = useRef(false);

  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;

    window.electronBridge?.notifySmokeReady({
      href: window.location.href,
      pathname: window.location.pathname,
      readyState: document.readyState,
      ts: Date.now(),
    });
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
