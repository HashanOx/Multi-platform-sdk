export interface SpamOptions {
  mode?: string;
  messageLimit?: number;
  timeWindowSeconds?: number;
  commandCooldownSeconds?: number;
  cooldownSeconds?: number;
  banCooldownSeconds?: number;
  maxBanTimes?: number;
  banDecayTime?: number;
}

export interface SpamCheck {
  ok: boolean;
  banned: boolean;
  retryAfterMs: number;
  count: number;
}

interface BanInfo {
  until: number;
  count: number;
  /** When the escalation count itself expires. */
  resetAt: number;
}

export class Spam {
  mode: string;
  messageLimit: number;
  timeWindowSeconds: number;
  commandCooldownSeconds: number;
  cooldownSeconds: number;
  banCooldownSeconds: number;
  maxBanTimes: number;
  banDecayTime: number;
  hits = new Map<string, number[]>();
  cooldowns = new Map<string, number>();
  bans = new Map<string, BanInfo>();
  private checks = 0;

  constructor(opts: SpamOptions = {}) {
    this.mode = opts.mode || "command";
    this.messageLimit = opts.messageLimit ?? 5;
    this.timeWindowSeconds = opts.timeWindowSeconds ?? 10;
    this.commandCooldownSeconds = opts.commandCooldownSeconds ?? 3;
    this.cooldownSeconds = opts.cooldownSeconds ?? 5;
    this.banCooldownSeconds = opts.banCooldownSeconds ?? 300;
    this.maxBanTimes = opts.maxBanTimes ?? 3;
    this.banDecayTime = opts.banDecayTime ?? 3600;
  }

  prune(id: string, now: number): number[] {
    const list = (this.hits.get(id) || []).filter((t) => now - t <= this.timeWindowSeconds * 1000);
    if (list.length) this.hits.set(id, list);
    else this.hits.delete(id);
    return list;
  }

  private pruneMaps(now: number): void {
    for (const [k, list] of this.hits) {
      if (!list.length || now - list[list.length - 1] > this.timeWindowSeconds * 1000) this.hits.delete(k);
    }
    for (const [k, until] of this.cooldowns) {
      if (until <= now) this.cooldowns.delete(k);
    }
    for (const [k, ban] of this.bans) {
      if (now >= ban.resetAt) this.bans.delete(k);
    }
  }

  check(userId: string | number, command?: string): SpamCheck {
    const now = Date.now();
    const uid = String(userId);
    this.checks += 1;
    if (this.checks % 500 === 0) this.pruneMaps(now);

    const id = this.mode === "command" ? uid + ":" + String(command || "*") : uid;
    const hitsKey = id;
    let ban = this.bans.get(uid);
    if (ban && now >= ban.resetAt) {
      this.bans.delete(uid);
      ban = undefined;
    }
    if (ban && now < ban.until) {
      return { ok: false, banned: true, retryAfterMs: ban.until - now, count: ban.count };
    }
    const cdKey = this.mode === "command" ? id : uid;
    const cdUntil = this.cooldowns.get(cdKey) || 0;
    if (now < cdUntil) {
      return { ok: false, banned: false, retryAfterMs: cdUntil - now, count: 0 };
    }
    const gap = (this.mode === "command" ? this.commandCooldownSeconds : this.cooldownSeconds) * 1000;
    const list = this.prune(hitsKey, now);
    list.push(now);
    this.hits.set(hitsKey, list);
    this.cooldowns.set(cdKey, now + gap);
    if (list.length > this.messageLimit) {
      const prevCount = ban && now < ban.resetAt ? ban.count : 0;
      const count = prevCount + 1;
      const over = count >= this.maxBanTimes;
      const duration = (over ? this.banDecayTime : this.banCooldownSeconds) * 1000;
      const until = now + duration;
      this.bans.set(uid, { until, count, resetAt: until + this.banDecayTime * 1000 });
      // Start fresh after the ban so the next window is measured from zero.
      this.hits.delete(hitsKey);
      return { ok: false, banned: true, retryAfterMs: duration, count };
    }
    return { ok: true, banned: false, retryAfterMs: 0, count: list.length };
  }
}

export default Spam;
