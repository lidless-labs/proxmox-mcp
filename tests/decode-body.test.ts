import { describe, expect, it } from "vitest";
import { deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { decodeBody } from "../src/proxmox-client.ts";

const json = Buffer.from(JSON.stringify({ data: ["line"] }));

describe("decodeBody", () => {
  it("returns an empty gzip body unchanged instead of failing", () => {
    expect(decodeBody(Buffer.alloc(0), "gzip").length).toBe(0);
  });

  it("decodes gzip, x-gzip, zlib deflate and raw deflate", () => {
    expect(decodeBody(gzipSync(json), "gzip").equals(json)).toBe(true);
    expect(decodeBody(gzipSync(json), " X-GZIP ").equals(json)).toBe(true);
    expect(decodeBody(deflateSync(json), "deflate").equals(json)).toBe(true);
    expect(decodeBody(deflateRawSync(json), "deflate").equals(json)).toBe(true);
  });

  it("undoes stacked encodings in reverse order", () => {
    expect(decodeBody(gzipSync(deflateSync(json)), "deflate, gzip").equals(json)).toBe(true);
  });

  it("passes identity and missing encodings through", () => {
    expect(decodeBody(json, "identity").equals(json)).toBe(true);
    expect(decodeBody(json, undefined).equals(json)).toBe(true);
  });

  it("refuses a decompression bomb", () => {
    const bomb = gzipSync(Buffer.alloc(32 * 1024 * 1024));
    expect(() => decodeBody(bomb, "gzip")).toThrow();
  });

  it("rejects an unsupported encoding", () => {
    expect(() => decodeBody(json, "br")).toThrow(/unsupported content-encoding: br/);
  });
});
