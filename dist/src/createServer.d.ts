import { Server } from "@modelcontextprotocol/server";
import { FrontmatterHandler } from "./frontmatter.js";
import { PathFilter } from "./pathfilter.js";
export interface CreateServerOptions {
    name?: string;
    version?: string;
    pathFilter?: PathFilter;
    frontmatterHandler?: FrontmatterHandler;
    /** Expose read tools only and reject direct calls to mutating tools. */
    readOnly?: boolean;
    followSymlinks?: boolean;
    /** Tool names to hide and reject in addition to read-only restrictions. */
    disabledTools?: string[];
    /** Vault-relative subtrees hidden from search and directory listings. */
    excludePaths?: string[];
}
export declare function validateDisabledTools(names: string[]): void;
export declare function createServer(vaultPath: string, options?: CreateServerOptions): Server;
//# sourceMappingURL=createServer.d.ts.map