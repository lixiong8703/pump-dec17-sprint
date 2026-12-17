// The bot's memory of the replay: per-mint coin records, sleeve
// bookkeeping, and cooldowns.
//
// Everything here is a pure fold over hello/batch traffic: the same
// batches in the same order always produce the same book, which is what
// makes the harness's two executions agree byte for byte. Iteration over
// the maps follows insertion order (first-seen order), never hash order,
// and no clock, randomness or environment value is consulted anywhere.

import type { Batch } from './vendor/makefun-bot.ts';
import {
  BURST_WINDOW_SLOTS,
  BUY_COOLDOWN_FAILED,
  BUY_COOLDOWN_REJECTED,
  SELL_COOLDOWN_SLOTS,
  TAINT_SELL_LAMPORTS,
  TRACK_FROM_RESERVE,
} from './config.ts';

/** One recorded trade print, kept only while inside the burst window. */
export interface Print {
  slot: number;
  user: string;
  isBuy: boolean;
  quote: bigint;
  virtualQuote: bigint;
  virtualToken: bigint;
}

/** What the bot remembers about one mint. */
export interface CoinRecord {
  /** Creator address once known (create event, else first trade). */
  creator: string | null;
  /** Virtual quote reserve at creation; 0n when the create was not seen. */
  birthVirtualQuote: bigint;
  /** Virtual token reserve at creation; 0n when the create was not seen. */
  birthVirtualToken: bigint;
  /** Creator sold, or a whale sell landed: never enter, exit if held. */
  tainted: boolean;
  /** Slot of the most recent trade seen, -1 when none. */
  lastTradeSlot: number;
  /** Recent prints for burst tests, oldest first, window-pruned. */
  prints: Print[];
}

export type Sleeve = 'rider' | 'probe';

/** Which sleeve owns a held mint, and since which slot. */
export interface HoldingMeta {
  sleeve: Sleeve;
  sinceSlot: number;
}

export class Book {
  readonly coins = new Map<string, CoinRecord>();
  readonly holdings = new Map<string, HoldingMeta>();
  readonly riderFilled = new Set<string>();
  readonly probeFilled = new Set<string>();
  private readonly buyCooldownUntil = new Map<string, number>();
  private readonly sellCooldownUntil = new Map<string, number>();
  /** Slot of the first batch seen; -1 before that. */
  firstSlot = -1;
  private orderSeq = 0;

  /** Next deterministic client id, e.g. "r-7" for a rider buy. */
  nextClientId(prefix: string): string {
    this.orderSeq += 1;
    return `${prefix}-${this.orderSeq}`;
  }

  /** Slots since the replay started, for schedule decisions. */
  elapsed(batchSlot: number): number {
    if (this.firstSlot < 0) this.firstSlot = batchSlot;
    return batchSlot - this.firstSlot;
  }

  coin(mint: string): CoinRecord {
    let record = this.coins.get(mint);
    if (record === undefined) {
      record = {
        creator: null,
        birthVirtualQuote: 0n,
        birthVirtualToken: 0n,
        tainted: false,
        lastTradeSlot: -1,
        prints: [],
      };
      this.coins.set(mint, record);
    }
    return record;
  }

  isTainted(mint: string): boolean {
    return this.coins.get(mint)?.tainted === true;
  }

  buyCoolingDown(mint: string, slot: number): boolean {
    return (this.buyCooldownUntil.get(mint) ?? -1) > slot;
  }

  sellCoolingDown(mint: string, slot: number): boolean {
    return (this.sellCooldownUntil.get(mint) ?? -1) > slot;
  }

  /**
   * Fold one batch's events into the coin records.
   * Returns the mints that traded in this batch, first-seen order,
   * each at most once: the rider scan only looks at fresh prints.
   */
  absorbEvents(batch: Batch): string[] {
    const traded: string[] = [];
    const seen = new Set<string>();
    for (const event of batch.events) {
      if (event.event === 'CreateEvent') {
        const record = this.coin(event.mint);
        record.creator = event.creator;
        record.birthVirtualQuote = BigInt(event.virtual_quote_reserves);
        record.birthVirtualToken = BigInt(event.virtual_token_reserves);
        continue;
      }
      if (event.event !== 'TradeEvent') continue;
      const record = this.coin(event.mint);
      if (record.creator === null) record.creator = event.creator;
      record.lastTradeSlot = event.slot;
      const quote = BigInt(event.quote_amount);
      if (!event.is_buy && (event.user === record.creator || quote >= TAINT_SELL_LAMPORTS)) {
        record.tainted = true;
      }
      // Burst prints are only worth storing for curves deep enough to
      // matter; once a curve is being tracked, keep tracking it.
      const deepEnough = BigInt(event.real_quote_reserves) >= TRACK_FROM_RESERVE;
      if (deepEnough || record.prints.length > 0) {
        record.prints.push({
          slot: event.slot,
          user: event.user,
          isBuy: event.is_buy,
          quote,
          virtualQuote: BigInt(event.virtual_quote_reserves),
          virtualToken: BigInt(event.virtual_token_reserves),
        });
        const cutoff = event.slot - BURST_WINDOW_SLOTS;
        while (record.prints.length > 0 && record.prints[0].slot < cutoff) {
          record.prints.shift();
        }
      }
      if (!seen.has(event.mint)) {
        seen.add(event.mint);
        traded.push(event.mint);
      }
    }
    return traded;
  }

  /**
   * Fold one batch's fills into sleeve bookkeeping.
   * Client-id prefixes carry the sleeve: "r-" rider buy, "p-" probe buy,
   * "x-" exit sell. Harness closes ("_complete_" etc.) need no action
   * beyond dropping the holding meta, which the filled-sell branch does.
   */
  absorbFills(batch: Batch): void {
    for (const fill of batch.fills) {
      if (fill.status === 'filled' && fill.side === 'buy') {
        const tag = fill.client_id.slice(0, 2);
        if (tag !== 'r-' && tag !== 'p-') continue;
        const sleeve: Sleeve = tag === 'r-' ? 'rider' : 'probe';
        if (sleeve === 'rider') this.riderFilled.add(fill.mint);
        else this.probeFilled.add(fill.mint);
        const previous = this.holdings.get(fill.mint);
        // A rider top-up of a probe holding upgrades the sleeve but keeps
        // the original entry slot for the holding-limit clock.
        if (previous === undefined || sleeve === 'rider') {
          this.holdings.set(fill.mint, {
            sleeve,
            sinceSlot: previous?.sinceSlot ?? fill.decided_slot,
          });
        }
      } else if (fill.status !== 'filled' && fill.side === 'buy') {
        const wait = fill.status === 'failed' ? BUY_COOLDOWN_FAILED : BUY_COOLDOWN_REJECTED;
        this.buyCooldownUntil.set(fill.mint, batch.slot + wait);
      } else if (fill.status === 'filled' && fill.side === 'sell') {
        this.holdings.delete(fill.mint);
      } else if (fill.status !== 'filled' && fill.side === 'sell') {
        this.sellCooldownUntil.set(fill.mint, batch.slot + SELL_COOLDOWN_SLOTS);
      }
    }
  }

  /** Sleeve meta for a held mint, defaulting to probe (the cautious cut). */
  metaFor(mint: string, slot: number): HoldingMeta {
    return this.holdings.get(mint) ?? { sleeve: 'probe', sinceSlot: slot };
  }
}
