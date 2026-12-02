import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const work = mkdtempSync(join(tmpdir(), "proxmox-mcp-pack-"));

try {
  const [pack] = JSON.parse(execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--json", "--pack-destination", work],
    { encoding: "utf8" },
  ));
  execFileSync(
    "npm",
    ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--engine-strict", join(work, pack.filename)],
    { cwd: work, stdio: "inherit" },
  );
  const installed = join(work, "node_modules", pack.name);
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(installed, manifest.bin["proxmox-mcp"])],
    env: {
      PROXMOX_URL: "http://127.0.0.1:9",
      PROXMOX_TOKEN_ID: "test@pve!package",
      PROXMOX_TOKEN_SECRET: "synthetic-package-fixture",
      PROXMOX_DEFERRED_TOOLS: "0",
    },
  });
  const client = new Client({ name: "package-smoke", version: "1" });

  try {
    await client.connect(transport, { timeout: 10_000 });
    const server = client.getServerVersion();
    assert.equal(server?.name, "proxmox-mcp");
    assert.equal(server?.version, manifest.version, "MCP handshake version differs from installed package version");
    const { tools } = await client.listTools({}, { timeout: 10_000 });
    assert(tools.some((tool) => tool.name === "proxmox_cluster_status"), "Cluster status tool missing");
    console.log(`Installed ${manifest.name}@${manifest.version} announces ${server.version} and lists ${tools.length} tools.`);
  } finally {
    await client.close();
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
