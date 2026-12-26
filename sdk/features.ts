// Lazy facades for features that pull optional or platform-specific dependencies.
// Accessing a property loads the underlying modern module on demand, so requiring
// the package root stays free of baileys/grammy/discord.js/sharp/legacy modules.
import { localRequire } from "./loader.js";

type LazyNamespace<T extends object> = T;

function lazy<T extends object>(rel: string): LazyNamespace<T> {
  let mod: T | null = null;
  const load = (): T => (mod ??= localRequire(rel) as T);
  return new Proxy({} as T, {
    get(_target, prop) {
      return (load() as Record<PropertyKey, unknown>)[prop as PropertyKey];
    },
    has(_target, prop) {
      return prop in (load() as object);
    },
    ownKeys() {
      return Reflect.ownKeys(load() as object);
    },
    getOwnPropertyDescriptor(_target, prop) {
      const desc = Reflect.getOwnPropertyDescriptor(load() as object, prop);
      return desc ? { ...desc, configurable: true } : undefined;
    }
  });
}

export type WhatsappNamespace = typeof import("./whatsapp.js");
export type SendersNamespace = typeof import("./senders.js");
export type TelegramNamespace = typeof import("./telegram.js");
export type DiscordNamespace = typeof import("./discord.js");
export type ConverterNamespace = typeof import("./common/converter.js");
export type ProxyNamespace = typeof import("./common/proxy.js");
export type ExifNamespace = typeof import("./exif.js");
export type VoipNamespace = typeof import("./voip.js");
export type CardsNamespace = typeof import("../tools/cards.js");
export type VerifyNamespace = typeof import("../tools/verify.js");
export type AirichNamespace = typeof import("../tools/airich.js");
export type AntideleteNamespace = typeof import("../tools/antidelete.js");
export type ButtonsNamespace = typeof import("../tools/buttons.js");
export type VoiceNamespace = typeof import("../tools/voice.js");
export type DiscordVoiceNamespace = typeof import("../tools/discordVoice.js");
export type SchedulerNamespace = typeof import("./scheduler.js");

export const whatsapp: WhatsappNamespace = lazy<WhatsappNamespace>("./whatsapp.js");
export const senders: SendersNamespace = lazy<SendersNamespace>("./senders.js");
export const telegram: TelegramNamespace = lazy<TelegramNamespace>("./telegram.js");
export const discord: DiscordNamespace = lazy<DiscordNamespace>("./discord.js");
export const converter: ConverterNamespace = lazy<ConverterNamespace>("./common/converter.js");
export const proxy: ProxyNamespace = lazy<ProxyNamespace>("./common/proxy.js");
export const exif: ExifNamespace = lazy<ExifNamespace>("./exif.js");
export const voip: VoipNamespace = lazy<VoipNamespace>("./voip.js");
export const cards: CardsNamespace = lazy<CardsNamespace>("../tools/cards.js");
export const verify: VerifyNamespace = lazy<VerifyNamespace>("../tools/verify.js");
export const airich: AirichNamespace = lazy<AirichNamespace>("../tools/airich.js");
export const antidelete: AntideleteNamespace = lazy<AntideleteNamespace>("../tools/antidelete.js");
export const buttons: ButtonsNamespace = lazy<ButtonsNamespace>("../tools/buttons.js");
export const voice: VoiceNamespace = lazy<VoiceNamespace>("../tools/voice.js");
export const discordVoice: DiscordVoiceNamespace = lazy<DiscordVoiceNamespace>("../tools/discordVoice.js");
export const dcvoice = discordVoice;
// node-cron is only loaded when the scheduler is first used.
export const scheduler: SchedulerNamespace = lazy<SchedulerNamespace>("./scheduler.js");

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
