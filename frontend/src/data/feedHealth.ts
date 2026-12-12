import type { FeedStatus } from '../types';

export function validPositionTime(value: unknown, now = Date.now()): string | undefined {
  if (typeof value !== 'string' || !/(Z|[+-]\d\d:\d\d)$/i.test(value)) return undefined;
  const t = Date.parse(value);
  if (!Number.isFinite(t) || t > now + 60_000) return undefined;
  return new Date(t).toISOString();
}
export function retryDelay(failures: number): number {
  return Math.min(120_000, 15_000 * 2 ** Math.max(0, Math.min(failures - 1, 4)));
}
export class FeedHealth {
  private received?: number;
  private failureMessage?: string;
  private streaming = false;
  private transport = 'REST';
  constructor(private clock: () => number = Date.now) {}
  success(transport: 'REST' | 'SSE') { this.received = this.clock(); this.transport = transport; this.failureMessage = undefined; }
  failure(message: string) { this.failureMessage = message; }
  streamOpened() { this.streaming = true; }
  streamClosed(message: string) { this.streaming = false; this.failureMessage = message; }
  status(latestObservedAt?: string): FeedStatus {
    const recent = this.received !== undefined && this.clock() - this.received <= 90_000;
    const live = recent && (!this.failureMessage || this.streaming || this.failureMessage.startsWith('SSE'));
    return { mode: live ? 'live' : 'offline', source: 'Open Waters AIS', latestObservedAt,
      receivedAt: this.received === undefined ? undefined : new Date(this.received).toISOString(),
      message: `${live ? `Feed reachable (${this.transport}); ${this.streaming ? 'SSE connected' : 'REST polling'}` : 'Feed unavailable or heartbeat expired'}${this.failureMessage ? ` — ${this.failureMessage}` : ''}${latestObservedAt ? '' : ' — no valid observations yet'}` };
  }
}
