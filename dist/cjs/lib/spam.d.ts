export interface SpamOptions {
    mode?: string;
    messageLimit?: number;
    timeWindowSeconds?: number;
    commandCooldownSeconds?: number;
    cooldownSeconds?: number;
    banCooldownSeconds?: number;
    maxBanTimes?: number;
    banDecayTime?: number;
}
export interface SpamCheck {
    ok: boolean;
    banned: boolean;
    retryAfterMs: number;
    count: number;
}
interface BanInfo {
    until: number;
    count: number;
    /** When the escalation count itself expires. */
    resetAt: number;
}
export declare class Spam {
    mode: string;
    messageLimit: number;
    timeWindowSeconds: number;
    commandCooldownSeconds: number;
    cooldownSeconds: number;
    banCooldownSeconds: number;
    maxBanTimes: number;
    banDecayTime: number;
    hits: Map<string, number[]>;
    cooldowns: Map<string, number>;
    bans: Map<string, BanInfo>;
    private checks;
    constructor(opts?: SpamOptions);
    prune(id: string, now: number): number[];
    private pruneMaps;
    check(userId: string | number, command?: string): SpamCheck;
}
export default Spam;
