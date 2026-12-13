/**
 * MCP settings — persisted in <userData>/mcp-settings.json
 *
 * The MCP server is OFF by default. When the user turns it on, a random
 * bearer token is generated once and reused so AI clients keep working
 * across restarts. "Reset token" invalidates every configured client.
 */

import { app } from "electron";
import * as fs from "fs";
import * as path from "path";
import { randomBytes } from "crypto";

export const DEFAULT_MCP_PORT = 39517;

export interface McpSettings {
  enabled: boolean;
  port: number;
  token: string;
}

function getSettingsPath(): string {
  return path.join(app.getPath("userData"), "mcp-settings.json");
}

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function loadMcpSettings(): McpSettings {
  const fallback: McpSettings = { enabled: false, port: DEFAULT_MCP_PORT, token: "" };
  let parsed: Partial<McpSettings> = {};
  try {
    parsed = JSON.parse(fs.readFileSync(getSettingsPath(), "utf8")) as Partial<McpSettings>;
  } catch {
    // First run or unreadable file — use defaults.
  }

  const envPort = Number(process.env.SCREENREC_MCP_PORT);
  const port =
    Number.isInteger(envPort) && envPort > 0 && envPort < 65536
      ? envPort
      : Number.isInteger(parsed.port) && (parsed.port as number) > 0 && (parsed.port as number) < 65536
        ? (parsed.port as number)
        : fallback.port;

  const settings: McpSettings = {
    enabled: parsed.enabled === true || process.env.SCREENREC_MCP === "1",
    port,
    token: typeof parsed.token === "string" && parsed.token.length >= 32 ? parsed.token : "",
  };

  if (!settings.token) {
    settings.token = generateToken();
    saveMcpSettings(settings);
  }
  return settings;
}

export function saveMcpSettings(settings: McpSettings): void {
  try {
    const file = getSettingsPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // 0o600: the token grants control of screen recording — keep it user-only.
    fs.writeFileSync(file, JSON.stringify(settings, null, 2), { encoding: "utf8", mode: 0o600 });
  } catch (error) {
    console.error("[MCP] Failed to save settings:", error);
  }
}
