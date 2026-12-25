export interface SpamOptions {
  RESET_TIMER?: number;
  HOLD_TIMER?: number;
  HOLD_THRESHOLD?: number;
  PERM_T?: number;
  NOT_T?: number;
  BAN_T?: number;
}

export interface SpamRecord {
  hits: number[];
  state: string | null;
  msg: string;
  /** Timestamp until which a HOLD/PERMANENT/BANNED state sticks. */
  stateExpires?: number;
}

export class Cooldown {
  private cooldowns = new Map<string, number>();
  private ms: number;

  constructor(ms = 5000) {
    this.ms = ms;
  }

  get(userId: string, command: string): number {
    const cd = this.cooldowns.get(`${userId}:${command}`);
    if (!cd) return 0;
    const remaining = cd - Date.now();
    return remaining > 0 ? remaining : 0;
  }

  set(userId: string, command: string, ms?: number): void {
    this.cooldowns.set(`${userId}:${command}`, Date.now() + (ms || this.ms));
  }

  has(userId: string, command: string): boolean {
    return this.get(userId, command) > 0;
  }
}

export class SpamDetection {
  private records = new Map<string, SpamRecord>();
  private RESET_TIMER: number;
  private HOLD_TIMER: number;
  private HOLD_THRESHOLD: number;
  private PERM_T: number;
  private NOT_T: number;
  private BAN_T: number;

  constructor(opts: SpamOptions = {}) {
    this.RESET_TIMER = opts.RESET_TIMER ?? 5000;
    this.HOLD_TIMER = opts.HOLD_TIMER ?? 60000;
    this.HOLD_THRESHOLD = opts.HOLD_THRESHOLD ?? 5;
    this.PERM_T = opts.PERM_T ?? 10;
    this.NOT_T = opts.NOT_T ?? 3;
    this.BAN_T = opts.BAN_T ?? 15;
  }

  private checks = 0;

  detection(userId: string, _opts: Record<string, unknown> = {}): SpamRecord {
    const now = Date.now();
    let record = this.records.get(userId);
    if (!record) {
      record = { hits: [], state: null, msg: "", stateExpires: 0 };
      this.records.set(userId, record);
    }
    this.checks += 1;
    if (this.checks % 200 === 0) this.prune(now);

    // Sticky states (HOLD/PERMANENT/BANNED) survive the hit window; they
    // decay only after HOLD_TIMER.
    const sticky = record.state === "HOLD" || record.state === "PERMANENT" || record.state === "BANNED";
    if (sticky && (record.stateExpires || 0) > now) {
      return record;
    }
    if (sticky) {
      record.state = null;
      record.msg = "";
      record.stateExpires = 0;
      record.hits = [];
    }

    record.hits.push(now);
    record.hits = record.hits.filter((t) => now - t <= this.RESET_TIMER);
    const count = record.hits.length;
    const setSticky = (state: string, msg: string, ttl: number) => {
      record!.state = state;
      record!.msg = msg;
      record!.stateExpires = now + ttl;
      return record!;
    };
    if (count >= this.BAN_T) {
      record.hits = [];
      return setSticky("BANNED", "You are permanently banned for spamming.", this.HOLD_TIMER);
    }
    if (count >= this.PERM_T) {
      return setSticky("PERMANENT", `Spam detected (${count}x). Permanently limited.`, this.HOLD_TIMER);
    }
    if (count >= this.HOLD_THRESHOLD) {
      return setSticky(
        "HOLD",
        `Slow down! ${count} commands in ${this.RESET_TIMER / 1000}s.`,
        this.HOLD_TIMER
      );
    }
    if (count >= this.NOT_T) {
      record.state = "NOTIFY";
      record.msg = `Warning: ${count} commands in ${this.RESET_TIMER / 1000}s.`;
      record.stateExpires = now + this.RESET_TIMER;
      return record;
    }
    record.state = "OK";
    record.msg = "";
    record.stateExpires = 0;
    return record;
  }

  private prune(now: number): void {
    for (const [id, record] of this.records) {
      const sticky = record.state === "HOLD" || record.state === "PERMANENT" || record.state === "BANNED";
      if (sticky && (record.stateExpires || 0) > now) continue;
      const last = record.hits.length ? record.hits[record.hits.length - 1] : 0;
      if (now - last > this.RESET_TIMER) this.records.delete(id);
    }
  }

  isBanned(userId: string): boolean {
    const record = this.records.get(userId);
    if (!record || record.state !== "BANNED") return false;
    return (record.stateExpires || 0) > Date.now();
  }

  clear(userId: string): void {
    this.records.delete(userId);
  }
}
