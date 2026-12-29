# @bitbonsai/mcpvault-http

Serves an Obsidian vault to MCP clients over Streamable HTTP, with the same tools as [MCPVault](https://github.com/bitbonsai/mcpvault).

## How to serve a vault over HTTP

Use this package when your MCP client can't start a local process, for example a web client or a client on another machine. It serves Streamable HTTP at `/mcp`.

1. Start the server with an API key:

   ```bash
   MCPVAULT_API_KEY=your-secret npx @bitbonsai/mcpvault-http /path/to/your/vault --read-only
   ```

   Leave out `--read-only` if clients need to edit notes. `--exclude` and `--disable-tools` work as they do for the stdio server.

2. Point the client at `http://localhost:3000/mcp` and send the key in the `X-API-Key` header.

3. To accept connections from other machines or from outside a container, set `MCPVAULT_HOST=0.0.0.0`. Put a TLS reverse proxy in front, because the server speaks plain HTTP and the key would otherwise cross the network unencrypted.

## Settings

| Variable | Default | Description |
| --- | --- | --- |
| `MCPVAULT_API_KEY` | none | Key that clients send in `X-API-Key`. Required unless `MCPVAULT_API_KEY_FILE` is set. |
| `MCPVAULT_API_KEY_FILE` | none | File containing the key, for Docker or Kubernetes secrets. Set only one of the two. |
| `MCPVAULT_HOST` | `127.0.0.1` | Address to listen on. |
| `MCPVAULT_PORT` | `3000` | Port to listen on. |
| `MCPVAULT_VAULT_PATH` | current directory | Vault path when none is passed as an argument. |

The server keeps no sessions, so clients don't need to initialize again after a restart. `GET /health` returns the status and version without a key. Search results leave out `uri`, because it contains the server's file path.

## Run from source

From the repository root:

```bash
npm ci
MCPVAULT_API_KEY=your-secret npm run start:http -- /path/to/your/vault
```
