import { readFileSync } from "node:fs";
import { createServer, Server, IncomingMessage, ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { AddressInfo } from "node:net";

export interface CapturedRequest {
  method: string;
  path: string;
  authHeader: string | null;
  contentType: string | null;
  body: string;
}

export interface FakeRoute {
  method: string;
  path: string;
  status: number;
  body: unknown;
  rawBody?: Buffer;
  headers?: Record<string, string>;
  stall?: "before-headers" | "body" | "drop-body";
  once?: boolean;
}

export interface FakeProxmox {
  baseUrl: string;
  requests: CapturedRequest[];
  routes: FakeRoute[];
  reset(): void;
  close(): Promise<void>;
}

export async function startFakeProxmox(routes: FakeRoute[] = [], tlsInsecure = false): Promise<FakeProxmox> {
  const fake: FakeProxmox = {
    baseUrl: "",
    requests: [],
    routes: [...routes],
    reset() { fake.requests.length = 0; fake.routes.length = 0; },
    close: () => Promise.resolve(),
  };
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const captured: CapturedRequest = {
      method: req.method ?? "GET",
      path: req.url ?? "/",
      authHeader: req.headers.authorization ?? null,
      contentType: req.headers["content-type"] ?? null,
      body: "",
    };
    fake.requests.push(captured);
    let body = "";
    req.on("data", (c) => {
      body += c;
      captured.body = body;
    });
    req.on("end", () => {
      const routeIndex = fake.routes.findIndex((r) => r.method === req.method && r.path === req.url);
      const route = fake.routes[routeIndex];
      if (!route) {
        res.statusCode = 404;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ message: `no fake route for ${req.method} ${req.url}` }));
        return;
      }
      if (route.once) fake.routes.splice(routeIndex, 1);
      if (route.stall === "before-headers") return;
      if (route.stall === "body") {
        res.writeHead(route.status, { "content-type": "application/json", "transfer-encoding": "chunked" });
        res.write('{"data":');
        return;
      }
      if (route.stall === "drop-body") {
        res.writeHead(route.status, { "content-type": "application/json", "transfer-encoding": "chunked" });
        res.flushHeaders();
        res.write('{"data":');
        setTimeout(() => res.destroy(), 20);
        return;
      }
      res.statusCode = route.status;
      res.setHeader("content-type", "application/json");
      for (const [name, value] of Object.entries(route.headers ?? {})) res.setHeader(name, value);
      res.end(route.rawBody ?? (typeof route.body === "string" ? route.body : JSON.stringify(route.body)));
    });
  };
  const server: Server = tlsInsecure
    ? createHttpsServer({
        key: readFileSync(new URL("./fixtures/fake-proxmox-key.pem", import.meta.url)),
        cert: readFileSync(new URL("./fixtures/fake-proxmox-cert.pem", import.meta.url)),
      }, handler)
    : createServer(handler);
  await new Promise<void>((r) => server.listen(0, () => r()));
  const port = (server.address() as AddressInfo).port;
  fake.baseUrl = `${tlsInsecure ? "https" : "http"}://127.0.0.1:${port}`;
  fake.close = () => new Promise<void>((r) => server.close(() => r()));
  return fake;
}
