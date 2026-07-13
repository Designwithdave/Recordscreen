import { nativeBridge } from "@/lib/nativeBridge";

export type AuthState =
  | { status: "disconnected" }
  | { status: "connecting" }
  | { status: "connected"; accountEmail: string }
  | { status: "expired"; accountEmail?: string }
  | { status: "error"; message: string };

export class GoogleAuthService {
  async connect(): Promise<AuthState> {
    const result = await nativeBridge.googleDriveConnect();
    if (result.success && result.accountEmail) {
      return { status: "connected", accountEmail: result.accountEmail };
    }
    if (result.error) {
      return { status: "error", message: result.error };
    }
    return { status: "error", message: "Failed to connect" };
  }

  async disconnect(): Promise<void> {
    await nativeBridge.googleDriveDisconnect();
  }

  async getStatus(): Promise<AuthState> {
    const result = await nativeBridge.googleDriveGetStatus();
    switch (result.status) {
      case "connected":
        return { status: "connected", accountEmail: result.accountEmail ?? "" };
      case "expired":
        return { status: "expired", accountEmail: result.accountEmail ?? undefined };
      case "disconnected":
      default:
        return { status: "disconnected" };
    }
  }
}

export const googleAuthService = new GoogleAuthService();
