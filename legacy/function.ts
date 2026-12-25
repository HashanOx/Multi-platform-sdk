import * as core from "./core.js";
import * as WA from "../sdk/whatsapp.js";
import * as text from "./text.js";
import * as menu from "../tools/menu.js";

// Reuse the modern guarded utilities instead of maintaining a second copy
// (the duplicate previously drifted and kept the redirect-SSRF bug).
export { delay, uuid, makeId, fetchUrl, getFile, fsExists } from "../sdk/utils.js";
export type { FileInfo } from "../sdk/utils.js";

export const mention = WA.mention;
export const parseMention = core.parseMention;
export const formatSize = core.formatSize;
export const getSize = core.formatSize;
export const ucword = core.ucword;
export const greeting = core.greeting;
export const similarity = core.similarity;
export const toBytes = core.toBytes;
export const logFile = core.logFile;
export const role = core.role;
export const xpForLevel = core.xpForLevel;
export const levelStats = core.levelStats;
export const isUrl = core.isUrl;
export const jsonFormat = core.jsonFormat;
export const jsonFmt = core.jsonFmt;
export const toTime = core.toTime;
export const toTimeShort = core.toTimeShort;
export const texted = core.texted;
export const matcher = core.matcher;
export const B = text.B;
export const I = text.I;
export const Code = text.Code;
export const Strike = text.Strike;
export const Link = text.Link;
export const Esc = text.Esc;
export const sanitize = text.sanitize;
export const splitSmart = text.splitSmart;
export const stripMd = text.stripMd;
export { menu };
