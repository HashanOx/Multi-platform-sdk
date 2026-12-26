export interface SpamOptions {
    RESET_TIMER?: number;
    HOLD_TIMER?: number;
    HOLD_THRESHOLD?: number;
    PERM_T?: number;
    NOT_T?: number;
    BAN_T?: number;
}
export interface SpamRecord {
    hits: number[];
    state: string | null;
    msg: string;
    /** Timestamp until which a HOLD/PERMANENT/BANNED state sticks. */
    stateExpires?: number;
}
export declare class Cooldown {
    private cooldowns;
    private ms;
    private writes;
    constructor(ms?: number);
    get(userId: string, command: string): number;
    set(userId: string, command: string, ms?: number): void;
    has(userId: string, command: string): boolean;
    /** Remove expired entries. Returns the number removed. */
    prune(now?: number): number;
    /** Number of entries currently tracked (live and expired). */
    get size(): number;
}
export declare class SpamDetection {
    private records;
    private RESET_TIMER;
    private HOLD_TIMER;
    private HOLD_THRESHOLD;
    private PERM_T;
    private NOT_T;
    private BAN_T;
    constructor(opts?: SpamOptions);
    private checks;
    detection(userId: string, _opts?: Record<string, unknown>): SpamRecord;
    private prune;
    isBanned(userId: string): boolean;
    clear(userId: string): void;
}
