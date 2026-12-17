import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";
import { pipeline } from "node:stream";

import { RunnerError } from "../errors.js";

// Every non-public range an agent-driven audit must not reach, cloud metadata (169.254.169.254)
// included. Loopback stays reachable so local dev servers can be audited. NAT64 and 6to4
// prefixes are blocked whole, since they embed an IPv4 address that may be private.
const BLOCKED = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  BLOCKED.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
] as const) {
  BLOCKED.addSubnet(network, prefix, "ipv6");
}

// BlockList checks an IPv4-mapped IPv6 address, dotted or hex, against its IPv4 rules.
const LOOPBACK = new net.BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8, "ipv4");
LOOPBACK.addAddress("::1", "ipv6");

// Marks the 403 this proxy sends, so a navigation it refused can be told apart from a site's own.
const BLOCKED_HEADER = "x-foxhole-blocked";

interface NetworkGuard {
  url: string;
  close: () => Promise<void>;
}

function addressFamily(address: string): "ipv4" | "ipv6" {
  return net.isIPv6(address) ? "ipv6" : "ipv4";
}

function isBlockedAddress(address: string): boolean {
  return BLOCKED.check(address, addressFamily(address));
}

const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "::1"]);

function isLoopbackAddress(address: string): boolean {
  return LOOPBACK.check(address, addressFamily(address));
}

// Loopback is reachable only when it was asked for by name or literal address. A public name
// that resolves to loopback is DNS rebinding toward local services, so it is refused.
// Takes a hostname as URL.hostname gives it, IPv6 in brackets and a trailing dot allowed.
function isLoopbackHostname(hostname: string): boolean {
  const name = hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replaceAll(/^\[|\]$/g, "");
  return LOOPBACK_NAMES.has(name) || (net.isIPv4(name) && name.startsWith("127."));
}

function isAllowedDestination(hostname: string, address: string): boolean {
  return (
    !isBlockedAddress(address) && (!isLoopbackAddress(address) || isLoopbackHostname(hostname))
  );
}

// Resolves once and returns the address to connect to, so the address checked is the one used.
// "blocked" for a refused destination, null when the host can't be parsed or resolved.
async function resolveAllowed(
  raw: string,
): Promise<"blocked" | null | { target: URL; address: string }> {
  try {
    const target = new URL(raw, "http://invalid");
    const hostname = target.hostname.replaceAll(/^\[|\]$/g, "");
    const { address } = await dns.lookup(hostname);
    return isAllowedDestination(hostname, address) ? { target, address } : "blocked";
  } catch {
    return null;
  }
}

async function forwardRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse,
): Promise<void> {
  const resolved = await resolveAllowed(request.url ?? "");
  if (resolved === "blocked") {
    response.writeHead(403, { [BLOCKED_HEADER]: "private-network" }).end();
    return;
  }
  if (resolved === null) {
    response.writeHead(502).end();
    return;
  }
  const { target, address } = resolved;
  const upstream = http.request(
    {
      host: address,
      port: target.port || 80,
      method: request.method,
      path: `${target.pathname}${target.search}`,
      headers: request.headers,
    },
    (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      pipeline(upstreamResponse, response, () => {
        response.destroy();
      });
    },
  );
  const fail = (): void => {
    if (response.headersSent) response.destroy();
    else response.writeHead(502).end();
  };
  // The upstream can fail after the request body is through, when no pipeline is watching it.
  upstream.on("error", fail);
  pipeline(request, upstream, (error) => {
    if (error) fail();
  });
}

async function openTunnel(
  request: http.IncomingMessage,
  client: net.Socket,
  head: Buffer,
): Promise<void> {
  // The HTTP server drops its socket error listener on CONNECT, so a reset would be uncaught.
  client.on("error", () => client.destroy());
  const resolved = await resolveAllowed(`http://${request.url ?? ""}`);
  if (resolved === "blocked") {
    client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    return;
  }
  if (resolved === null) {
    client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    return;
  }
  const { target, address } = resolved;
  // Parsed as an http: URL, a CONNECT authority ending in :80 loses its port as the default.
  const upstream = net.connect(Number(target.port || 80), address, () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    upstream.write(head);
    pipeline(upstream, client, () => upstream.destroy());
    pipeline(client, upstream, () => client.destroy());
  });
  upstream.on("error", () => client.destroy());
  client.on("close", () => upstream.destroy());
}

// A forward proxy Chromium is launched with, refusing private destinations for every tab,
// Lighthouse's included, and for every redirect hop.
async function startNetworkGuard(): Promise<NetworkGuard> {
  const server = http.createServer((request, response) => {
    void forwardRequest(request, response);
  });
  server.on("connect", (request: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    void openTunnel(request, client, head);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", (cause) => {
      reject(new RunnerError("Failed to start the network guard", cause));
    });
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new RunnerError("Network guard has no port");
  }

  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

export { startNetworkGuard, isLoopbackHostname, BLOCKED_HEADER };
/**
@internal
*/
export { isBlockedAddress, isAllowedDestination };
