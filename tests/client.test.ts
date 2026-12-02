import { describe, it, expect, afterEach, vi } from "vitest";
import { startFakeProxmox, FakeProxmox } from "./fake-proxmox.ts";
import { ProxmoxClient, ProxmoxClientError, ProxmoxUnreachableError } from "../src/proxmox-client.ts";

let fake: FakeProxmox | null = null;
afterEach(async () => { if (fake) await fake.close(); fake = null; });

describe("ProxmoxClient", () => {
  describe.each(["post", "put", "delete"] as const)("%s transport failures", (method) => {
    it.each([
      {
        failure: "connection reset",
        fetchResponse: async () => { throw new Error("connection reset"); },
        message: "connection reset",
      },
      {
        failure: "response body read",
        fetchResponse: async () => new Response(new ReadableStream({
          start(controller) {
            controller.error(new Error("response body dropped"));
          },
        })),
        message: "response body dropped",
      },
      {
        failure: "timeout",
        fetchResponse: () => new Promise<never>(() => {}),
        message: "request timed out after 250 ms",
      },
    ])("does not send or schedule a retry after $failure", async ({ fetchResponse, message }) => {
      vi.useFakeTimers();
      const scheduleTimeout = vi.spyOn(globalThis, "setTimeout");
      const fetchMock = vi.fn(fetchResponse);
      vi.stubGlobal("fetch", fetchMock);
      try {
        const client = new ProxmoxClient(
          { url: "https://pve.example:8006", tokenId: "u@pam!t", tokenSecret: "secret", tlsInsecure: false },
          { requestTimeoutMs: 250, retryDelayMs: 5 },
        );
        const result = method === "delete" ? client.delete("/resource") : client[method]("/resource", {});
        const outcome = result.catch((error: unknown) => error);

        await vi.runAllTimersAsync();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(scheduleTimeout).toHaveBeenCalledTimes(1);
        expect(scheduleTimeout).toHaveBeenCalledWith(expect.any(Function), 250);
        expect(vi.getTimerCount()).toBe(0);
        const error = await outcome;
        expect(error).toBeInstanceOf(ProxmoxUnreachableError);
        expect(error).toHaveProperty(
          "message",
          `Proxmox unreachable: ${message}; outcome is unknown, check proxmox_recent_tasks before retrying`,
        );
      } finally {
        vi.unstubAllGlobals();
        scheduleTimeout.mockRestore();
        vi.useRealTimers();
      }
    });
  });

  it.each([
    { status: 400, errorType: ProxmoxClientError, message: "Proxmox 400: invalid input", attempts: 1 },
    { status: 503, errorType: ProxmoxUnreachableError, message: "Proxmox unreachable: HTTP 503", attempts: 2 },
  ])("preserves the write behavior for a resolved HTTP $status", async ({ status, errorType, message, attempts }) => {
    fake = await startFakeProxmox([
      { method: "POST", path: "/api2/json/resource", status, body: { message: "invalid input" } },
    ]);
    const client = new ProxmoxClient(
      { url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "secret", tlsInsecure: false },
      { retryDelayMs: 5 },
    );

    const result = client.post("/resource", {});
    await expect(result).rejects.toBeInstanceOf(errorType);
    await expect(result).rejects.toHaveProperty("message", message);
    expect(fake.requests).toHaveLength(attempts);
  });

  it.each([
    { transport: "fetch", tlsInsecure: false },
    { transport: "insecure TLS", tlsInsecure: true },
  ])("times out stalled headers with $transport and retries GET once", async ({ tlsInsecure }) => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 200, body: null, stall: "before-headers" },
    ], tlsInsecure);
    const c = new ProxmoxClient(
      { url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "secret", tlsInsecure },
      { requestTimeoutMs: 250, retryDelayMs: 10 },
    );
    const started = Date.now();
    await expect(c.get("/version")).rejects.toThrow("timed out after 250 ms");
    expect(Date.now() - started).toBeLessThan(2000);
    expect(fake.requests).toHaveLength(2);
  });

  it.each([
    { transport: "fetch", tlsInsecure: false },
    { transport: "insecure TLS", tlsInsecure: true },
  ])("times out a stalled response body with $transport", async ({ tlsInsecure }) => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 200, body: null, stall: "body" },
    ], tlsInsecure);
    const c = new ProxmoxClient(
      { url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "secret", tlsInsecure },
      { requestTimeoutMs: 250, retryDelayMs: 10 },
    );
    await expect(c.get("/version")).rejects.toThrow("timed out after 250 ms");
    expect(fake.requests).toHaveLength(2);
  });

  it("does not retry a timed-out POST and explains the unknown outcome", async () => {
    fake = await startFakeProxmox([
      { method: "POST", path: "/api2/json/nodes/pve/lxc", status: 200, body: null, stall: "before-headers" },
    ]);
    const c = new ProxmoxClient(
      { url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "secret", tlsInsecure: false },
      { requestTimeoutMs: 250, retryDelayMs: 5 },
    );
    const error = await c.post("/nodes/pve/lxc", { vmid: 100 }).then(
      () => { throw new Error("expected POST request to time out"); },
      (reason: unknown) => reason as Error,
    );
    expect(error).toBeInstanceOf(ProxmoxUnreachableError);
    expect(error.message).toMatch(/timed out after 250 ms.*outcome is unknown.*proxmox_recent_tasks/i);
    expect(error.message).not.toContain("secret");
    expect(error.message).not.toContain(fake.baseUrl);
    expect(fake.requests).toHaveLength(1);
  });

  it("does not retry a timed-out DELETE", async () => {
    fake = await startFakeProxmox([
      { method: "DELETE", path: "/api2/json/nodes/pve/lxc/100", status: 200, body: null, stall: "before-headers" },
    ]);
    const c = new ProxmoxClient(
      { url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "secret", tlsInsecure: false },
      { requestTimeoutMs: 250, retryDelayMs: 5 },
    );
    await expect(c.delete("/nodes/pve/lxc/100")).rejects.toThrow(/outcome is unknown.*proxmox_recent_tasks/i);
    expect(fake.requests).toHaveLength(1);
  });

  it("reports a dropped insecure-TLS response body as a connection failure", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 200, body: null, stall: "drop-body" },
    ], true);
    const c = new ProxmoxClient(
      { url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "secret", tlsInsecure: true },
      { requestTimeoutMs: 500, retryDelayMs: 5 },
    );
    const started = Date.now();
    const error = await c.get("/version").then(
      () => { throw new Error("expected response body to be dropped"); },
      (reason: unknown) => reason as Error,
    );
    expect(error).toBeInstanceOf(ProxmoxUnreachableError);
    expect(error.message).not.toContain("timed out after");
    expect(Date.now() - started).toBeLessThan(400);
    expect(fake.requests).toHaveLength(2);
  });

  it("sends PVEAPIToken auth header", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 200, body: { data: { version: "9.1.6" } } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "secret", tlsInsecure: false });
    const r = await c.get<{ version: string }>("/version");
    expect(r.version).toBe("9.1.6");
    expect(fake.requests[0].authHeader).toBe("PVEAPIToken=u@pam!t=secret");
  });

  it("strips PVE data envelope", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/cluster/resources", status: 200, body: { data: [{ vmid: 100 }, { vmid: 101 }] } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });
    const r = await c.get<unknown[]>("/cluster/resources");
    expect(Array.isArray(r)).toBe(true);
    expect(r).toHaveLength(2);
  });

  it("throws ProxmoxClientError on 401", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 401, body: { message: "auth fail" } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "x", tokenSecret: "y", tlsInsecure: false });
    await expect(c.get("/version")).rejects.toThrow(ProxmoxClientError);
  });

  it("retries once on 5xx then throws Unreachable", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 502, body: { message: "bad gw" } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "x", tokenSecret: "y", tlsInsecure: false }, { retryDelayMs: 5 });
    await expect(c.get("/version")).rejects.toThrow(ProxmoxUnreachableError);
    expect(fake.requests).toHaveLength(2);
  });

  it("preserves non-transient 5xx Proxmox error messages", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 501, body: { message: "feature unavailable" } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "x", tokenSecret: "y", tlsInsecure: false });
    await expect(c.get("/version")).rejects.toThrow("feature unavailable");
    expect(fake.requests).toHaveLength(1);
  });

  it("form-encodes empty POST body with correct content-type", async () => {
    fake = await startFakeProxmox([
      { method: "POST", path: "/api2/json/nodes/pve/lxc/100/status/start", status: 200, body: { data: "UPID:..." } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });
    await c.post("/nodes/pve/lxc/100/status/start", {});
    expect(fake.requests[0].method).toBe("POST");
    expect(fake.requests[0].body).toBe("");
    expect(fake.requests[0].contentType).toBe("application/x-www-form-urlencoded");
  });

  it("form-encodes multi-key POST body as k1=v1&k2=v2", async () => {
    fake = await startFakeProxmox([
      { method: "POST", path: "/api2/json/nodes/pve/qemu/200/snapshot", status: 200, body: { data: "UPID:..." } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });
    await c.post("/nodes/pve/qemu/200/snapshot", { snapname: "pre-upgrade", description: "manual snap", vmstate: 0 });
    expect(fake.requests[0].contentType).toBe("application/x-www-form-urlencoded");
    const parsed = new URLSearchParams(fake.requests[0].body);
    expect(parsed.get("snapname")).toBe("pre-upgrade");
    expect(parsed.get("description")).toBe("manual snap");
    expect(parsed.get("vmstate")).toBe("0");
  });

  it("uses insecure TLS fallback when tlsInsecure:true on https url", () => {
    const c = new ProxmoxClient({ url: "https://pve.example:8006", tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: true });
    expect(c.usesInsecureTls).toBe(true);
  });

  it("does not use insecure TLS fallback when tlsInsecure:false", () => {
    const c = new ProxmoxClient({ url: "https://pve.example:8006", tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });
    expect(c.usesInsecureTls).toBe(false);
  });

  it("does not use insecure TLS fallback for http:// even when tlsInsecure:true", () => {
    const c = new ProxmoxClient({ url: "http://pve.example:8006", tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: true });
    expect(c.usesInsecureTls).toBe(false);
  });

  it("DELETE method uses correct HTTP verb", async () => {
    fake = await startFakeProxmox([
      { method: "DELETE", path: "/api2/json/nodes/pve/lxc/100", status: 200, body: { data: "UPID:..." } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });
    await c.delete("/nodes/pve/lxc/100");
    expect(fake.requests[0].method).toBe("DELETE");
  });

  it("PUT method form-encodes body with correct verb + content-type", async () => {
    fake = await startFakeProxmox([
      { method: "PUT", path: "/api2/json/nodes/pve/qemu/100/config", status: 200, body: { data: null } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });
    await c.put("/nodes/pve/qemu/100/config", { cores: 4, memory: 2048 });
    expect(fake.requests[0].method).toBe("PUT");
    expect(fake.requests[0].contentType).toBe("application/x-www-form-urlencoded");
    const parsed = new URLSearchParams(fake.requests[0].body);
    expect(parsed.get("cores")).toBe("4");
    expect(parsed.get("memory")).toBe("2048");
  });

  it("does not leak token in thrown error messages", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 401, body: { message: "unauthorized" } },
    ]);
    const c = new ProxmoxClient({ url: fake.baseUrl, tokenId: "u@pam!t", tokenSecret: "super-secret", tlsInsecure: false });
    try {
      await c.get("/version");
    } catch (e) {
      expect((e as Error).message).not.toContain("super-secret");
      expect((e as Error).message).not.toContain("PVEAPIToken=u@pam!t=super-secret");
    }
  });
});
