// content-guard: allow private-ipv4 file
import { describe, it, expect, vi, beforeEach } from "vitest";

const { execInLxc, execViaDirectSsh } = vi.hoisted(() => ({
  execInLxc: vi.fn(async (..._args: any[]) => ({ stdout: "", stderr: "", exitCode: 0 })),
  execViaDirectSsh: vi.fn(async (..._args: any[]) => ({ stdout: "", stderr: "", exitCode: 0 })),
}));
vi.mock("../src/ssh-executor.ts", async (orig) => ({
  ...(await orig<typeof import("../src/ssh-executor.ts")>()),
  execInLxc,
  execViaDirectSsh,
}));

import { resolveConfig } from "../src/config.ts";
import { buildSshWiring } from "../src/ssh-wiring.ts";

const base = {
  PROXMOX_URL: "https://pve.lab.invalid:8006",
  PROXMOX_TOKEN_ID: "u@pam!t",
  PROXMOX_TOKEN_SECRET: "s",
  PROXMOX_SSH_HOST: "192.0.2.10",
};

beforeEach(() => vi.clearAllMocks());

describe("buildSshWiring", () => {
  it("passes host key verification settings to hypervisor and VM connections", async () => {
    const cfg = resolveConfig({ ...base, PROXMOX_SSH_KNOWN_HOSTS: "/etc/pve-kh" });
    const { getSsh } = buildSshWiring(cfg);
    await getSsh().execInLxc(101, "id", 1000);
    await getSsh().execViaDirectSsh({ host: "10.0.0.5", port: 22, user: "u", keyPath: "/k" }, "id", 1000);
    expect(execInLxc.mock.calls[0][0]).toMatchObject({ knownHostsPath: "/etc/pve-kh", insecureHostKey: false });
    expect(execViaDirectSsh.mock.calls[0][0]).toMatchObject({
      host: "10.0.0.5",
      knownHostsPath: "/etc/pve-kh",
      insecureHostKey: false,
    });
  });

  it("carries the insecure opt-in only when set", async () => {
    const { getSsh } = buildSshWiring(resolveConfig({ ...base, PROXMOX_SSH_INSECURE_HOSTKEY: "1" }));
    await getSsh().execViaDirectSsh({ host: "10.0.0.5", port: 22, user: "u", keyPath: "/k" }, "id", 1000);
    expect(execViaDirectSsh.mock.calls[0][0]).toMatchObject({ insecureHostKey: true });
  });

  it("derives VM defaults from the hypervisor config", () => {
    const { vmDefaults } = buildSshWiring(
      resolveConfig({ ...base, PROXMOX_SSH_KEY: "/keys/host", PROXMOX_VM_SSH_ALLOW_HOST_KEY: "1" }),
    );
    expect(vmDefaults).toMatchObject({
      vmKeyPath: "/keys/host",
      hostKeyPath: "/keys/host",
      allowHostKeyForVm: true,
      hypervisorHosts: ["192.0.2.10", "pve.lab.invalid"],
    });
  });
});
