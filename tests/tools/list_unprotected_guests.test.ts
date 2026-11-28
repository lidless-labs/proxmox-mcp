import { afterEach, describe, expect, it } from "vitest";
import { ProxmoxClient, ProxmoxClientError } from "../../src/proxmox-client.ts";
import { createProxmoxListUnprotectedGuestsTool } from "../../src/tools/index.ts";
import { FakeProxmox, startFakeProxmox } from "../fake-proxmox.ts";

let fake: FakeProxmox | null = null;
afterEach(async () => {
  if (fake) await fake.close();
  fake = null;
});

const client = () =>
  new ProxmoxClient({ url: fake!.baseUrl, tokenId: "u@pam!t", tokenSecret: "s", tlsInsecure: false });

describe("proxmox_list_unprotected_guests", () => {
  it("returns an empty list", async () => {
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/backup-info/not-backed-up",
        status: 200,
        body: { data: [] },
      },
    ]);

    const result = await createProxmoxListUnprotectedGuestsTool(client).execute();

    expect(fake.requests[0].path).toBe("/api2/json/cluster/backup-info/not-backed-up");
    expect(JSON.parse(result.content[0].text)).toEqual({ count: 0, guests: [] });
  });

  it("returns mixed guest types sorted by vmid with a matching count", async () => {
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/backup-info/not-backed-up",
        status: 200,
        body: {
          data: [
            { vmid: 204, type: "lxc", name: "container-example" },
            { vmid: 101, type: "qemu", name: "vm-example" },
            { vmid: 115, type: "lxc" },
          ],
        },
      },
    ]);

    const result = await createProxmoxListUnprotectedGuestsTool(client).execute();
    const parsed = JSON.parse(result.content[0].text);

    expect(fake.requests[0].path).toBe("/api2/json/cluster/backup-info/not-backed-up");
    expect(parsed).toEqual({
      count: 3,
      guests: [
        { vmid: 101, type: "qemu", name: "vm-example" },
        { vmid: 115, type: "lxc" },
        { vmid: 204, type: "lxc", name: "container-example" },
      ],
    });
    expect(parsed.count).toBe(parsed.guests.length);
  });

  it("surfaces Proxmox permission errors unchanged", async () => {
    fake = await startFakeProxmox([
      {
        method: "GET",
        path: "/api2/json/cluster/backup-info/not-backed-up",
        status: 403,
        body: { message: "Permission check failed on /" },
      },
    ]);

    await expect(createProxmoxListUnprotectedGuestsTool(client).execute()).rejects.toEqual(
      expect.objectContaining({
        constructor: ProxmoxClientError,
        message: "Proxmox 403: Permission check failed on /",
      }),
    );
  });
});
