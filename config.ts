// Tunable constants for the Dec-17 paper sprint bot.
//
// The starting point is the parameter shape that survived the Dec-14,
// Dec-15 and Dec-16 sprint scans; every value is then re-checked one at
// a time on this kit's dev window (see STRATEGY.md for the scan table).
// All numbers are round and economically readable. Nothing is fitted to
// a single coin: neighbours of the shipped values are reported too, and
// a plateau pick beats a single-point spike on a 6-hour sample.
//
// Units: lamports for money (bigint), slots for time, percent-of-cost
// for exit marks. The bot never reads a wall clock, so "elapsed" always
// means slots since the first batch of the replay.

import { LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';

// ---------------------------------------------------------------- rider
// The money sleeve. It only buys curves that have already proved demand:
// a deep real reserve, a price well above creation, and a recent burst
// of many distinct buyers bringing net inflow, with the price still near
// the burst high. Size is small against the 10 SOL paper bankroll, and
// set at the 100 bps order cap of the reserve floor (see below).

/** Minimum real quote reserve before a rider entry is even considered. */
export const RIDER_RESERVE_FLOOR = 20n * LAMPORTS_PER_SOL;
/** Spot price must be at least this multiple of the creation price. */
export const RIDER_PRICE_MULT_NUM = 3n;
export const RIDER_PRICE_MULT_DEN = 2n;
/** Burst look-back window, in slots. */
export const BURST_WINDOW_SLOTS = 30;
/** Distinct buyers required inside the burst window. */
export const BURST_MIN_BUYERS = 8;
/** Net quote inflow (buys minus sells) required inside the window. */
export const BURST_MIN_NET_IN = 2n * LAMPORTS_PER_SOL;
/** Spot must still be at least this percent of the burst-window high. */
export const BURST_NEAR_HIGH_PCT = 95n;
/**
 * Rider order size: 0.20 SOL, once per mint. This is exactly 100 bps of
 * the 20 SOL reserve floor, so it is the largest round size the order
 * cap never blocks at the floor.
 */
export const RIDER_ORDER_LAMPORTS = 200_000_000n;
/** Exit when spot value reaches this percent of cost (+25%). */
export const RIDER_TAKE_PCT = 125n;
/** Exit when spot value falls to this percent of cost (-8%). */
export const RIDER_CUT_PCT = 92n;
/** Hard holding limit for a rider position, in slots. */
export const RIDER_MAX_HOLD_SLOTS = 1500;
/** No fresh rider entry after this many elapsed slots (window is ~54000). */
export const RIDER_LAST_ENTRY_ELAPSED = 52500;

// ---------------------------------------------------------------- probe
// The guardrail sleeve. The bar is 20 mints with a >= 0.01 SOL round
// trip; probes buy that compliance as cheaply as possible: minimum-plus
// size, a schedule spread over the window so one bad hour cannot fill
// the book, the deepest fresh curve available, and a tight cut because
// a probe has no thesis to defend.

/** Probe order size: 0.012 SOL, just above the 0.01 SOL round-trip floor. */
export const PROBE_ORDER_LAMPORTS = 12_000_000n;
/** Filled probes targeted: guardrail 20 plus a small margin for failures. */
export const PROBE_GOAL = 22;
/** First probe becomes due this many elapsed slots in. */
export const PROBE_WARMUP_ELAPSED = 2000;
/** One more probe becomes due every this many elapsed slots. */
export const PROBE_EVERY_SLOTS = 700;
/** Exit when spot value reaches this percent of cost (+10%). */
export const PROBE_TAKE_PCT = 110n;
/** Exit when spot value falls to this percent of cost (-5%). */
export const PROBE_CUT_PCT = 95n;
/** Hard holding limit for a probe position, in slots. */
export const PROBE_MAX_HOLD_SLOTS = 1800;
/** A probe candidate must have traded within this many slots. */
export const PROBE_FRESH_SLOTS = 1500;
/** Late-window freshness, relaxed so the guardrail cannot starve. */
export const PROBE_FRESH_LATE_SLOTS = 4000;
/** Before this elapsed mark probes leave one position slot free for riders. */
export const PROBE_RESERVE_SLOT_UNTIL = 40000;
/** At most this many probe buys in flight at once. */
export const PROBE_MAX_IN_FLIGHT = 3;

// ------------------------------------------------------------- risk gates

/** A single sell at or above this size taints a mint forever. */
export const TAINT_SELL_LAMPORTS = 3n * LAMPORTS_PER_SOL;
/** Only record burst prints for curves at or above this real reserve. */
export const TRACK_FROM_RESERVE = 5n * LAMPORTS_PER_SOL;
/** Slippage tolerance on buys, in bps (fills land 2 slots later). */
export const BUY_SLIPPAGE_BPS = 800;
/** Slippage tolerance on sells, in bps (exits matter more than price). */
export const SELL_SLIPPAGE_BPS = 2000;
/** After a rejected buy, leave the mint alone this many slots. */
export const BUY_COOLDOWN_REJECTED = 25;
/** After a failed buy (tx fee paid), wait longer before retrying. */
export const BUY_COOLDOWN_FAILED = 120;
/** After a failed/rejected sell, wait before paying another tx fee. */
export const SELL_COOLDOWN_SLOTS = 60;
