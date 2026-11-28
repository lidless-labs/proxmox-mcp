import { Type } from "@sinclair/typebox";
import type { ClientFactory } from "./_util.ts";
import { jsonToolResult } from "./_util.ts";

const Schema = Type.Object({}, { additionalProperties: false });

const NAME = "proxmox_list_unprotected_guests";

interface UnprotectedGuest {
  vmid: number;
  type: "qemu" | "lxc";
  name?: string;
}

export function createProxmoxListUnprotectedGuestsTool(getClient: ClientFactory) {
  return {
    name: NAME,
    label: "proxmox: list unprotected guests",
    description:
      "List guests Proxmox reports not covered by any backup job; disabled jobs still count as coverage (GET /cluster/backup-info/not-backed-up). Proxmox resolves all, vmid, pool, and exclude selectors. Results include only guests the token holds VM.Audit on. Requires Sys.Audit on /. Tier-1 read.",
    parameters: Schema,
    execute: async () => {
      const guests = await getClient().get<UnprotectedGuest[]>("/cluster/backup-info/not-backed-up");
      guests.sort((a, b) => a.vmid - b.vmid);
      return jsonToolResult({ count: guests.length, guests });
    },
  };
}
