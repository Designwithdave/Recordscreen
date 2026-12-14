/**
 * AI agent panel — a non-modal side panel, so the app stays visible and
 * usable while the agent works on it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AiBrain01Icon,
  AlertCircleIcon,
  ArrowLeft01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Loading03Icon,
  PlusSignIcon,
  SentIcon,
  Settings01Icon,
  StopIcon,
} from "hugeicons-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  agentBridge,
  isAgentAvailable,
  type AgentEvent,
  type AgentSettingsView,
  type ProviderId,
} from "./agentBridge";
import { useAgentPanel } from "./agentPanelStore";

type ChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string }
  | { kind: "tool"; id: string; title: string; status: "running" | "ok" | "error"; summary?: string; image?: string }
  | { kind: "confirm"; id: string; title: string; args: Record<string, unknown>; answered?: boolean }
  | { kind: "error"; id: string; text: string };

const SUGGESTIONS = [
  "Record my main screen for 15 seconds",
  "Add captions to this recording",
  "Make it 9:16 with a dark background and zoom on clicks",
  "Open the export dialog",
];

let idCounter = 0;
const newId = () => `item-${Date.now()}-${idCounter++}`;

// Chat survives closing and reopening the panel (module scope, per window).
let savedItems: ChatItem[] = [];

function describeArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (entries.length === 0) return "";
  return entries.map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(", ");
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function AgentSettings({ onDone }: { onDone: (view: AgentSettingsView) => void }) {
  const [view, setView] = useState<AgentSettingsView | null>(null);
  const [provider, setProvider] = useState<ProviderId>("anthropic");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [confirmActions, setConfirmActions] = useState(true);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<"test" | "models" | "save" | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async (next?: ProviderId) => {
    let v = await agentBridge.getSettings();
    if (next && next !== v.provider) v = await agentBridge.updateSettings({ provider: next });
    setView(v);
    setProvider(v.provider);
    setModel(v.model);
    setBaseUrl(v.baseUrl);
    setConfirmActions(v.confirmActions);
    setApiKey("");
    setModels([]);
    setMessage(null);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!view) return <div className="p-4 text-xs text-muted-foreground">Loading…</div>;
  const preset = view.presets[provider];
  const draft = { provider, model, baseUrl, ...(apiKey ? { apiKey } : {}) };

  const run = async (kind: "test" | "models") => {
    setBusy(kind);
    setMessage(null);
    try {
      if (kind === "test") {
        const result = await agentBridge.test(draft);
        setMessage({ ok: result.ok, text: result.message });
      } else {
        const result = await agentBridge.listModels(draft);
        if (result.ok) {
          setModels(result.models);
          setMessage({ ok: true, text: `${result.models.length} models found. Pick one from the Model list.` });
        } else setMessage({ ok: false, text: result.message ?? "Could not load models." });
      }
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy("save");
    try {
      const next = await agentBridge.updateSettings({ ...draft, confirmActions });
      onDone(next);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 text-xs">
      <label className="flex flex-col gap-1.5">
        <span className="font-semibold text-foreground">Provider</span>
        <select
          className="h-9 rounded-lg border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          value={provider}
          onChange={(e) => void load(e.currentTarget.value as ProviderId)}
        >
          {Object.values(view.presets).map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
              {view.keysSaved.includes(p.id) ? " · key saved" : ""}
            </option>
          ))}
        </select>
        {preset.note && <span className="text-muted-foreground">{preset.note}</span>}
      </label>

      {(preset.needsKey || provider === "custom") && (
        <label className="flex flex-col gap-1.5">
          <span className="flex items-center justify-between font-semibold text-foreground">
            API key{!preset.needsKey && <span className="font-normal text-muted-foreground">optional</span>}
            {preset.keyHelpUrl && (
              <a className="font-normal text-muted-foreground underline underline-offset-2 hover:text-foreground" href={preset.keyHelpUrl} target="_blank" rel="noreferrer">
                Get a key
              </a>
            )}
          </span>
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="h-9 text-xs"
            placeholder={view.hasKey ? "Saved — type to replace" : "Paste your key"}
            value={apiKey}
            onChange={(e) => setApiKey(e.currentTarget.value)}
          />
          <span className="text-muted-foreground">
            {view.encryptionAvailable
              ? "Stored encrypted on this computer and only sent to the provider."
              : "Stored on this computer (system encryption isn't available here)."}
          </span>
        </label>
      )}

      <label className="flex flex-col gap-1.5">
        <span className="flex items-center justify-between font-semibold text-foreground">
          Model
          <button
            type="button"
            className="font-normal text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50"
            disabled={busy !== null}
            onClick={() => void run("models")}
          >
            {busy === "models" ? "Loading…" : "Load models"}
          </button>
        </span>
        <Input
          className="h-9 text-xs"
          list="agent-model-options"
          spellCheck={false}
          placeholder={preset.defaultModel || "model name"}
          value={model}
          onChange={(e) => setModel(e.currentTarget.value)}
        />
        <datalist id="agent-model-options">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <span className="text-muted-foreground">Pick a model that supports tool (function) calling.</span>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="font-semibold text-foreground">Base URL</span>
        <Input
          className="h-9 text-xs"
          spellCheck={false}
          placeholder="https://…"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.currentTarget.value)}
        />
      </label>

      <label className="flex items-start justify-between gap-3">
        <span className="flex flex-col gap-0.5">
          <span className="font-semibold text-foreground">Ask before recording or screenshots</span>
          <span className="text-muted-foreground">The agent waits for your OK before it captures your screen.</span>
        </span>
        <Switch checked={confirmActions} onCheckedChange={setConfirmActions} />
      </label>

      {message && (
        <p className={cn("rounded-lg px-3 py-2", message.ok ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-red-500/10 text-red-600 dark:text-red-400")}>
          {message.text}
        </p>
      )}

      <div className="mt-auto flex gap-2">
        <Button variant="outline" size="sm" className="flex-1" disabled={busy !== null} onClick={() => void run("test")}>
          {busy === "test" ? "Testing…" : "Test connection"}
        </Button>
        <Button size="sm" className="flex-1" disabled={busy !== null} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

function ChatRow({ item, onConfirm }: { item: ChatItem; onConfirm: (id: string, approved: boolean) => void }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="ml-8 self-end whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-3 py-2 text-xs text-primary-foreground">
          {item.text}
        </div>
      );
    case "assistant":
      return <div className="mr-6 whitespace-pre-wrap text-xs leading-relaxed text-foreground">{item.text}</div>;
    case "tool":
      return (
        <div className="flex flex-col gap-1.5 rounded-xl border border-border/70 bg-secondary/40 px-2.5 py-2 text-[11px]">
          <div className="flex items-center gap-2">
            {item.status === "running" ? (
              <Loading03Icon className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
            ) : item.status === "ok" ? (
              <CheckmarkCircle02Icon className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <AlertCircleIcon className="h-3.5 w-3.5 shrink-0 text-red-500" />
            )}
            <span className="font-medium text-foreground">{item.title}</span>
          </div>
          {item.summary && <div className="line-clamp-3 break-words pl-5 text-muted-foreground">{item.summary}</div>}
          {item.image && <img src={item.image} alt="Screenshot the agent took" className="ml-5 max-h-32 w-auto rounded-md border border-border object-contain" />}
        </div>
      );
    case "confirm":
      return (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs">
          <div className="font-medium text-foreground">Allow “{item.title}”?</div>
          {describeArgs(item.args) && <div className="text-[11px] text-muted-foreground">{describeArgs(item.args)}</div>}
          {item.answered ? null : (
            <div className="flex gap-2">
              <Button size="sm" className="h-7 px-3 text-xs" onClick={() => onConfirm(item.id, true)}>
                Allow
              </Button>
              <Button size="sm" variant="outline" className="h-7 px-3 text-xs" onClick={() => onConfirm(item.id, false)}>
                Deny
              </Button>
            </div>
          )}
        </div>
      );
    case "error":
      return (
        <div className="flex items-start gap-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
          <AlertCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{item.text}</span>
        </div>
      );
  }
}

export default function AgentPanel() {
  const { open, setOpen } = useAgentPanel();
  const available = isAgentAvailable();
  const [items, setItems] = useState<ChatItem[]>(savedItems);
  const [running, setRunning] = useState(false);
  const [input, setInput] = useState("");
  const [view, setView] = useState<"chat" | "settings">("chat");
  const [settings, setSettings] = useState<AgentSettingsView | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    savedItems = items;
  }, [items]);

  // Event stream from the main process.
  useEffect(() => {
    if (!available) return;
    const onEvent = (event: AgentEvent) => {
      switch (event.type) {
        case "status":
          setRunning(event.running);
          break;
        case "assistant":
          setItems((prev) => [...prev, { kind: "assistant", id: newId(), text: event.text }]);
          break;
        case "tool_call":
          setItems((prev) => [...prev, { kind: "tool", id: event.callId, title: event.title, status: "running" }]);
          break;
        case "tool_result":
          setItems((prev) =>
            prev.map((item) =>
              item.kind === "tool" && item.id === event.callId
                ? { ...item, status: event.ok ? "ok" : "error", summary: event.summary, image: event.image }
                : item.kind === "confirm" && item.id === `${event.callId}-confirm`
                  ? { ...item, answered: true }
                  : item
            )
          );
          break;
        case "confirm":
          setOpen(true);
          setItems((prev) => [...prev, { kind: "confirm", id: event.confirmId, title: event.title, args: event.args }]);
          break;
        case "error":
          setItems((prev) => [...prev, { kind: "error", id: newId(), text: event.message }]);
          break;
        case "done":
          setItems((prev) => prev.map((item) => (item.kind === "confirm" ? { ...item, answered: true } : item)));
          break;
      }
    };
    agentBridge.onEvent(onEvent);
    void agentBridge.isRunning().then(setRunning).catch(() => {});
    return () => agentBridge.offEvent(onEvent);
  }, [available, setOpen]);

  useEffect(() => {
    if (!open || !available) return;
    void agentBridge.getSettings().then((s) => {
      setSettings(s);
      if (s.presets[s.provider].needsKey && !s.hasKey) setView("settings");
    });
  }, [open, available]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [items]);

  useEffect(() => {
    if (open && view === "chat") setTimeout(() => inputRef.current?.focus(), 50);
  }, [open, view]);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || running) return;
      setItems((prev) => [...prev, { kind: "user", id: newId(), text: trimmed }]);
      setInput("");
      const result = await agentBridge.send(trimmed);
      if (!result.ok) setItems((prev) => [...prev, { kind: "error", id: newId(), text: result.error ?? "Could not send." }]);
    },
    [running]
  );

  const confirm = useCallback((id: string, approved: boolean) => {
    setItems((prev) => prev.map((item) => (item.kind === "confirm" && item.id === id ? { ...item, answered: true } : item)));
    void agentBridge.confirm(id, approved);
  }, []);

  const newChat = useCallback(() => {
    void agentBridge.reset();
    setItems([]);
  }, []);

  const modelLabel = useMemo(() => {
    if (!settings) return "";
    return `${settings.presets[settings.provider].label.replace(/ \(.*\)$/, "")} · ${settings.model || "no model"}`;
  }, [settings]);

  if (!open) return null;

  return (
    <aside
      role="complementary"
      aria-label="AI agent"
      className="fixed bottom-3 right-3 top-14 z-[60] flex w-[360px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-[0_20px_60px_-15px_rgba(0,0,0,0.45)]"
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
    >
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        {view === "settings" ? (
          <button type="button" className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setView("chat")} aria-label="Back to chat">
            <ArrowLeft01Icon className="h-4 w-4" />
          </button>
        ) : (
          <AiBrain01Icon className="h-4 w-4 text-foreground" />
        )}
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold">{view === "settings" ? "Agent settings" : "AI Agent"}</div>
          {view === "chat" && modelLabel && <div className="truncate text-[10px] text-muted-foreground">{modelLabel}</div>}
        </div>
        {view === "chat" && available && (
          <>
            <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={newChat} title="New chat" aria-label="New chat">
              <PlusSignIcon className="h-3.5 w-3.5" />
            </button>
            <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setView("settings")} title="Agent settings" aria-label="Agent settings">
              <Settings01Icon className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setOpen(false)} title="Close (Ctrl/Cmd+J)" aria-label="Close">
          <Cancel01Icon className="h-3.5 w-3.5" />
        </button>
      </header>

      {!available ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
          The AI agent runs in the ScreenRec desktop app, where your API keys stay on your computer.
        </div>
      ) : view === "settings" ? (
        <AgentSettings
          onDone={(next) => {
            setSettings(next);
            setView("chat");
          }}
        />
      ) : (
        <>
          <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3 py-3">
            {items.length === 0 ? (
              <div className="m-auto flex w-full flex-col gap-3 text-center">
                <p className="text-xs text-muted-foreground">Tell me what to record or how to edit, and I'll do it in the app.</p>
                <div className="flex flex-col gap-1.5">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void send(s)}
                      className="rounded-lg border border-border px-3 py-2 text-left text-xs text-foreground transition-colors hover:bg-accent"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              items.map((item) => <ChatRow key={item.id} item={item} onConfirm={confirm} />)
            )}
            {running && !["tool", "confirm"].includes(items[items.length - 1]?.kind ?? "") && (
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <Loading03Icon className="h-3.5 w-3.5 animate-spin" /> Thinking…
              </div>
            )}
          </div>

          <form
            className="flex shrink-0 items-end gap-2 border-t border-border p-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <Textarea
              ref={inputRef}
              rows={1}
              value={input}
              placeholder={running ? "Working…" : "Ask the agent…"}
              onChange={(e) => setInput(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              className="max-h-32 min-h-[36px] resize-none text-xs"
            />
            {running ? (
              <Button type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0" onClick={() => void agentBridge.stop()} title="Stop" aria-label="Stop">
                <StopIcon className="h-4 w-4" />
              </Button>
            ) : (
              <Button type="submit" size="icon" className="h-9 w-9 shrink-0" disabled={!input.trim()} title="Send" aria-label="Send">
                <SentIcon className="h-4 w-4" />
              </Button>
            )}
          </form>
        </>
      )}
    </aside>
  );
}
