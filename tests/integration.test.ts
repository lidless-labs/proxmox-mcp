import { describe, it, expect, afterEach } from "vitest";
import { startFakeProxmox, FakeProxmox } from "./fake-proxmox.ts";
import { ProxmoxClient } from "../src/proxmox-client.ts";
import * as toolFactories from "../src/tools/index.ts";
import type { SshExecutor } from "../src/tools/_util.ts";

let fake: FakeProxmox | null = null;
afterEach(async () => { if (fake) await fake.close(); fake = null; });

const NOOP_SSH: SshExecutor = {
  execInLxc: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
  execViaDirectSsh: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
};
const VM_DEFAULTS = { vmUser: "root", vmKeyPath: "/k" };

describe("integration", () => {
  it("all 102 tools register with unique names", () => {
    const dummy = () =>
      new ProxmoxClient({ url: "http://x", tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });
    const ssh = () => NOOP_SSH;
    const created = [
      toolFactories.createProxmoxStatusTool(dummy),
      toolFactories.createProxmoxListContainersTool(dummy),
      toolFactories.createProxmoxListVmsTool(dummy),
      toolFactories.createProxmoxGetResourceTool(dummy),
      toolFactories.createProxmoxGetVmConfigTool(dummy),
      toolFactories.createProxmoxGetContainerConfigTool(dummy),
      toolFactories.createProxmoxValidateQemuSmokeSourceTool(dummy),
      toolFactories.createProxmoxAuditPermissionsTool(dummy),
      toolFactories.createProxmoxRecentTasksTool(dummy),
      toolFactories.createProxmoxListBackupsTool(dummy),
      toolFactories.createProxmoxResourceUsageTool(dummy),
      toolFactories.createProxmoxStartResourceTool(dummy),
      toolFactories.createProxmoxStopResourceTool(dummy),
      toolFactories.createProxmoxRebootResourceTool(dummy),
      toolFactories.createProxmoxSnapshotResourceTool(dummy),
      toolFactories.createProxmoxRollbackSnapshotTool(dummy),
      toolFactories.createProxmoxRunBackupTool(dummy),
      toolFactories.createProxmoxGetTaskStatusTool(dummy),
      toolFactories.createProxmoxGetTaskLogTool(dummy),
      toolFactories.createProxmoxListTemplatesTool(dummy),
      toolFactories.createProxmoxListStorageTool(dummy),
      toolFactories.createProxmoxListSnapshotsTool(dummy),
      toolFactories.createProxmoxGuestNetworkTool(dummy),
      toolFactories.createProxmoxWaitTaskTool(dummy),
      toolFactories.createProxmoxNextVmidTool(dummy),
      toolFactories.createProxmoxListPoolResourcesTool(dummy),
      toolFactories.createProxmoxCreateContainerTool(dummy),
      toolFactories.createProxmoxCreateVmTool(dummy),
      toolFactories.createProxmoxCloneResourceTool(dummy),
      toolFactories.createProxmoxDestroyResourceTool(dummy),
      toolFactories.createProxmoxCleanupSmokeResourcesTool(dummy),
      toolFactories.createProxmoxDeleteSnapshotTool(dummy),
      toolFactories.createProxmoxForceStopResourceTool(dummy),
      toolFactories.createProxmoxExecTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxReadFileTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxWriteFileTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxStatPathTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxListDirectoryTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxServiceStatusTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxServiceStartTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxServiceStopTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxServiceRestartTool(dummy, ssh, VM_DEFAULTS),
      toolFactories.createProxmoxUpdateVmConfigTool(dummy),
      toolFactories.createProxmoxUpdateContainerConfigTool(dummy),
      toolFactories.createProxmoxResizeDiskTool(dummy),
      toolFactories.createProxmoxRestoreBackupTool(dummy),
      toolFactories.createProxmoxMigrateResourceTool(dummy),
      toolFactories.createProxmoxSuspendResourceTool(dummy),
      toolFactories.createProxmoxResumeResourceTool(dummy),
      toolFactories.createProxmoxResetResourceTool(dummy),
      toolFactories.createProxmoxConvertToTemplateTool(dummy),
      toolFactories.createProxmoxListStorageContentTool(dummy),
      toolFactories.createProxmoxDownloadUrlTool(dummy),
      toolFactories.createProxmoxDeleteVolumeTool(dummy),
      toolFactories.createProxmoxListNodeServicesTool(dummy),
      toolFactories.createProxmoxListUpdatesTool(dummy),
      toolFactories.createProxmoxListDisksTool(dummy),
      toolFactories.createProxmoxCancelTaskTool(dummy),
      toolFactories.createProxmoxNodePowerTool(dummy),
      toolFactories.createProxmoxListFirewallRulesTool(dummy),
      toolFactories.createProxmoxGetFirewallOptionsTool(dummy),
      toolFactories.createProxmoxAddFirewallRuleTool(dummy),
      toolFactories.createProxmoxDeleteFirewallRuleTool(dummy),
      toolFactories.createProxmoxSetFirewallEnabledTool(dummy),
      toolFactories.createProxmoxMoveDiskTool(dummy),
      toolFactories.createProxmoxListStorageConfigTool(dummy),
      toolFactories.createProxmoxCreateStorageTool(dummy),
      toolFactories.createProxmoxDeleteStorageTool(dummy),
      toolFactories.createProxmoxListBackupJobsTool(dummy),
      toolFactories.createProxmoxListUnprotectedGuestsTool(dummy),
      toolFactories.createProxmoxCreateBackupJobTool(dummy),
      toolFactories.createProxmoxDeleteBackupJobTool(dummy),
      toolFactories.createProxmoxListUsersTool(dummy),
      toolFactories.createProxmoxListRolesTool(dummy),
      toolFactories.createProxmoxListAclTool(dummy),
      toolFactories.createProxmoxListPoolsTool(dummy),
      toolFactories.createProxmoxListTokensTool(dummy),
      toolFactories.createProxmoxListTfaTool(dummy),
      toolFactories.createProxmoxListGroupsTool(dummy),
      toolFactories.createProxmoxListAuthDomainsTool(dummy),
      toolFactories.createProxmoxSetAclTool(dummy),
      toolFactories.createProxmoxCreateTokenTool(dummy),
      toolFactories.createProxmoxDeleteTokenTool(dummy),
      toolFactories.createProxmoxCreatePoolTool(dummy),
      toolFactories.createProxmoxUpdatePoolTool(dummy),
      toolFactories.createProxmoxDeletePoolTool(dummy),
      toolFactories.createProxmoxClusterStatusTool(dummy),
      toolFactories.createProxmoxHaStatusTool(dummy),
      toolFactories.createProxmoxListHaResourcesTool(dummy),
      toolFactories.createProxmoxListHaRulesTool(dummy),
      toolFactories.createProxmoxListReplicationTool(dummy),
      toolFactories.createProxmoxListSdnZonesTool(dummy),
      toolFactories.createProxmoxListSdnVnetsTool(dummy),
      toolFactories.createProxmoxListMetricServersTool(dummy),
      toolFactories.createProxmoxGetClusterOptionsTool(dummy),
      toolFactories.createProxmoxClusterLogTool(dummy),
      toolFactories.createProxmoxNodeJournalTool(dummy),
      toolFactories.createProxmoxFirewallLogTool(dummy),
      toolFactories.createProxmoxAddHaResourceTool(dummy),
      toolFactories.createProxmoxDeleteHaResourceTool(dummy),
      toolFactories.createProxmoxCreateReplicationTool(dummy),
      toolFactories.createProxmoxDeleteReplicationTool(dummy),
    ];
    expect(created).toHaveLength(102);
    const names = created.map((t) => t.name);
    expect(new Set(names).size).toBe(102);
    for (const n of names) expect(n).toMatch(/^proxmox_/);
  });

  it("end-to-end: status read + start_resource write via the fake server", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/version", status: 200, body: { data: { version: "9.1.6", release: "9.1" } } },
      {
        method: "GET",
        path: "/api2/json/cluster/resources?type=node",
        status: 200,
        body: { data: [{ node: "pve", status: "online", cpu: 0.1, mem: 1024, maxmem: 4096, uptime: 1000 }] },
      },
      {
        method: "GET",
        path: "/api2/json/cluster/resources",
        status: 200,
        body: { data: [{ vmid: 100, node: "pve", type: "lxc" }] },
      },
      {
        method: "POST",
        path: "/api2/json/nodes/pve/lxc/100/status/start",
        status: 200,
        body: { data: "UPID:pve:0001:0001:start" },
      },
    ]);
    const mkClient = () =>
      new ProxmoxClient({ url: fake!.baseUrl, tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });
    const status = toolFactories.createProxmoxStatusTool(mkClient);
    const start = toolFactories.createProxmoxStartResourceTool(mkClient);

    const sr = await status.execute();
    const sp = JSON.parse(sr.content[0].text);
    expect(sp.version).toBe("9.1.6");
    expect(sp.nodes).toHaveLength(1);
    expect(sp.nodes[0].node).toBe("pve");

    const ar = await start.execute("id", { vmid: 100, confirm: true });
    const payload = JSON.parse(ar.content[0].text);
    expect(payload.vmid).toBe(100);
    expect(payload.node).toBe("pve");
    expect(payload.type).toBe("lxc");
    expect(payload.upid).toBe("UPID:pve:0001:0001:start");
  });
});
