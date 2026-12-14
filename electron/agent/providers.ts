/**
 * Model providers for the in-app agent.
 *
 * Two wire formats cover every provider:
 *   - "anthropic": Anthropic Messages API (Claude)
 *   - "openai":    OpenAI Chat Completions, which OpenAI, Google Gemini,
 *                  OpenRouter, Ollama, LM Studio and most other hosts speak
 *
 * The agent loop works on a small neutral message format (AgentMessage) and
 * each adapter converts to and from its wire format. Plain fetch, no SDKs.
 */

export type ProviderId = "anthropic" | "openai" | "gemini" | "openrouter" | "ollama" | "lmstudio" | "custom";
export type WireFormat = "anthropic" | "openai";

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  format: WireFormat;
  defaultBaseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  /** Whether screenshots are sent to the model as images. */
  supportsImages: boolean;
  keyHelpUrl?: string;
  note?: string;
}

export const PROVIDER_PRESETS: Record<ProviderId, ProviderPreset> = {
  anthropic: {
    id: "anthropic",
    label: "Anthropic (Claude)",
    format: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-5-5",
    needsKey: true,
    supportsImages: true,
    keyHelpUrl: "https://console.anthropic.com/settings/keys",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    format: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-6.1-sol",
    needsKey: true,
    supportsImages: true,
    keyHelpUrl: "https://platform.openai.com/api-keys",
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    format: "openai",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-flash-latest",
    needsKey: true,
    supportsImages: true,
    keyHelpUrl: "https://aistudio.google.com/apikey",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    format: "openai",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/auto",
    needsKey: true,
    supportsImages: true,
    keyHelpUrl: "https://openrouter.ai/keys",
    note: "One key for hundreds of models. Pick one that supports tool calling.",
  },
  ollama: {
    id: "ollama",
    label: "Ollama (local)",
    format: "openai",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen3:8b",
    needsKey: false,
    supportsImages: false,
    note: "Runs on your computer. Use a model with tool support, e.g. qwen3 or llama3.1.",
  },
  lmstudio: {
    id: "lmstudio",
    label: "LM Studio (local)",
    format: "openai",
    defaultBaseUrl: "http://127.0.0.1:1234/v1",
    defaultModel: "",
    needsKey: false,
    supportsImages: false,
    note: "Start LM Studio's local server and load a model with tool support.",
  },
  custom: {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    format: "openai",
    defaultBaseUrl: "",
    defaultModel: "",
    needsKey: false,
    supportsImages: false,
    note: "Any server that implements /chat/completions with tools (Groq, Together, Mistral, vLLM…).",
  },
};

// ---------------------------------------------------------------------------
// Neutral message format
// ---------------------------------------------------------------------------

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolImage {
  mimeType: string;
  /** base64 */
  data: string;
}

export interface ToolResult {
  id: string;
  name: string;
  text: string;
  images: ToolImage[];
  isError: boolean;
}

export type AgentMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; toolCalls: ToolCall[] }
  | { role: "tool"; results: ToolResult[] };

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the arguments (type: "object"). */
  parameters: Record<string, unknown>;
}

export interface ModelConfig {
  provider: ProviderId;
  format: WireFormat;
  baseUrl: string;
  model: string;
  apiKey: string;
  supportsImages: boolean;
}

export interface ModelTurn {
  text: string;
  toolCalls: ToolCall[];
  stopReason: string;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function joinUrl(base: string, suffix: string): string {
  return `${base.replace(/\/+$/, "")}/${suffix.replace(/^\/+/, "")}`;
}

/** Strip JSON-Schema keys some providers (Gemini) reject. */
export function cleanSchema(schema: unknown): Record<string, unknown> {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === "$schema" || key === "additionalProperties") continue;
      out[key] = walk(value);
    }
    return out;
  };
  const cleaned = (walk(schema) as Record<string, unknown>) ?? {};
  if (cleaned.type !== "object") return { type: "object", properties: {} };
  if (!cleaned.properties) cleaned.properties = {};
  return cleaned;
}

async function readError(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  try {
    const json = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
    const message =
      typeof json.error === "string" ? json.error : json.error?.message ?? json.message ?? raw;
    return message.slice(0, 500);
  } catch {
    return raw.slice(0, 500) || res.statusText;
  }
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ProviderError(`Could not reach ${new URL(url).host}: ${(error as Error).message}`);
  }
  if (!res.ok) {
    const message = await readError(res);
    const hint =
      res.status === 401 || res.status === 403
        ? " Check the API key in Agent settings."
        : res.status === 404
          ? " Check the model name and base URL."
          : "";
    throw new ProviderError(`${res.status} ${message}${hint}`, res.status);
  }
  return res.json();
}

function safeParseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------------------
// Anthropic Messages API
// ---------------------------------------------------------------------------

function toAnthropicMessages(messages: AgentMessage[], images: boolean) {
  return messages.map((m) => {
    if (m.role === "user") return { role: "user", content: m.text };
    if (m.role === "assistant") {
      const content: unknown[] = [];
      if (m.text) content.push({ type: "text", text: m.text });
      for (const call of m.toolCalls) content.push({ type: "tool_use", id: call.id, name: call.name, input: call.args });
      return { role: "assistant", content: content.length ? content : [{ type: "text", text: "…" }] };
    }
    return {
      role: "user",
      content: m.results.map((r) => ({
        type: "tool_result",
        tool_use_id: r.id,
        is_error: r.isError || undefined,
        content: [
          { type: "text", text: r.text || "(no output)" },
          ...(images
            ? r.images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mimeType, data: img.data } }))
            : []),
        ],
      })),
    };
  });
}

async function callAnthropic(
  cfg: ModelConfig,
  system: string,
  messages: AgentMessage[],
  tools: ToolSpec[],
  signal?: AbortSignal
): Promise<ModelTurn> {
  const json = await postJson(
    joinUrl(cfg.baseUrl, "/v1/messages"),
    { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" },
    {
      model: cfg.model,
      max_tokens: 4096,
      system,
      messages: toAnthropicMessages(messages, cfg.supportsImages),
      tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
    },
    signal
  );
  const blocks = (json.content ?? []) as Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }>;
  return {
    text: blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim(),
    toolCalls: blocks
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ id: b.id ?? `call_${Math.random().toString(36).slice(2)}`, name: b.name ?? "", args: safeParseArgs(b.input) })),
    stopReason: json.stop_reason ?? "end_turn",
  };
}

// ---------------------------------------------------------------------------
// OpenAI Chat Completions (and compatible hosts)
// ---------------------------------------------------------------------------

function toOpenAiMessages(system: string, messages: AgentMessage[], images: boolean) {
  const out: unknown[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.text });
    else if (m.role === "assistant") {
      out.push({
        role: "assistant",
        content: m.text || null,
        ...(m.toolCalls.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                id: c.id,
                type: "function",
                function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
              })),
            }
          : {}),
      });
    } else {
      const imageParts: unknown[] = [];
      for (const r of m.results) {
        const note = r.images.length && !images ? "\n(Screenshot taken; this model is set up without image input.)" : "";
        out.push({ role: "tool", tool_call_id: r.id, content: (r.isError ? "ERROR: " : "") + (r.text || "(no output)") + note });
        if (images) {
          for (const img of r.images) imageParts.push({ type: "image_url", image_url: { url: `data:${img.mimeType};base64,${img.data}` } });
        }
      }
      // Chat Completions tool messages can't carry images, so attach them in a user turn.
      if (imageParts.length) {
        out.push({ role: "user", content: [{ type: "text", text: "Image(s) returned by the tool call above:" }, ...imageParts] });
      }
    }
  }
  return out;
}

async function callOpenAi(
  cfg: ModelConfig,
  system: string,
  messages: AgentMessage[],
  tools: ToolSpec[],
  signal?: AbortSignal
): Promise<ModelTurn> {
  const headers: Record<string, string> = {};
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  if (cfg.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/Designwithdave/Recordscreen";
    headers["X-Title"] = "ScreenRec";
  }
  const json = await postJson(
    joinUrl(cfg.baseUrl, "/chat/completions"),
    headers,
    {
      model: cfg.model,
      messages: toOpenAiMessages(system, messages, cfg.supportsImages),
      tools: tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })),
      tool_choice: "auto",
    },
    signal
  );
  const choice = json.choices?.[0];
  const msg = choice?.message ?? {};
  const content = Array.isArray(msg.content)
    ? msg.content.map((p: { text?: string }) => p.text ?? "").join("")
    : (msg.content ?? "");
  return {
    text: String(content).trim(),
    toolCalls: ((msg.tool_calls ?? []) as Array<{ id?: string; function?: { name?: string; arguments?: unknown } }>).map((c, i) => ({
      id: c.id || `call_${i}_${Date.now()}`,
      name: c.function?.name ?? "",
      args: safeParseArgs(c.function?.arguments),
    })),
    stopReason: choice?.finish_reason ?? "stop",
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function callModel(
  cfg: ModelConfig,
  system: string,
  messages: AgentMessage[],
  tools: ToolSpec[],
  signal?: AbortSignal
): Promise<ModelTurn> {
  if (!cfg.model) throw new ProviderError("Choose a model in Agent settings.");
  if (!cfg.baseUrl) throw new ProviderError("Set the base URL in Agent settings.");
  return cfg.format === "anthropic"
    ? callAnthropic(cfg, system, messages, tools, signal)
    : callOpenAi(cfg, system, messages, tools, signal);
}

/** List model ids the provider offers (used by the settings model picker). */
export async function listModels(cfg: Omit<ModelConfig, "model">): Promise<string[]> {
  if (!cfg.baseUrl) throw new ProviderError("Set the base URL first.");
  const headers: Record<string, string> =
    cfg.format === "anthropic"
      ? { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" }
      : cfg.apiKey
        ? { authorization: `Bearer ${cfg.apiKey}` }
        : {};
  const url = cfg.format === "anthropic" ? joinUrl(cfg.baseUrl, "/v1/models?limit=100") : joinUrl(cfg.baseUrl, "/models");
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  } catch (error) {
    throw new ProviderError(`Could not reach ${new URL(url).host}: ${(error as Error).message}`);
  }
  if (!res.ok) throw new ProviderError(`${res.status} ${await readError(res)}`, res.status);
  const json = (await res.json()) as { data?: Array<{ id?: string; name?: string }>; models?: Array<{ name?: string }> };
  const ids = (json.data ?? json.models ?? [])
    .map((m) => (m as { id?: string }).id ?? m.name ?? "")
    .map((id) => id.replace(/^models\//, ""))
    .filter(Boolean);
  return Array.from(new Set(ids)).sort();
}
