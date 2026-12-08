// content-guard: allow private-ipv4 file
import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeProxmox, FakeProxmox } from "../fake-proxmox.ts";
import { ProxmoxClient } from "../../src/proxmox-client.ts";
import { createProxmoxExecTool } from "../../src/tools/proxmox_exec.ts";
import { WriteGateError } from "../../src/gates.ts";
import type { SshExecutor } from "../../src/tools/_util.ts";
import type { VmSshDefaults } from "../../src/tools/ssh-target.ts";

let fake: FakeProxmox | null = null;
afterEach(async () => {
  if (fake) await fake.close();
  fake = null;
  delete process.env.PROXMOX_VM_109_SSH_HOST;
  delete process.env.PROXMOX_VM_109_SSH_USER;
  delete process.env.PROXMOX_VM_109_SSH_KEY;
  delete process.env.PROXMOX_EXEC_BACKEND;
});

function makeTool(ssh: SshExecutor, defaults: Partial<VmSshDefaults> = {}) {
  return createProxmoxExecTool(
    () =>
      new ProxmoxClient({
        url: fake!.baseUrl,
        tokenId: "u@pam!t",
        tokenSecret: "s",
        tlsInsecure: false,
      }),
    () => ssh,
    {
      vmUser: "ubuntu",
      vmKeyPath: "/keys/vm",
      ...defaults,
    },
  );
}

function fakeSsh(): SshExecutor & { lxcCalls: any[]; directCalls: any[] } {
  const lxcCalls: any[] = [];
  const directCalls: any[] = [];
  return {
    lxcCalls,
    directCalls,
    execInLxc: vi.fn(async (vmid, command, timeoutMs, stdin) => {
      lxcCalls.push({ vmid, command, timeoutMs, stdin });
      return { stdout: "lxc out\n", stderr: "", exitCode: 0 };
    }),
    execViaDirectSsh: vi.fn(async (target, command, timeoutMs, stdin) => {
      directCalls.push({ target, command, timeoutMs, stdin });
      return { stdout: "vm out\n", stderr: "", exitCode: 0 };
    }),
  };
}

describe("proxmox_exec", () => {
  it("refuses without confirm:true", async () => {
    fake = await startFakeProxmox([]);
    const ssh = fakeSsh();
    await expect(
      makeTool(ssh).execute("t", { vmid: 109, command: "uptime" }),
    ).rejects.toThrow(WriteGateError);
  });

  it("routes LXC to execInLxc and returns stdout/stderr/exit_code", async () => {
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 109, node: "pve", type: "lxc" }] },
      },
    ]);
    const ssh = fakeSsh();
    const r = await makeTool(ssh).execute("t", { vmid: 109, command: "uptime", confirm: true });
    const payload = JSON.parse(r.content[0].text);
    expect(payload).toEqual({
      vmid: 109,
      type: "lxc",
      stdout: "lxc out\n",
      stderr: "",
      exit_code: 0,
    });
    expect(ssh.lxcCalls).toHaveLength(1);
    expect(ssh.lxcCalls[0].vmid).toBe(109);
    expect(ssh.lxcCalls[0].command).toBe("uptime");
    expect(ssh.lxcCalls[0].timeoutMs).toBe(30000);
  });

  it("honors a custom timeout (converted to ms)", async () => {
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 109, node: "pve", type: "lxc" }] },
      },
    ]);
    const ssh = fakeSsh();
    await makeTool(ssh).execute("t", { vmid: 109, command: "sleep 1", timeout: 60, confirm: true });
    expect(ssh.lxcCalls[0].timeoutMs).toBe(60000);
  });

  it("routes QEMU to execViaDirectSsh using guest-agent IP", async () => {
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 109, node: "pve", type: "qemu" }] },
      },
      {
        method: "GET",
        path: "/api2/json/nodes/pve/qemu/109/agent/network-get-interfaces",
        status: 200,
        body: {
          data: {
            result: [
              { name: "lo", "ip-addresses": [{ "ip-address-type": "ipv4", "ip-address": "127.0.0.1" }] },
              { name: "eth0", "ip-addresses": [{ "ip-address-type": "ipv4", "ip-address": "10.0.0.5" }] },
            ],
          },
        },
      },
    ]);
    const ssh = fakeSsh();
    const r = await makeTool(ssh).execute("t", { vmid: 109, command: "uname -a", confirm: true });
    const payload = JSON.parse(r.content[0].text);
    expect(payload.type).toBe("qemu");
    expect(payload.stdout).toBe("vm out\n");
    expect(ssh.directCalls).toHaveLength(1);
    expect(ssh.directCalls[0].target).toEqual({
      host: "10.0.0.5",
      port: 22,
      user: "ubuntu",
      keyPath: "/keys/vm",
    });
    expect(ssh.directCalls[0].command).toBe("uname -a");
  });

  it("honors PROXMOX_VM_<vmid>_SSH_HOST env override (skips guest-agent)", async () => {
    process.env.PROXMOX_VM_109_SSH_HOST = "192.168.5.10";
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 109, node: "pve", type: "qemu" }] },
      },
    ]);
    const ssh = fakeSsh();
    await makeTool(ssh).execute("t", { vmid: 109, command: "uname", confirm: true });
    expect(ssh.directCalls[0].target.host).toBe("192.168.5.10");
    // No guest-agent call was needed - we only see the cluster/resources GET.
    expect(fake.requests.filter((r) => r.path.includes("agent/network-get-interfaces"))).toHaveLength(0);
  });

  it("honors per-VM PROXMOX_VM_<vmid>_SSH_USER and _SSH_KEY overrides", async () => {
    process.env.PROXMOX_VM_109_SSH_HOST = "192.168.5.10";
    process.env.PROXMOX_VM_109_SSH_USER = "admin";
    process.env.PROXMOX_VM_109_SSH_KEY = "/keys/per-vm";
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 109, node: "pve", type: "qemu" }] },
      },
    ]);
    const ssh = fakeSsh();
    await makeTool(ssh).execute("t", { vmid: 109, command: "uname", confirm: true });
    expect(ssh.directCalls[0].target).toEqual({
      host: "192.168.5.10",
      port: 22,
      user: "admin",
      keyPath: "/keys/per-vm",
    });
  });

  it("throws a clear error when QEMU has no env override and guest agent returns no usable IP", async () => {
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 109, node: "pve", type: "qemu" }] },
      },
      {
        method: "GET",
        path: "/api2/json/nodes/pve/qemu/109/agent/network-get-interfaces",
        status: 500,
        body: { message: "QEMU guest agent is not running" },
      },
    ]);
    const ssh = fakeSsh();
    await expect(
      makeTool(ssh).execute("t", { vmid: 109, command: "uname", confirm: true }),
    ).rejects.toThrow(/PROXMOX_VM_109_SSH_HOST/);
  });

  it("returns non-zero exit code in payload (does not throw)", async () => {
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 109, node: "pve", type: "lxc" }] },
      },
    ]);
    const ssh = fakeSsh();
    ssh.execInLxc = vi.fn(async () => ({ stdout: "", stderr: "no such file\n", exitCode: 1 }));
    const r = await makeTool(ssh).execute("t", { vmid: 109, command: "cat /missing", confirm: true });
    const payload = JSON.parse(r.content[0].text);
    expect(payload.exit_code).toBe(1);
    expect(payload.stderr).toBe("no such file\n");
  });

  describe("guest SSH target hardening", () => {
    const qemuRoutes = (agentIps: string[], extra: any[] = []) => [
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 109, node: "pve", type: "qemu" }] },
      },
      {
        method: "GET",
        path: "/api2/json/nodes/pve/qemu/109/agent/network-get-interfaces",
        status: 200,
        body: {
          data: {
            result: [
              { name: "eth0", "ip-addresses": agentIps.map((ip) => ({ "ip-address-type": "ipv4", "ip-address": ip })) },
            ],
          },
        },
      },
      ...extra,
    ];

    it("fails before any SSH connect when the guest agent reports the configured hypervisor address", async () => {
      fake = await startFakeProxmox(qemuRoutes(["10.0.0.2"]));
      const ssh = fakeSsh();
      await expect(
        makeTool(ssh, { hypervisorHosts: ["10.0.0.2"] }).execute("t", { vmid: 109, command: "id", confirm: true }),
      ).rejects.toThrow(/reported 10\.0\.0\.2, which is a hypervisor address.*PROXMOX_VM_109_SSH_HOST/);
      expect(ssh.execViaDirectSsh).not.toHaveBeenCalled();
      expect(ssh.directCalls).toHaveLength(0);
    });

    it("fails when the guest agent reports a cluster node address from /cluster/status", async () => {
      fake = await startFakeProxmox(
        qemuRoutes(["10.0.0.2"], [
          {
            method: "GET",
            path: "/api2/json/cluster/status",
            status: 200,
            body: { data: [{ type: "node", name: "pve2", ip: "10.0.0.2" }, { type: "cluster", name: "lab" }] },
          },
        ]),
      );
      const ssh = fakeSsh();
      await expect(
        makeTool(ssh, { hypervisorHosts: [] }).execute("t", { vmid: 109, command: "id", confirm: true }),
      ).rejects.toThrow(/hypervisor address/);
      expect(ssh.execViaDirectSsh).not.toHaveBeenCalled();
    });

    it("also refuses when the hypervisor address is only the second one reported", async () => {
      fake = await startFakeProxmox(qemuRoutes(["10.0.0.5", "10.0.0.2"]));
      const ssh = fakeSsh();
      await expect(
        makeTool(ssh, { hypervisorHosts: ["10.0.0.2"] }).execute("t", { vmid: 109, command: "id", confirm: true }),
      ).rejects.toThrow(/hypervisor address/);
      expect(ssh.execViaDirectSsh).not.toHaveBeenCalled();
    });

    it.each(["10.0.0." + "02", "167772161", "10.2", "0x0a000002", "pve.example.test"])(
      "ignores a non-dotted-quad agent value (%s) that could still resolve to the hypervisor",
      async (value) => {
        fake = await startFakeProxmox(qemuRoutes([value]));
        const ssh = fakeSsh();
        await expect(
          makeTool(ssh, { hypervisorHosts: ["10.0.0.2", "pve.example.test"] }).execute("t", {
            vmid: 109,
            command: "id",
            confirm: true,
          }),
        ).rejects.toThrow(/PROXMOX_VM_109_SSH_HOST/);
        expect(ssh.execViaDirectSsh).not.toHaveBeenCalled();
      },
    );

    it("treats a symlink to the hypervisor key as the hypervisor key", async () => {
      const dir = mkdtempSync(join(tmpdir(), "pmx-key-"));
      try {
        const hostKey = join(dir, "host_key");
        const link = join(dir, "vm_key");
        writeFileSync(hostKey, "k");
        symlinkSync(hostKey, link);
        fake = await startFakeProxmox(qemuRoutes(["10.0.0.5"]));
        const ssh = fakeSsh();
        await expect(
          makeTool(ssh, { vmKeyPath: link, hostKeyPath: hostKey }).execute("t", {
            vmid: 109,
            command: "id",
            confirm: true,
          }),
        ).rejects.toThrow(/hypervisor SSH key/);
        expect(ssh.execViaDirectSsh).not.toHaveBeenCalled();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("still connects to an ordinary agent-reported address when /cluster/status is unavailable", async () => {
      fake = await startFakeProxmox(qemuRoutes(["10.0.0.5"]));
      const ssh = fakeSsh();
      await makeTool(ssh, { hypervisorHosts: ["10.0.0.2"] }).execute("t", { vmid: 109, command: "id", confirm: true });
      expect(ssh.directCalls[0].target.host).toBe("10.0.0.5");
    });

    it("refuses direct SSH when the VM key is the hypervisor key and no opt-in is set", async () => {
      fake = await startFakeProxmox(qemuRoutes(["10.0.0.5"]));
      const ssh = fakeSsh();
      await expect(
        makeTool(ssh, { vmKeyPath: "/keys/host", hostKeyPath: "/keys/./host" }).execute("t", {
          vmid: 109,
          command: "id",
          confirm: true,
        }),
      ).rejects.toThrow(/refusing direct SSH to vmid 109 with the hypervisor SSH key.*PROXMOX_VM_SSH_ALLOW_HOST_KEY=1/);
      expect(ssh.execViaDirectSsh).not.toHaveBeenCalled();
      // Refused before the guest agent lookup, not just before the connect.
      expect(fake.requests.filter((r) => r.path.includes("agent/network-get-interfaces"))).toHaveLength(0);
    });

    it("refuses the hypervisor key even when the VM address is pinned by env", async () => {
      process.env.PROXMOX_VM_109_SSH_HOST = "192.168.5.10";
      fake = await startFakeProxmox(qemuRoutes([]));
      const ssh = fakeSsh();
      await expect(
        makeTool(ssh, { vmKeyPath: "/keys/host", hostKeyPath: "/keys/host" }).execute("t", {
          vmid: 109,
          command: "id",
          confirm: true,
        }),
      ).rejects.toThrow(/hypervisor SSH key/);
      expect(ssh.execViaDirectSsh).not.toHaveBeenCalled();
    });

    it("allows the hypervisor key with the explicit opt-in", async () => {
      fake = await startFakeProxmox(qemuRoutes(["10.0.0.5"]));
      const ssh = fakeSsh();
      await makeTool(ssh, { vmKeyPath: "/keys/host", hostKeyPath: "/keys/host", allowHostKeyForVm: true }).execute(
        "t",
        { vmid: 109, command: "id", confirm: true },
      );
      expect(ssh.directCalls[0].target.keyPath).toBe("/keys/host");
    });

    it("allows a per-VM key override that differs from the hypervisor key", async () => {
      process.env.PROXMOX_VM_109_SSH_KEY = "/keys/per-vm";
      fake = await startFakeProxmox(qemuRoutes(["10.0.0.5"]));
      const ssh = fakeSsh();
      await makeTool(ssh, { vmKeyPath: "/keys/host", hostKeyPath: "/keys/host" }).execute("t", {
        vmid: 109,
        command: "id",
        confirm: true,
      });
      expect(ssh.directCalls[0].target.keyPath).toBe("/keys/per-vm");
    });

    it("does not apply the key check to the guest-agent backend", async () => {
      process.env.PROXMOX_EXEC_BACKEND = "guest-agent";
      fake = await startFakeProxmox(qemuRoutes(["10.0.0.5"]));
      const ssh = fakeSsh();
      // The guest-agent exec route is not stubbed, so the call fails there, never at the key check.
      await expect(
        makeTool(ssh, { vmKeyPath: "/keys/host", hostKeyPath: "/keys/host" }).execute("t", {
          vmid: 109,
          command: "id",
          confirm: true,
        }),
      ).rejects.not.toThrow(/hypervisor SSH key/);
      expect(ssh.execViaDirectSsh).not.toHaveBeenCalled();
    });
  });
});
