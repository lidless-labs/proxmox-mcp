import { afterEach, describe, expect, it } from "vitest";
import { ProxmoxClient, ProxmoxClientError } from "../../src/proxmox-client.ts";
import { _resetForTests, registerSecret } from "../../src/security.ts";
import { createProxmoxFirewallLogTool, createProxmoxNodeJournalTool } from "../../src/tools/index.ts";
import { startFakeProxmox, type FakeProxmox } from "../fake-proxmox.ts";

let fake: FakeProxmox | null = null;
afterEach(async () => {
  if (fake) await fake.close();
  fake = null;
  _resetForTests();
});

const client = () => new ProxmoxClient({ url: fake!.baseUrl, tokenId: "u@pam!t", tokenSecret: "secret-token-value", tlsInsecure: false });
const parsed = (result: { content: Array<{ text: string }> }) => JSON.parse(result.content[0].text);

describe("node logs", () => {
  it("maps journal filters into the exact API path and redacts returned log lines", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/nodes/pve1/journal?lastentries=250&since=1700000000&until=1700003600&priority=3..5&service=pveproxy%3A*&kernel=1", status: 200, body: { data: [{ n: 12, t: "token=journal-secret-value" }] } },
    ]);
    registerSecret("journal-secret-value");
    const result = await createProxmoxNodeJournalTool(client).execute("t", {
      node: "pve1", lastentries: 250, since: 1700000000, until: 1700003600,
      priority: "3..5", service: "pveproxy:*", kernel: true,
    });
    expect(fake.requests.map((request) => request.path)).toEqual([
      "/api2/json/nodes/pve1/journal?lastentries=250&since=1700000000&until=1700003600&priority=3..5&service=pveproxy%3A*&kernel=1",
    ]);
    expect(parsed(result)).toEqual({ node: "pve1", count: 1, lines: [{ n: 12, t: "token=REDACTED" }] });
  });

  it("uses lastentries=100 by default and omits unspecified filters", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/nodes/pve1/journal?lastentries=100", status: 200, body: { data: [] } },
    ]);
    expect(parsed(await createProxmoxNodeJournalTool(client).execute("t", { node: "pve1" }))).toEqual({ node: "pve1", count: 0, lines: [] });
  });

  it.each([
    { input: { node: "pve1", priority: "9" }, label: "priority" },
    { input: { node: "pve1", service: "a b" }, label: "service" },
    { input: { node: "pve1", lastentries: 501 }, label: "lastentries cap" },
    { input: { node: "pve/../x" }, label: "node" },
  ])("rejects invalid journal $label before making a request", async ({ input }) => {
    fake = await startFakeProxmox([]);
    await expect(createProxmoxNodeJournalTool(client).execute("t", input)).rejects.toThrow();
    expect(fake.requests).toHaveLength(0);
  });

  it("reads a node firewall log with filters and a default limit", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/nodes/pve1/firewall/log?limit=200&start=25&since=1700000000&until=1700003600", status: 200, body: { data: [{ n: 25, t: "blocked" }] } },
    ]);
    const result = await createProxmoxFirewallLogTool(client).execute("t", {
      scope: "node", node: "pve1", limit: 200, start: 25, since: 1700000000, until: 1700003600,
    });
    expect(fake.requests[0].path).toBe("/api2/json/nodes/pve1/firewall/log?limit=200&start=25&since=1700000000&until=1700003600");
    expect(parsed(result)).toEqual({ node: "pve1", count: 1, lines: [{ n: 25, t: "blocked" }] });
  });

  it("enforces the firewall log limit cap before making a request", async () => {
    fake = await startFakeProxmox([]);
    await expect(createProxmoxFirewallLogTool(client).execute("t", { scope: "node", node: "pve1", limit: 501 })).rejects.toThrow();
    expect(fake.requests).toHaveLength(0);
  });

  it("uses the resolved qemu and lxc guest paths", async () => {
    for (const type of ["qemu", "lxc"] as const) {
      fake = await startFakeProxmox([
        { method: "GET", path: "/api2/json/cluster/resources", status: 200, body: { data: [{ vmid: 321, node: "pve1", type }] } },
        { method: "GET", path: `/api2/json/nodes/pve1/${type}/321/firewall/log?limit=100`, status: 200, body: { data: [{ n: 1, t: `${type} line` }] } },
      ]);
      const result = await createProxmoxFirewallLogTool(client).execute("t", { scope: "guest", vmid: 321 });
      expect(fake.requests.map((request) => request.path)).toEqual([
        "/api2/json/cluster/resources",
        `/api2/json/nodes/pve1/${type}/321/firewall/log?limit=100`,
      ]);
      expect(parsed(result)).toEqual({ node: "pve1", count: 1, lines: [{ n: 1, t: `${type} line` }] });
      await fake.close();
      fake = null;
    }
  });

  it("passes Proxmox API errors through", async () => {
    fake = await startFakeProxmox([
      { method: "GET", path: "/api2/json/nodes/pve1/journal?lastentries=100", status: 403, body: { message: "permission check failed" } },
    ]);
    await expect(createProxmoxNodeJournalTool(client).execute("t", { node: "pve1" }))
      .rejects.toThrow(new ProxmoxClientError(403, "permission check failed"));
  });
});
