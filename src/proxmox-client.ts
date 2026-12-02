import { request as httpsRequest } from "node:https";
import { gunzipSync, inflateRawSync, inflateSync } from "node:zlib";

// Response bounds are well above the tool output cap.
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_DECODED_BYTES = 16 * 1024 * 1024;

export function decodeBody(body: Buffer, header: string | undefined): Buffer {
  if (body.length === 0 || !header) return body;
  // Content-Encoding lists codings in the order applied, so undo them in reverse.
  const codings = header.split(",").map((value) => value.trim().toLowerCase()).filter(Boolean).reverse();
  let decoded = body;
  for (const coding of codings) {
    if (coding === "identity") continue;
    if (coding === "gzip" || coding === "x-gzip") {
      decoded = gunzipSync(decoded, { maxOutputLength: MAX_DECODED_BYTES });
    } else if (coding === "deflate") {
      try {
        decoded = inflateSync(decoded, { maxOutputLength: MAX_DECODED_BYTES });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "Z_DATA_ERROR") throw error;
        decoded = inflateRawSync(decoded, { maxOutputLength: MAX_DECODED_BYTES });
      }
    } else {
      throw new Error(`unsupported content-encoding: ${coding}`);
    }
  }
  return decoded;
}

export interface ProxmoxClientOptions {
  retryDelayMs?: number;
  requestTimeoutMs?: number;
}

export interface ProxmoxRequestOptions {
  timeoutMs?: number;
  retry?: boolean;
}

export class ProxmoxClientError extends Error {
  constructor(public status: number, message: string) {
    super(`Proxmox ${status}: ${message}`);
    this.name = "ProxmoxClientError";
  }
}

export class ProxmoxUnreachableError extends Error {
  constructor(cause: string) {
    super(`Proxmox unreachable: ${cause}`);
    this.name = "ProxmoxUnreachableError";
  }
}

const UNKNOWN_WRITE_OUTCOME = "; outcome is unknown, check proxmox_recent_tasks before retrying";
const RESPONSE_LIMIT_MESSAGE = "response exceeded size limit";

class WriteTransportError extends ProxmoxUnreachableError {}
class ResponseLimitError extends ProxmoxUnreachableError {
  constructor(writeOutcome = "") {
    super(RESPONSE_LIMIT_MESSAGE + writeOutcome);
    this.name = "ResponseLimitError";
  }
}

export interface ClientInstanceConfig {
  url: string;
  tokenId: string;
  tokenSecret: string;
  tlsInsecure: boolean;
}

export class ProxmoxClient {
  private authHeader: string;
  private retryDelayMs: number;
  readonly requestTimeoutMs: number;
  usesInsecureTls: boolean;

  constructor(private cfg: ClientInstanceConfig, opts: ProxmoxClientOptions = {}) {
    this.authHeader = `PVEAPIToken=${cfg.tokenId}=${cfg.tokenSecret}`;
    this.retryDelayMs = opts.retryDelayMs ?? 1000;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 30000;
    this.usesInsecureTls = cfg.tlsInsecure && cfg.url.startsWith("https://");
  }

  async get<T = unknown>(path: string, options?: ProxmoxRequestOptions): Promise<T> {
    return this.request<T>("GET", path, undefined, options);
  }

  async post<T = unknown>(path: string, body: unknown): Promise<T> {
    return this.request<T>("POST", path, body);
  }

  async put<T = unknown>(path: string, body: unknown): Promise<T> {
    return this.request<T>("PUT", path, body);
  }

  async delete<T = unknown>(path: string): Promise<T> {
    return this.request<T>("DELETE", path);
  }

  private async request<T>(method: string, path: string, body?: unknown, options?: ProxmoxRequestOptions): Promise<T> {
    const url = this.cfg.url + "/api2/json" + path;
    const headers: Record<string, string> = { authorization: this.authHeader };
    let bodyStr: string | undefined;
    if (body !== undefined) {
      // PVE API rejects application/json on POST/PUT - it requires form-encoded bodies.
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const form = new URLSearchParams();
        for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
          if (v === undefined || v === null) continue;
          // PVE encodes array params as repeated keys (e.g. guest-agent exec
          // `command`), not a single JSON blob.
          if (Array.isArray(v)) {
            for (const item of v) {
              if (item === undefined || item === null) continue;
              form.append(k, typeof item === "object" ? JSON.stringify(item) : String(item));
            }
            continue;
          }
          form.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
        }
        headers["content-type"] = "application/x-www-form-urlencoded";
        bodyStr = form.toString();
      } else {
        headers["content-type"] = "application/json";
        bodyStr = JSON.stringify(body);
      }
    }
    let lastErr: unknown;
    const requestTimeoutMs = options?.timeoutMs ?? this.requestTimeoutMs;
    const maxAttempts = options?.retry === false ? 1 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const controller = new AbortController();
      let timedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            timedOut = true;
            controller.abort();
            reject(new Error("request deadline exceeded"));
          }, requestTimeoutMs);
        });
        return await Promise.race([
          this.requestAttempt<T>(url, method, headers, bodyStr, controller.signal),
          deadline,
        ]);
      } catch (e) {
        if (e instanceof ProxmoxClientError) throw e;
        if (e instanceof ResponseLimitError) {
          throw method === "GET" ? e : new ResponseLimitError(UNKNOWN_WRITE_OUTCOME);
        }
        if (timedOut) {
          const writeOutcome = method === "GET" ? "" : UNKNOWN_WRITE_OUTCOME;
          lastErr = new ProxmoxUnreachableError(`request timed out after ${requestTimeoutMs} ms${writeOutcome}`);
          if (method !== "GET" || attempt > 0) throw lastErr;
        } else if (e instanceof ProxmoxUnreachableError) {
          lastErr = e;
          if (e instanceof WriteTransportError || attempt > 0) throw e;
        } else {
          lastErr = new ProxmoxUnreachableError((e as Error).message);
          if (attempt > 0) throw lastErr;
        }
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
      }
      if (attempt + 1 < maxAttempts) await sleep(this.retryDelayMs);
    }
    throw lastErr ?? new ProxmoxUnreachableError("unknown");
  }

  private async requestAttempt<T>(
    url: string,
    method: string,
    headers: Record<string, string>,
    body: string | undefined,
    signal: AbortSignal,
  ): Promise<T> {
    let status: number;
    let gatewayError: ProxmoxUnreachableError | undefined;
    let text = "";
    try {
      const res = await this.fetchUrl(url, method, headers, body, signal);
      status = res.status;
      if ([502, 503, 504].includes(status)) {
        gatewayError = new ProxmoxUnreachableError(`HTTP ${status}`);
      } else {
        text = await res.text();
      }
    } catch (error) {
      if (error instanceof ProxmoxClientError || error instanceof ResponseLimitError || method === "GET") throw error;
      const reason = error instanceof Error ? error.message : String(error);
      throw new WriteTransportError(reason + UNKNOWN_WRITE_OUTCOME);
    }
    if (gatewayError) throw gatewayError;
    if (status >= 200 && status < 300) {
      if (!text) return undefined as T;
      const parsed = JSON.parse(text);
      return (parsed && typeof parsed === "object" && "data" in parsed ? parsed.data : parsed) as T;
    }
    let msg = text;
    try { msg = (JSON.parse(text) as { message?: string }).message ?? text; } catch {}
    throw new ProxmoxClientError(status, msg);
  }

  private async fetchUrl(
    url: string,
    method: string,
    headers: Record<string, string>,
    body?: string,
    signal?: AbortSignal,
  ): Promise<{ status: number; text(): Promise<string> }> {
    if (!this.usesInsecureTls) {
      const res = await fetch(url, { method, headers, body, signal, redirect: "manual" });
      if (isRedirect(res.status)) {
        void res.body?.cancel().catch(() => {});
        throw new ProxmoxClientError(res.status, "redirects are not allowed");
      }
      return { status: res.status, text: () => readFetchBody(res.body, res.status) };
    }
    return nodeRequest(url, method, headers, body, false, signal);
  }
}

function sleep(ms: number) { return new Promise<void>((r) => setTimeout(r, ms)); }

function isRedirect(status: number): boolean {
  return [301, 302, 303, 307, 308].includes(status);
}

function responseLimitError(status: number): ProxmoxClientError | ResponseLimitError {
  if (status >= 200 && status < 300) return new ResponseLimitError();
  return new ProxmoxClientError(status, RESPONSE_LIMIT_MESSAGE);
}

async function readFetchBody(body: Response["body"], status: number): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      // Fetch exposes decoded bytes, regardless of Content-Encoding.
      received += value.byteLength;
      if (received > MAX_DECODED_BYTES) {
        void reader.cancel().catch(() => {});
        throw responseLimitError(status);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks, received));
}

function nodeRequest(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | undefined,
  rejectUnauthorized: boolean,
  signal?: AbortSignal,
): Promise<{ status: number; text(): Promise<string> }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const requestHeaders = { ...headers };
    if (body !== undefined && requestHeaders["content-length"] === undefined) {
      requestHeaders["content-length"] = String(Buffer.byteLength(body, "utf8"));
    }
    const req = httpsRequest(
      parsed,
      { method, headers: requestHeaders, rejectUnauthorized },
      (res) => {
        const status = res.statusCode ?? 0;
        res.on("error", reject);
        if (isRedirect(status)) {
          reject(new ProxmoxClientError(status, "redirects are not allowed"));
          req.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let received = 0;
        res.on("close", () => {
          if (!res.complete) reject(new Error("response closed before completion"));
        });
        res.on("data", (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_RESPONSE_BYTES) {
            reject(responseLimitError(status));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const text = decodeBody(Buffer.concat(chunks), res.headers["content-encoding"]).toString("utf8");
            resolve({
              status,
              text: async () => text,
            });
          } catch (error) {
            // zlib reports maxOutputLength overflow with ERR_BUFFER_TOO_LARGE.
            reject((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE"
              ? responseLimitError(status)
              : error);
          }
        });
      },
    );
    req.on("error", reject);
    const abort = () => req.destroy(new Error("request aborted"));
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    req.on("close", () => signal?.removeEventListener("abort", abort));
    if (body !== undefined) req.write(body);
    req.end();
  });
}
