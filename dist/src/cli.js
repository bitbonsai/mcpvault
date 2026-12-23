/**
 * Parse runtime options without importing server.ts, which starts the MCP
 * server as a side effect. Unknown positional arguments remain part of the
 * vault path so unquoted paths with spaces continue to work.
 */
export function parseCliArgs(args) {
    const pathArgs = [];
    const excludePaths = [];
    const disabledTools = new Set();
    let readOnly = false;
    let followSymlinks = false;
    for (let index = 0; index < args.length; index += 1) {
        const arg = args[index];
        const flag = arg.split("=", 1)[0];
        if (flag === "--read-only" || flag === "--follow-symlinks") {
            let enabled = true;
            if (arg !== flag) {
                const value = arg.slice(flag.length + 1).toLowerCase();
                if (value !== "true" && value !== "false") {
                    throw new Error(`${flag} must be true or false`);
                }
                enabled = value === "true";
            }
            else {
                const next = args[index + 1]?.toLowerCase();
                if (next === "true" || next === "false") {
                    enabled = next === "true";
                    index += 1;
                }
            }
            if (flag === "--read-only")
                readOnly = enabled;
            else
                followSymlinks = enabled;
            continue;
        }
        if (arg === "--disable-tools" || arg.startsWith("--disable-tools=")) {
            const value = arg === "--disable-tools" ? args[++index] : arg.slice("--disable-tools=".length);
            if (!value || value.trim().startsWith("--")) {
                throw new Error("--disable-tools requires a comma-separated list of tool names");
            }
            for (const entry of value.split(",")) {
                const name = entry.trim();
                if (!name) {
                    throw new Error("--disable-tools cannot contain empty tool names");
                }
                disabledTools.add(name);
            }
            continue;
        }
        if (arg === "--exclude") {
            const value = args[index + 1]?.trim();
            if (!value || value.startsWith("--")) {
                throw new Error("--exclude requires a subtree path");
            }
            excludePaths.push(value);
            index += 1;
            continue;
        }
        if (arg.startsWith("--exclude=")) {
            const value = arg.slice("--exclude=".length).trim();
            if (!value) {
                throw new Error("--exclude requires a subtree path");
            }
            excludePaths.push(value);
            continue;
        }
        pathArgs.push(arg);
    }
    return {
        vaultPathArg: pathArgs.join(" ").trim(),
        readOnly,
        followSymlinks,
        disabledTools: [...disabledTools],
        excludePaths,
    };
}
