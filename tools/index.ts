// Optional tools: everything moved out of the modern root that isn't needed by
// createBot/SessionManager. Import from `@hashanox/sdk/tools`.
import * as cards from "./cards.js";
import * as verify from "./verify.js";
import * as i18n from "./i18n.js";
import * as voice from "./voice.js";
import * as discordVoice from "./discordVoice.js";
import * as airich from "./airich.js";
import * as antidelete from "./antidelete.js";
import * as buttons from "./buttons.js";
import * as menu from "./menu.js";
import * as anti from "./common/anti.js";
import * as queue from "./common/queue.js";

const common = { anti, queue };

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

export { cards, verify, i18n, voice, discordVoice, airich, antidelete, buttons, menu, common };
export const dcvoice = discordVoice;
export { AIRichBuilder } from "./airich.js";
export { AntiDelete, isLink, isVirtex, extractLinks } from "./common/anti.js";
export { Queue } from "./common/queue.js";
export type * from "./cards.js";
export type * from "./verify.js";
export type * from "./i18n.js";
export type * from "./voice.js";
export type * from "./discordVoice.js";
export type * from "./airich.js";
export type * from "./antidelete.js";
export type * from "./buttons.js";
export type * from "./menu.js";
export type * from "./common/anti.js";
export type * from "./common/queue.js";
export default tools;
