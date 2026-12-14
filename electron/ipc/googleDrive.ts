/**
 * Google Drive IPC Handlers — Electron main process
 *
 * Handles OAuth2 authentication, token storage, file uploads to Google Drive,
 * folder management, and share link generation. All Google API communication
 * happens in the main process — tokens are never exposed to the renderer.
 */

import { ipcMain, shell, BrowserWindow, clipboard } from "electron";
import { LiveDriveUpload, type HttpRequest } from "../services/liveDriveUpload";
import {
  forgetChunkFile,
  recordingChunkFilePath,
  watchChunkFile,
} from "../services/chunkFileWatch";
import * as http from "http";
import * as https from "https";
import * as fs from "fs";
import * as path from "path";
import * as url from "url";
import * as net from "net";
import { OAuth2Client } from "google-auth-library";
import Store from "electron-store";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// OAuth credentials — bundled at build time from client_secret.json
// Falls back to reading the file at runtime in development
interface OAuthCredentials {
  client_id: string;
  client_secret: string;
  project_id: string;
}

function loadOAuthCredentials(): OAuthCredentials {
  // Try bundled JSON import first (works in both dev and production)
  try {
    const bundled = require("../../client_secret.json") as {
      installed?: { client_id: string; client_secret: string; project_id: string };
      web?: { client_id: string; client_secret: string; project_id: string };
    };
    const inst = bundled.installed ?? bundled.web;
    if (inst?.client_id && inst?.client_secret) {
      console.log("[GoogleDrive] Using bundled OAuth credentials");
      return {
        client_id: inst.client_id,
        client_secret: inst.client_secret,
        project_id: inst.project_id ?? "unknown",
      };
    }
  } catch {
    // Bundled import failed — try file-based loading for development
  }

  // Try reading from filesystem (development fallback)
  const secretPaths = [
    path.join(__dirname, "../../client_secret.json"),
    path.join(process.cwd(), "client_secret.json"),
  ];

  for (const secretPath of secretPaths) {
    try {
      if (fs.existsSync(secretPath)) {
        const raw = fs.readFileSync(secretPath, "utf8");
        const parsed = JSON.parse(raw);
        const clientId = parsed.installed?.client_id ?? parsed.web?.client_id;
        const clientSecret = parsed.installed?.client_secret ?? parsed.web?.client_secret;
        const projectId = parsed.installed?.project_id ?? parsed.web?.project_id;
        if (clientId && clientSecret) {
          console.log(`[GoogleDrive] Loaded OAuth credentials from ${secretPath}`);
          return { client_id: clientId, client_secret: clientSecret, project_id: projectId ?? "unknown" };
        }
      }
    } catch {
      // try next
    }
  }

  // Environment variable fallback (CI/CD)
  const envId = process.env.GOOGLE_CLIENT_ID ?? "";
  const envSecret = process.env.GOOGLE_CLIENT_SECRET ?? "";
  if (envId && envSecret) {
    console.log("[GoogleDrive] Using OAuth credentials from environment");
    return { client_id: envId, client_secret: envSecret, project_id: "env" };
  }

  console.warn("[GoogleDrive] No OAuth credentials found — Google Drive features disabled");
  return { client_id: "", client_secret: "", project_id: "" };
}

const OAUTH_CREDS = loadOAuthCredentials();
const GOOGLE_CLIENT_ID = OAUTH_CREDS.client_id;
const GOOGLE_CLIENT_SECRET = OAUTH_CREDS.client_secret;

const GOOGLE_REDIRECT_PORT_MIN = 53000;
const GOOGLE_REDIRECT_PORT_MAX = 53999;
const OAUTH_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
];

const SCREENREC_FOLDER_NAME = "ScreenRec";

// Drive API URL for resumable uploads
const DRIVE_API_BASE = "https://www.googleapis.com";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StoredTokens {
  access_token: string;
  refresh_token?: string;
  expiry_date: number;
  scope: string;
  token_type: string;
  accountEmail?: string;
}

interface UploadProgressPayload {
  bytesUploaded: number;
  totalBytes: number;
  percentage: number;
  uploadSpeed: number;
  estimatedRemainingMs: number;
}

interface UploadResultPayload {
  fileId: string;
  fileName: string;
  webViewLink?: string;
  webContentLink?: string;
  sizeBytes: number;
  folderId: string;
}

interface RecentUploadEntry {
  fileName: string;
  driveLink: string;
  fileId: string;
  uploadedAt: number;
  sizeBytes: number;
}

// ---------------------------------------------------------------------------
// Token store (uses electron-store for persistence)
// ---------------------------------------------------------------------------

const store = new Store<{ googleTokens: StoredTokens | null; screenrecFolderId: string | null; recentUploads: RecentUploadEntry[] }>({
  name: "google-drive-auth",
  defaults: {
    googleTokens: null,
    screenrecFolderId: null,
    recentUploads: [],
  },
});

// ---------------------------------------------------------------------------
// OAuth2 client
// ---------------------------------------------------------------------------

let oauthClient: OAuth2Client | null = null;
let currentUploadAbortController: AbortController | null = null;

function getOAuthClient(): OAuth2Client {
  if (!oauthClient) {
    oauthClient = new OAuth2Client(
      GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET,
      `http://localhost:${GOOGLE_REDIRECT_PORT_MIN}`
    );
  }
  return oauthClient;
}

function getValidPort(): number {
  for (let port = GOOGLE_REDIRECT_PORT_MIN; port <= GOOGLE_REDIRECT_PORT_MAX; port++) {
    try {
      const server = net.createServer();
      server.listen(port, "127.0.0.1");
      server.close();
      return port;
    } catch {
      // port in use, try next
    }
  }
  return GOOGLE_REDIRECT_PORT_MIN;
}

// ---------------------------------------------------------------------------
// Token management
// ---------------------------------------------------------------------------

function saveTokens(tokens: StoredTokens): void {
  store.set("googleTokens", tokens);
}

function loadTokens(): StoredTokens | null {
  return store.get("googleTokens") ?? null;
}

function clearTokens(): void {
  store.set("googleTokens", null);
  store.set("screenrecFolderId", null);
}

function getFolderId(): string | null {
  return store.get("screenrecFolderId") ?? null;
}

function saveFolderId(folderId: string): void {
  store.set("screenrecFolderId", folderId);
}

function getRecentUploads(): RecentUploadEntry[] {
  return store.get("recentUploads") ?? [];
}

function addRecentUpload(entry: RecentUploadEntry): void {
  const uploads = [entry, ...getRecentUploads()].slice(0, 20);
  store.set("recentUploads", uploads);
}

function getStoredAccountEmail(): string | null {
  const tokens = loadTokens();
  return tokens?.accountEmail ?? null;
}

async function refreshAccessToken(): Promise<StoredTokens | null> {
  const tokens = loadTokens();
  if (!tokens?.refresh_token) return null;

  try {
    const client = getOAuthClient();
    client.setCredentials({
      refresh_token: tokens.refresh_token,
    });
    const response = await client.refreshAccessToken();
    const creds = response.credentials;

    const refreshed: StoredTokens = {
      access_token: creds.access_token!,
      refresh_token: creds.refresh_token ?? tokens.refresh_token,
      expiry_date: creds.expiry_date!,
      scope: creds.scope ?? tokens.scope,
      token_type: creds.token_type ?? "Bearer",
      accountEmail: tokens.accountEmail,
    };
    saveTokens(refreshed);
    return refreshed;
  } catch (err) {
    console.error("[GoogleDrive] Token refresh failed:", err);
    clearTokens();
    return null;
  }
}

async function getValidAccessToken(): Promise<string | null> {
  const tokens = loadTokens();
  if (!tokens) return null;

  // Check if expired (with 5-minute buffer)
  const now = Date.now();
  if (tokens.expiry_date && tokens.expiry_date > now + 5 * 60 * 1000) {
    return tokens.access_token;
  }

  // Try to refresh
  const refreshed = await refreshAccessToken();
  return refreshed?.access_token ?? null;
}

// ---------------------------------------------------------------------------
// HTTP helpers for Google Drive REST API
// ---------------------------------------------------------------------------

function httpsRequest(
  options: https.RequestOptions,
  body?: string | Buffer
): Promise<{ statusCode: number; headers: Record<string, string | string[] | undefined>; data: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk: Buffer) => (data += chunk.toString()));
      res.on("end", () =>
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          data,
        })
      );
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// ScreenRec folder management
// ---------------------------------------------------------------------------

async function findOrCreateScreenRecFolder(accessToken: string): Promise<string> {
  const cached = getFolderId();
  if (cached) {
    // Verify folder still exists
    try {
      const result = await httpsRequest({
        hostname: "www.googleapis.com",
        path: `/drive/v3/files/${cached}?fields=id`,
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (result.statusCode === 200) {
        return cached;
      }
    } catch {
      // Folder not found, create new one
    }
  }

  // Search for existing ScreenRec folder
  const searchResult = await httpsRequest({
    hostname: "www.googleapis.com",
    path: `/drive/v3/files?q=name='${encodeURIComponent(SCREENREC_FOLDER_NAME)}' and mimeType='application/vnd.google-apps.folder' and trashed=false&fields=files(id,name)&pageSize=1`,
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (searchResult.statusCode === 200) {
    try {
      const parsed = JSON.parse(searchResult.data);
      if (parsed.files?.length > 0) {
        const folderId = parsed.files[0].id;
        saveFolderId(folderId);
        return folderId;
      }
    } catch { /* fall through to create */ }
  }

  // Create ScreenRec folder
  const createResult = await httpsRequest({
    hostname: "www.googleapis.com",
    path: "/drive/v3/files",
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  }, JSON.stringify({
    name: SCREENREC_FOLDER_NAME,
    mimeType: "application/vnd.google-apps.folder",
  }));

  if (createResult.statusCode === 200) {
    const parsed = JSON.parse(createResult.data);
    saveFolderId(parsed.id);
    return parsed.id;
  }

  throw new Error(`Failed to create ScreenRec folder: ${createResult.statusCode}`);
}

// ---------------------------------------------------------------------------
// Upload with progress
// ---------------------------------------------------------------------------

function generateUniqueFileName(baseName: string, folderId: string, accessToken: string): Promise<string> {
  // For simplicity, append timestamp to ensure uniqueness
  const ext = path.extname(baseName);
  const name = path.basename(baseName, ext);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return Promise.resolve(`${name} ${timestamp}${ext}`);
}

async function uploadFile(
  filePath: string,
  fileName: string,
  onProgress?: (progress: UploadProgressPayload) => void,
  signal?: AbortSignal
): Promise<UploadResultPayload> {
  const accessToken = await getValidAccessToken();
  if (!accessToken) {
    throw new Error("Not authenticated. Please connect your Google account.");
  }

  const folderId = await findOrCreateScreenRecFolder(accessToken);
  const uniqueName = await generateUniqueFileName(fileName, folderId, accessToken);

  const fileStats = fs.statSync(filePath);
  const totalBytes = fileStats.size;
  const mimeType = "video/mp4";

  // Step 1: Initiate resumable upload
  const initResult = await httpsRequest({
    hostname: "www.googleapis.com",
    path: "/upload/drive/v3/files?uploadType=resumable",
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      "X-Upload-Content-Type": mimeType,
      "X-Upload-Content-Length": String(totalBytes),
    },
  }, JSON.stringify({
    name: uniqueName,
    mimeType,
    parents: [folderId],
  }));

  if (initResult.statusCode !== 200) {
    throw new Error(`Failed to initiate upload: ${initResult.statusCode}`);
  }

  const uploadUrl = initResult.headers["location"] as string;
  if (!uploadUrl) {
    throw new Error("No upload location returned from Google Drive");
  }

  const uploadUrlParsed = new url.URL(uploadUrl);

  // Step 2: Upload file in chunks
  const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB chunks
  let bytesUploaded = 0;
  const startTime = Date.now();
  let webViewLink = "";
  let webContentLink = "";

  // Read entire file into buffer for reliable chunked upload
  // For very large files (>1GB), consider true streaming
  const fileBuffer = fs.readFileSync(filePath);

  if (signal?.aborted) {
    throw new Error("Upload cancelled");
  }

  while (bytesUploaded < totalBytes) {
    if (signal?.aborted) {
      throw new Error("Upload cancelled");
    }

    const end = Math.min(bytesUploaded + CHUNK_SIZE, totalBytes);
    const isLast = end >= totalBytes;
    const chunk = fileBuffer.slice(bytesUploaded, end);

    const result = await httpsRequest({
      hostname: uploadUrlParsed.hostname,
      path: uploadUrlParsed.pathname + uploadUrlParsed.search,
      method: "PUT",
      headers: {
        "Content-Length": String(chunk.length),
        "Content-Range": `bytes ${bytesUploaded}-${end - 1}/${totalBytes}`,
      },
    }, chunk);

    if (isLast && (result.statusCode === 200 || result.statusCode === 201)) {
      const parsed = JSON.parse(result.data);
      webViewLink = parsed.webViewLink ?? "";
      webContentLink = parsed.webContentLink ?? "";
      const fileId = parsed.id;
      bytesUploaded = end;

      // Create share permission
      if (fileId) {
        await createSharePermission(accessToken, fileId).catch(() => {});
        const updated = await getFileMetadata(accessToken, fileId);
        if (updated.webViewLink) webViewLink = updated.webViewLink;
        if (updated.webContentLink) webContentLink = updated.webContentLink;
      }

      if (onProgress) {
        onProgress({
          bytesUploaded,
          totalBytes,
          percentage: 100,
          uploadSpeed: 0,
          estimatedRemainingMs: 0,
        });
      }

      return {
        fileId,
        fileName: uniqueName,
        webViewLink,
        webContentLink,
        sizeBytes: totalBytes,
        folderId,
      };
    }

    if (result.statusCode === 308 || result.statusCode === 200) {
      bytesUploaded = end;

      if (onProgress) {
        const now = Date.now();
        const elapsed = (now - startTime) / 1000;
        const uploadSpeed = elapsed > 0 ? bytesUploaded / elapsed : 0;
        const remainingBytes = totalBytes - bytesUploaded;
        const estimatedRemainingMs = uploadSpeed > 0 ? (remainingBytes / uploadSpeed) * 1000 : 0;

        onProgress({
          bytesUploaded,
          totalBytes,
          percentage: Math.round((bytesUploaded / totalBytes) * 100),
          uploadSpeed,
          estimatedRemainingMs,
        });
      }
    } else if (result.statusCode >= 400) {
      throw new Error(`Upload failed at byte ${bytesUploaded}: HTTP ${result.statusCode}`);
    } else {
      // Unexpected status, continue
      bytesUploaded = end;
    }
  }

  throw new Error("Upload completed but no file metadata received");
}

async function createSharePermission(accessToken: string, fileId: string): Promise<void> {
  await httpsRequest({
    hostname: "www.googleapis.com",
    path: `/drive/v3/files/${fileId}/permissions`,
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  }, JSON.stringify({
    role: "reader",
    type: "anyone",
  }));
}

async function getFileMetadata(accessToken: string, fileId: string): Promise<{ webViewLink?: string; webContentLink?: string }> {
  const result = await httpsRequest({
    hostname: "www.googleapis.com",
    path: `/drive/v3/files/${fileId}?fields=webViewLink,webContentLink`,
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (result.statusCode === 200) {
    return JSON.parse(result.data);
  }
  return {};
}

// ---------------------------------------------------------------------------
// OAuth flow helpers
// ---------------------------------------------------------------------------

async function fetchUserEmail(accessToken: string): Promise<string | null> {
  try {
    const result = await httpsRequest({
      hostname: "www.googleapis.com",
      path: "/oauth2/v1/userinfo?alt=json",
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (result.statusCode === 200) {
      const info = JSON.parse(result.data);
      return info.email ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// IPC Handlers
// ---------------------------------------------------------------------------

export function registerGoogleDriveHandlers(mainWindow: BrowserWindow): void {
  // ── Connect (start OAuth flow) ─────────────────────────────────────────────
  ipcMain.handle("google-drive:connect", async () => {
    return new Promise<{ success: boolean; accountEmail?: string; error?: string }>(
      (resolve) => {
        void (async () => {
        try {
          const port = getValidPort();
          const client = getOAuthClient();
          // Passed explicitly to both generateAuthUrl and getToken rather than
          // assigned to `client.redirectUri`, which is private. OAuth requires
          // the two values to match exactly; threading one variable through both
          // calls makes that structural instead of conventional.
          const redirectUri = `http://localhost:${port}`;

          const authUrl = client.generateAuthUrl({
            access_type: "offline",
            scope: SCOPES,
            prompt: "consent",
            redirect_uri: redirectUri,
          });

          // Open the auth URL in the default browser
          await shell.openExternal(authUrl);

          // Start local HTTP server to catch the redirect
          const server = http.createServer(async (req, res) => {
            const parsedUrl = url.parse(req.url ?? "", true);
            const code = parsedUrl.query.code as string | undefined;

            if (!code) {
              res.writeHead(400, { "Content-Type": "text/html" });
              res.end(
                "<html><body><h2>Authentication Failed</h2><p>No authorization code received. Please try again.</p></body></html>"
              );
              server.close();
              resolve({ success: false, error: "No authorization code received" });
              return;
            }

            try {
              // Exchange code for tokens
              const { tokens } = await client.getToken({
                code,
                redirect_uri: redirectUri,
              });
              const accessToken = tokens.access_token!;

              // Fetch user email
              const email = await fetchUserEmail(accessToken);

              const storedTokens: StoredTokens = {
                access_token: tokens.access_token!,
                refresh_token: tokens.refresh_token ?? undefined,
                expiry_date: tokens.expiry_date!,
                scope: tokens.scope ?? SCOPES.join(" "),
                token_type: tokens.token_type ?? "Bearer",
                accountEmail: email ?? undefined,
              };

              saveTokens(storedTokens);

              // Send success response to browser
              res.writeHead(200, { "Content-Type": "text/html" });
              res.end(
                "<html><body style='font-family:sans-serif;text-align:center;padding:40px;'>" +
                  "<h2 style='color:#22c55e'>Connected!</h2>" +
                  "<p>Your Google account has been connected to ScreenRec.</p>" +
                  `<p style='color:#6b7280'>${email ?? ""}</p>` +
                  "<p>You may close this window.</p>" +
                  "</body></html>"
              );

              server.close();

              // Notify renderer
              mainWindow.webContents.send("google-drive:auth-status", {
                status: "connected",
                accountEmail: email ?? null,
              });

              resolve({ success: true, accountEmail: email ?? undefined });
            } catch (err) {
              res.writeHead(500, { "Content-Type": "text/html" });
              res.end(
                "<html><body><h2>Authentication Failed</h2><p>Failed to exchange authorization code.</p></body></html>"
              );
              server.close();
              resolve({
                success: false,
                error: err instanceof Error ? err.message : "Token exchange failed",
              });
            }
          });

          server.listen(port, "127.0.0.1", () => {
            console.log(`[GoogleDrive] OAuth server listening on port ${port}`);
          });

          // Timeout
          setTimeout(() => {
            try { server.close(); } catch { /* ignore */ }
            resolve({ success: false, error: "Authentication timed out" });
          }, OAUTH_TIMEOUT_MS);
        } catch (err) {
          resolve({
            success: false,
            error: err instanceof Error ? err.message : "Failed to start authentication",
          });
        }
        })();
      }
    );
  });

  // ── Disconnect ─────────────────────────────────────────────────────────────
  ipcMain.handle("google-drive:disconnect", async () => {
    clearTokens();
    mainWindow.webContents.send("google-drive:auth-status", {
      status: "disconnected",
      accountEmail: null,
    });
    return { success: true };
  });

  // ── Get status ─────────────────────────────────────────────────────────────
  ipcMain.handle("google-drive:get-status", async () => {
    const tokens = loadTokens();
    if (!tokens) {
      return { status: "disconnected", accountEmail: null };
    }

    const now = Date.now();
    if (tokens.expiry_date && tokens.expiry_date <= now + 5 * 60 * 1000) {
      // Token expired or about to expire
      const refreshed = await refreshAccessToken();
      if (!refreshed) {
        return { status: "expired", accountEmail: tokens.accountEmail ?? null };
      }
      return { status: "connected", accountEmail: refreshed.accountEmail ?? null };
    }

    return { status: "connected", accountEmail: tokens.accountEmail ?? null };
  });

  // ── Upload file ────────────────────────────────────────────────────────────
  ipcMain.handle(
    "google-drive:upload",
    async (
      _event,
      payload: { filePath: string; fileName: string }
    ): Promise<{ success: boolean; result?: UploadResultPayload; error?: string }> => {
      try {
        const { filePath, fileName } = payload;

        if (!fs.existsSync(filePath)) {
          return { success: false, error: "File not found" };
        }

        const abortController = new AbortController();
        currentUploadAbortController = abortController;

        const result = await uploadFile(
          filePath,
          fileName,
          (progress) => {
            mainWindow.webContents.send("google-drive:upload-progress", progress);
          },
          abortController.signal
        );

        currentUploadAbortController = null;

        // Save to recent uploads
        addRecentUpload({
          fileName: result.fileName,
          driveLink: result.webViewLink ?? "",
          fileId: result.fileId,
          uploadedAt: Date.now(),
          sizeBytes: result.sizeBytes,
        });

        return { success: true, result };
      } catch (err) {
        currentUploadAbortController = null;
        if (err instanceof Error && err.message === "Upload cancelled") {
          return { success: false, error: "Upload cancelled" };
        }
        return {
          success: false,
          error: err instanceof Error ? err.message : "Upload failed",
        };
      }
    }
  );

  // ── Cancel upload ──────────────────────────────────────────────────────────
  ipcMain.handle("google-drive:cancel-upload", async () => {
    if (currentUploadAbortController) {
      currentUploadAbortController.abort();
      currentUploadAbortController = null;
    }
    return { success: true };
  });

  // ── Open file in browser ───────────────────────────────────────────────────
  ipcMain.handle("google-drive:open-in-drive", async (_event, fileId: string) => {
    const driveUrl = `https://drive.google.com/file/d/${fileId}/view`;
    await shell.openExternal(driveUrl);
    return { success: true };
  });

  // ── Get recent uploads ─────────────────────────────────────────────────────
  ipcMain.handle("google-drive:get-recent-uploads", async () => {
    return getRecentUploads();
  });

  registerInstantShareHandlers(mainWindow);
}

// ---------------------------------------------------------------------------
// Instant share — upload the recording to Drive WHILE it is being recorded
// ---------------------------------------------------------------------------

type LiveUploadEntry = {
  upload: LiveDriveUpload;
  unwatch: () => void;
  fileName: string;
  shareUrl: string | null;
  /** Resolves once the Drive session is open (or failed to open). */
  started: Promise<unknown>;
};

const liveUploads = new Map<string, LiveUploadEntry>();

const liveRequest: HttpRequest = (req, body) => {
  const target = new url.URL(req.url);
  return httpsRequest(
    {
      hostname: target.hostname,
      path: target.pathname + target.search,
      method: req.method,
      headers: req.headers,
    },
    body
  );
};

async function readFileRange(filePath: string, start: number, end: number): Promise<Buffer> {
  const handle = await fs.promises.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(end - start);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, start + offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset < buffer.length) {
      throw new Error(`Recording file is shorter than expected (${start + offset} < ${end})`);
    }
    return buffer;
  } finally {
    await handle.close();
  }
}

function instantShareFileName(title?: string): string {
  const stamp = new Date().toISOString().replace("T", " ").slice(0, 16).replace(":", ".");
  const base = (title ?? "Screen recording").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Screen recording";
  return `${base} ${stamp}.webm`;
}

function registerInstantShareHandlers(mainWindow: BrowserWindow): void {
  const sendStatus = (sessionId: string, status: object) => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send("instant-share:status", { sessionId, ...status });
    }
  };

  ipcMain.handle(
    "instant-share:start",
    async (
      _event,
      payload: { sessionId: string; fileName?: string; title?: string }
    ): Promise<{ ok: true; fileId: string; shareUrl: string } | { ok: false; error: string }> => {
      const { sessionId } = payload;
      const fileName = payload.fileName ?? "screen.webm";
      const existing = liveUploads.get(sessionId);
      if (existing?.shareUrl) {
        return { ok: true, fileId: existing.upload.status.fileId ?? "", shareUrl: existing.shareUrl };
      }

      const filePath = recordingChunkFilePath(sessionId, fileName);
      const upload = new LiveDriveUpload(
        instantShareFileName(payload.title),
        {
          request: liveRequest,
          getAccessToken: getValidAccessToken,
          getFolderId: findOrCreateScreenRecFolder,
          readRange: (start, end) => readFileRange(filePath, start, end),
        },
        (status) => sendStatus(sessionId, status)
      );
      // Watch before the first chunk can land so no growth is missed.
      const unwatch = watchChunkFile(sessionId, fileName, (size) => upload.notifyGrowth(size));
      const startPromise = upload.start();
      const entry: LiveUploadEntry = {
        upload,
        unwatch,
        fileName,
        shareUrl: null,
        started: startPromise.catch(() => undefined),
      };
      liveUploads.set(sessionId, entry);

      try {
        const started = await startPromise;
        entry.shareUrl = started.shareUrl;
        return { ok: true, ...started };
      } catch (error) {
        unwatch();
        liveUploads.delete(sessionId);
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }
  );

  ipcMain.handle(
    "instant-share:finish",
    async (
      _event,
      sessionId: string
    ): Promise<
      | { ok: true; result: { fileId: string; fileName: string; shareUrl: string; sizeBytes: number } }
      | { ok: false; error: string; shareUrl?: string | null }
    > => {
      const entry = liveUploads.get(sessionId);
      if (!entry) return { ok: false, error: "This recording isn't being shared" };
      // A very short take can stop before the Drive session finished opening.
      await entry.started;
      if (!liveUploads.has(sessionId)) {
        return { ok: false, error: "Couldn't start the Google Drive upload" };
      }

      // The link is known up front — put it on the clipboard right away.
      if (entry.shareUrl) clipboard.writeText(entry.shareUrl);

      try {
        const filePath = recordingChunkFilePath(sessionId, entry.fileName);
        const { size } = await fs.promises.stat(filePath);
        const result = await entry.upload.finish(size);
        addRecentUpload({
          fileName: result.fileName,
          driveLink: result.shareUrl,
          fileId: result.fileId,
          uploadedAt: Date.now(),
          sizeBytes: result.sizeBytes,
        });
        return {
          ok: true,
          result: {
            fileId: result.fileId,
            fileName: result.fileName,
            shareUrl: result.shareUrl,
            sizeBytes: result.sizeBytes,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          shareUrl: entry.shareUrl,
        };
      } finally {
        entry.unwatch();
        liveUploads.delete(sessionId);
        forgetChunkFile(sessionId, entry.fileName);
      }
    }
  );

  ipcMain.handle("instant-share:cancel", async (_event, sessionId: string) => {
    const entry = liveUploads.get(sessionId);
    if (!entry) return { ok: true };
    entry.unwatch();
    liveUploads.delete(sessionId);
    await entry.upload.cancel();
    return { ok: true };
  });

  ipcMain.handle("instant-share:copy-link", async (_event, link: string) => {
    if (typeof link === "string" && link.startsWith("https://drive.google.com/")) {
      clipboard.writeText(link);
      return { ok: true };
    }
    return { ok: false };
  });
}
