import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs as parseOptions, type ParseArgsOptionsConfig } from "node:util";
import { ProxmoxClient } from "./src/proxmox-client.ts";
import { resolveConfig } from "./src/config.ts";
import { registerProxmoxCredentials } from "./src/security.ts";
import { finalizeToolResult, resolveMaxResultBytes } from "./src/output.ts";
import { startServer } from "./src/server.ts";
import { startHttpServer } from "./src/http.ts";
import { createProxmoxAuditPermissionsTool } from "./src/tools/proxmox_audit_permissions.ts";
import { createProxmoxClusterLogTool } from "./src/tools/proxmox_cluster_log.ts";
import { createProxmoxClusterStatusTool } from "./src/tools/proxmox_cluster_status.ts";
import { createProxmoxFirewallLogTool } from "./src/tools/proxmox_firewall_log.ts";
import { createProxmoxGetClusterOptionsTool } from "./src/tools/proxmox_get_cluster_options.ts";
import { createProxmoxGetContainerConfigTool } from "./src/tools/proxmox_get_container_config.ts";
import { createProxmoxGetFirewallOptionsTool } from "./src/tools/proxmox_get_firewall_options.ts";
import { createProxmoxGetResourceTool } from "./src/tools/proxmox_get_resource.ts";
import { createProxmoxGetTaskLogTool } from "./src/tools/proxmox_get_task_log.ts";
import { createProxmoxGetTaskStatusTool } from "./src/tools/proxmox_get_task_status.ts";
import { createProxmoxGetVmConfigTool } from "./src/tools/proxmox_get_vm_config.ts";
import { createProxmoxGuestNetworkTool } from "./src/tools/proxmox_guest_network.ts";
import { createProxmoxHaStatusTool } from "./src/tools/proxmox_ha_status.ts";
import { createProxmoxListAclTool } from "./src/tools/proxmox_list_acl.ts";
import { createProxmoxListAuthDomainsTool } from "./src/tools/proxmox_list_auth_domains.ts";
import { createProxmoxListBackupJobsTool } from "./src/tools/proxmox_list_backup_jobs.ts";
import { createProxmoxListBackupsTool } from "./src/tools/proxmox_list_backups.ts";
import { createProxmoxListContainersTool } from "./src/tools/proxmox_list_containers.ts";
import { createProxmoxListDisksTool } from "./src/tools/proxmox_list_disks.ts";
import { createProxmoxListFirewallRulesTool } from "./src/tools/proxmox_list_firewall_rules.ts";
import { createProxmoxListGroupsTool } from "./src/tools/proxmox_list_groups.ts";
import { createProxmoxListHaResourcesTool } from "./src/tools/proxmox_list_ha_resources.ts";
import { createProxmoxListHaRulesTool } from "./src/tools/proxmox_list_ha_rules.ts";
import { createProxmoxListMetricServersTool } from "./src/tools/proxmox_list_metric_servers.ts";
import { createProxmoxListNodeServicesTool } from "./src/tools/proxmox_list_node_services.ts";
import { createProxmoxListPoolResourcesTool } from "./src/tools/proxmox_list_pool_resources.ts";
import { createProxmoxListPoolsTool } from "./src/tools/proxmox_list_pools.ts";
import { createProxmoxListReplicationTool } from "./src/tools/proxmox_list_replication.ts";
import { createProxmoxListRolesTool } from "./src/tools/proxmox_list_roles.ts";
import { createProxmoxListSdnVnetsTool } from "./src/tools/proxmox_list_sdn_vnets.ts";
import { createProxmoxListSdnZonesTool } from "./src/tools/proxmox_list_sdn_zones.ts";
import { createProxmoxListSnapshotsTool } from "./src/tools/proxmox_list_snapshots.ts";
import { createProxmoxListStorageConfigTool } from "./src/tools/proxmox_list_storage_config.ts";
import { createProxmoxListStorageContentTool } from "./src/tools/proxmox_list_storage_content.ts";
import { createProxmoxListStorageTool } from "./src/tools/proxmox_list_storage.ts";
import { createProxmoxListTemplatesTool } from "./src/tools/proxmox_list_templates.ts";
import { createProxmoxListTfaTool } from "./src/tools/proxmox_list_tfa.ts";
import { createProxmoxListTokensTool } from "./src/tools/proxmox_list_tokens.ts";
import { createProxmoxListUnprotectedGuestsTool } from "./src/tools/proxmox_list_unprotected_guests.ts";
import { createProxmoxListUpdatesTool } from "./src/tools/proxmox_list_updates.ts";
import { createProxmoxListUsersTool } from "./src/tools/proxmox_list_users.ts";
import { createProxmoxListVmsTool } from "./src/tools/proxmox_list_vms.ts";
import { createProxmoxNextVmidTool } from "./src/tools/proxmox_next_vmid.ts";
import { createProxmoxNodeJournalTool } from "./src/tools/proxmox_node_journal.ts";
import { createProxmoxRecentTasksTool } from "./src/tools/proxmox_recent_tasks.ts";
import { createProxmoxResourceUsageTool } from "./src/tools/proxmox_resource_usage.ts";
import { createProxmoxStatusTool } from "./src/tools/proxmox_status.ts";
import pkg from "./package.json" with { type: "json" };

export class UsageError extends Error {}

type ClientFactory = () => ProxmoxClient;
interface ReadTool {
  name: string;
  execute: (id: string, raw: Record<string, unknown>) => Promise<{ content: { text: string }[] }>;
}
type ToolCreator = (gc: ClientFactory) => ReadTool;
type Flags = Record<string, string | boolean | undefined>;

interface CommandSpec {
  create: ToolCreator;
  build: (positionals: string[], flags: Flags) => Record<string, unknown>;
  health?: boolean;
  options?: string[];
  positionalLimit?: number;
}

// Only read/report tools are wired here, so the CLI cannot reach any
// mutating/destructive Proxmox operation. Writes stay in the MCP server.
export const COMMANDS: Record<string, CommandSpec> = {
  status: { create: createProxmoxStatusTool, build: () => ({}), health: true },
  "vms list": { create: createProxmoxListVmsTool, build: () => ({}) },
  "containers list": { create: createProxmoxListContainersTool, build: () => ({}) },
  "vm config": { positionalLimit: 1, create: createProxmoxGetVmConfigTool, build: (p) => ({ vmid: reqInt(p[0], "vmid") }) },
  "container config": { positionalLimit: 1, create: createProxmoxGetContainerConfigTool, build: (p) => ({ vmid: reqInt(p[0], "vmid") }) },
  "resource get": { positionalLimit: 1, create: createProxmoxGetResourceTool, build: (p) => ({ vmid: reqInt(p[0], "vmid") }) },
  "resource usage": {
    positionalLimit: 1,
    options: ["timeframe"],
    create: createProxmoxResourceUsageTool,
    build: (p, f) => strip({ vmid: p[0] !== undefined ? reqInt(p[0], "vmid") : undefined, timeframe: flagStr(f, "timeframe") }),
  },
  "storage list": { options: ["node"], create: createProxmoxListStorageTool, build: (_p, f) => strip({ node: flagStr(f, "node") }) },
  "backups list": {
    options: ["node", "vmid"],
    create: createProxmoxListBackupsTool,
    build: (_p, f) => strip({ node: flagStr(f, "node"), vmid: flagInt(f, "vmid") }),
  },
  "snapshots list": { positionalLimit: 1, create: createProxmoxListSnapshotsTool, build: (p) => ({ vmid: reqInt(p[0], "vmid") }) },
  "templates list": {
    options: ["node", "storage", "kind"],
    create: createProxmoxListTemplatesTool,
    build: (_p, f) => strip({ node: flagStr(f, "node"), storage: flagStr(f, "storage"), kind: flagStr(f, "kind") }),
  },
  "pool-resources": { positionalLimit: 1, options: ["pool"], create: createProxmoxListPoolResourcesTool, build: (p, f) => strip({ pool: p[0] ?? flagStr(f, "pool") }) },
  "audit-permissions": { options: ["pool"], create: createProxmoxAuditPermissionsTool, build: (_p, f) => strip({ pool: flagStr(f, "pool") }) },
  "task log": {
    positionalLimit: 1,
    options: ["limit", "start"],
    create: createProxmoxGetTaskLogTool,
    build: (p, f) => strip({ upid: reqStr(p[0], "upid"), limit: flagInt(f, "limit"), start: flagInt(f, "start") }),
  },
  "task status": { positionalLimit: 1, create: createProxmoxGetTaskStatusTool, build: (p) => ({ upid: reqStr(p[0], "upid") }) },
  "recent-tasks": { options: ["limit", "vmid"], create: createProxmoxRecentTasksTool, build: (_p, f) => strip({ limit: flagInt(f, "limit"), vmid: flagInt(f, "vmid") }) },
  "next-vmid": { create: createProxmoxNextVmidTool, build: () => ({}) },
  "guest-network": { positionalLimit: 1, create: createProxmoxGuestNetworkTool, build: (p) => ({ vmid: reqInt(p[0], "vmid") }) },
  "storage content": {
    positionalLimit: 1,
    options: ["node", "content", "vmid"],
    create: createProxmoxListStorageContentTool,
    build: (p, f) => strip({ node: reqFlagStr(f, "node"), storage: reqStr(p[0], "storage"), content: flagStr(f, "content"), vmid: flagInt(f, "vmid") }),
  },
  "disks list": { options: ["node"], create: createProxmoxListDisksTool, build: (_p, f) => ({ node: reqFlagStr(f, "node") }) },
  "services list": { options: ["node"], create: createProxmoxListNodeServicesTool, build: (_p, f) => ({ node: reqFlagStr(f, "node") }) },
  "updates list": { options: ["node"], create: createProxmoxListUpdatesTool, build: (_p, f) => ({ node: reqFlagStr(f, "node") }) },
  "firewall rules": {
    options: ["scope", "node", "vmid"],
    create: createProxmoxListFirewallRulesTool,
    build: (_p, f) => strip({ scope: reqFlagStr(f, "scope"), node: flagStr(f, "node"), vmid: flagInt(f, "vmid") }),
  },
  "firewall options": {
    options: ["scope", "node", "vmid"],
    create: createProxmoxGetFirewallOptionsTool,
    build: (_p, f) => strip({ scope: reqFlagStr(f, "scope"), node: flagStr(f, "node"), vmid: flagInt(f, "vmid") }),
  },
  "storage config": { create: createProxmoxListStorageConfigTool, build: () => ({}) },
  "backup-jobs list": { create: createProxmoxListBackupJobsTool, build: () => ({}) },
  "users list": { create: createProxmoxListUsersTool, build: () => ({}) },
  "roles list": { create: createProxmoxListRolesTool, build: () => ({}) },
  "acl list": { create: createProxmoxListAclTool, build: () => ({}) },
  "pools list": { create: createProxmoxListPoolsTool, build: () => ({}) },
  "tokens list": { positionalLimit: 1, create: createProxmoxListTokensTool, build: (p) => ({ userid: reqStr(p[0], "userid") }) },
  "cluster status": { create: createProxmoxClusterStatusTool, build: () => ({}), health: true },
  "ha status": { create: createProxmoxHaStatusTool, build: () => ({}), health: true },
  "ha resources": { create: createProxmoxListHaResourcesTool, build: () => ({}) },
  "ha rules": { create: createProxmoxListHaRulesTool, build: () => ({}) },
  "replication list": { create: createProxmoxListReplicationTool, build: () => ({}) },
  "sdn zones": { create: createProxmoxListSdnZonesTool, build: () => ({}) },
  "sdn vnets": { create: createProxmoxListSdnVnetsTool, build: () => ({}) },
  "metrics servers": { create: createProxmoxListMetricServersTool, build: () => ({}) },
  "cluster options": { create: createProxmoxGetClusterOptionsTool, build: () => ({}) },
  "cluster log": {
    options: ["max"],
    create: createProxmoxClusterLogTool,
    build: (_p, f) => {
      const max = flagInt(f, "max");
      if (max !== undefined && (max < 1 || max > 1000)) {
        throw new UsageError("--max must be an integer from 1 to 1000");
      }
      return strip({ max });
    },
  },
  "tfa list": { positionalLimit: 1, create: createProxmoxListTfaTool, build: (p) => strip({ userid: p.length ? reqStr(p[0], "userid") : undefined }) },
  "groups list": { create: createProxmoxListGroupsTool, build: () => ({}) },
  "auth domains": { create: createProxmoxListAuthDomainsTool, build: () => ({}) },
  "unprotected-guests": { create: createProxmoxListUnprotectedGuestsTool, build: () => ({}) },
  "node journal": { options: ["node", "lastentries", "since", "until", "priority", "service", "kernel"], create: createProxmoxNodeJournalTool, build: (_p, f) => strip({ node: reqFlagStr(f, "node"), lastentries: flagInt(f, "lastentries"), since: flagInt(f, "since"), until: flagInt(f, "until"), priority: flagStr(f, "priority"), service: flagStr(f, "service"), kernel: f.kernel }) },
  "firewall log": { options: ["scope", "node", "vmid", "limit", "start", "since", "until"], create: createProxmoxFirewallLogTool, build: (_p, f) => strip({ scope: reqFlagStr(f, "scope"), node: flagStr(f, "node"), vmid: flagInt(f, "vmid"), limit: flagInt(f, "limit"), start: flagInt(f, "start"), since: flagInt(f, "since"), until: flagInt(f, "until") }) },
};

// These reads are MCP workflows rather than shell inventory commands.
export const CLI_EXEMPT: Readonly<Record<string, string>> = {
  proxmox_wait_task: "Polling workflow; use task status and task log from shell scripts.",
  proxmox_validate_qemu_smoke_source: "Specialized smoke-provisioning preflight, not operator inventory.",
};

const TWO_WORD = new Set(["vms", "containers", "vm", "container", "resource", "storage", "backups", "snapshots", "templates", "task", "disks", "services", "updates", "firewall", "backup-jobs", "users", "roles", "acl", "pools", "tokens", "cluster", "ha", "replication", "sdn", "metrics", "tfa", "groups", "auth", "node"]);

export const HELP = `proxmoxctl - read-only Proxmox VE control CLI (alias: proxops; shares the proxmox-mcp core)

Usage:
  proxmoxctl <command> [options]

Inventory:
  status                       PVE version + per-node status (exit 1 if a node is offline)
  vms list                     QEMU VMs across the cluster
  containers list              LXC containers across the cluster
  vm config <vmid>             Config of a QEMU VM
  container config <vmid>      Config of an LXC container
  resource get <vmid>          Cluster resource summary for a guest
  resource usage [<vmid>]      RRD usage [--timeframe hour|day|week|month|year]
  storage list                 Storage status [--node <node>]
  backups list                 Backup volumes [--node <node>] [--vmid <id>]
  snapshots list <vmid>        Snapshots of a guest
  templates list               CT/VM templates [--node] [--storage] [--kind ct|vm]
  pool-resources [<pool>]      Members of a resource pool
  next-vmid                    Next free VMID
  guest-network <vmid>         LXC network interfaces
  storage content <storage>    Volumes on a storage --node <node> [--content backup|iso|vztmpl|images] [--vmid <id>]
  disks list                   Physical disks + SMART health --node <node>
  services list                Host systemd services --node <node>
  updates list                 Pending APT updates --node <node> (needs a Sys.Modify token)
  firewall rules               Firewall rules --scope cluster|node|guest [--node <node>] [--vmid <id>]
  firewall options             Firewall options --scope cluster|node|guest [--node <node>] [--vmid <id>]

  storage config               Datacenter storage definitions
  backup-jobs list             Scheduled backup jobs
  unprotected-guests           Guests not covered by a backup job (disabled jobs count)
  users list                   Access users
  roles list                   Access roles and privileges
  acl list                     Access-control entries
  pools list                   Resource pools
  tokens list <userid>         API token metadata (never secrets)
  tfa list [<userid>]          TFA enrollment metadata (untrusted data)
  groups list                  Access groups and membership (untrusted data)
  auth domains                 Authentication domains (untrusted data)
  cluster status               Membership and quorum (exit 1 if offline or not quorate)
  ha status                    HA manager status (exit 1 for lost quorum or resource errors)
  ha resources                 HA-managed resources
  ha rules                     HA placement rules
  replication list             Storage replication jobs
  sdn zones                    SDN zones
  sdn vnets                    SDN virtual networks
  metrics servers              External metrics servers
  cluster options              Datacenter options
  cluster log                  Recent cluster log [--max <n>]
  node journal                 Journal --node <node> [--lastentries <n> | --since <epoch> --until <epoch>] [--priority <level|range>] [--service <unit>] [--kernel]
  firewall log                 Firewall log --scope node|guest [--node <node>] [--vmid <id>] [--limit <n>] [--start <n>] [--since <epoch>] [--until <epoch>]

Audit / tasks:
  audit-permissions            Token privilege audit on common paths [--pool <pool>]
  recent-tasks                 Recent cluster tasks [--limit <n>] [--vmid <id>]
  task status <upid>           Status of a task
  task log <upid>              Log of a task [--limit <n>] [--start <n>]

Server:
  mcp [--http]                 Start MCP over stdio, or authenticated HTTP
  help                         Show this help

Global options:
  --json                       Emit JSON instead of the summary view; access reads retain untrusted-data wrappers
  --                           End option parsing
  --version, -v                Print version
  --help, -h                   Show help

Environment:
  PROXMOX_URL, PROXMOX_TOKEN_ID, PROXMOX_TOKEN_SECRET, PROXMOX_TLS_INSECURE, PROXMOX_REQUEST_TIMEOUT_MS

This CLI is read-only. Lifecycle, snapshot, backup, and exec operations stay in the MCP server.`;

function reqInt(v: string | undefined, name: string): number {
  if (v === undefined) throw new UsageError(`${name} is required`);
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`${name} must be a non-negative integer`);
  return n;
}

function reqStr(v: string | undefined, name: string): string {
  if (v === undefined || v === "") throw new UsageError(`${name} is required`);
  return v;
}

function flagStr(flags: Flags, name: string): string | undefined {
  const v = flags[name];
  return typeof v === "string" ? v : undefined;
}

function reqFlagStr(flags: Flags, name: string): string {
  const v = flagStr(flags, name);
  if (v === undefined) throw new UsageError(`--${name} is required`);
  return v;
}

function flagInt(flags: Flags, name: string): number | undefined {
  const v = flagStr(flags, name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new UsageError(`--${name} must be an integer`);
  return n;
}

function strip(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

const GLOBAL_OPTIONS = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  json: { type: "boolean" },
} satisfies ParseArgsOptionsConfig;

const OPTIONS: Record<string, { type: "string" | "boolean"; short?: string }> = {
  ...Object.fromEntries(Object.values(COMMANDS).flatMap((spec) =>
    (spec.options ?? []).map((name) => [name, { type: "string" } as const]),
  )),
  ...GLOBAL_OPTIONS,
  http: { type: "boolean" },
  kernel: { type: "boolean" },
};

function checkOptions(flags: Flags, allowed: string[] = []): void {
  for (const name of Object.keys(flags)) {
    if (!Object.hasOwn(GLOBAL_OPTIONS, name) && !allowed.includes(name)) {
      throw new UsageError(`unknown option: --${name}`);
    }
  }
}

function checkPositionals(args: string[], limit: number): void {
  if (args.length > limit) throw new UsageError("unexpected positional argument");
}

export type Parsed =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "mcp" }
  | { kind: "mcp-http" }
  | { kind: "run"; command: string; toolArgs: Record<string, unknown>; json: boolean; health: boolean };

export function parseArgs(argv: string[]): Parsed {
  let options;
  try {
    options = parseOptions({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new UsageError(errorMessage(error));
  }
  const { values: flags, positionals: tokens } = options;
  const first = tokens[0];
  if (!first || first === "help" || (TWO_WORD.has(first) && tokens.length === 1 && (flags.help || flags.version))) {
    checkOptions(flags);
    checkPositionals(tokens.slice(1), 0);
    return flags.help || !flags.version ? { kind: "help" } : { kind: "version" };
  }
  if (first === "mcp") {
    checkOptions(flags, ["http"]);
    checkPositionals(tokens.slice(1), 0);
    if (flags.help) return { kind: "help" };
    if (flags.version) return { kind: "version" };
    return { kind: flags.http ? "mcp-http" : "mcp" };
  }

  let command: string;
  let positionals: string[];
  if (TWO_WORD.has(first)) {
    const second = tokens[1];
    if (!second) throw new UsageError(`incomplete command: "${first}" needs a subcommand`);
    command = `${first} ${second}`;
    positionals = tokens.slice(2);
  } else {
    command = first;
    positionals = tokens.slice(1);
  }

  if (!Object.hasOwn(COMMANDS, command)) throw new UsageError(`unknown command: ${command}`);
  const spec = COMMANDS[command];
  checkOptions(flags, spec.options);
  checkPositionals(positionals, spec.positionalLimit ?? 0);
  if (flags.help) return { kind: "help" };
  if (flags.version) return { kind: "version" };
  return { kind: "run", command, toolArgs: spec.build(positionals, flags), json: !!flags.json, health: !!spec.health };
}

function healthRows(data: unknown, key: string, label: string): Record<string, unknown>[] {
  const rows = (data as Record<string, unknown> | null)?.[key];
  if (!Array.isArray(rows) || !rows.every((row) => row && typeof row === "object" && !Array.isArray(row))) {
    throw new Error(`invalid ${label} rows`);
  }
  if (rows.length === 0) throw new Error(`no ${label} rows`);
  return rows;
}

function isBinaryFlag(value: unknown): value is boolean | 0 | 1 {
  return typeof value === "boolean" || value === 0 || value === 1;
}

function clusterRowHealthy(row: Record<string, unknown>): boolean {
  if (row.type === "cluster") {
    if (!isBinaryFlag(row.quorate)) throw new Error("cluster row needs a binary quorate flag");
    return Boolean(row.quorate);
  }
  if (row.type === "node") {
    if (!isBinaryFlag(row.online)) throw new Error("cluster node row needs a binary online flag");
    return Boolean(row.online) && row.quorate !== 0 && row.quorate !== false;
  }
  throw new Error("unknown cluster membership row type");
}

const HA_RESOURCE_STATES = new Set([
  "started", "stopped", "request_start", "request_stop", "request_start_balance",
  "fence", "recovery", "migrate", "relocate", "freeze", "error",
  "starting", "stopping", "disabled", "ignore", "ignored", "queued", "deleting",
  "not found", "clearing error flag",
]);

function haRowHealthy(row: Record<string, unknown>): boolean {
  const status = typeof row.status === "string" ? row.status : "";
  const state = typeof row.state === "string" ? row.state : "";
  if (row.quorate !== undefined && !isBinaryFlag(row.quorate)) {
    throw new Error("HA status row has an invalid quorate flag");
  }
  const hasQuorum = row.quorate !== false && row.quorate !== 0;
  switch (row.type) {
    case "quorum":
      if (status !== "OK" && !/^No quorum(?:$| on node )/.test(status)) {
        throw new Error("HA quorum row needs a recognized status");
      }
      return hasQuorum && status === "OK";
    case "service":
    case "resource": {
      const legacyState = /^\S+ \([^,]+, ([^)]+)\)$/.exec(status)?.[1] ?? status;
      if (!HA_RESOURCE_STATES.has(state) && !HA_RESOURCE_STATES.has(legacyState)) {
        throw new Error(`HA ${row.type} row needs a recognized status or state`);
      }
      return hasQuorum && state !== "error" && legacyState !== "error";
    }
    case "master":
    case "lrm":
    case "fencing":
      if (!status.trim()) throw new Error(`HA ${row.type} row needs a status`);
      return hasQuorum && status !== "error" && state !== "error";
    default:
      throw new Error("unknown HA status row type");
  }
}

function commandHealthy(command: string, data: unknown): boolean {
  if (command === "status") {
    const nodes = healthRows(data, "nodes", "node status");
    if (nodes.some((node) => typeof node.status !== "string" || !node.status.trim())) {
      throw new Error("missing node status");
    }
    return nodes.every((node) => node.status === "online");
  }
  if (command === "cluster status") {
    return healthRows(data, "nodes", "cluster membership").map(clusterRowHealthy).every(Boolean);
  }
  if (command === "ha status") {
    const entries = healthRows(data, "entries", "HA status");
    const health = entries.map(haRowHealthy);
    if (!entries.some((entry) => entry.type === "quorum")) throw new Error("no quorum status in HA response");
    return health.every(Boolean);
  }
  return true;
}

function summarize(item: unknown): string {
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    const keys = ["vmid", "name", "node", "status", "state", "type", "storage", "content", "volid", "size", "upid", "starttime", "snapname", "pool", "id", "userid", "roleid", "path", "ugid", "poolid", "tokenid", "groupid", "realm", "quorate", "online", "sid", "zone", "vnet", "schedule", "enable", "enabled", "t", "msg", "comment", "description", "entries", "users"].filter(
      (k) => k in o,
    );
    if (keys.length) return keys.map((k) => `${k}=${typeof o[k] === "object" ? JSON.stringify(o[k]) : String(o[k])}`).join("  ");
    return JSON.stringify(o);
  }
  return String(item);
}

function render(data: unknown): string {
  if (Array.isArray(data)) {
    return [`${data.length} item(s):`, ...data.map((it) => `  ${summarize(it)}`)].join("\n");
  }
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const arrKey = Object.keys(obj).find((k) => Array.isArray(obj[k]));
    if (arrKey) {
      const arr = obj[arrKey] as unknown[];
      const head = Object.entries(obj)
        .filter(([k, v]) => k !== arrKey && (typeof v !== "object" || v === null))
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(" ");
      const heading = `${arr.length} ${arrKey}${head ? `  (${head})` : ""}:`;
      return [heading, ...arr.map((it) => `  ${summarize(it)}`)].join("\n");
    }
  }
  return JSON.stringify(data, null, 2);
}

function boundedWriter(write: (text: string) => void, maxBytes: number): (text: string) => void {
  return (text) => {
    const result = finalizeToolResult({ content: [{ type: "text", text }] }, maxBytes);
    write(result.content[0].text);
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface CliDeps {
  out: (s: string) => void;
  err: (s: string) => void;
  makeClient: () => ProxmoxClient;
  serve: () => Promise<void>;
  credentials?: { tokenId?: string; tokenSecret?: string };
}

export async function run(argv: string[], deps: CliDeps): Promise<number> {
  const maxBytes = resolveMaxResultBytes();
  const out = boundedWriter(deps.out, maxBytes);
  const err = boundedWriter(deps.err, maxBytes);
  if (deps.credentials) {
    registerProxmoxCredentials(deps.credentials.tokenId, deps.credentials.tokenSecret, err);
  }

  let parsed: Parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    err(`${errorMessage(error)}\n\n${HELP}`);
    return 2;
  }

  try {
    if (parsed.kind === "help") {
      out(HELP);
      return 0;
    }
    if (parsed.kind === "version") {
      out(pkg.version);
      return 0;
    }
    if (parsed.kind === "mcp-http") {
      await startHttpServer(err);
      return 0;
    }
    if (parsed.kind === "mcp") {
      await deps.serve();
      return 0;
    }

    const client = deps.makeClient();
    const spec = COMMANDS[parsed.command];
    const tool = spec.create(() => client);
    const result = await tool.execute("cli", parsed.toolArgs);
    const text = result.content[0].text;
    const untrusted = text.startsWith("<untrusted-data>\n") && text.endsWith("\n</untrusted-data>");
    const data = JSON.parse(untrusted ? text.slice("<untrusted-data>\n".length, -"\n</untrusted-data>".length) : text);
    const healthy = !parsed.health || commandHealthy(parsed.command, data);
    let output = parsed.json ? JSON.stringify(data) : render(data);
    if (untrusted) {
      output = parsed.json ? text : `<untrusted-data>\n${output.replace(/<\/untrusted-data>/gi, "\\u003c/untrusted-data>")}\n</untrusted-data>`;
    }
    out(output);
    return healthy ? 0 : 1;
  } catch (error) {
    err(errorMessage(error));
    return 1;
  }
}

// True when this module is the process entrypoint (symlink-safe).
const isEntrypoint = (() => {
  const arg = process.argv[1];
  if (typeof arg !== "string") return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(arg)).href;
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  const maxBytes = resolveMaxResultBytes();
  const line = (text: string) => Buffer.byteLength(text) < maxBytes ? `${text}\n` : text;
  void run(process.argv.slice(2), {
    out: (text) => process.stdout.write(line(text)),
    err: (text) => process.stderr.write(line(text)),
    credentials: {
      tokenId: process.env.PROXMOX_TOKEN_ID,
      tokenSecret: process.env.PROXMOX_TOKEN_SECRET,
    },
    makeClient: () => {
      const cfg = resolveConfig(process.env);
      return new ProxmoxClient(cfg, { requestTimeoutMs: cfg.requestTimeoutMs });
    },
    serve: startServer,
  }).then((code) => {
    process.exitCode = code;
  });
}
