// content-guard: allow private-ipv4 file
import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { checkHostKey } from "../src/known-hosts.ts";

const KEY_A = Buffer.from("host-key-blob-A");
const KEY_B = Buffer.from("host-key-blob-B");
const b64 = (b: Buffer) => b.toString("base64");

describe("checkHostKey", () => {
  it("trusts an exact host and key match", () => {
    const file = `192.0.2.10 ssh-ed25519 ${b64(KEY_A)}\n`;
    expect(checkHostKey(file, "192.0.2.10", 22, KEY_A)).toEqual({ status: "trusted" });
  });

  it("reports unknown when the host has no entry", () => {
    const file = `192.0.2.11 ssh-ed25519 ${b64(KEY_A)}\n`;
    expect(checkHostKey(file, "192.0.2.10", 22, KEY_A)).toEqual({ status: "unknown" });
    expect(checkHostKey("", "192.0.2.10", 22, KEY_A)).toEqual({ status: "unknown" });
  });

  it("reports changed when the host is known with a different key", () => {
    const file = `192.0.2.10 ssh-ed25519 ${b64(KEY_B)}\n`;
    expect(checkHostKey(file, "192.0.2.10", 22, KEY_A)).toEqual({ status: "changed" });
  });

  it("matches comma lists, wildcards and negation", () => {
    const file = [
      `pve1,192.0.2.10 ssh-ed25519 ${b64(KEY_A)}`,
      `vm-*,!vm-bad ssh-ed25519 ${b64(KEY_B)}`,
    ].join("\n");
    expect(checkHostKey(file, "pve1", 22, KEY_A).status).toBe("trusted");
    expect(checkHostKey(file, "vm-7", 22, KEY_B).status).toBe("trusted");
    expect(checkHostKey(file, "vm-bad", 22, KEY_B).status).toBe("unknown");
  });

  it("uses [host]:port labels for non-default ports", () => {
    const file = `[192.0.2.10]:2222 ssh-ed25519 ${b64(KEY_A)}\n`;
    expect(checkHostKey(file, "192.0.2.10", 2222, KEY_A).status).toBe("trusted");
    expect(checkHostKey(file, "192.0.2.10", 22, KEY_A).status).toBe("unknown");
  });

  it("matches hashed host entries", () => {
    const salt = Buffer.from("0123456789abcdefghij");
    const hash = createHmac("sha1", salt).update("192.0.2.10").digest();
    const file = `|1|${salt.toString("base64")}|${hash.toString("base64")} ssh-ed25519 ${b64(KEY_A)}\n`;
    expect(checkHostKey(file, "192.0.2.10", 22, KEY_A).status).toBe("trusted");
    expect(checkHostKey(file, "192.0.2.12", 22, KEY_A).status).toBe("unknown");
  });

  it("lets @revoked win and ignores @cert-authority and comments", () => {
    const file = [
      "# comment",
      `192.0.2.10 ssh-ed25519 ${b64(KEY_A)}`,
      `@revoked 192.0.2.10 ssh-ed25519 ${b64(KEY_A)}`,
      `@cert-authority * ssh-ed25519 ${b64(KEY_B)}`,
    ].join("\n");
    expect(checkHostKey(file, "192.0.2.10", 22, KEY_A).status).toBe("revoked");
    expect(checkHostKey(file, "192.0.2.10", 22, KEY_B).status).toBe("changed");
  });

  it("matches hashed entries case-insensitively, as OpenSSH hashes the lowercase name", () => {
    const salt = Buffer.from("0123456789abcdefghij");
    const hash = createHmac("sha1", salt).update("pve1.test").digest();
    const file = `|1|${salt.toString("base64")}|${hash.toString("base64")} ssh-ed25519 ${b64(KEY_A)}\n`;
    expect(checkHostKey(file, "PVE1.test", 22, KEY_A).status).toBe("trusted");
  });

  it("skips lines with an unrecognised marker", () => {
    const file = `@mystery 192.0.2.10 ssh-ed25519 ${b64(KEY_A)}\n`;
    expect(checkHostKey(file, "192.0.2.10", 22, KEY_A).status).toBe("unknown");
  });
});
