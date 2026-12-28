import { type Server as HttpServer } from "node:http";
import { type CreateServerOptions } from "./createServer.js";
export interface HttpServerOptions extends Pick<CreateServerOptions, "version" | "readOnly" | "disabledTools" | "excludePaths"> {
    /** Value clients must send in the X-API-Key header. */
    apiKey: string;
}
export interface VaultHttpServer {
    server: HttpServer;
    /** Stop accepting requests, let running ones finish, then resolve. */
    close: () => Promise<void>;
}
export declare function createVaultHttpServer(vaultPath: string, options: HttpServerOptions): VaultHttpServer;
//# sourceMappingURL=http.d.ts.map