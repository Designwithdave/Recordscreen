/**
 * Mounted once in App: renders the agent panel, answers app/editor commands
 * from the main process, and owns the Ctrl/Cmd+J shortcut.
 */

import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import AgentPanel from "./AgentPanel";
import { agentBridge, isAgentAvailable, type AppCommandRequest } from "./agentBridge";
import { useAgentPanel } from "./agentPanelStore";
import { runAppCommand } from "./editorBridge";

export default function AgentHost() {
  const location = useLocation();
  const navigate = useNavigate();
  const ctxRef = useRef({ pathname: location.pathname, navigate: (to: string) => navigate(to) });
  ctxRef.current = { pathname: location.pathname, navigate: (to: string) => navigate(to) };
  const toggle = useAgentPanel((s) => s.toggle);

  useEffect(() => {
    if (!isAgentAvailable()) return;
    const onCommand = (request: AppCommandRequest) => {
      runAppCommand(request.name, request.args ?? {}, ctxRef.current)
        .then((result) => agentBridge.appResult({ requestId: request.requestId, ok: true, result }))
        .catch((error: unknown) =>
          agentBridge.appResult({
            requestId: request.requestId,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          })
        );
    };
    agentBridge.onAppCommand(onCommand);
    return () => agentBridge.offAppCommand(onCommand);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  return <AgentPanel />;
}
