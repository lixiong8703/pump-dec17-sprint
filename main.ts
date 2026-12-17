// Dec-17 paper sprint bot for the pumpfun-replay harness.
//
// The wire protocol (hello / batch / orders, every message stamped with
// its slot) is handled by vendor/makefun-bot.ts; this file only decides
// which orders answer each batch. The strategy lives in three pieces:
//   config.ts   round-number constants, scanned on the dev window
//   book.ts     per-mint memory folded from batches and fills
//   signals.ts  rider entry test and exit tests (bigint arithmetic)
// The bot is deterministic by construction: no wall clock, no randomness,
// no environment, no network, and map iteration in first-seen order, so
// the harness's two executions emit byte-identical orders.
//
// Two sleeves share the five position slots the caps allow:
//   rider  0.20 SOL, only into deep curves already rising on broad buyer
//          flow; this sleeve carries the net_pnl ranking.
//   probe  0.012 SOL on a schedule, 22 filled targeted, purely to clear
//          the 20-mint round-trip guardrail as cheaply as possible.
// Exits are queued before entries in every reply, so the per-batch order
// cap can never truncate a sell behind fresh buys.

import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';
import { Book } from './book.ts';
import { exitReason, riderReady } from './signals.ts';
import {
  BUY_SLIPPAGE_BPS,
  PROBE_EVERY_SLOTS,
  PROBE_FRESH_LATE_SLOTS,
  PROBE_FRESH_SLOTS,
  PROBE_GOAL,
  PROBE_MAX_IN_FLIGHT,
  PROBE_ORDER_LAMPORTS,
  PROBE_RESERVE_SLOT_UNTIL,
  PROBE_WARMUP_ELAPSED,
  RIDER_LAST_ENTRY_ELAPSED,
  RIDER_ORDER_LAMPORTS,
  SELL_SLIPPAGE_BPS,
} from './config.ts';

const book = new Book();

interface PendingView {
  buyMints: Set<string>;
  sellMints: Set<string>;
  probeBuysInFlight: number;
}

/** Orders already sent and not yet resolved, grouped for quick checks. */
function pendingView(state: BotState): PendingView {
  const buyMints = new Set<string>();
  const sellMints = new Set<string>();
  let probeBuysInFlight = 0;
  for (const pending of state.pending.values()) {
    if (pending.order.side === 'buy') {
      buyMints.add(pending.order.mint);
      if (pending.order.client_id.startsWith('p-')) probeBuysInFlight += 1;
    } else {
      sellMints.add(pending.order.mint);
    }
  }
  return { buyMints, sellMints, probeBuysInFlight };
}

/**
 * Queue exit sells for every held mint whose exit test fires.
 * A taint exit ignores the failed-sell cooldown: when the creator is
 * dumping, waiting 60 slots to save one tx fee is the expensive choice.
 * Other exits respect the cooldown so a repeatedly failing sell does not
 * pay the 0.000105 SOL tx fee on every batch.
 */
function queueExits(
  state: BotState,
  batch: Batch,
  pending: PendingView,
  orders: OrderInput[],
  orderCap: number,
): number {
  let queued = 0;
  for (const [mint, holding] of state.positions) {
    if (orders.length >= orderCap) break;
    if (pending.sellMints.has(mint) || pending.buyMints.has(mint)) continue;
    const meta = book.metaFor(mint, batch.slot);
    const reason = exitReason(state, book, mint, meta.sleeve, meta.sinceSlot);
    if (reason === null) continue;
    if (reason !== 'taint' && book.sellCoolingDown(mint, batch.slot)) continue;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    orders.push({
      side: 'sell',
      mint,
      token_amount: holding.token_amount,
      max_slippage_bps: SELL_SLIPPAGE_BPS,
      client_id: book.nextClientId('x'),
    });
    pending.sellMints.add(mint);
    queued += 1;
  }
  return queued;
}

/**
 * Queue rider buys for mints that traded in this batch and pass the
 * entry test. A held probe mint that now qualifies may be topped up
 * into a rider position without consuming a new position slot.
 * Returns the updated committed-slot count and free-cash estimate.
 */
function queueRiders(
  state: BotState,
  batch: Batch,
  traded: string[],
  pending: PendingView,
  orders: OrderInput[],
  orderCap: number,
  committed: number,
  freeCash: bigint,
): { committed: number; freeCash: bigint } {
  const txFee = state.txFeeLamports();
  const maxPositions = state.hello.caps.max_open_positions;
  for (const mint of traded) {
    if (orders.length >= orderCap) break;
    if (book.riderFilled.has(mint)) continue;
    if (pending.buyMints.has(mint) || pending.sellMints.has(mint)) continue;
    if (book.buyCoolingDown(mint, batch.slot)) continue;
    const alreadyHeld = state.positions.has(mint);
    if (!alreadyHeld && committed >= maxPositions) continue;
    if (state.maxBuyLamports(mint) < RIDER_ORDER_LAMPORTS) continue;
    if (freeCash < RIDER_ORDER_LAMPORTS + txFee) continue;
    if (!riderReady(state, book, mint)) continue;
    orders.push({
      side: 'buy',
      mint,
      quote_lamports: RIDER_ORDER_LAMPORTS,
      max_slippage_bps: BUY_SLIPPAGE_BPS,
      client_id: book.nextClientId('r'),
    });
    pending.buyMints.add(mint);
    if (!alreadyHeld) committed += 1;
    freeCash -= RIDER_ORDER_LAMPORTS + txFee;
  }
  return { committed, freeCash };
}

/** How many probes should have been filled by this elapsed mark. */
function probesDue(elapsed: number): number {
  if (elapsed < PROBE_WARMUP_ELAPSED) return 0;
  const due = 1 + Math.floor((elapsed - PROBE_WARMUP_ELAPSED) / PROBE_EVERY_SLOTS);
  return Math.min(PROBE_GOAL, due);
}

/**
 * Queue at most one probe buy when the schedule says one is due.
 * Candidate: the deepest real reserve among fresh, untainted curves the
 * bot has not already probed or ridden and does not hold. Depth is the
 * cheapest proxy for "this curve will still be tradeable at exit".
 * Before the late window, probes keep one position slot free for riders;
 * late, the freshness window widens so the guardrail cannot starve.
 */
function queueProbe(
  state: BotState,
  batch: Batch,
  elapsed: number,
  pending: PendingView,
  orders: OrderInput[],
  orderCap: number,
  committed: number,
  freeCash: bigint,
): void {
  if (orders.length >= orderCap) return;
  const filledOrFlying = book.probeFilled.size + pending.probeBuysInFlight;
  if (filledOrFlying >= probesDue(elapsed)) return;
  if (pending.probeBuysInFlight >= PROBE_MAX_IN_FLIGHT) return;

  const maxPositions = state.hello.caps.max_open_positions;
  const slotCap = elapsed < PROBE_RESERVE_SLOT_UNTIL ? maxPositions - 1 : maxPositions;
  if (committed >= slotCap) return;
  if (freeCash < PROBE_ORDER_LAMPORTS + state.txFeeLamports()) return;

  const freshLimit = elapsed < PROBE_RESERVE_SLOT_UNTIL ? PROBE_FRESH_SLOTS : PROBE_FRESH_LATE_SLOTS;
  let bestMint: string | null = null;
  let bestReserve = 0n;
  for (const [mint, record] of book.coins) {
    if (record.tainted) continue;
    if (book.probeFilled.has(mint) || book.riderFilled.has(mint)) continue;
    if (pending.buyMints.has(mint) || pending.sellMints.has(mint)) continue;
    if (state.positions.has(mint)) continue;
    if (batch.slot - record.lastTradeSlot > freshLimit) continue;
    if (book.buyCoolingDown(mint, batch.slot)) continue;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    if (curve.real_quote_reserves <= bestReserve) continue;
    if (state.maxBuyLamports(mint) < PROBE_ORDER_LAMPORTS) continue;
    bestMint = mint;
    bestReserve = curve.real_quote_reserves;
  }
  if (bestMint === null) return;
  orders.push({
    side: 'buy',
    mint: bestMint,
    quote_lamports: PROBE_ORDER_LAMPORTS,
    max_slippage_bps: BUY_SLIPPAGE_BPS,
    client_id: book.nextClientId('p'),
  });
}

/**
 * Answer one batch: fold fills and events into the book, then queue
 * exits first, rider entries second, and a due probe last. The reply
 * never exceeds the hello caps' max_orders_per_batch.
 */
function decide(state: BotState, batch: Batch): OrderInput[] {
  const elapsed = book.elapsed(batch.slot);
  book.absorbFills(batch);
  const traded = book.absorbEvents(batch);
  const pending = pendingView(state);
  const orders: OrderInput[] = [];
  const orderCap = state.hello.caps.max_orders_per_batch;

  const exitsQueued = queueExits(state, batch, pending, orders, orderCap);

  let committed = state.committedPositionCount();
  // freeCashLamports only nets out orders sent in earlier batches; the
  // sells queued above will each pay a tx fee too, so reserve those
  // fees before sizing entries or a buy can be rejected for cash.
  let freeCash = state.freeCashLamports() - BigInt(exitsQueued) * state.txFeeLamports();
  if (elapsed <= RIDER_LAST_ENTRY_ELAPSED) {
    const after = queueRiders(state, batch, traded, pending, orders, orderCap, committed, freeCash);
    committed = after.committed;
    freeCash = after.freeCash;
  }

  queueProbe(state, batch, elapsed, pending, orders, orderCap, committed, freeCash);
  return orders.slice(0, orderCap);
}

await runBot({
  onBatch: (state, batch) => decide(state, batch),
});
