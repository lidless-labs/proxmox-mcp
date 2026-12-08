import { Client } from "ssh2";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { checkHostKey } from "./known-hosts.ts";

export const DEFAULT_KNOWN_HOSTS_PATH = "~/.ssh/known_hosts";

export interface SshHostConfig {
  host: string;
  port: number;
  user: string;
  keyPath: string;
  /** known_hosts file used to verify the server host key. Default ~/.ssh/known_hosts. */
  knownHostsPath?: string;
  /** Skip host key verification (PROXMOX_SSH_INSECURE_HOSTKEY=1). Lab use only. */
  insecureHostKey?: boolean;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export type SshExecPhase = "connect" | "exec" | "timeout";
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;

export class SshExecError extends Error {
  constructor(public phase: SshExecPhase, message: string) {
    super(`ssh ${phase}: ${message}`);
    this.name = "SshExecError";
  }
}

export function expandHome(p: string): string {
  if (p.startsWith("~/")) return homedir() + p.slice(1);
  if (p === "~") return homedir();
  return p;
}

async function loadKey(keyPath: string): Promise<Buffer> {
  try {
    return await readFile(expandHome(keyPath));
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      throw new SshExecError("connect", `key file not found: ${keyPath}`);
    }
    throw new SshExecError("connect", `cannot read key file ${keyPath}: ${err.message}`);
  }
}

function base64(s: string): string {
  return Buffer.from(s, "utf8").toString("base64");
}

function buildLxcCommand(vmid: number, command: string): string {
  const b64 = base64(command);
  return `sudo pct exec ${vmid} -- sh -c "$(echo ${b64} | base64 -d)"`;
}

function buildDirectCommand(command: string): string {
  const b64 = base64(command);
  return `sh -c "$(echo ${b64} | base64 -d)"`;
}

function resolveMaxOutputBytes(): number {
  const raw = process.env.PROXMOX_SSH_MAX_OUTPUT_BYTES;
  if (!raw) return DEFAULT_MAX_OUTPUT_BYTES;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1024) return DEFAULT_MAX_OUTPUT_BYTES;
  return parsed;
}

async function runOverSsh(
  cfg: SshHostConfig,
  remoteCommand: string,
  timeoutMs: number,
  stdin?: string,
): Promise<ExecResult> {
  const key = await loadKey(cfg.keyPath);
  const maxOutputBytes = resolveMaxOutputBytes();
  return new Promise<ExecResult>((resolve, reject) => {
    const conn = new Client();
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let hostKeyFailure: string | null = null;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { conn.end(); } catch {}
      try { conn.destroy(); } catch {}
      reject(new SshExecError("timeout", `command exceeded ${timeoutMs}ms`));
    }, timeoutMs);

    const finish = (result: ExecResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { conn.end(); } catch {}
      resolve(result);
    };

    const fail = (phase: SshExecPhase, message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { conn.end(); } catch {}
      try { conn.destroy(); } catch {}
      reject(new SshExecError(phase, message));
    };

    const appendOutput = (streamName: "stdout" | "stderr", chunk: Buffer) => {
      if (settled) return;
      if (streamName === "stdout") {
        stdoutBytes += chunk.length;
        if (stdoutBytes > maxOutputBytes) {
          fail("exec", `stdout exceeded ${maxOutputBytes} bytes`);
          return;
        }
        stdout += chunk.toString("utf8");
        return;
      }
      stderrBytes += chunk.length;
      if (stderrBytes > maxOutputBytes) {
        fail("exec", `stderr exceeded ${maxOutputBytes} bytes`);
        return;
      }
      stderr += chunk.toString("utf8");
    };

    conn.on("error", (err: Error) => fail("connect", hostKeyFailure ?? err.message));

    // Fail closed: the key must match a known_hosts entry before the handshake finishes,
    // so no command or stdin is sent to an unverified server.
    const verifyHostKey = (presented: Buffer | string, accept: (ok: boolean) => void): void => {
      const reject = (reason: string) => {
        hostKeyFailure = `host key not trusted for ${cfg.host}: ${reason}`;
        accept(false);
      };
      if (!Buffer.isBuffer(presented)) return reject("unexpected host key format");
      const knownHostsPath = cfg.knownHostsPath ?? DEFAULT_KNOWN_HOSTS_PATH;
      readFile(expandHome(knownHostsPath)).then(
        (raw) => {
          const result = checkHostKey(String(raw), cfg.host, cfg.port, presented);
          if (result.status === "trusted") return accept(true);
          if (result.status === "revoked") return reject("the presented key is marked revoked");
          if (result.status === "changed") {
            return reject(`the key differs from the one in ${knownHostsPath}`);
          }
          reject(`no entry in ${knownHostsPath} (add one, or set PROXMOX_SSH_INSECURE_HOSTKEY=1 to skip verification)`);
        },
        (e: NodeJS.ErrnoException) => reject(`cannot read ${knownHostsPath}: ${e.code ?? e.message}`),
      );
    };

    conn.on("ready", () => {
      conn.exec(remoteCommand, (err, stream) => {
        if (err) return fail("exec", err.message);
        stream.on("data", (chunk: Buffer) => {
          appendOutput("stdout", chunk);
        });
        stream.stderr.on("data", (chunk: Buffer) => {
          appendOutput("stderr", chunk);
        });
        stream.on("close", (code: number | null) => {
          finish({ stdout, stderr, exitCode: code ?? -1 });
        });
        if (stdin !== undefined) {
          stream.write(stdin);
          stream.end();
        }
      });
    });

    conn.connect({
      host: cfg.host,
      port: cfg.port,
      username: cfg.user,
      privateKey: key,
      readyTimeout: timeoutMs,
      ...(cfg.insecureHostKey ? {} : { hostVerifier: verifyHostKey }),
    });
  });
}

export async function execInLxc(
  hostCfg: SshHostConfig,
  vmid: number,
  command: string,
  timeoutMs: number,
  stdin?: string,
): Promise<ExecResult> {
  return runOverSsh(hostCfg, buildLxcCommand(vmid, command), timeoutMs, stdin);
}

export async function execViaDirectSsh(
  targetCfg: SshHostConfig,
  command: string,
  timeoutMs: number,
  stdin?: string,
): Promise<ExecResult> {
  return runOverSsh(targetCfg, buildDirectCommand(command), timeoutMs, stdin);
}
