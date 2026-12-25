export declare function delay(ms: number): Promise<void>;
export declare function uuid(): string;
export declare function makeId(len?: number): string;
/** Guarded HTTP(S) fetch: blocks private/internal hosts, caps body at 50 MB and supports timeouts. */
export declare function fetchUrl(url: string, opts?: RequestInit): Promise<Response>;
export interface FileInfo {
    data: Buffer;
    mime: string;
    ext: string;
}
/** Load a Buffer/file/URL into bytes and detect its mime/ext. */
export declare function getFile(src: unknown): Promise<FileInfo>;
export declare function fsExists(p: string): boolean;
