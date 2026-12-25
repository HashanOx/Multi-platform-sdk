type RequireFn = {
    (name: string): any;
    resolve?: (p: string) => string;
    cache?: Record<string, unknown>;
};
export declare function need(name: string): any;
export declare function needAsync(name: string): Promise<any>;
export declare function freshRequire(file: string): any;
export declare function chainRequire(): RequireFn;
/** Require a module relative to the SDK's compiled `sdk/` directory (lazy feature facades). */
export declare function localRequire(rel: string): any;
export {};
