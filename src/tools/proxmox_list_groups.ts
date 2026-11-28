import { Type } from "@sinclair/typebox";
import { redact } from "../security.ts";
import type { ClientFactory } from "./_util.ts";
import { jsonToolResult } from "./_util.ts";
import { accessControlRead } from "./access-control-read.ts";

const Schema = Type.Object({}, { additionalProperties: false });
const NAME = "proxmox_list_groups";
interface PveGroup { groupid: string; comment?: string; users?: string; }

export function createProxmoxListGroupsTool(getClient: ClientFactory) {
  return {
    name: NAME,
    label: "proxmox: list groups",
    description:
      "List Proxmox access groups (GET /access/groups) with comments and user membership. Membership is limited by Proxmox group privileges. Tier-1 read.",
    parameters: Schema,
    execute: async () => {
      const groups = await accessControlRead(() => getClient().get<PveGroup[]>("/access/groups"));
      const safeGroups = groups.filter((group) => typeof group?.groupid === "string").map((group) => ({
        groupid: group.groupid,
        ...(typeof group.comment === "string" ? { comment: group.comment } : {}),
        users: typeof group.users === "string" && group.users.length > 0
          ? group.users.split(",").map((userid) => userid.trim()).filter(Boolean)
          : [],
      }));
      return jsonToolResult(redact({ count: safeGroups.length, groups: safeGroups }));
    },
  };
}
