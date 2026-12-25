export declare function opus(): any;
export declare function encoder(rate?: number, channels?: number, app?: number): any;
export declare function decoder(rate?: number, channels?: number): any;
export declare function encodePcm(pcmBuffer: Buffer, sampleRate?: number, channels?: number): Buffer;
export declare function decodeOpus(packet: Buffer, sampleRate?: number, channels?: number): Buffer;
