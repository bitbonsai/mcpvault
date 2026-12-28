import { timingSafeEqual } from "node:crypto";
import { createServer as createNodeServer } from "node:http";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createServer, validateDisabledTools } from "./createServer.js";
import { FileSystemService } from "./filesystem.js";
const CLOSE_TIMEOUT_MS = 5000;
// Constant time for keys of the right length; only the length can be inferred.
function isSameKey(received, expected) {
    const actual = Buffer.from(received);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}
function sendJson(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
}
export function createVaultHttpServer(vaultPath, options) {
    const { apiKey, ...serverOptions } = options;
    if (!apiKey)
        throw new Error("An API key is required");
    validateDisabledTools(serverOptions.disabledTools ?? []);
    const expectedKey = Buffer.from(apiKey);
    // Every request gets its own MCP server. They share one file service because
    // its locks are what keep concurrent edits to a note from overwriting each other.
    const fileSystem = new FileSystemService(vaultPath);
    const onerror = (error) => console.error(error);
    const mcp = createMcpHandler(() => createServer(vaultPath, { ...serverOptions, fileSystem, obsidianUris: false }), { onerror });
    const handleMcp = toNodeHandler(mcp, { onerror });
    const handle = async (req, res) => {
        // Any origin may call the server: browsers only get a result if the page
        // already knows the API key, and no cookies are involved.
        res.setHeader("Access-Control-Allow-Origin", "*");
        if (req.method === "OPTIONS") {
            res.writeHead(204, {
                "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
                "Access-Control-Allow-Headers": req.headers["access-control-request-headers"] ?? "Content-Type, X-API-Key, MCP-Protocol-Version",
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
        await handleMcp(req, res);
    };
    const server = createNodeServer((req, res) => {
        handle(req, res).catch((error) => {
            console.error(error);
            if (res.headersSent)
                res.destroy();
            else
                sendJson(res, 500, { error: "Internal server error" });
        });
    });
    return {
        server,
        close: async () => {
            const closed = new Promise((resolve) => server.close(() => resolve()));
            const timer = setTimeout(() => server.closeAllConnections(), CLOSE_TIMEOUT_MS);
            try {
                await mcp.close();
                await closed;
            }
            finally {
                clearTimeout(timer);
            }
        },
    };
}
