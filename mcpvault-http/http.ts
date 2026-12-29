import { timingSafeEqual } from "node:crypto";
import { createServer as createNodeServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler, type NodeIncomingMessageLike } from "@modelcontextprotocol/node";
import { createServer, validateDisabledTools, type CreateServerOptions } from "../src/createServer.js";
import { FileSystemService } from "../src/filesystem.js";

export interface HttpServerOptions extends Pick<CreateServerOptions, "version" | "readOnly" | "disabledTools" | "excludePaths"> {
  /** Value clients must send in the X-API-Key header. */
  apiKey: string;
}

export interface VaultHttpServer {
  server: HttpServer;
  /** Stop accepting requests, let running ones finish, then resolve. */
  close: () => Promise<void>;
}

const CLOSE_TIMEOUT_MS = 5000;

// Constant time for keys of the right length; only the length can be inferred.
function isSameKey(received: string, expected: Buffer): boolean {
  const actual = Buffer.from(received);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createVaultHttpServer(vaultPath: string, options: HttpServerOptions): VaultHttpServer {
  const { apiKey, ...serverOptions } = options;
  if (!apiKey) throw new Error("An API key is required");
  validateDisabledTools(serverOptions.disabledTools ?? []);

  const expectedKey = Buffer.from(apiKey);
  // Every request gets its own MCP server. They share one file service because
  // its locks are what keep concurrent edits to a note from overwriting each other.
  const fileSystem = new FileSystemService(vaultPath);
  const onerror = (error: Error) => console.error(error);
  const mcp = createMcpHandler(
    () => createServer(vaultPath, { ...serverOptions, fileSystem, obsidianUris: false }),
    { onerror },
  );
  const handleMcp = toNodeHandler(mcp, { onerror });

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // Any origin may call the server: browsers only get a result if the page
    // already knows the API key, and no cookies are involved.
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          req.headers["access-control-request-headers"] ?? "Content-Type, X-API-Key, MCP-Protocol-Version",
        "Access-Control-Max-Age": "86400",
        Vary: "Access-Control-Request-Headers",
      });
      res.end();
      return;
    }

    const path = req.url?.split("?", 1)[0];
    if (path === "/health") {
      sendJson(res, 200, { status: "ok", version: serverOptions.version });
      return;
    }

    const key = req.headers["x-api-key"];
    if (typeof key !== "string" || !isSameKey(key, expectedKey)) {
      sendJson(res, 401, { error: "Unauthorized. Provide X-API-Key header." });
      return;
    }
    if (path !== "/mcp") {
      sendJson(res, 404, { error: "Not found. Use /mcp for MCP requests, /health for health check." });
      return;
    }
    // The cast bridges exactOptionalPropertyTypes; a server request always has a method and URL.
    await handleMcp(req as NodeIncomingMessageLike, res);
  };

  const server = createNodeServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error(error);
      if (res.headersSent) res.destroy();
      else sendJson(res, 500, { error: "Internal server error" });
    });
  });

  return {
    server,
    close: async () => {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      const timer = setTimeout(() => server.closeAllConnections(), CLOSE_TIMEOUT_MS);
      try {
        await mcp.close();
        await closed;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
