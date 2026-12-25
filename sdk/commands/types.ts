export type CommandPlatform = "whatsapp" | "telegram" | "discord" | "all";

export interface CommandContext {
  platform: CommandPlatform;
  sessionId: string;
  accountId: string;
  sender: { id: string; name: string; username?: string };
  chat: { id: string; type: "private" | "group" | "channel"; name?: string };
  message: { id: string; text: string; timestamp: number; raw: unknown };
  args: string[];
  command: { name: string; aliases: string[] };
  prefix: string;
  reply: (content: unknown, opts?: unknown) => Promise<unknown>;
  send: (content: unknown, opts?: unknown) => Promise<unknown>;
  react: (emoji: string) => Promise<unknown>;
  delete: (messageId?: string) => Promise<unknown>;
  raw: unknown;
}

export interface CommandDefinition {
  name: string;
  aliases?: string[];
  description?: string;
  usage?: string;
  category?: string;
  platform?: CommandPlatform | CommandPlatform[];
  ownerOnly?: boolean;
  permissions?: string[];
  cooldown?: number;
  middleware?: CommandMiddleware[];
  execute: (ctx: CommandContext) => Promise<unknown> | unknown;
}

export interface CommandCategory {
  category: string;
  description?: string;
  commands: CommandDefinition[];
}

export type CommandMiddleware = (ctx: CommandContext, next: () => Promise<unknown>) => Promise<unknown>;

export interface CommandRegistryOptions {
  prefix?: string;
  owners?: string[];
  cooldowns?: Map<string, number>;
}

export interface CommandMatch {
  command: CommandDefinition;
  category: string;
}
