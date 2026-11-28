// NOTE: openclaw/plugin-sdk/plugin-entry's AnyAgentTool expects
// AgentToolResult<unknown> (with a `details` field), but our tool factories
// return MCP-shaped { content: [{ type: "text", text }] } results so the same
// tool objects can be served over the MCP stdio transport in mcp-server.ts.
// The runtime registration is duck-typed and works fine; we cast through
// `unknown` to bridge the intentional structural mismatch.
import { definePluginEntry, type AnyAgentTool } from "openclaw/plugin-sdk/plugin-entry";
import { resolveConfig, type ProxmoxConfig } from "./src/config.ts";
import { ProxmoxClient } from "./src/proxmox-client.ts";
import { execInLxc, execViaDirectSsh } from "./src/ssh-executor.ts";
import type { SshExecutor } from "./src/tools/_util.ts";
import { registerSecret } from "./src/security.ts";
import { finalizeToolResult } from "./src/output.ts";
import { boundErrorMessage } from "./src/errors.ts";
import * as tools from "./src/tools/index.ts";

interface ToolLike {
  name: string;
  execute: (id: string, args: Record<string, unknown>) => Promise<unknown>;
  [key: string]: unknown;
}

export function withRedactedErrors<T extends ToolLike>(tool: T): T {
  const orig = tool.execute.bind(tool);
  return {
    ...tool,
    execute: async (id: string, args: Record<string, unknown>) => {
      try {
        return finalizeToolResult(await orig(id, args));
      } catch (e) {
        const msg = boundErrorMessage((e as Error).message);
        // JSON escaping can grow the text past the character cap, so apply the byte limit too.
        return finalizeToolResult({
          content: [{ type: "text", text: JSON.stringify({ error: msg }) }],
          isError: true,
        });
      }
    },
  };
}

function makeFactory(cfg: ProxmoxConfig) {
  registerSecret(cfg.tokenId);
  registerSecret(cfg.tokenSecret);
  registerSecret(`PVEAPIToken=${cfg.tokenId}=${cfg.tokenSecret}`);
  return () => new ProxmoxClient(cfg, { requestTimeoutMs: cfg.requestTimeoutMs });
}

export default definePluginEntry({
  id: "proxmox",
  name: "Proxmox",
  description: "Proxmox VE control: status, container + VM lifecycle, snapshots, backups, recent tasks. Single-cluster, token auth, optional TLS-insecure. Tier-2 writes gated by confirm:true.",
  register(api) {
    if (api.registrationMode !== "full") return;
    const cfg = resolveConfig(process.env);
    const getClient = makeFactory(cfg);
    const hostCfg = { host: cfg.ssh.host, port: cfg.ssh.port, user: cfg.ssh.user, keyPath: cfg.ssh.keyPath };
    const getSsh = (): SshExecutor => ({
      execInLxc: (vmid, command, timeoutMs, stdin) => execInLxc(hostCfg, vmid, command, timeoutMs, stdin),
      execViaDirectSsh: (target, command, timeoutMs, stdin) => execViaDirectSsh(target, command, timeoutMs, stdin),
    });
    const vmDefaults = { vmUser: cfg.ssh.vmUser, vmKeyPath: cfg.ssh.vmKeyPath };
    const register = (t: ToolLike) => api.registerTool(withRedactedErrors(t) as unknown as AnyAgentTool);
    // Reads
    register(tools.createProxmoxStatusTool(getClient));
    register(tools.createProxmoxListContainersTool(getClient));
    register(tools.createProxmoxListVmsTool(getClient));
    register(tools.createProxmoxGetResourceTool(getClient));
    register(tools.createProxmoxGetVmConfigTool(getClient));
    register(tools.createProxmoxGetContainerConfigTool(getClient));
    register(tools.createProxmoxValidateQemuSmokeSourceTool(getClient));
    register(tools.createProxmoxAuditPermissionsTool(getClient));
    register(tools.createProxmoxRecentTasksTool(getClient));
    register(tools.createProxmoxListBackupsTool(getClient));
    register(tools.createProxmoxResourceUsageTool(getClient));
    register(tools.createProxmoxListTemplatesTool(getClient));
    register(tools.createProxmoxListStorageTool(getClient));
    register(tools.createProxmoxListSnapshotsTool(getClient));
    register(tools.createProxmoxGuestNetworkTool(getClient));
    register(tools.createProxmoxWaitTaskTool(getClient));
    register(tools.createProxmoxNextVmidTool(getClient));
    register(tools.createProxmoxListPoolResourcesTool(getClient));
    register(tools.createProxmoxGetTaskStatusTool(getClient));
    register(tools.createProxmoxGetTaskLogTool(getClient));
    register(tools.createProxmoxListStorageContentTool(getClient));
    register(tools.createProxmoxListNodeServicesTool(getClient));
    register(tools.createProxmoxListUpdatesTool(getClient));
    register(tools.createProxmoxListDisksTool(getClient));
    register(tools.createProxmoxListFirewallRulesTool(getClient));
    register(tools.createProxmoxGetFirewallOptionsTool(getClient));
    register(tools.createProxmoxListStorageConfigTool(getClient));
    register(tools.createProxmoxListBackupJobsTool(getClient));
    register(tools.createProxmoxListUnprotectedGuestsTool(getClient));
    register(tools.createProxmoxListUsersTool(getClient));
    register(tools.createProxmoxListRolesTool(getClient));
    register(tools.createProxmoxListAclTool(getClient));
    register(tools.createProxmoxListPoolsTool(getClient));
    register(tools.createProxmoxListTokensTool(getClient));
    register(tools.createProxmoxListTfaTool(getClient));
    register(tools.createProxmoxListGroupsTool(getClient));
    register(tools.createProxmoxListAuthDomainsTool(getClient));
    register(tools.createProxmoxClusterStatusTool(getClient));
    register(tools.createProxmoxHaStatusTool(getClient));
    register(tools.createProxmoxListHaResourcesTool(getClient));
    register(tools.createProxmoxListHaRulesTool(getClient));
    register(tools.createProxmoxListReplicationTool(getClient));
    register(tools.createProxmoxListSdnZonesTool(getClient));
    register(tools.createProxmoxListSdnVnetsTool(getClient));
    register(tools.createProxmoxListMetricServersTool(getClient));
    register(tools.createProxmoxGetClusterOptionsTool(getClient));
    register(tools.createProxmoxClusterLogTool(getClient));
    register(tools.createProxmoxNodeJournalTool(getClient));
    register(tools.createProxmoxFirewallLogTool(getClient));
    // Safe writes
    register(tools.createProxmoxStartResourceTool(getClient));
    register(tools.createProxmoxStopResourceTool(getClient));
    register(tools.createProxmoxRebootResourceTool(getClient));
    register(tools.createProxmoxSuspendResourceTool(getClient));
    register(tools.createProxmoxResumeResourceTool(getClient));
    register(tools.createProxmoxResetResourceTool(getClient));
    register(tools.createProxmoxSnapshotResourceTool(getClient));
    register(tools.createProxmoxRunBackupTool(getClient));
    register(tools.createProxmoxCreateContainerTool(getClient));
    register(tools.createProxmoxCreateVmTool(getClient));
    register(tools.createProxmoxCloneResourceTool(getClient));
    register(tools.createProxmoxConvertToTemplateTool(getClient));
    register(tools.createProxmoxUpdateVmConfigTool(getClient));
    register(tools.createProxmoxUpdateContainerConfigTool(getClient));
    register(tools.createProxmoxResizeDiskTool(getClient));
    register(tools.createProxmoxRestoreBackupTool(getClient));
    register(tools.createProxmoxMigrateResourceTool(getClient));
    register(tools.createProxmoxMoveDiskTool(getClient));
    register(tools.createProxmoxCreateStorageTool(getClient));
    register(tools.createProxmoxCreateBackupJobTool(getClient));
    register(tools.createProxmoxDeleteBackupJobTool(getClient));
    register(tools.createProxmoxSetAclTool(getClient));
    register(tools.createProxmoxCreateTokenTool(getClient));
    register(tools.createProxmoxDeleteTokenTool(getClient));
    register(tools.createProxmoxCreatePoolTool(getClient));
    register(tools.createProxmoxUpdatePoolTool(getClient));
    register(tools.createProxmoxDeletePoolTool(getClient));
    register(tools.createProxmoxAddHaResourceTool(getClient));
    register(tools.createProxmoxDeleteHaResourceTool(getClient));
    register(tools.createProxmoxCreateReplicationTool(getClient));
    register(tools.createProxmoxDeleteReplicationTool(getClient));
    register(tools.createProxmoxDownloadUrlTool(getClient));
    register(tools.createProxmoxCancelTaskTool(getClient));
    register(tools.createProxmoxAddFirewallRuleTool(getClient));
    register(tools.createProxmoxDeleteFirewallRuleTool(getClient));
    register(tools.createProxmoxSetFirewallEnabledTool(getClient));
    // Guest SSH tools
    register(tools.createProxmoxExecTool(getClient, getSsh, vmDefaults));
    register(tools.createProxmoxReadFileTool(getClient, getSsh, vmDefaults));
    register(tools.createProxmoxWriteFileTool(getClient, getSsh, vmDefaults));
    register(tools.createProxmoxStatPathTool(getClient, getSsh, vmDefaults));
    register(tools.createProxmoxListDirectoryTool(getClient, getSsh, vmDefaults));
    register(tools.createProxmoxServiceStatusTool(getClient, getSsh, vmDefaults));
    register(tools.createProxmoxServiceStartTool(getClient, getSsh, vmDefaults));
    register(tools.createProxmoxServiceStopTool(getClient, getSsh, vmDefaults));
    register(tools.createProxmoxServiceRestartTool(getClient, getSsh, vmDefaults));
    // Destructive
    register(tools.createProxmoxRollbackSnapshotTool(getClient));
    register(tools.createProxmoxDestroyResourceTool(getClient));
    register(tools.createProxmoxCleanupSmokeResourcesTool(getClient));
    register(tools.createProxmoxDeleteSnapshotTool(getClient));
    register(tools.createProxmoxForceStopResourceTool(getClient));
    register(tools.createProxmoxDeleteVolumeTool(getClient));
    register(tools.createProxmoxNodePowerTool(getClient));
    register(tools.createProxmoxDeleteStorageTool(getClient));
  },
});
