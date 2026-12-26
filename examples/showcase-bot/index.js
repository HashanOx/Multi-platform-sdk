#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { createBot, createTestBot, defineCommand, SDK_VERSION } = require("@hashanox/sdk");

const COMMANDS_DIR = path.join(__dirname, "commands");
const SESSIONS_DIR = process.env.SESSIONS_DIR || path.join(__dirname, "data", "sessions");

function envList(name) {
  return (process.env[name] || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function buildBot() {
  const owners = envList("OWNER_IDS");
  const bot = createBot({
    sessions: { dir: SESSIONS_DIR },
    commands: {
      dir: COMMANDS_DIR,
      syncOnStart: true,
      owners,
      admins: envList("ADMIN_IDS"),
      premium: envList("PREMIUM_IDS")
    },
    prefix: process.env.BOT_PREFIX || "!",
    owners,
    logLevel: process.env.LOG_LEVEL || "info"
  });

  bot.commands.register(
    defineCommand({
      name: "help",
      aliases: ["h", "menu"],
      description: "List available commands",
      help: "Show the command overview",
      run: async (ctx) => ctx.reply(bot.commands.help())
    }),
    "general"
  );

  bot.commands.register(
    defineCommand({
      name: "sessions",
      description: "List bot sessions (owner only)",
      ownerOnly: true,
      run: async (ctx) => {
        const lines = bot
          .listSessions()
          .map((session) => `${session.sessionId}: ${session.status}`);
        await ctx.reply(lines.join("\n") || "No active sessions");
      }
    }),
    "owner"
  );

  return bot;
}

function attachLogging(bot) {
  bot.on("message", (message) => {
    console.log(`[${message.platform}] ${message.sender.name}: ${message.message.text}`);
  });
  bot.on("command:executed", ({ command, durationMs }) => {
    console.log(`  executed ${command} in ${durationMs}ms`);
  });
  bot.on("command:error", ({ command, error }) => {
    console.error(`  command ${command} failed: ${error.message}`);
  });
  bot.on("bot:error", ({ error }) => {
    console.error("bot error:", error.message);
  });
}

async function demo() {
  console.log(`@hashanox/sdk ${SDK_VERSION} showcase bot — offline demo\n`);
  const tb = await createTestBot({
    prefix: "!",
    commands: { dir: COMMANDS_DIR }
  });

  try {
    tb.bot.commands.register(
      defineCommand({
        name: "help",
        aliases: ["h"],
        description: "List commands",
        run: async (ctx) => ctx.reply(tb.bot.commands.help())
      }),
      "general"
    );
    tb.bot.commands.load();

    const cases = [
      ["!help", {}],
      ["!ping", {}],
      ["!echo hello from @hashanox/sdk", {}],
      ["!poll", {}],
      ["!embed", {}],
      ["!whoami", { platform: "discord" }],
      ["!legacy", { platform: "whatsapp" }],
      ["!card", {}],
      [
        {
          text: "!download",
          media: { kind: "image", filename: "photo.jpg" },
          download: async () => ({
            buffer: Buffer.from("demo-media"),
            filename: "photo.jpg"
          })
        },
        {}
      ]
    ];

    for (const [input, overrides] of cases) {
      const label = typeof input === "string" ? input : input.text;
      tb.clearOutbox();
      await tb.send(input, overrides);
      const reply = tb.lastReply();
      console.log(`> ${label}`);
      console.log(reply ? `  ${reply.kind}: ${String(reply.text).split("\n")[0]}` : "  (no reply)");
    }

    const health = tb.bot.health();
    console.log(
      `\nHealth: status=${health.status} sessions=${health.sessions.total} commands=${health.commands.total}`
    );
  } finally {
    await tb.close();
  }
}

async function main() {
  if (process.argv.includes("--demo")) {
    await demo();
    return;
  }

  const bot = buildBot();
  attachLogging(bot);
  bot.installShutdownHandlers();
  bot.watchMemory({
    limitMb: Number(process.env.MEMORY_LIMIT_MB) || 512,
    onLimit: (rss, limit) => console.warn(`[memory] RSS ${rss.toFixed(0)}MB >= ${limit}MB`)
  });

  const loaded = bot.commands.load();
  console.log(`Loaded ${loaded.commands} commands across ${loaded.categories} categories`);

  const sessionIds = [];

  if (process.env.TELEGRAM_TOKEN) {
    const accountId = process.env.TELEGRAM_ACCOUNT || "main";
    await bot.telegramAdd({ accountId, token: process.env.TELEGRAM_TOKEN });
    sessionIds.push(`telegram:${accountId}`);
  }

  if (process.env.DISCORD_TOKEN) {
    const accountId = process.env.DISCORD_ACCOUNT || "main";
    await bot.discordAdd({ accountId, token: process.env.DISCORD_TOKEN });
    sessionIds.push(`discord:${accountId}`);
  }

  if (process.env.WHATSAPP_ENABLED || process.env.PAIRING_NUMBER) {
    const accountId = process.env.WHATSAPP_ACCOUNT || "main";
    await bot.whatsappAdd({
      accountId,
      pairing: process.env.PAIRING_NUMBER
        ? { state: true, number: process.env.PAIRING_NUMBER }
        : { state: false, number: "" },
      online: true,
      presence: true
    });
    sessionIds.push(`whatsapp:${accountId}`);
  }

  if (!sessionIds.length) {
    console.log(
      "No platform configured. Set TELEGRAM_TOKEN and/or DISCORD_TOKEN and/or PAIRING_NUMBER, or run: node examples/showcase-bot/index.js --demo"
    );
    return;
  }

  for (const sessionId of sessionIds) {
    await bot.start(sessionId);
  }
  console.log(`Running: ${sessionIds.join(", ")}. Press Ctrl+C to stop.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
