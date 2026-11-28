import { ProxmoxClientError } from "../proxmox-client.ts";
import { redact } from "../security.ts";

// Proxmox and proxy error bodies are untrusted and may contain sensitive values.
// Keep the HTTP status for normal error classification, but replace upstream text.
export async function accessControlRead<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ProxmoxClientError) {
      throw new ProxmoxClientError(error.status, "Access-control read failed");
    }
    throw error;
  }
}

export function untrustedJsonToolResult(value: unknown) {
  const serialized = JSON.stringify(redact(value), null, 2) ?? "null";
  const escaped = serialized.replace(/<\/untrusted-data>/gi, "\\u003c/untrusted-data>");
  return { content: [{ type: "text" as const, text: `<untrusted-data>\n${escaped}\n</untrusted-data>` }] };
}
