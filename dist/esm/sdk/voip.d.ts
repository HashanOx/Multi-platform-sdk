export declare const RESOLUTIONS: string[];
export declare const DEFAULT_ENGINE: string | null;
export declare const ENGINE_FILE: string | null;
export interface VoiceCallOptions {
    engineFile?: string;
    ffprobePath?: string;
    voipLogLevel?: string;
    tmpDir?: string;
    [key: string]: unknown;
}
export declare class VoiceCall {
    private conn;
    private opts;
    private engineInstance;
    private activeCall;
    private callPending;
    constructor(conn: unknown, opts?: VoiceCallOptions);
    private getEngine;
    call(number: string | number, media?: unknown, resolution?: string | {
        width: number;
        height: number;
        frameRate?: number;
    }, options?: Record<string, unknown>): Promise<any>;
    end(force?: boolean): Promise<void>;
    get active(): unknown;
}
export declare function callFor(conn: object, opts?: VoiceCallOptions): VoiceCall;
