export declare const LINK_PATTERNS: RegExp[];
export declare const VRX_T = 5000;
export declare function isLink(text: unknown): boolean;
export declare function isVirtex(text: unknown): boolean;
export declare function extractLinks(text: unknown): string[];
export declare class AntiDelete {
    private recentMessages;
    private MAX_SIZE;
    store(key: string, msg: unknown): void;
    get(key: string): unknown;
    delete(key: string): void;
}
