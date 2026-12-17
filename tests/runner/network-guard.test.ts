import http from "node:http";
import net from "node:net";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  isAllowedDestination,
  isBlockedAddress,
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
    guard = await startNetworkGuard();
    origin = http.createServer((_request, response) => {
      response.end("ok");
    });
    await new Promise<void>((resolve) => {
      origin.listen(0, "127.0.0.1", resolve);
    });
    const address = origin.address();
    if (address === null || typeof address === "string") throw new Error("origin has no port");
    originUrl = `http://127.0.0.1:${String(address.port)}/`;
  });

  afterEach(async () => {
    await guard.close();
    await new Promise<void>((resolve) => {
      origin.close(() => {
        resolve();
      });
    });
  });

  it("forwards a request to a loopback origin", async () => {
    const response = await getThroughProxy(guard.url, originUrl);
    expect(response.status).toBe(200);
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

    const dropped = await getThroughProxy(guard.url, `http://127.0.0.1:${String(address.port)}/`);
    expect(dropped.status).toBe(502);
    const afterwards = await getThroughProxy(guard.url, originUrl);

    expect(afterwards.status).toBe(200);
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

describe("isAllowedDestination", () => {
  it.each([
    ["localhost", "127.0.0.1"],
    ["127.0.0.1", "127.0.0.1"],
    ["::1", "::1"],
    ["example.com", "93.184.216.34"],
  ])("allows %s at %s", (hostname, address) => {
    expect(isAllowedDestination(hostname, address)).toBe(true);
  });

  it.each(["rebind.example.com", "127.rebind.example.com"])(
    "refuses %s resolving to loopback (DNS rebinding)",
    (hostname) => {
      expect(isAllowedDestination(hostname, "127.0.0.1")).toBe(false);
    },
  );

  it.each(["::ffff:127.0.0.1", "::ffff:7f00:1"])(
    "refuses a public name resolving to IPv4-mapped loopback %s",
    (address) => {
      expect(isAllowedDestination("rebind.example.com", address)).toBe(false);
    },
  );

  it("treats LOCALHOST. as localhost", () => {
    expect(isAllowedDestination("LOCALHOST.", "127.0.0.1")).toBe(true);
  });

  it("refuses a private address whatever the name", () => {
    expect(isAllowedDestination("localhost", "10.0.0.1")).toBe(false);
  });
});
