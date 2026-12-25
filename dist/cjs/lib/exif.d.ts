export interface ExifMeta {
    packname?: string;
    author?: string;
}
export declare function writeExifImg(buffer: Buffer, meta?: ExifMeta): Promise<Buffer>;
export declare function writeExifVid(buffer: Buffer, meta?: ExifMeta): Promise<Buffer>;
export declare function writeExifWebp(buffer: Buffer, meta?: ExifMeta): Promise<Buffer>;
export declare function imageToWebp(buffer: Buffer): Promise<Buffer>;
export declare function videoToWebp(buffer: Buffer): Promise<Buffer>;
