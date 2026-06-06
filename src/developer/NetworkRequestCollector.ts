import type { NetworkRequestEntry } from "./types";

let reqCounter = 0;

export class NetworkRequestCollector {
  private requests: NetworkRequestEntry[] = [];
  private startTime = 0;
  private active = false;
  private origFetch: typeof fetch | null = null;
  private origXHROpen: typeof XMLHttpRequest.prototype.open | null = null;
  private origXHRSend: typeof XMLHttpRequest.prototype.send | null = null;

  start(): void {
    this.startTime = Date.now();
    this.requests = [];
    this.active = true;
    this.interceptFetch();
    this.interceptXHR();
  }

  stop(): NetworkRequestEntry[] {
    this.active = false;
    this.restoreFetch();
    this.restoreXHR();
    return [...this.requests];
  }

  reset(): void {
    this.requests = [];
    this.startTime = 0;
    if (this.active) {
      this.restoreFetch();
      this.restoreXHR();
      this.active = false;
    }
  }

  getRequests(): NetworkRequestEntry[] {
    return [...this.requests];
  }

  private addRequest(entry: Omit<NetworkRequestEntry, "id" | "timestamp">): void {
    if (!this.active) return;
    this.requests.push({
      id: `req_${String(++reqCounter).padStart(3, "0")}`,
      timestamp: Date.now() - this.startTime,
      ...entry,
    });
  }

  private interceptFetch(): void {
    this.origFetch = window.fetch;
    const self = this;
    window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
      const startTime = Date.now();
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method?.toUpperCase() || "GET";
      try {
        const response = await self.origFetch!.call(window, input, init);
        self.addRequest({
          method,
          url,
          status: response.status,
          duration: Date.now() - startTime,
        });
        return response;
      } catch (err) {
        self.addRequest({
          method,
          url,
          status: 0,
          duration: Date.now() - startTime,
          error: String(err),
        });
        throw err;
      }
    };
  }

  private interceptXHR(): void {
    this.origXHROpen = XMLHttpRequest.prototype.open;
    this.origXHRSend = XMLHttpRequest.prototype.send;
    const self = this;

    XMLHttpRequest.prototype.open = function (
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null
    ) {
      (this as unknown as Record<string, unknown>)._reqMethod = method;
      (this as unknown as Record<string, unknown>)._reqUrl = String(url);
      (this as unknown as Record<string, unknown>)._reqStart = Date.now();
      return self.origXHROpen!.call(this, method, url, async ?? true, username, password);
    };

    XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
      const xhr = this;
      const method = ((xhr as unknown as Record<string, unknown>)._reqMethod as string) || "GET";
      const url = ((xhr as unknown as Record<string, unknown>)._reqUrl as string) || "";
      const start = ((xhr as unknown as Record<string, unknown>)._reqStart as number) || Date.now();

      xhr.addEventListener("loadend", () => {
        self.addRequest({
          method,
          url,
          status: xhr.status,
          duration: Date.now() - start,
        });
      });

      xhr.addEventListener("error", () => {
        self.addRequest({
          method,
          url,
          status: 0,
          duration: Date.now() - start,
          error: "XHR request failed",
        });
      });

      return self.origXHRSend!.call(this, body);
    };
  }

  private restoreFetch(): void {
    if (this.origFetch) {
      window.fetch = this.origFetch;
      this.origFetch = null;
    }
  }

  private restoreXHR(): void {
    if (this.origXHROpen) {
      XMLHttpRequest.prototype.open = this.origXHROpen;
      this.origXHROpen = null;
    }
    if (this.origXHRSend) {
      XMLHttpRequest.prototype.send = this.origXHRSend;
      this.origXHRSend = null;
    }
  }
}
