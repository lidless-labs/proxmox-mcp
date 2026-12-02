import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { request } from "node:https";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { ProxmoxClient } from "../src/proxmox-client.ts";

vi.mock("node:https", () => ({ request: vi.fn() }));

const limit = 16 * 1024 * 1024;
const body = '{"data":"café"}';
const location = "https://redirect.example.test/next";

function client(tlsInsecure = false) {
  return new ProxmoxClient({
    url: "https://pve.example.test",
    tokenId: "u@pam!t",
    tokenSecret: "s",
    tlsInsecure,
  });
}

function mockHttps(statusCode: number, headers: Record<string, string>, chunks: Buffer[]) {
  const response = Object.assign(Readable.from(chunks), { statusCode, headers, complete: false });
  response.once("end", () => { response.complete = true; });
  const req = Object.assign(new EventEmitter(), {
    destroy: vi.fn((error?: Error) => {
      response.destroy();
      queueMicrotask(() => {
        if (error) req.emit("error", error);
        req.emit("close");
      });
    }),
    end: vi.fn(),
  });
  vi.mocked(request).mockImplementationOnce((_url, _options, callback) => {
    if (callback) queueMicrotask(() => callback(response as unknown as IncomingMessage));
    return req as unknown as ClientRequest;
  });
  return req;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("reads in-limit fetch content across UTF-8 chunk boundaries", async () => {
  const bytes = Buffer.from(body);
  const split = bytes.indexOf(0xc3) + 1;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, split));
      controller.enqueue(bytes.subarray(split));
      controller.close();
    },
  }))));

  await expect(client().get("/version")).resolves.toBe("café");
});

it("cancels fetch streaming when decoded bytes exceed the limit", async () => {
  const cancel = vi.fn();
  const fetchMock = vi.fn(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(limit));
      controller.enqueue(new Uint8Array(1));
    },
    cancel,
  }), { headers: { "content-length": "100", "content-encoding": "gzip" } }));
  vi.stubGlobal("fetch", fetchMock);

  await expect(client().get("/version", { timeoutMs: 250 }))
    .rejects.toThrow("response exceeded size limit");
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([
  [200, /response exceeded size limit.*outcome is unknown/],
  [400, /Proxmox 400: response exceeded size limit/],
])("does not resend a POST when the HTTP %i response exceeds the limit", async (status, message) => {
  const cancel = vi.fn();
  const fetchMock = vi.fn(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(limit));
      controller.enqueue(new Uint8Array(1));
    },
    cancel,
  }), { status }));
  vi.stubGlobal("fetch", fetchMock);

  await expect(client().post("/fixture", { fixture: true })).rejects.toThrow(message);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
});

it("preserves a redirect status on a write without resending", async () => {
  const fetchMock = vi.fn(async () => new Response(null, { status: 307, headers: { location } }));
  vi.stubGlobal("fetch", fetchMock);

  await expect(client().post("/fixture", { fixture: true }))
    .rejects.toMatchObject({ status: 307, message: "Proxmox 307: redirects are not allowed" });
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("disables fetch redirect following and cancels the redirect body", async () => {
  const cancel = vi.fn();
  const fetchMock = vi.fn(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from("redirect"));
    },
    cancel,
  }), { status: 307, headers: { location } }));
  vi.stubGlobal("fetch", fetchMock);

  await expect(client().get("/version", { timeoutMs: 250 }))
    .rejects.toThrow("Proxmox 307: redirects are not allowed");
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    "https://pve.example.test/api2/json/version",
    expect.objectContaining({ redirect: "manual" }),
  );
  expect(cancel).toHaveBeenCalledOnce();
});

it("decodes in-limit HTTPS content", async () => {
  mockHttps(200, { "content-encoding": "gzip" }, [gzipSync(body)]);

  await expect(client(true).get("/version")).resolves.toBe("café");
});

it("destroys the HTTPS request when streamed bytes exceed the limit", async () => {
  const req = mockHttps(200, {}, [Buffer.alloc(limit), Buffer.alloc(1)]);

  await expect(client(true).get("/version", { retry: false }))
    .rejects.toThrow("response exceeded size limit");
  expect(req.destroy).toHaveBeenCalledOnce();
});

it("rejects HTTPS redirects before decoding the body or issuing another request", async () => {
  const req = mockHttps(302, { location, "content-encoding": "gzip" }, [Buffer.from("redirect")]);

  await expect(client(true).get("/version", { retry: false }))
    .rejects.toThrow("Proxmox 302: redirects are not allowed");
  expect(request).toHaveBeenCalledOnce();
  expect(req.destroy).toHaveBeenCalledOnce();
});
