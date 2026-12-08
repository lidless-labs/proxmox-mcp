import { lookup } from "node:dns/promises";
import { realpathSync } from "node:fs";
import { isIP, isIPv4 } from "node:net";
import { resolve as resolvePath } from "node:path";
import type { ProxmoxClient } from "../proxmox-client.ts";
import { expandHome, type SshHostConfig } from "../ssh-executor.ts";

export interface VmSshDefaults {
  vmUser: string;
  vmKeyPath: string;
  /** The hypervisor SSH key (PROXMOX_SSH_KEY). server.ts supplies it. */
  hostKeyPath?: string;
  /** Opt-in (PROXMOX_VM_SSH_ALLOW_HOST_KEY=1) to let VM SSH reuse the hypervisor key. */
  allowHostKeyForVm?: boolean;
  /** Hostnames or addresses of the hypervisor (SSH host and API URL host). */
  hypervisorHosts?: string[];
}

interface AgentIface {
  name?: string;
  "ip-addresses"?: Array<{ "ip-address-type"?: string; "ip-address"?: string }>;
}

function nonEmptyEnv(key: string): string | null {
  const value = process.env[key];
  return value && value.length > 0 ? value : null;
}

function usableIpv4(ip: string): boolean {
  if (ip.startsWith("127.")) return false;
  if (ip.startsWith("169.254.")) return false;
  if (ip === "0.0.0.0") return false;
  return true;
}

export class GuestSshTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuestSshTargetError";
  }
}

// The guest controls what the agent reports, so a hypervisor address in the answer is
// never a valid VM target. Addresses come from config (SSH host, API URL host) and from
// the cluster node list. A failed lookup or a token without cluster access narrows the
// set but does not block the call; the SSH host key check still applies.
async function hypervisorAddresses(client: ProxmoxClient, defaults: VmSshDefaults): Promise<Set<string>> {
  const addresses = new Set<string>();
  for (const host of defaults.hypervisorHosts ?? []) {
    if (!host) continue;
    if (isIP(host)) {
      addresses.add(host);
      continue;
    }
    try {
      for (const r of await lookup(host, { all: true })) addresses.add(r.address);
    } catch {
      // Unresolvable name: nothing to compare against.
    }
  }
  try {
    const status = await client.get<Array<{ type?: string; ip?: string }>>("/cluster/status");
    for (const item of Array.isArray(status) ? status : []) {
      if (item?.type === "node" && typeof item.ip === "string") addresses.add(item.ip);
    }
  } catch {
    // Standalone node or limited token.
  }
  return addresses;
}

export async function resolveQemuSshHost(
  client: ProxmoxClient,
  node: string,
  vmid: number,
  defaults: VmSshDefaults = { vmUser: "", vmKeyPath: "" },
): Promise<string | null> {
  const envHost = nonEmptyEnv(`PROXMOX_VM_${vmid}_SSH_HOST`);
  if (envHost) return envHost;
  let reported: string[] = [];
  try {
    const data = await client.get<{ result?: AgentIface[] }>(
      `/nodes/${node}/qemu/${vmid}/agent/network-get-interfaces`,
    );
    for (const iface of data?.result ?? []) {
      if (iface.name === "lo") continue;
      for (const entry of iface["ip-addresses"] ?? []) {
        const ip = entry["ip-address"];
        if (!ip) continue;
        if (entry["ip-address-type"] !== "ipv4") continue;
        // Only a canonical dotted-quad counts. Forms like zero-padded octets, "167772161" or a
        // hostname still resolve at connect time, so they could slip past the clash check.
        if (!isIPv4(ip) || !usableIpv4(ip)) continue;
        reported.push(ip);
      }
    }
  } catch {
    // Guest agent unavailable. Callers produce the user-facing error.
    reported = [];
  }
  if (reported.length === 0) return null;
  const hypervisor = await hypervisorAddresses(client, defaults);
  const clash = reported.find((ip) => hypervisor.has(ip));
  if (clash) {
    throw new GuestSshTargetError(
      `guest agent for vmid ${vmid} reported ${clash}, which is a hypervisor address. ` +
        `Refusing to use an agent-reported address that points at the hypervisor; ` +
        `pin the VM address with PROXMOX_VM_${vmid}_SSH_HOST instead.`,
    );
  }
  return reported[0];
}

export function qemuSshKeyPath(vmid: number, defaults: VmSshDefaults): string {
  return nonEmptyEnv(`PROXMOX_VM_${vmid}_SSH_KEY`) ?? defaults.vmKeyPath;
}

function canonicalPath(p: string): string {
  const resolved = resolvePath(expandHome(p));
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

// Resolves symlinks when the files exist, so a link to the hypervisor key is caught.
function samePath(a: string, b: string): boolean {
  return canonicalPath(a) === canonicalPath(b);
}

/**
 * Direct SSH to a VM must not reuse the hypervisor's key unless the operator opts in.
 * Without this, a VM that redirects the connection receives a key the hypervisor trusts.
 */
export function assertVmKeyNotHypervisorKey(vmid: number, defaults: VmSshDefaults): void {
  if (defaults.allowHostKeyForVm || !defaults.hostKeyPath) return;
  if (!samePath(qemuSshKeyPath(vmid, defaults), defaults.hostKeyPath)) return;
  throw new GuestSshTargetError(
    `refusing direct SSH to vmid ${vmid} with the hypervisor SSH key. ` +
      `Set PROXMOX_VM_SSH_KEY (or PROXMOX_VM_${vmid}_SSH_KEY) to a key dedicated to guests, ` +
      `use PROXMOX_EXEC_BACKEND=guest-agent, or set PROXMOX_VM_SSH_ALLOW_HOST_KEY=1 to keep reusing the hypervisor key.`,
  );
}

export function qemuSshTarget(vmid: number, host: string, defaults: VmSshDefaults): SshHostConfig {
  return {
    host,
    port: 22,
    user: nonEmptyEnv(`PROXMOX_VM_${vmid}_SSH_USER`) ?? defaults.vmUser,
    keyPath: qemuSshKeyPath(vmid, defaults),
  };
}

export function missingQemuSshHostMessage(vmid: number): string {
  return (
    `vmid ${vmid} is QEMU and has no PROXMOX_VM_${vmid}_SSH_HOST set and guest agent did not return a usable IP. ` +
    `Install qemu-guest-agent in the VM and enable it with 'qm set ${vmid} --agent 1', or pin the IP via env.`
  );
}
