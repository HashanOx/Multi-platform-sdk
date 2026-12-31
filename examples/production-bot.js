// Production-oriented starter: message middleware, structured logging,
// lease/reconnect/memory events, health endpoint and graceful shutdown.
//
//   TELEGRAM_TOKEN=... DISCORD_TOKEN=... OWNER_IDS=123456789 \
//   HEALTH_PORT=3000 MONITORING_TOKEN=change-me \
//   node examples/production-bot.js
const { createBot } = require("@hashanox/sdk");

const prefix = process.env.PREFIX || "!";
const owners = (process.env.OWNER_IDS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const bot = createBot({
  sessions: { dir: process.env.SESSIONS_DIR || "./sessions" },
  commands: { dir: process.env.COMMANDS_DIR || "./commands", prefix },
  prefix,
  owners,
  logLevel: process.env.LOG_LEVEL || "info",
  shutdownTimeoutMs: Number(process.env.SHUTDOWN_TIMEOUT_MS || 5000)
});

// Runs before command parsing for every incoming message (including button
// commands). Call next() to continue; omit it to drop the message.
bot.use(async (msg, next) => {
  const startedAt = Date.now();
  try {
    return await next();
  } finally {
    bot.logger.debug("message dispatched", {
      platform: msg.platform,
      chatId: msg.chat.id,
      senderId: msg.sender.id,
      durationMs: Date.now() - startedAt
    });
  }
});

bot.commands.register(
  {
    name: "ping",
    description: "Check that the bot is responding",
    platform: "all",
    async execute(ctx) {
      await ctx.reply("Pong!");
    }
  },
  "general"
);

bot.commands.register(
  {
    name: "health",
    description: "Show runtime health (owner only)",
    platform: "all",
    ownerOnly: true,
    async execute(ctx) {
      const h = bot.health();
      await ctx.reply(
        [
          `status: ${h.status} (ok=${h.ok})`,
          `lease: held=${h.lease.held} epoch=${h.lease.epoch ?? "none"} store=${h.lease.store}`,
          `sessions: ${h.sessions.online}/${h.sessions.total} online`,
          `memory: ${Math.round(h.memory.rss / 1024 / 1024)} MB RSS`,
          `messages: ${h.metrics.messagesReceived}, commands: ${h.metrics.commandsExecuted}, errors: ${h.metrics.errors}`
        ].join("\n")
      );
    }
  },
  "ops"
);

// Observability events.
bot.on("session:lease", (event) => {
  bot.logger.info("session lease", {
    state: event.state,
    epoch: event.epoch,
    reason: event.reason,
    sessionId: event.sessionId
  });
});
bot.on("session:reconnect", (event) => {
  bot.logger.warn("session reconnect", {
    state: event.state,
    sessionId: event.sessionId,
    attempt: event.attempt,
    delayMs: event.delayMs,
    reason: event.reason
  });
});
bot.on("memory:limit", ({ rssMb, limitMb }) => {
  bot.logger.warn("memory limit exceeded", {
    rssMb: Math.round(rssMb),
    limitMb
  });
});
bot.on("bot:error", ({ error }) => {
  bot.logger.error("bot error", { error: error.message });
});

bot.watchMemory({
  limitMb: Number(process.env.MEMORY_LIMIT_MB || 512),
  intervalMs: Number(process.env.MEMORY_CHECK_MS || 60000)
});

async function addConfiguredSessions() {
  const existing = new Set(bot.listSessions().map((session) => session.sessionId));
  const telegramToken = (process.env.TELEGRAM_TOKEN || "").trim();
  if (telegramToken) {
    const accountId = process.env.TELEGRAM_ACCOUNT || "main";
    if (!existing.has(`telegram:${accountId}`)) {
      await bot.telegram.add({ id: accountId, token: telegramToken });
    }
  }
  const discordToken = (process.env.DISCORD_TOKEN || "").trim();
  if (discordToken) {
    const accountId = process.env.DISCORD_ACCOUNT || "main";
    if (!existing.has(`discord:${accountId}`)) {
      await bot.discord.add({ id: accountId, token: discordToken });
    }
  }
  if (process.env.WHATSAPP_ENABLED === "1") {
    const accountId = process.env.WHATSAPP_ACCOUNT || "main";
    if (!existing.has(`whatsapp:${accountId}`)) {
      await bot.whatsapp.add({ id: accountId });
    }
  }
}

async function main() {
  // Recover persisted sessions first, then add any new ones from env vars.
  const recovered = await bot.recover();
  if (recovered.recovered.length) {
    bot.logger.info("sessions recovered", { sessionIds: recovered.recovered });
  }
  if (recovered.failed.length) {
    bot.logger.warn("some sessions failed to recover", { failed: recovered.failed });
  }
  await addConfiguredSessions();

  if (!bot.listSessions().length && !recovered.recovered.length && !recovered.failed.length) {
    console.log("No sessions configured.");
    console.log("Set TELEGRAM_TOKEN, DISCORD_TOKEN or WHATSAPP_ENABLED=1 (and OWNER_IDS), then run again.");
    console.log("Optional: HEALTH_PORT=3000 MONITORING_TOKEN=... exposes GET /webhooks/health.");
    return;
  }

  // SIGINT/SIGTERM drain in-flight commands and close sessions gracefully.
  bot.installShutdownHandlers();

  if (process.env.COMMANDS_DIR) {
    try {
      const loaded = bot.commands.load(process.env.COMMANDS_DIR);
      bot.logger.info("commands loaded", loaded);
    } catch (error) {
      bot.logger.error("commands failed to load", { error: error.message });
    }
  }

  await bot.start();

  if (process.env.HEALTH_PORT) {
    const info = await bot.startWebhookServer({
      port: Number(process.env.HEALTH_PORT),
      host: process.env.HEALTH_HOST || "127.0.0.1",
      basePath: process.env.HEALTH_BASE_PATH || "/webhooks",
      monitoringToken: process.env.MONITORING_TOKEN
    });
    bot.logger.info("health server listening", {
      url: `http://${info.host}:${info.port}${info.basePath}/health`
    });
  }

  const healthTimer = setInterval(() => {
    const h = bot.health();
    bot.logger.info("health", {
      status: h.status,
      ok: h.ok,
      online: h.sessions.online,
      total: h.sessions.total,
      leaseHeld: h.lease.held,
      leaseEpoch: h.lease.epoch,
      rssMb: Math.round(h.memory.rss / 1024 / 1024),
      messages: h.metrics.messagesReceived,
      errors: h.metrics.errors
    });
  }, Number(process.env.HEALTH_LOG_MS || 60000));
  if (typeof healthTimer.unref === "function") healthTimer.unref();
  bot.on("shutdown", () => clearInterval(healthTimer));

  for (const session of bot.listSessions()) {
    console.log(`Session ${session.sessionId}: ${session.status}`);
  }
  console.log(`Running ${prefix}ping and ${prefix}health. Press Ctrl+C to stop.`);
}

main().catch(async (error) => {
  console.error("startup failed:", error);
  try {
    await bot.shutdown();
  } catch {}
  process.exitCode = 1;
});
