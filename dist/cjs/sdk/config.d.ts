export interface BotConfig {
    pairing_number: string;
    pairing_code: string;
    telegram_token: string;
    discord_token: string;
    prefix: string;
}
export declare const DEFAULTS: BotConfig;
export declare function loadConfig(): BotConfig;
