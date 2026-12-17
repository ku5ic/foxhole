import http from "node:http";
import path from "node:path";

import serveHandler from "serve-handler";

import { RunnerError } from "../errors.js";

interface StaticServer {
  url: string;
  close: () => Promise<void>;
}

async function serveStaticBuild(buildPath: string): Promise<StaticServer> {
  const absolutePath = path.resolve(buildPath);

  const server = http.createServer((request, response) => {
    // cleanUrls serves /login from login.html, and also answers /login.html with a 301 to
    // /login, which Lighthouse reports as a redirect and adds to every timing.
    const { pathname } = new URL(request.url ?? "/", "http://build.invalid");
    void serveHandler(request, response, {
      public: absolutePath,
      cleanUrls: !pathname.endsWith(".html"),
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", (cause) => {
      reject(new RunnerError(`Failed to start static server for ${absolutePath}`, cause));
    });

    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new RunnerError("Static server bound to unexpected address type"));
        return;
      }

      const url = `http://127.0.0.1:${String(address.port)}`;

      const close = (): Promise<void> =>
        new Promise((resolveClose, rejectClose) => {
          server.close((error) => {
            if (error) {
              rejectClose(new RunnerError("Failed to close static server", error));
            } else {
              resolveClose();
            }
          });
        });

      resolve({ url, close });
    });
  });
}

export { serveStaticBuild };
