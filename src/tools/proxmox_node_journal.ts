import { Type } from "@sinclair/typebox";
import type { ClientFactory } from "./_util.ts";
import { assertSafePathSegment, jsonToolResult, ToolInputError, validateToolArgs } from "./_util.ts";
import { redact } from "../security.ts";

const NAME = "proxmox_node_journal";
const Schema = Type.Object({
  node: Type.String({ minLength: 1, description: "Node to read the system journal from." }),
  lastentries: Type.Optional(Type.Integer({ minimum: 1, maximum: 500, description: "Maximum entries (default 100 when since/until are omitted, max 500). Cannot be combined with since or until." })),
  since: Type.Optional(Type.Integer({ minimum: 0, description: "Start time as a UNIX epoch timestamp." })),
  until: Type.Optional(Type.Integer({ minimum: 0, description: "End time as a UNIX epoch timestamp." })),
  priority: Type.Optional(Type.String({ pattern: "^([0-7](\\.\\.[0-7])?)?$", description: "syslog priority or range; one level includes that priority and more severe messages." })),
  service: Type.Optional(Type.String({ minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9_.@:*?!\\[\\]\\/-]+$", description: "systemd unit glob (max 128 characters)." })),
  kernel: Type.Optional(Type.Boolean({ description: "Include kernel messages only." })),
}, { additionalProperties: false });

type Args = { node: string; lastentries?: number; since?: number; until?: number; priority?: string; service?: string; kernel?: boolean };

export function createProxmoxNodeJournalTool(getClient: ClientFactory) {
  return {
    name: NAME,
    label: "proxmox: node journal",
    description: "Read pre-rendered text from a node's systemd journal (GET /nodes/{node}/journal). Cursor entries are removed. The priority, service, and kernel filters require pve-manager 9.2.4 or later. Tier-1 read; requires Sys.Syslog on /nodes/{node}.",
    parameters: Schema,
    execute: async (_id: string, raw: Record<string, unknown>) => {
      const args = validateToolArgs<Args>(Schema, raw, NAME);
      assertSafePathSegment(args.node, "node");
      const hasTimeFilter = args.since !== undefined || args.until !== undefined;
      if (args.lastentries !== undefined && hasTimeFilter) {
        throw new ToolInputError(`${NAME}: lastentries cannot be combined with since or until`);
      }
      const params = new URLSearchParams();
      if (!hasTimeFilter) params.set("lastentries", String(args.lastentries ?? 100));
      for (const key of ["since", "until", "priority", "service", "kernel"] as const) {
        const value = args[key];
        if (value !== undefined) params.set(key, key === "kernel" ? (value ? "1" : "0") : String(value));
      }
      const response = await getClient().get<string[] | null | undefined>(`/nodes/${args.node}/journal?${params.toString()}`);
      const lines = Array.isArray(response) ? [...response] : [];
      if (lines[0]?.startsWith("s=")) lines.shift();
      if (lines.at(-1)?.startsWith("s=")) lines.pop();
      return jsonToolResult(redact({ node: args.node, count: lines.length, lines }));
    },
  };
}
