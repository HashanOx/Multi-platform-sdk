export interface ProfileStats {
    label: string;
    value: string | number;
}
export type CardTheme = "dark" | "light";
export interface ThemeTokens {
    bg: string;
    surface: string;
    outline: string;
    primary: string;
    onSurface: string;
    secondary: string;
    track: string;
}
export interface WelcomeOptions {
    avatarUrl?: string;
    theme?: CardTheme;
}
export declare function welcome(pushname?: string, groupName?: string, totalMember?: number, opts?: WelcomeOptions): Promise<Buffer>;
export declare function goodbye(pushname?: string, groupName?: string, totalMember?: number, opts?: WelcomeOptions): Promise<Buffer>;
export interface RankCard {
    name?: string;
    avatarUrl?: string;
    level?: number;
    rank?: number | string;
    xp?: number;
    maxXp?: number;
    theme?: CardTheme;
}
export declare function rankCard(opts?: RankCard): Promise<Buffer>;
export interface ProfileCard {
    name?: string;
    id?: string;
    avatarUrl?: string;
    stats?: ProfileStats[];
    footer?: string;
    theme?: CardTheme;
}
export declare function profileCard(opts?: ProfileCard): Promise<Buffer>;
export interface LevelUpCard {
    name?: string;
    avatarUrl?: string;
    before?: number | string;
    after?: number | string;
    role?: string;
    xp?: number;
    maxXp?: number;
    theme?: CardTheme;
}
export declare function levelUpCard(opts?: LevelUpCard): Promise<Buffer>;
export interface CertificateCard {
    name?: string;
    desc?: string;
    roleLevel?: string;
    theme?: CardTheme;
}
export declare function certificate(opts?: CertificateCard): Promise<Buffer>;
