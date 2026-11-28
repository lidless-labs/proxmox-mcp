import { Type } from "@sinclair/typebox";
import type { ClientFactory } from "./_util.ts";
import { assertSafePathSegment, jsonToolResult, resolveResource, ToolInputError, validateToolArgs } from "./_util.ts";
import { redact } from "../security.ts";

const NAME = "proxmox_firewall_log";
const Schema = Type.Object({
  scope: Type.Union([Type.Literal("node"), Type.Literal("guest")], { description: "Read a node or guest firewall log." }),
  node: Type.Optional(Type.String({ minLength: 1, description: "Required for node scope." })),
  vmid: Type.Optional(Type.Integer({ minimum: 1, description: "Required for guest scope." })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500, description: "Maximum lines (default 100, max 500)." })),
  start: Type.Optional(Type.Integer({ minimum: 0, description: "Starting line offset." })),
  since: Type.Optional(Type.Integer({ minimum: 0, description: "Start time as a UNIX epoch timestamp." })),
  until: Type.Optional(Type.Integer({ minimum: 0, description: "End time as a UNIX epoch timestamp." })),
}, { additionalProperties: false });

interface FirewallLine { n: number; t: string }
type Args = { scope: "node" | "guest"; node?: string; vmid?: number; limit?: number; start?: number; since?: number; until?: number };

export function createProxmoxFirewallLogTool(getClient: ClientFactory) {
  return {
    name: NAME,
    label: "proxmox: firewall log",
    description: "Read the PVE firewall log for a node or one guest (GET /nodes/{node}/firewall/log or /nodes/{node}/{qemu|lxc}/{vmid}/firewall/log). Node scope requires Sys.Syslog on /nodes/{node}; guest scope requires VM.Console on /vms/{vmid}. Tier-1 read.",
    parameters: Schema,
    execute: async (_id: string, raw: Record<string, unknown>) => {
      const args = validateToolArgs<Args>(Schema, raw, NAME);
      const client = getClient();
      let node: string;
      let path: string;
      if (args.scope === "node") {
        if (args.vmid !== undefined) throw new ToolInputError(`${NAME}: vmid is not allowed for node scope`);
        if (!args.node) throw new ToolInputError(`${NAME}: node is required for node scope`);
        assertSafePathSegment(args.node, "node");
        node = args.node;
        path = `/nodes/${node}/firewall/log`;
      } else {
        if (args.vmid === undefined) throw new ToolInputError(`${NAME}: vmid is required for guest scope`);
        const resource = await resolveResource(client, args.vmid);
        node = resource.node;
        path = `/nodes/${node}/${resource.type}/${args.vmid}/firewall/log`;
      }
      const params = new URLSearchParams();
      params.set("limit", String(args.limit ?? 100));
      for (const key of ["start", "since", "until"] as const) {
        const value = args[key];
        if (value !== undefined) params.set(key, String(value));
      }
      const response = await client.get<FirewallLine[] | undefined>(`${path}?${params.toString()}`);
      const lines = Array.isArray(response) ? response : [];
      return jsonToolResult(redact({ node, count: lines.length, lines }));
    },
  };
}
