import { hostnameFromUrl, type ProxmoxConfig } from "./config.ts";
import { execInLxc, execViaDirectSsh } from "./ssh-executor.ts";
import type { SshExecutor } from "./tools/_util.ts";
import type { VmSshDefaults } from "./tools/ssh-target.ts";

/** SSH executor and VM defaults shared by the stdio server and the OpenClaw plugin. */
export function buildSshWiring(cfg: ProxmoxConfig): { getSsh: () => SshExecutor; vmDefaults: VmSshDefaults } {
  const verify = { knownHostsPath: cfg.ssh.knownHostsPath, insecureHostKey: cfg.ssh.insecureHostKey };
  const hostCfg = {
    host: cfg.ssh.host,
    port: cfg.ssh.port,
    user: cfg.ssh.user,
    keyPath: cfg.ssh.keyPath,
    ...verify,
  };
  const getSsh = (): SshExecutor => ({
    execInLxc: (vmid, command, timeoutMs, stdin) => execInLxc(hostCfg, vmid, command, timeoutMs, stdin),
    execViaDirectSsh: (target, command, timeoutMs, stdin) =>
      execViaDirectSsh({ ...target, ...verify }, command, timeoutMs, stdin),
  });
  const vmDefaults: VmSshDefaults = {
    vmUser: cfg.ssh.vmUser,
    vmKeyPath: cfg.ssh.vmKeyPath,
    hostKeyPath: cfg.ssh.keyPath,
    allowHostKeyForVm: cfg.ssh.allowHostKeyForVm,
    hypervisorHosts: [cfg.ssh.host, hostnameFromUrl(cfg.url)],
  };
  return { getSsh, vmDefaults };
}
