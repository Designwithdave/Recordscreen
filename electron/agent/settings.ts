/**
 * Agent settings — <userData>/agent-settings.json
 *
 * API keys never reach the renderer. They are encrypted with Electron's
 * safeStorage (Keychain / DPAPI / libsecret) when the OS supports it; the
 * renderer only learns whether a key is saved.
 */

import { app, safeStorage } from "electron";
import * as fs from "fs";
import * as path from "path";
import { PROVIDER_PRESETS, type ModelConfig, type ProviderId } from "./providers";

interface StoredSettings {
  provider: ProviderId;
  models: Partial<Record<ProviderId, string>>;
  baseUrls: Partial<Record<ProviderId, string>>;
  /** "enc:<base64>" (safeStorage) or "raw:<key>" when encryption is unavailable. */
  keys: Partial<Record<ProviderId, string>>;
  /** Ask before tools that start recordings or leave the editor. */
  confirmActions: boolean;
}

export interface AgentSettingsView {
  provider: ProviderId;
  model: string;
  baseUrl: string;
  hasKey: boolean;
  keysSaved: ProviderId[];
  encryptionAvailable: boolean;
  confirmActions: boolean;
  presets: typeof PROVIDER_PRESETS;
}

export interface AgentSettingsUpdate {
  provider?: ProviderId;
  model?: string;
  baseUrl?: string;
  /** "" clears the key for the provider; undefined leaves it unchanged. */
  apiKey?: string;
  confirmActions?: boolean;
}

const DEFAULTS: StoredSettings = { provider: "anthropic", models: {}, baseUrls: {}, keys: {}, confirmActions: true };
let cache: StoredSettings | null = null;

function file(): string {
  return path.join(app.getPath("userData"), "agent-settings.json");
}

function isProvider(value: unknown): value is ProviderId {
  return typeof value === "string" && value in PROVIDER_PRESETS;
}

function load(): StoredSettings {
  if (cache) return cache;
  let parsed: Partial<StoredSettings> = {};
  try {
    parsed = JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    // First run.
  }
  cache = {
    provider: isProvider(parsed.provider) ? parsed.provider : DEFAULTS.provider,
    models: { ...(parsed.models ?? {}) },
    baseUrls: { ...(parsed.baseUrls ?? {}) },
    keys: { ...(parsed.keys ?? {}) },
    confirmActions: parsed.confirmActions ?? DEFAULTS.confirmActions,
  };
  return cache;
}

function save(settings: StoredSettings): void {
  cache = settings;
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(settings, null, 2), { encoding: "utf8", mode: 0o600 });
  } catch (error) {
    console.error("[Agent] Failed to save settings:", error);
  }
}

function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function encodeKey(key: string): string {
  if (encryptionAvailable()) return `enc:${safeStorage.encryptString(key).toString("base64")}`;
  return `raw:${key}`;
}

function decodeKey(stored: string | undefined): string {
  if (!stored) return "";
  try {
    if (stored.startsWith("enc:")) return safeStorage.decryptString(Buffer.from(stored.slice(4), "base64"));
    if (stored.startsWith("raw:")) return stored.slice(4);
  } catch (error) {
    console.error("[Agent] Could not decrypt the API key:", error);
  }
  return "";
}

export function getAgentSettingsView(): AgentSettingsView {
  const s = load();
  const preset = PROVIDER_PRESETS[s.provider];
  return {
    provider: s.provider,
    model: s.models[s.provider] ?? preset.defaultModel,
    baseUrl: s.baseUrls[s.provider] ?? preset.defaultBaseUrl,
    hasKey: Boolean(s.keys[s.provider]),
    keysSaved: (Object.keys(s.keys) as ProviderId[]).filter((id) => Boolean(s.keys[id])),
    encryptionAvailable: encryptionAvailable(),
    confirmActions: s.confirmActions,
    presets: PROVIDER_PRESETS,
  };
}

export function updateAgentSettings(update: AgentSettingsUpdate): AgentSettingsView {
  const s = { ...load(), models: { ...load().models }, baseUrls: { ...load().baseUrls }, keys: { ...load().keys } };
  if (update.provider && isProvider(update.provider)) s.provider = update.provider;
  const id = s.provider;
  if (typeof update.model === "string") s.models[id] = update.model.trim();
  if (typeof update.baseUrl === "string") s.baseUrls[id] = update.baseUrl.trim();
  if (typeof update.apiKey === "string") {
    const key = update.apiKey.trim();
    if (key) s.keys[id] = encodeKey(key);
    else delete s.keys[id];
  }
  if (typeof update.confirmActions === "boolean") s.confirmActions = update.confirmActions;
  save(s);
  return getAgentSettingsView();
}

/** Full config for a model call (main process only — includes the key). */
export function getModelConfig(override?: AgentSettingsUpdate): ModelConfig {
  const s = load();
  const provider = override?.provider && isProvider(override.provider) ? override.provider : s.provider;
  const preset = PROVIDER_PRESETS[provider];
  const apiKey = override?.apiKey?.trim() || decodeKey(s.keys[provider]);
  return {
    provider,
    format: preset.format,
    baseUrl: (override?.baseUrl ?? s.baseUrls[provider] ?? preset.defaultBaseUrl).trim(),
    model: (override?.model ?? s.models[provider] ?? preset.defaultModel).trim(),
    apiKey,
    supportsImages: preset.supportsImages,
  };
}

export function shouldConfirmActions(): boolean {
  return load().confirmActions;
}
