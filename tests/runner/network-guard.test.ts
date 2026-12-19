import type { LookupAddress } from "node:dns";
import dns from "node:dns/promises";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  isAllowedDestination,
  isBlockedAddress,
  loopbackOrigins,
  startNetworkGuard,
} from "../../src/runner/network-guard.js";

describe("isBlockedAddress", () => {
  it.each([
    "10.0.0.1",
    "172.16.5.4",
    "192.168.1.1",
    "169.254.169.254",
    "fd00::1",
    "fe80::1",
    "0.0.0.0",
    "100.64.0.1",
    "192.0.0.8",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "64:ff9b::a00:1",
    "64:ff9b:1::1",
    "2002:a00:1::1",
    "::",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(["127.0.0.1", "::1", "93.184.216.34", "172.32.0.1", "2606:4700::1"])(
    "allows %s",
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );

  it("sees through an IPv4-mapped IPv6 address", () => {
    expect(isBlockedAddress("::ffff:10.0.0.1")).toBe(true);
  });
});

interface ProxiedResponse {
  status: number;
  blocked: string | undefined;
}

function getThroughProxy(proxyUrl: string, target: string): Promise<ProxiedResponse> {
  const proxy = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: proxy.hostname,
        port: proxy.port,
        path: target,
        headers: { host: new URL(target).host },
      },
      (response) => {
        response.resume();
        const header = response.headers["x-foxhole-blocked"];
        resolve({
          status: response.statusCode ?? 0,
          blocked: typeof header === "string" ? header : undefined,
        });
      },
    );
    request.on("error", reject);
    request.end();
  });
}

function connectThroughProxy(proxyUrl: string, authority: string): Promise<string> {
  const proxy = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(proxy.port), proxy.hostname, () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    socket.once("data", (chunk) => {
      resolve(chunk.toString("utf8").split("\r\n", 1)[0] ?? "");
      socket.destroy();
    });
    socket.on("error", reject);
  });
}

describe("startNetworkGuard", () => {
  let guard: Awaited<ReturnType<typeof startNetworkGuard>>;
  let origin: http.Server;
  let originUrl: string;

  beforeEach(async () => {
    origin = http.createServer((_request, response) => {
      response.end("ok");
    });
    await new Promise<void>((resolve) => {
      origin.listen(0, "127.0.0.1", resolve);
    });
    const address = origin.address();
    if (address === null || typeof address === "string") throw new Error("origin has no port");
    originUrl = `http://127.0.0.1:${String(address.port)}/`;
    guard = await startNetworkGuard([originUrl, "http://localhost/"]);
  });

  afterEach(async () => {
    await guard.close();
    await new Promise<void>((resolve) => {
      origin.close(() => {
        resolve();
      });
    });
  });

  it("forwards a request to a loopback origin the audit targets", async () => {
    const response = await getThroughProxy(guard.url, originUrl);
    expect(response.status).toBe(200);
  });

  it("refuses a loopback origin the audit does not target with a marked 403", async () => {
    const other = http.createServer((_request, response) => {
      response.end("secret");
    });
    await new Promise<void>((resolve) => {
      other.listen(0, "127.0.0.1", resolve);
    });
    const address = other.address();
    if (address === null || typeof address === "string") throw new Error("no port");

    const response = await getThroughProxy(guard.url, `http://127.0.0.1:${String(address.port)}/`);

    expect(response.status).toBe(403);
    expect(response.blocked).toBe("private-network");
    await new Promise<void>((resolve) => {
      other.close(() => {
        resolve();
      });
    });
  });

  it("survives an origin that drops the connection mid-response", async () => {
    const dropping = http.createServer((_request, response) => {
      response.writeHead(200, { "content-length": "100" });
      response.write("partial");
      response.socket?.destroy();
    });
    await new Promise<void>((resolve) => {
      dropping.listen(0, "127.0.0.1", resolve);
    });
    const address = dropping.address();
    if (address === null || typeof address === "string") throw new Error("no port");

    const droppingUrl = `http://127.0.0.1:${String(address.port)}/`;
    const droppingGuard = await startNetworkGuard([droppingUrl, originUrl]);

    const dropped = await getThroughProxy(droppingGuard.url, droppingUrl);
    expect(dropped.status).toBe(502);
    const afterwards = await getThroughProxy(droppingGuard.url, originUrl);

    expect(afterwards.status).toBe(200);
    await droppingGuard.close();
    await new Promise<void>((resolve) => {
      dropping.close(() => {
        resolve();
      });
    });
  });

  it("refuses a request to a private address with a marked 403", async () => {
    const response = await getThroughProxy(guard.url, "http://10.0.0.1/");
    expect(response.status).toBe(403);
    expect(response.blocked).toBe("private-network");
  });

  it("refuses a tunnel to a private address", async () => {
    const statusLine = await connectThroughProxy(guard.url, "169.254.169.254:443");
    expect(statusLine).toContain("403");
  });

  it("tunnels a CONNECT to port 80 to port 80", async () => {
    const connect = vi.spyOn(net, "connect");

    void connectThroughProxy(guard.url, "localhost:80").catch(() => "");

    try {
      await vi.waitFor(() => {
        expect(connect).toHaveBeenCalledWith(80, expect.any(String), expect.any(Function));
      });
    } finally {
      connect.mockRestore();
    }
  });

  it("survives a client that resets a tunnel while its host resolves", async () => {
    const proxy = new URL(guard.url);
    const origin = new URL(originUrl);
    await new Promise<void>((resolve) => {
      const socket = net.connect(Number(proxy.port), proxy.hostname, () => {
        socket.write(`CONNECT localhost:${origin.port} HTTP/1.1\r\n\r\n`);
        setImmediate(() => {
          socket.resetAndDestroy();
          resolve();
        });
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const afterwards = await getThroughProxy(guard.url, originUrl);

    expect(afterwards.status).toBe(200);
  });
});

// A raw origin, for answers http.createServer refuses to send. Resolves with its first connection.
async function startRawOrigin(
  onRequest: (socket: net.Socket) => void,
): Promise<{ url: string; connection: Promise<net.Socket>; close: () => void }> {
  const server = net.createServer((socket) => {
    socket.on("error", () => undefined);
    socket.once("data", () => {
      onRequest(socket);
    });
  });
  const connection = new Promise<net.Socket>((resolve) => {
    server.once("connection", resolve);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("raw origin has no port");
  return {
    url: `http://127.0.0.1:${String(address.port)}/`,
    connection,
    close: (): void => {
      server.close();
    },
  };
}

// Each of these once threw outside any handler, which ended the whole MCP server.
describe("startNetworkGuard when a side misbehaves", () => {
  it("drops the upstream answer when the client has already gone", async () => {
    const origin = await startRawOrigin((socket) => {
      setTimeout(() => socket.write("HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\npart"), 100);
    });
    const guard = await startNetworkGuard([origin.url]);
    const client = http.get({
      host: "127.0.0.1",
      port: new URL(guard.url).port,
      path: origin.url,
    });
    client.on("error", () => undefined);

    const upstream = await origin.connection;
    client.destroy();

    await once(upstream, "close");
    expect(upstream.destroyed).toBe(true);
    await guard.close();
    origin.close();
  });

  it("answers 502 to an upstream status HTTP does not allow", async () => {
    const origin = await startRawOrigin((socket) => {
      socket.write("HTTP/1.1 099 Odd\r\ncontent-length: 2\r\n\r\nok");
    });
    const guard = await startNetworkGuard([origin.url]);

    const response = await getThroughProxy(guard.url, origin.url);

    expect(response.status).toBe(502);
    await guard.close();
    origin.close();
  });

  it("closes the tunnel's upstream when the client reset it during the lookup", async () => {
    const origin = await startRawOrigin(() => undefined);
    const guard = await startNetworkGuard([origin.url]);
    const answer = Promise.withResolvers<LookupAddress>();
    const lookup = vi.spyOn(dns, "lookup").mockReturnValue(answer.promise);
    const client = net.connect(Number(new URL(guard.url).port), "127.0.0.1", () => {
      client.write(`CONNECT ${new URL(origin.url).host} HTTP/1.1\r\n\r\n`);
    });

    try {
      await vi.waitFor(() => {
        expect(lookup).toHaveBeenCalled();
      });
      client.resetAndDestroy();
      await once(client, "close");
      await new Promise((resolve) => setTimeout(resolve, 50));
      answer.resolve({ address: "127.0.0.1", family: 4 });

      const upstream = await origin.connection;
      await once(upstream, "close");
      expect(upstream.destroyed).toBe(true);
    } finally {
      lookup.mockRestore();
      await guard.close();
      origin.close();
    }
  });
});

describe("isAllowedDestination", () => {
  const devServer = loopbackOrigins(["http://localhost:5173/", "https://127.0.0.1/app"]);

  it.each([
    ["http://localhost:5173/assets/app.js", "127.0.0.1"],
    ["http://LOCALHOST.:5173/", "127.0.0.1"],
    ["http://127.0.0.1:443/", "127.0.0.1"],
    ["http://example.com/", "93.184.216.34"],
  ])("allows %s at %s", (url, address) => {
    expect(isAllowedDestination(new URL(url), address, devServer)).toBe(true);
  });

  it.each([
    ["another local port", "http://localhost:8080/admin", "127.0.0.1"],
    ["the target port under another name", "http://127.0.0.1:5173/", "127.0.0.1"],
    ["IPv6 loopback", "http://[::1]:5173/", "::1"],
    [
      "a public name resolving to loopback (DNS rebinding)",
      "http://rebind.example.com:5173/",
      "127.0.0.1",
    ],
    [
      "a public name resolving to IPv4-mapped loopback",
      "http://rebind.example.com/",
      "::ffff:7f00:1",
    ],
  ])("refuses %s", (_case, url, address) => {
    expect(isAllowedDestination(new URL(url), address, devServer)).toBe(false);
  });

  it("refuses loopback when no target is local", () => {
    const publicOnly = loopbackOrigins(["https://example.com/"]);
    expect(isAllowedDestination(new URL("http://localhost:3000/"), "127.0.0.1", publicOnly)).toBe(
      false,
    );
  });

  it("refuses a private address whatever the name", () => {
    expect(isAllowedDestination(new URL("http://localhost:5173/"), "10.0.0.1", devServer)).toBe(
      false,
    );
  });
});
