// Lazy facades for features that pull optional or platform-specific dependencies.
// Accessing a property loads the underlying modern module on demand, so requiring
// the package root stays free of baileys/grammy/discord.js/sharp/legacy modules.
import { localRequire } from "./loader.js";
function lazy(rel) {
    let mod = null;
    const load = () => (mod ??= localRequire(rel));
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
export const whatsapp = lazy("./whatsapp.js");
export const senders = lazy("./senders.js");
export const telegram = lazy("./telegram.js");
export const discord = lazy("./discord.js");
export const converter = lazy("./common/converter.js");
export const proxy = lazy("./common/proxy.js");
export const exif = lazy("./exif.js");
export const voip = lazy("./voip.js");
export const cards = lazy("../tools/cards.js");
export const verify = lazy("../tools/verify.js");
export const airich = lazy("../tools/airich.js");
export const antidelete = lazy("../tools/antidelete.js");
export const buttons = lazy("../tools/buttons.js");
export const voice = lazy("../tools/voice.js");
export const discordVoice = lazy("../tools/discordVoice.js");
export const dcvoice = discordVoice;
// node-cron is only loaded when the scheduler is first used.
export const scheduler = lazy("./scheduler.js");
/** All optional tool namespaces on one lazy object. */
export const tools = {
    cards,
    verify,
    airich,
    antidelete,
    buttons,
    voice,
    discordVoice
};
