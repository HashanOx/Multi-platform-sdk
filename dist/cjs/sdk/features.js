"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.tools = exports.scheduler = exports.dcvoice = exports.discordVoice = exports.voice = exports.buttons = exports.antidelete = exports.airich = exports.verify = exports.cards = exports.voip = exports.exif = exports.proxy = exports.converter = exports.discord = exports.telegram = exports.senders = exports.whatsapp = void 0;
// Lazy facades for features that pull optional or platform-specific dependencies.
// Accessing a property loads the underlying modern module on demand, so requiring
// the package root stays free of baileys/grammy/discord.js/sharp/legacy modules.
const loader_js_1 = require("./loader.js");
function lazy(rel) {
    let mod = null;
    const load = () => (mod ??= (0, loader_js_1.localRequire)(rel));
    return new Proxy({}, {
        get(_target, prop) {
            return load()[prop];
        },
        has(_target, prop) {
            return prop in load();
        },
        ownKeys() {
            return Reflect.ownKeys(load());
        },
        getOwnPropertyDescriptor(_target, prop) {
            const desc = Reflect.getOwnPropertyDescriptor(load(), prop);
            return desc ? { ...desc, configurable: true } : undefined;
        }
    });
}
exports.whatsapp = lazy("./whatsapp.js");
exports.senders = lazy("./senders.js");
exports.telegram = lazy("./telegram.js");
exports.discord = lazy("./discord.js");
exports.converter = lazy("./common/converter.js");
exports.proxy = lazy("./common/proxy.js");
exports.exif = lazy("./exif.js");
exports.voip = lazy("./voip.js");
exports.cards = lazy("../tools/cards.js");
exports.verify = lazy("../tools/verify.js");
exports.airich = lazy("../tools/airich.js");
exports.antidelete = lazy("../tools/antidelete.js");
exports.buttons = lazy("../tools/buttons.js");
exports.voice = lazy("../tools/voice.js");
exports.discordVoice = lazy("../tools/discordVoice.js");
exports.dcvoice = exports.discordVoice;
// node-cron is only loaded when the scheduler is first used.
exports.scheduler = lazy("./scheduler.js");
/** All optional tool namespaces on one lazy object. */
exports.tools = {
    cards: exports.cards,
    verify: exports.verify,
    airich: exports.airich,
    antidelete: exports.antidelete,
    buttons: exports.buttons,
    voice: exports.voice,
    discordVoice: exports.discordVoice
};
