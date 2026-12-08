// content-guard: allow infrastructure/private-hostname file
import { describe, it, expect } from "vitest";
import { resolveConfig, ConfigError } from "../src/config.ts";

describe("resolveConfig", () => {
  it("parses required env", () => {
    const cfg = resolveConfig({
      PROXMOX_URL: "https://pve.local:8006",
      PROXMOX_TOKEN_ID: "u@pam!t1",
      PROXMOX_TOKEN_SECRET: "secret-uuid",
    });
    expect(cfg.url).toBe("https://pve.local:8006");
    expect(cfg.tokenId).toBe("u@pam!t1");
    expect(cfg.tokenSecret).toBe("secret-uuid");
    expect(cfg.tlsInsecure).toBe(false);
    expect(cfg.requestTimeoutMs).toBe(30000);
  });

  it("parses TLS insecure flag (true/1/yes/case-insensitive)", () => {
    for (const v of ["true", "True", "1", "yes", "YES"]) {
      const cfg = resolveConfig({
        PROXMOX_URL: "https://x:8006",
        PROXMOX_TOKEN_ID: "u@pam!t",
        PROXMOX_TOKEN_SECRET: "s",
        PROXMOX_TLS_INSECURE: v,
      });
      expect(cfg.tlsInsecure).toBe(true);
    }
  });

  it("TLS insecure defaults false on falsy values", () => {
    for (const v of ["false", "0", "no", "", undefined]) {
      const cfg = resolveConfig({
        PROXMOX_URL: "https://x:8006",
        PROXMOX_TOKEN_ID: "u@pam!t",
        PROXMOX_TOKEN_SECRET: "s",
        ...(v === undefined ? {} : { PROXMOX_TLS_INSECURE: v }),
      });
      expect(cfg.tlsInsecure).toBe(false);
    }
  });

  it("throws ConfigError on missing PROXMOX_URL", () => {
    expect(() => resolveConfig({ PROXMOX_TOKEN_ID: "x", PROXMOX_TOKEN_SECRET: "y" })).toThrow(ConfigError);
  });

  it("throws ConfigError on missing PROXMOX_TOKEN_ID", () => {
    expect(() => resolveConfig({ PROXMOX_URL: "https://x", PROXMOX_TOKEN_SECRET: "y" })).toThrow(ConfigError);
  });

  it("throws ConfigError on missing PROXMOX_TOKEN_SECRET", () => {
    expect(() => resolveConfig({ PROXMOX_URL: "https://x", PROXMOX_TOKEN_ID: "y" })).toThrow(ConfigError);
  });

  it("strips trailing slash from PROXMOX_URL", () => {
    const cfg = resolveConfig({
      PROXMOX_URL: "https://pve.local:8006/",
      PROXMOX_TOKEN_ID: "u@pam!t",
      PROXMOX_TOKEN_SECRET: "s",
    });
    expect(cfg.url).toBe("https://pve.local:8006");
  });

  it("resolves ssh defaults from PROXMOX_URL hostname when PROXMOX_SSH_HOST not set", () => {
    const cfg = resolveConfig({
      PROXMOX_URL: "https://192.0.2.10:8006",
      PROXMOX_TOKEN_ID: "u@pam!t",
      PROXMOX_TOKEN_SECRET: "s",
    });
    expect(cfg.ssh.host).toBe("192.0.2.10");
    expect(cfg.ssh.port).toBe(22);
    expect(cfg.ssh.user).toBe("root");
    expect(cfg.ssh.keyPath).toBe("~/.ssh/id_ed25519");
    expect(cfg.ssh.vmUser).toBe("root");
    expect(cfg.ssh.vmKeyPath).toBe("~/.ssh/id_ed25519");
  });

  it("honors explicit PROXMOX_SSH_* env vars", () => {
    const cfg = resolveConfig({
      PROXMOX_URL: "https://pve.local:8006",
      PROXMOX_TOKEN_ID: "u@pam!t",
      PROXMOX_TOKEN_SECRET: "s",
      PROXMOX_SSH_HOST: "192.0.2.10",
      PROXMOX_SSH_PORT: "2222",
      PROXMOX_SSH_USER: "claude",
      PROXMOX_SSH_KEY: "~/.ssh/id_ed25519_proxmox",
    });
    expect(cfg.ssh.host).toBe("192.0.2.10");
    expect(cfg.ssh.port).toBe(2222);
    expect(cfg.ssh.user).toBe("claude");
    expect(cfg.ssh.keyPath).toBe("~/.ssh/id_ed25519_proxmox");
  });

  it("falls VM SSH user/key through to host SSH user/key when VM-specific not set", () => {
    const cfg = resolveConfig({
      PROXMOX_URL: "https://pve.local:8006",
      PROXMOX_TOKEN_ID: "u@pam!t",
      PROXMOX_TOKEN_SECRET: "s",
      PROXMOX_SSH_USER: "claude",
      PROXMOX_SSH_KEY: "/keys/host",
    });
    expect(cfg.ssh.vmUser).toBe("claude");
    expect(cfg.ssh.vmKeyPath).toBe("/keys/host");
  });

  it("honors PROXMOX_VM_SSH_USER and PROXMOX_VM_SSH_KEY when set", () => {
    const cfg = resolveConfig({
      PROXMOX_URL: "https://pve.local:8006",
      PROXMOX_TOKEN_ID: "u@pam!t",
      PROXMOX_TOKEN_SECRET: "s",
      PROXMOX_SSH_USER: "claude",
      PROXMOX_SSH_KEY: "/keys/host",
      PROXMOX_VM_SSH_USER: "ubuntu",
      PROXMOX_VM_SSH_KEY: "/keys/vm",
    });
    expect(cfg.ssh.vmUser).toBe("ubuntu");
    expect(cfg.ssh.vmKeyPath).toBe("/keys/vm");
  });
});

describe("resolveConfig input validation", () => {
  const base = {
    PROXMOX_URL: "https://pve.example:8006",
    PROXMOX_TOKEN_ID: "u@pam!t1",
    PROXMOX_TOKEN_SECRET: "secret-uuid",
  };

  it("rejects a PROXMOX_URL that is not an http(s) URL without echoing it", () => {
    for (const url of ["ftp://pve.example", "pve.example:8006", "file:///etc/passwd"]) {
      expect(() => resolveConfig({ ...base, PROXMOX_URL: url })).toThrow(ConfigError);
    }
    expect(() => resolveConfig({ ...base, PROXMOX_URL: "ftp://pve.example/?key=hunter2" })).toThrow(
      /scheme/,
    );
    try {
      resolveConfig({ ...base, PROXMOX_URL: "ftp://pve.example/?key=hunter2" });
    } catch (e) {
      expect((e as Error).message).not.toContain("hunter2");
    }
  });

  it("accepts http and https URLs", () => {
    expect(resolveConfig({ ...base, PROXMOX_URL: "http://pve.example:8006/" }).url).toBe("http://pve.example:8006");
    expect(resolveConfig(base).url).toBe("https://pve.example:8006");
  });

  it("validates PROXMOX_SSH_PORT instead of passing NaN through", () => {
    for (const port of ["abc", "0", "70000", "22.5", "-1"]) {
      expect(() => resolveConfig({ ...base, PROXMOX_SSH_PORT: port })).toThrow(/PROXMOX_SSH_PORT/);
    }
    expect(resolveConfig({ ...base, PROXMOX_SSH_PORT: "2222" }).ssh.port).toBe(2222);
    expect(resolveConfig(base).ssh.port).toBe(22);
  });

  it("parses PROXMOX_REQUEST_TIMEOUT_MS and rejects non-integer or out-of-range values", () => {
    for (const value of ["1000", "1200", "300000"]) {
      expect(resolveConfig({ ...base, PROXMOX_REQUEST_TIMEOUT_MS: value }).requestTimeoutMs).toBe(Number(value));
    }
    for (const value of ["abc", "500", "300001", "0", "1000.5", "-1"]) {
      expect(() => resolveConfig({ ...base, PROXMOX_REQUEST_TIMEOUT_MS: value })).toThrow(
        /PROXMOX_REQUEST_TIMEOUT_MS.*integer.*1000.*300000/i,
      );
    }
    expect(resolveConfig({ ...base, PROXMOX_REQUEST_TIMEOUT_MS: "" }).requestTimeoutMs).toBe(30000);
  });
});

describe("resolveConfig SSH hardening options", () => {
  const base = {
    PROXMOX_URL: "https://x:8006",
    PROXMOX_TOKEN_ID: "u@pam!t",
    PROXMOX_TOKEN_SECRET: "s",
  };

  it("verifies host keys and refuses the hypervisor key for VMs by default", () => {
    const { ssh } = resolveConfig(base);
    expect(ssh.knownHostsPath).toBe("~/.ssh/known_hosts");
    expect(ssh.insecureHostKey).toBe(false);
    expect(ssh.allowHostKeyForVm).toBe(false);
  });

  it("reads the explicit opt-ins", () => {
    const { ssh } = resolveConfig({
      ...base,
      PROXMOX_SSH_KNOWN_HOSTS: "/etc/pve-known-hosts",
      PROXMOX_SSH_INSECURE_HOSTKEY: "1",
      PROXMOX_VM_SSH_ALLOW_HOST_KEY: "true",
    });
    expect(ssh.knownHostsPath).toBe("/etc/pve-known-hosts");
    expect(ssh.insecureHostKey).toBe(true);
    expect(ssh.allowHostKeyForVm).toBe(true);
  });
});
