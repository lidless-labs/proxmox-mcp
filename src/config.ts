export interface ProxmoxSshConfig {
  host: string;
  port: number;
  user: string;
  keyPath: string;
  vmUser: string;
  vmKeyPath: string;
  /** known_hosts file for SSH host key verification (PROXMOX_SSH_KNOWN_HOSTS). */
  knownHostsPath?: string;
  /** PROXMOX_SSH_INSECURE_HOSTKEY=1: skip host key verification. */
  insecureHostKey?: boolean;
  /** PROXMOX_VM_SSH_ALLOW_HOST_KEY=1: let direct VM SSH reuse the hypervisor key. */
  allowHostKeyForVm?: boolean;
}

export interface ProxmoxConfig {
  url: string;
  tokenId: string;
  tokenSecret: string;
  tlsInsecure: boolean;
  requestTimeoutMs: number;
  ssh: ProxmoxSshConfig;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function isTruthy(value: string | undefined): boolean {
  if (!value) return false;
  return ["true", "1", "yes"].includes(value.toLowerCase());
}

export function hostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

// The URL may carry credentials, so the message never repeats it.
function assertHttpUrl(url: string): void {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    throw new ConfigError("PROXMOX_URL must be an absolute http(s) URL");
  }
  if (protocol !== "https:" && protocol !== "http:") {
    throw new ConfigError("PROXMOX_URL must use the http or https scheme");
  }
}

function parsePort(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new ConfigError(`${name} must be an integer from 1 to 65535`);
  }
  return port;
}

function parseRequestTimeout(value: string | undefined): number {
  if (value === undefined || value === "") return 30000;
  const timeout = Number(value);
  if (!/^\d+$/.test(value) || timeout < 1000 || timeout > 300000) {
    throw new ConfigError("PROXMOX_REQUEST_TIMEOUT_MS must be an integer from 1000 to 300000");
  }
  return timeout;
}

export function resolveConfig(env: Record<string, string | undefined>): ProxmoxConfig {
  const url = env.PROXMOX_URL;
  const tokenId = env.PROXMOX_TOKEN_ID;
  const tokenSecret = env.PROXMOX_TOKEN_SECRET;
  if (!url) throw new ConfigError("PROXMOX_URL is required");
  if (!tokenId) throw new ConfigError("PROXMOX_TOKEN_ID is required");
  if (!tokenSecret) throw new ConfigError("PROXMOX_TOKEN_SECRET is required");
  const trimmedUrl = url.replace(/\/+$/, "");
  assertHttpUrl(trimmedUrl);
  const sshHost = env.PROXMOX_SSH_HOST ?? hostnameFromUrl(trimmedUrl);
  const sshPort = parsePort(env.PROXMOX_SSH_PORT, "PROXMOX_SSH_PORT", 22);
  const sshUser = env.PROXMOX_SSH_USER ?? "root";
  const sshKey = env.PROXMOX_SSH_KEY ?? "~/.ssh/id_ed25519";
  return {
    url: trimmedUrl,
    tokenId,
    tokenSecret,
    tlsInsecure: isTruthy(env.PROXMOX_TLS_INSECURE),
    requestTimeoutMs: parseRequestTimeout(env.PROXMOX_REQUEST_TIMEOUT_MS),
    ssh: {
      host: sshHost,
      port: sshPort,
      user: sshUser,
      keyPath: sshKey,
      vmUser: env.PROXMOX_VM_SSH_USER ?? sshUser,
      vmKeyPath: env.PROXMOX_VM_SSH_KEY ?? sshKey,
      knownHostsPath: env.PROXMOX_SSH_KNOWN_HOSTS || "~/.ssh/known_hosts",
      insecureHostKey: isTruthy(env.PROXMOX_SSH_INSECURE_HOSTKEY),
      allowHostKeyForVm: isTruthy(env.PROXMOX_VM_SSH_ALLOW_HOST_KEY),
    },
  };
}
