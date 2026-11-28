import { Type } from "@sinclair/typebox";
import type { ClientFactory } from "./_util.ts";
import { assertSafePathSegment, jsonToolResult, validateToolArgs } from "./_util.ts";
import { redact } from "../security.ts";

const NAME = "proxmox_node_journal";
const Schema = Type.Object({
  node: Type.String({ minLength: 1, description: "Node to read the system journal from." }),
  lastentries: Type.Optional(Type.Integer({ minimum: 1, maximum: 500, description: "Maximum entries (default 100, max 500)." })),
  since: Type.Optional(Type.Integer({ minimum: 0, description: "Start time as a UNIX epoch timestamp." })),
  until: Type.Optional(Type.Integer({ minimum: 0, description: "End time as a UNIX epoch timestamp." })),
  priority: Type.Optional(Type.String({ pattern: "^[0-7](\\.\\.[0-7])?$", description: "syslog priority or range, such as 3 or 4..6." })),
  service: Type.Optional(Type.String({ minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9_.@:*?!\\[\\]\\/-]+$", description: "systemd unit glob (max 128 characters)." })),
  kernel: Type.Optional(Type.Boolean({ description: "Include kernel messages only." })),
}, { additionalProperties: false });

interface JournalLine { n: number; t: string }
type Args = { node: string; lastentries?: number; since?: number; until?: number; priority?: string; service?: string; kernel?: boolean };

export function createProxmoxNodeJournalTool(getClient: ClientFactory) {
  return {
    name: NAME,
    label: "proxmox: node journal",
    description: "Read a node's systemd journal with priority, service, time, and kernel filters (GET /nodes/{node}/journal). Tier-1 read; requires Sys.Syslog on the node.",
    parameters: Schema,
    execute: async (_id: string, raw: Record<string, unknown>) => {
      const args = validateToolArgs<Args>(Schema, raw, NAME);
      assertSafePathSegment(args.node, "node");
      const params = new URLSearchParams();
      params.set("lastentries", String(args.lastentries ?? 100));
      for (const key of ["since", "until", "priority", "service", "kernel"] as const) {
        const value = args[key];
        if (value !== undefined) params.set(key, key === "kernel" ? (value ? "1" : "0") : String(value));
      }
      const lines = await getClient().get<JournalLine[]>(`/nodes/${args.node}/journal?${params.toString()}`);
      return jsonToolResult(redact({ node: args.node, count: lines.length, lines }));
    },
  };
}
