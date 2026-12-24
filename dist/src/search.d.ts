import type { PathFilter } from './pathfilter.js';
import type { SearchParams, SearchResult } from './types.js';
export interface SearchServiceOptions {
    followSymlinks?: boolean;
}
export declare class SearchService {
    private pathFilter;
    private readonly canonicalVault?;
    private vaultPath;
    constructor(vaultPath: string, pathFilter: PathFilter, options?: SearchServiceOptions);
    search(params: SearchParams): Promise<SearchResult[]>;
    private findMarkdownFiles;
    private rerank;
}
//# sourceMappingURL=search.d.ts.map