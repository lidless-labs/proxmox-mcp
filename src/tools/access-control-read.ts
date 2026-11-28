import { ProxmoxClientError } from "../proxmox-client.ts";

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
