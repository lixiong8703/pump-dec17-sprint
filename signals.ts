// Entry and exit tests, expressed as bigint cross-multiplications.
//
// Prices on a bonding curve are ratios (virtual quote / virtual token),
// so every comparison is done by cross-multiplying integers instead of
// dividing into floats. That keeps the tests exact and reproducible:
// the same batch always yields the same yes/no on any machine, which the
// byte-identical double-run requirement depends on.

import type { BotState } from './vendor/makefun-bot.ts';
import type { Book, Sleeve } from './book.ts';
import {
  BURST_MIN_BUYERS,
  BURST_MIN_NET_IN,
  BURST_NEAR_HIGH_PCT,
  BURST_WINDOW_SLOTS,
  PROBE_CUT_PCT,
  PROBE_MAX_HOLD_SLOTS,
  PROBE_TAKE_PCT,
  RIDER_CUT_PCT,
  RIDER_MAX_HOLD_SLOTS,
  RIDER_PRICE_MULT_DEN,
  RIDER_PRICE_MULT_NUM,
  RIDER_RESERVE_FLOOR,
  RIDER_TAKE_PCT,
} from './config.ts';

/**
 * Rider entry test for one mint at the current batch.
 *
 * All of these must hold:
 *  - the curve is live (not completed) and the mint is not tainted;
 *  - its creation was seen, so a creation-price baseline exists (coins
 *    created before the window have none and stay probe-only);
 *  - real reserve clears the floor, so the curve can absorb the order
 *    and the 100 bps order cap does not bind;
 *  - spot price is at least 1.5x the creation price (a proved move, not
 *    a fresh launch);
 *  - the last 30 slots brought at least 8 distinct buyers and at least
 *    2 SOL of net inflow (broad demand, not one wallet painting);
 *  - spot is still within 5% of that window's high (not already fading).
 */
export function riderReady(state: BotState, book: Book, mint: string): boolean {
  const record = book.coins.get(mint);
  const curve = state.curves.get(mint);
  if (record === undefined || curve === undefined) return false;
  if (curve.complete || record.tainted) return false;
  if (record.birthVirtualQuote === 0n || record.birthVirtualToken === 0n) return false;
  if (curve.real_quote_reserves < RIDER_RESERVE_FLOOR) return false;

  const virtualQuote = curve.virtual_quote_reserves;
  const virtualToken = curve.virtual_token_reserves;
  if (virtualToken === 0n) return false;

  // virtualQuote/virtualToken >= (3/2) * birthQuote/birthToken
  const left = virtualQuote * record.birthVirtualToken * RIDER_PRICE_MULT_DEN;
  const right = virtualToken * record.birthVirtualQuote * RIDER_PRICE_MULT_NUM;
  if (left < right) return false;

  const buyers = new Set<string>();
  let netInflow = 0n;
  let highQuote = 0n;
  let highToken = 1n;
  const windowStart = state.slot - BURST_WINDOW_SLOTS;
  for (const print of record.prints) {
    if (print.slot < windowStart) continue;
    if (print.isBuy) {
      buyers.add(print.user);
      netInflow += print.quote;
    } else {
      netInflow -= print.quote;
    }
    if (print.virtualToken > 0n && print.virtualQuote * highToken > highQuote * print.virtualToken) {
      highQuote = print.virtualQuote;
      highToken = print.virtualToken;
    }
  }
  if (buyers.size < BURST_MIN_BUYERS) return false;
  if (netInflow < BURST_MIN_NET_IN) return false;

  // Spot still near the burst high:
  // virtualQuote/virtualToken >= 95% * highQuote/highToken
  if (highQuote > 0n) {
    const spotSide = virtualQuote * highToken * 100n;
    const highSide = highQuote * virtualToken * BURST_NEAR_HIGH_PCT;
    if (spotSide < highSide) return false;
  }
  return true;
}

export type ExitReason = 'taint' | 'take' | 'cut' | 'timeout' | null;

/**
 * Exit test for one held mint.
 *
 * The mark is spot value (virtual quote * tokens held / virtual token)
 * against actual cost, fees included. Spot overstates what a sell would
 * really receive after curve fees and price impact, so take-profit fires
 * a little early by design and the cut is a little late; both biases are
 * disclosed in STRATEGY.md rather than modelled away.
 *
 * Taint (creator dump or whale sell) exits immediately and outranks the
 * price tests. A completed curve has no sell path and is left to the
 * harness close.
 */
export function exitReason(
  state: BotState,
  book: Book,
  mint: string,
  sleeve: Sleeve,
  sinceSlot: number,
): ExitReason {
  if (book.isTainted(mint)) return 'taint';
  const curve = state.curves.get(mint);
  const holding = state.positions.get(mint);
  if (curve === undefined || holding === undefined) return null;
  if (curve.complete || curve.virtual_token_reserves === 0n) return null;

  const spotValue =
    (curve.virtual_quote_reserves * holding.token_amount) / curve.virtual_token_reserves;
  const takePct = sleeve === 'rider' ? RIDER_TAKE_PCT : PROBE_TAKE_PCT;
  const cutPct = sleeve === 'rider' ? RIDER_CUT_PCT : PROBE_CUT_PCT;
  const holdLimit = sleeve === 'rider' ? RIDER_MAX_HOLD_SLOTS : PROBE_MAX_HOLD_SLOTS;

  if (spotValue * 100n >= holding.cost_lamports * takePct) return 'take';
  if (spotValue * 100n <= holding.cost_lamports * cutPct) return 'cut';
  if (state.slot - sinceSlot >= holdLimit) return 'timeout';
  return null;
}
