import { createHmac, timingSafeEqual } from "node:crypto";

export type HostKeyCheck =
  | { status: "trusted" }
  | { status: "revoked" }
  | { status: "changed" }
  | { status: "unknown" };

interface KnownHostsEntry {
  marker: string | null;
  patterns: string;
  keyBlob: Buffer;
}

// OpenSSH writes a non-default port as "[host]:port".
function hostLabel(host: string, port: number): string {
  // OpenSSH lowercases the name before matching or hashing it.
  const name = host.toLowerCase();
  return port === 22 ? name : `[${name}]:${port}`;
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

function hashedPatternMatches(pattern: string, label: string): boolean {
  // |1|<base64 salt>|<base64 HMAC-SHA1(salt, label)>
  const parts = pattern.split("|");
  if (parts.length !== 4 || parts[1] !== "1") return false;
  const salt = Buffer.from(parts[2], "base64");
  const expected = Buffer.from(parts[3], "base64");
  const actual = createHmac("sha1", salt).update(label).digest();
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function patternListMatches(patterns: string, label: string): boolean {
  let matched = false;
  for (const raw of patterns.split(",")) {
    if (raw === "") continue;
    const negated = raw.startsWith("!");
    const pattern = negated ? raw.slice(1) : raw;
    const hit = pattern.startsWith("|") ? hashedPatternMatches(pattern, label) : wildcardToRegExp(pattern).test(label);
    if (!hit) continue;
    if (negated) return false;
    matched = true;
  }
  return matched;
}

function parseLine(line: string): KnownHostsEntry | null {
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.startsWith("#")) return null;
  const fields = trimmed.split(/\s+/);
  let marker: string | null = null;
  if (fields[0]?.startsWith("@")) marker = fields.shift() ?? null;
  if (fields.length < 3) return null;
  const [patterns, , blob] = fields;
  const keyBlob = Buffer.from(blob, "base64");
  if (keyBlob.length === 0) return null;
  return { marker, patterns, keyBlob };
}

/**
 * Check a presented SSH host key blob against known_hosts file text. Only exact key
 * matches are trusted. `@cert-authority` lines are ignored (certificates are not
 * supported), and a matching `@revoked` line always wins.
 */
export function checkHostKey(contents: string, host: string, port: number, presented: Buffer): HostKeyCheck {
  const label = hostLabel(host, port);
  let hostKnown = false;
  let trusted = false;
  for (const line of contents.split(/\r?\n/)) {
    const entry = parseLine(line);
    if (!entry) continue;
    // Only @revoked is understood. @cert-authority and unknown markers are skipped, as OpenSSH does.
    if (entry.marker !== null && entry.marker !== "@revoked") continue;
    if (!patternListMatches(entry.patterns, label)) continue;
    const same = entry.keyBlob.length === presented.length && timingSafeEqual(entry.keyBlob, presented);
    if (entry.marker === "@revoked") {
      if (same) return { status: "revoked" };
      continue;
    }
    hostKnown = true;
    if (same) trusted = true;
  }
  if (trusted) return { status: "trusted" };
  return { status: hostKnown ? "changed" : "unknown" };
}
