"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.menu = exports.stripMd = exports.splitSmart = exports.sanitize = exports.Esc = exports.Link = exports.Strike = exports.Code = exports.I = exports.B = exports.matcher = exports.texted = exports.toTimeShort = exports.toTime = exports.jsonFmt = exports.jsonFormat = exports.isUrl = exports.levelStats = exports.xpForLevel = exports.role = exports.logFile = exports.toBytes = exports.similarity = exports.greeting = exports.ucword = exports.getSize = exports.formatSize = exports.parseMention = exports.mention = exports.fsExists = exports.getFile = exports.fetchUrl = exports.makeId = exports.uuid = exports.delay = void 0;
const core = __importStar(require("./core.js"));
const WA = __importStar(require("../sdk/whatsapp.js"));
const text = __importStar(require("./text.js"));
const menu = __importStar(require("../tools/menu.js"));
exports.menu = menu;
// Reuse the modern guarded utilities instead of maintaining a second copy
// (the duplicate previously drifted and kept the redirect-SSRF bug).
var utils_js_1 = require("../sdk/utils.js");
Object.defineProperty(exports, "delay", { enumerable: true, get: function () { return utils_js_1.delay; } });
Object.defineProperty(exports, "uuid", { enumerable: true, get: function () { return utils_js_1.uuid; } });
Object.defineProperty(exports, "makeId", { enumerable: true, get: function () { return utils_js_1.makeId; } });
Object.defineProperty(exports, "fetchUrl", { enumerable: true, get: function () { return utils_js_1.fetchUrl; } });
Object.defineProperty(exports, "getFile", { enumerable: true, get: function () { return utils_js_1.getFile; } });
Object.defineProperty(exports, "fsExists", { enumerable: true, get: function () { return utils_js_1.fsExists; } });
exports.mention = WA.mention;
exports.parseMention = core.parseMention;
exports.formatSize = core.formatSize;
exports.getSize = core.formatSize;
exports.ucword = core.ucword;
exports.greeting = core.greeting;
exports.similarity = core.similarity;
exports.toBytes = core.toBytes;
exports.logFile = core.logFile;
exports.role = core.role;
exports.xpForLevel = core.xpForLevel;
exports.levelStats = core.levelStats;
exports.isUrl = core.isUrl;
exports.jsonFormat = core.jsonFormat;
exports.jsonFmt = core.jsonFmt;
exports.toTime = core.toTime;
exports.toTimeShort = core.toTimeShort;
exports.texted = core.texted;
exports.matcher = core.matcher;
exports.B = text.B;
exports.I = text.I;
exports.Code = text.Code;
exports.Strike = text.Strike;
exports.Link = text.Link;
exports.Esc = text.Esc;
exports.sanitize = text.sanitize;
exports.splitSmart = text.splitSmart;
exports.stripMd = text.stripMd;
