import { Type } from "@sinclair/typebox";
import { redact } from "../security.ts";
import type { ClientFactory } from "./_util.ts";
import { jsonToolResult } from "./_util.ts";
import { accessControlRead } from "./access-control-read.ts";

const Schema = Type.Object({}, { additionalProperties: false });
const NAME = "proxmox_list_auth_domains";
interface AuthDomain { realm: string; type: string; comment?: string; tfa?: "yubico" | "oath"; }

export function createProxmoxListAuthDomainsTool(getClient: ClientFactory) {
  return {
    name: NAME,
    label: "proxmox: list authentication domains",
    description:
      "List configured authentication domains (GET /access/domains), including whether each domain enforces TFA. Only realm, type, comment, and TFA provider are returned. Tier-1 read.",
    parameters: Schema,
    execute: async () => {
      const domains = await accessControlRead(() => getClient().get<AuthDomain[]>("/access/domains"));
      const safeDomains = domains.filter((domain) =>
        typeof domain?.realm === "string" && typeof domain.type === "string",
      ).map((domain) => ({
        realm: domain.realm,
        type: domain.type,
        ...(typeof domain.comment === "string" ? { comment: domain.comment } : {}),
        ...(domain.tfa === "yubico" || domain.tfa === "oath" ? { tfa: domain.tfa } : {}),
      }));
      return jsonToolResult(redact({ count: safeDomains.length, domains: safeDomains }));
    },
  };
}
