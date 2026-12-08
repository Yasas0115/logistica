import type { KV } from './api';

export interface QueuedPing {
  lat: number; lng: number; recordedAt: string; accuracyM?: number | null; speedMps?: number | null;
}

/** ok: delivered. retry: keep them, try later. drop: the server will never accept these. */
export type SendResult = 'ok' | 'retry' | 'drop';

const BATCH = 100;

/**
 * GPS pings waiting to reach the server. They are saved on the phone, so a tunnel, a dead zone
 * or an app restart loses nothing. Oldest are dropped only if the phone has been offline for hours.
 */
export class PingQueue {
  private items: QueuedPing[] = [];
  private flushing: Promise<{ sent: number; left: number }> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private loaded = false;

  constructor(
    private kv: KV,
    private send: (batch: QueuedPing[]) => Promise<SendResult>,
    private key = 'logistica.pings',
    private max = 5000,
  ) {}

  get size() { return this.items.length; }

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    const raw = await this.kv.get(this.key);
    if (raw) {
      try { this.items = [...(JSON.parse(raw) as QueuedPing[]), ...this.items]; } catch { /* a damaged file is not worth a crash */ }
    }
  }

  async add(p: QueuedPing) {
    await this.load();
    this.items.push(p);
    if (this.items.length > this.max) this.items.splice(0, this.items.length - this.max);
    this.persistSoon();
  }

  private persistSoon() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.persistNow(); }, 3000);
    (this.timer as { unref?: () => void }).unref?.();
  }

  async persistNow() {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    if (this.items.length) await this.kv.set(this.key, JSON.stringify(this.items));
    else await this.kv.remove(this.key);
  }

  async clear() {
    this.items = [];
    await this.persistNow();
  }

  /** Send everything waiting, in batches. Stops at the first batch that needs a retry. */
  flush(): Promise<{ sent: number; left: number }> {
    this.flushing ??= (async () => {
      await this.load();
      let sent = 0;
      while (this.items.length) {
        const batch = this.items.slice(0, BATCH);
        const r = await this.send(batch);
        if (r === 'retry') break;
        this.items.splice(0, batch.length);
        if (r === 'ok') sent += batch.length;
      }
      await this.persistNow();
      return { sent, left: this.items.length };
    })().finally(() => { this.flushing = null; });
    return this.flushing;
  }
}
