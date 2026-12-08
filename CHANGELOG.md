# Changelog

All notable changes to proxmox-mcp are documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html) once it reaches 1.0.

> proxmox-mcp is WIP and pre-1.0. Changes under `[Unreleased]` are in the repository and await a tagged release.

## [Unreleased]

### Changed

- SSH hardening. Every SSH connection now verifies the server host key against
  `~/.ssh/known_hosts`. `PROXMOX_SSH_KNOWN_HOSTS` selects another file, and
  `PROXMOX_SSH_INSECURE_HOSTKEY=1` restores the old behavior. Direct SSH to a
  QEMU VM refuses the Proxmox host key unless `PROXMOX_VM_SSH_KEY` names another key
  or `PROXMOX_VM_SSH_ALLOW_HOST_KEY=1` is set. A guest-agent-reported address that
  matches the Proxmox host or a cluster node fails the call before connecting.
- `proxmox_cleanup_smoke_resources` accepts only the `mcp-smoke` pool and a name
  prefix that starts with `mcp-smoke-`. Other values are refused before any request.

## [0.13.1] - 2026-12-02

### Fixed

- MCP initialization reports the installed package version. CI and npm
  publishing check that value using the installed package.

## [0.13.0] - 2026-12-02

### Changed

- Node 20 is no longer supported. Node 22 or later is required. Node 20 reached end of life on 2026-04-30.

### Added

- Added read tools for TFA, groups, authentication domains, node logs, and firewall logs.

- `proxmoxctl` exposes the remaining operator-facing Tier-1 reads, including access metadata, cluster/HA health, SDN, logs, and backup coverage. Cluster and HA status return exit 1 for unhealthy output. Access reads preserve MCP untrusted-data handling, and an inventory parity test requires an explicit CLI decision for every read tool.

- `proxmox_list_unprotected_guests` lists guests Proxmox reports not covered by any backup job through `/cluster/backup-info/not-backed-up`. Disabled jobs still count as coverage. Proxmox resolves `all`, `vmid`, pool, and exclude selectors. Results include only guests the token holds `VM.Audit` on, and the endpoint requires `Sys.Audit` on `/`.

### Fixed

- Proxmox API clients reject redirects and stop reading responses at the size limit. Oversized errors preserve their HTTP status, and oversized successful writes report an unknown outcome.

- POST, PUT, and DELETE report an unknown outcome after a connection failure or interrupted response-body read and do not retry the write. Check `proxmox_recent_tasks` before retrying.

- Proxmox API requests now have a configurable deadline (`PROXMOX_REQUEST_TIMEOUT_MS`, default 30000 ms) that covers response-body reads. Timed-out GETs keep the single retry. Timed-out writes report an unknown outcome and stop.
- Tool annotations: `tools/list` now reports `destructiveHint: true` for the safe-write tools that execute commands, write files, stop, reset, reboot or suspend workloads, delete pools, tokens, backup jobs, firewall rules, HA resources and replication jobs, or change credentials, permissions, firewall state, disk placement or guest configuration. The four confirm-gated guest reads report `readOnlyHint: true`. `idempotentHint` is set where it holds, and `openWorldHint` is stated on every tool. Gates and tiers are unchanged.
- Successful tool results now pass through secret redaction, as errors already did.
- Tool results above `PROXMOX_MAX_RESULT_BYTES` (default 100000) are replaced by a small JSON envelope instead of being returned whole. Upstream error text is capped at 2000 characters.
- `PROXMOX_URL` must be an http(s) URL and `PROXMOX_SSH_PORT` must be an integer from 1 to 65535. Invalid values fail at startup with a `ConfigError` instead of producing `NaN` or a confusing connection error.

### Security

- Updated the resolved production `cross-spawn` dependency to 7.1.2.

## [0.12.0] - 2026-10-19

### Added

- Authenticated Streamable HTTP mode via `proxmoxctl mcp --http`, with per-session deferred tool state, loopback binding, request guards, and a systemd user-unit example. Existing stdio entry points remain available.

- **Deferred tool loading** (experimental, opt-in via `PROXMOX_DEFERRED_TOOLS=1`): the server starts with a single `proxmox_search_tools` tool instead of all 96. An agent describes its task, gets matching tool descriptors back, and those tools are added to that connection's tool list, followed by `notifications/tools/list_changed` so the client re-reads it and calls the chosen tool with its own typed schema. Measured on a live connection: visible `tools/list` payload drops from 68,495 bytes to 1,400 (98% reduction). Verified end to end on Claude Code 2.1.219, which re-lists 2ms after the notification. Default behavior is unchanged when the flag is unset: full static tool list, no search tool, no `listChanged` capability advertised.
  - Safety is unchanged by design. Tool visibility is a token optimization, not a gate: destructive tools are searchable, search results carry each tool's tier and the gate arguments it requires, and a tool reached through search still needs `confirm` + `destructive` + `PROXMOX_ENABLE_DESTRUCTIVE`. Calling a registered tool that search has not surfaced is still honored, since refusing would add a second, weaker enforcement surface rather than any safety.

### Fixed

- OpenClaw plugin entry now points at the compiled `./dist/index.js`. The previous `./index.ts` entry was not in the published package, so OpenClaw and ClawHub could not load the plugin from npm.
- The npm publish workflow and package metadata from the v0.5.1 release line are now on the default branch, and the publish job audits runtime dependencies only (`npm audit --omit=dev`).
- Refreshed the lockfile with `npm audit fix`; runtime dependencies audit clean.

- **Short secrets no longer shred redacted output.** `registerSecret()` replaced every registered secret as a bare substring regardless of length, so a one-character `PROXMOX_TOKEN_SECRET` turned a normal gate error into `proxmox_REDACTEDnapREDACTEDhot_reREDACTEDource iREDACTED a write operation`, hiding the message exactly when it mattered. Secrets shorter than 8 characters are now redacted only where they stand alone (delimited by non-alphanumerics or the string edges), and a short secret no longer causes every base64 blob in the output to be redacted wholesale. Short secrets remain registered and redacted, because `registerSecret()` also takes user-supplied guest credentials (`cipassword`, container `password`) that are legitimately short. A one-time stderr warning fires when a registered secret is suspiciously short, so a truncated credential is visible instead of silent.

## [0.11.0] - 2026-07-14

Large control-surface expansion: 42 -> 96 tools across config-mutation, lifecycle, storage, node-ops, firewall, disk/storage management, access control, and cluster/HA/SDN, plus agent-UX ergonomics (task-await, guest-agent exec backend, CLI reads). Every new write was verified end-to-end against a live Proxmox VE 9.2 cluster except storage replication (needs a second node).

### Added

- **Cluster / HA / SDN observability** (tool surface 82 -> 96): `cluster_status`, `ha_status`, `list_ha_resources`, `list_ha_rules` (PVE 9+ replacement for HA groups), `list_replication`, `list_sdn_zones`, `list_sdn_vnets`, `list_metric_servers`, `get_cluster_options`, `cluster_log` (reads); `add_ha_resource`/`delete_ha_resource` and `create_replication`/`delete_replication` (Tier-2). Reads and the HA add/remove path verified live on a PVE 9.2 node; replication writes are fake-tested only (no second node available to replicate to). HA management requires a `Sys.Console` token.
- **Access control & pools** (tool surface 71 -> 82): `list_users`, `list_roles`, `list_acl`, `list_pools`, `list_tokens` (reads); `set_acl` (grant/revoke a role for a user/token/group on a path), `create_token`/`delete_token` (API tokens; create returns the secret once), and `create_pool`/`update_pool`/`delete_pool` (all Tier-2). Verified live on a PVE 9.2 cluster (pool create/update/delete, token create+delete round-trip, and an ACL grant removed via `set_acl`).
- **Disk & storage management** (tool surface 64 -> 71): `move_disk` (relocate a VM disk / container volume across storages, Tier-2 + wait), `list_storage_config`/`create_storage`/`delete_storage` (datacenter storage definitions; create Tier-2, delete Tier-3), and `list_backup_jobs`/`create_backup_job`/`delete_backup_job` (scheduled vzdump jobs; create/delete Tier-2). All verified live on a PVE 9.2 cluster (dir-storage create+delete, CT rootfs moved local-lvm -> dir storage, backup-job create/list/delete).
- **Task-await**: `wait: true` (+ optional `wait_timeout`, default 120s) on the nine long-running tools (create container/VM, clone, backup, restore, migrate, resize, download-url, destroy). The result then carries a `task` object with `done`/`exitstatus`/`ok`, so an agent can act on the outcome without a separate poll. Verified live (a WARNINGS exit correctly reports `ok:false`).
- **Guest-agent exec backend**: set `PROXMOX_EXEC_BACKEND=guest-agent` to run QEMU `exec`/`read_file`/`write_file`/`stat`/`list`/`service` tools through the qemu-guest-agent API instead of SSH - no in-guest SSH key or host-to-VM network path required (needs the token's `VM.GuestAgent.*` privileges). LXC still uses `pct exec` over host SSH. QEMU exec is centralized in one place so the backend choice is a single toggle. Verified live against a running VM (exec, file read, and file write round-trip).
- **CLI reads**: `proxmoxctl` gains `storage content`, `disks list`, `services list`, `updates list`, `firewall rules`, and `firewall options`. Still read-only.
- `ProxmoxClient` now encodes array body params as repeated keys (PVE's convention, e.g. the guest-agent `command` array).

### Added (control tools)

- **Lifecycle tools** (Tier-2): `proxmox_suspend_resource`, `proxmox_resume_resource`, `proxmox_reset_resource` (QEMU hard reset), and `proxmox_convert_to_template` (one-way).
- **Storage-plane tools**: `proxmox_list_storage_content` (Tier-1: browse ISOs/templates/images/backups), `proxmox_download_url` (Tier-2: fetch an ISO/template from a URL), and `proxmox_delete_volume` (Tier-3 destructive: prune a backup/ISO/image/disk).
- **Node-ops tools**: `proxmox_list_node_services`, `proxmox_list_disks` (SMART health), `proxmox_list_updates` (Tier-1 reads; `list_updates` needs a Sys.Modify token per Proxmox), `proxmox_cancel_task` (Tier-2: abort a running task), and `proxmox_node_power` (Tier-3 destructive: reboot/shutdown a whole node).
- **Firewall tools** across cluster/node/guest scope: `proxmox_list_firewall_rules`, `proxmox_get_firewall_options` (Tier-1 reads), and `proxmox_add_firewall_rule`, `proxmox_delete_firewall_rule`, `proxmox_set_firewall_enabled` (Tier-2 writes).
- **Config-mutation tools** (Tier-2 safe writes), closing the gap where the server could create and destroy guests but not modify existing ones:
  - `proxmox_update_vm_config` / `proxmox_update_container_config`: edit an existing guest's config (cores, memory, network, description, tags, etc.) via `PUT .../config`, with typed common fields plus a generic `set`/`unset` escape hatch for arbitrary keys.
  - `proxmox_resize_disk`: grow a VM or container disk (`PUT .../resize`, grow-only per Proxmox).
  - `proxmox_restore_backup`: restore a vzdump/PBS archive into a VMID. Restoring to a new VMID is Tier-2; overwriting an existing VMID escalates to the full destructive gate. (LXC restores correctly use the `ostemplate` field the PVE API expects.)
  - `proxmox_migrate_resource`: migrate a VM (online/live) or container (restart mode) to another node.
- `ProxmoxClient.put()` for PVE's config-mutation endpoints.
- Maintainer-health docs: `SECURITY.md` (destructive-op safety model and token-scope guidance), `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and GitHub issue/PR templates.

### Changed

- Tool surface grows from 42 to 64 (reads 20->26, safe-writes 13->27, destructive 5->7). New writes verified end-to-end against a live Proxmox VE 9.2 cluster (config edit, resize, backup/restore round-trip, suspend/resume, convert-to-template, and the full firewall rule lifecycle at guest scope).
- OpenClaw plugin entry (`index.ts`) now registers the full tool set and wires guest SSH, matching the MCP stdio surface. It previously exposed only a stale 21-tool subset.
- README rewritten to the fleet adoption standard: differentiator-first opening, centered title and badges, prominent website link, a copyable MCP client config and the full verified tool list with explicit safety tiers, "Why not the alternatives?" and "What proxmox-mcp is not" sections. Real hosts and IPs in examples replaced with documentation-range placeholders (`192.0.2.x`).

## [0.5.0]

- Add effective permission audit tooling for smoke-token ACL checks.
- Add structured MCP error payloads with stable `code` fields.
- Add snapshot rollback tooling and optional live rollback smoke.
- Add optional live backup smoke that waits for vzdump and verifies the backup artifact is listed.
- Harden live QEMU smoke with source validation, guest-network waiting, and cleanup stop-before-destroy behavior.
- Harden smoke cleanup with `dry_run: true` by default, delete-task waiting, and running-guest skips unless `force: true`.

## [0.4.0]

- Add in-guest tools (`proxmox_exec`, `proxmox_read_file`, `proxmox_write_file`, `proxmox_stat_path`, `proxmox_list_directory`) over SSH, with `pct exec` for LXC and direct SSH for QEMU.
- Add systemd service tools (`proxmox_service_status`, `proxmox_service_start`, `proxmox_service_stop`, `proxmox_service_restart`) gated behind `confirm: true`.
- Add per-VM SSH overrides read at execute time.

## [0.3.0]

- Published to npm (the last release before the 0.4.0 - 0.11.0 development cycle).
- Read, safe-write, and destructive tool tiers with the three-tier write gate.
- Token-secret redactor and TLS-insecure toggle for homelab self-signed certs.

## [0.2.0]

- Expanded tool coverage and gating.

## [0.1.0]

- Initial release: core read tools and the write-gating model.
