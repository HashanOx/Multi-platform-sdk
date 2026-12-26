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
exports.Queue = exports.extractLinks = exports.isVirtex = exports.isLink = exports.AntiDelete = exports.AIRichBuilder = exports.dcvoice = exports.common = exports.menu = exports.buttons = exports.antidelete = exports.airich = exports.discordVoice = exports.voice = exports.i18n = exports.verify = exports.cards = void 0;
// Optional tools: everything moved out of the modern root that isn't needed by
// createBot/SessionManager. Import from `@hashanox/sdk/tools`.
const cards = __importStar(require("./cards.js"));
exports.cards = cards;
const verify = __importStar(require("./verify.js"));
exports.verify = verify;
const i18n = __importStar(require("./i18n.js"));
exports.i18n = i18n;
const voice = __importStar(require("./voice.js"));
exports.voice = voice;
const discordVoice = __importStar(require("./discordVoice.js"));
exports.discordVoice = discordVoice;
const airich = __importStar(require("./airich.js"));
exports.airich = airich;
const antidelete = __importStar(require("./antidelete.js"));
exports.antidelete = antidelete;
const buttons = __importStar(require("./buttons.js"));
exports.buttons = buttons;
const menu = __importStar(require("./menu.js"));
exports.menu = menu;
const anti = __importStar(require("./common/anti.js"));
const queue = __importStar(require("./common/queue.js"));
const common = { anti, queue };
exports.common = common;
const tools = {
    cards,
    verify,
    i18n,
    voice,
    discordVoice,
    dcvoice: discordVoice,
    airich,
    antidelete,
    buttons,
    menu,
    common
};
exports.dcvoice = discordVoice;
var airich_js_1 = require("./airich.js");
Object.defineProperty(exports, "AIRichBuilder", { enumerable: true, get: function () { return airich_js_1.AIRichBuilder; } });
var anti_js_1 = require("./common/anti.js");
Object.defineProperty(exports, "AntiDelete", { enumerable: true, get: function () { return anti_js_1.AntiDelete; } });
Object.defineProperty(exports, "isLink", { enumerable: true, get: function () { return anti_js_1.isLink; } });
Object.defineProperty(exports, "isVirtex", { enumerable: true, get: function () { return anti_js_1.isVirtex; } });
Object.defineProperty(exports, "extractLinks", { enumerable: true, get: function () { return anti_js_1.extractLinks; } });
var queue_js_1 = require("./common/queue.js");
Object.defineProperty(exports, "Queue", { enumerable: true, get: function () { return queue_js_1.Queue; } });
exports.default = tools;
