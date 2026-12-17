# Pump.fun 6H Paper Sprint (Dec 17) — deterministic paper bot

[![make.fun competition](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/lixiong8703/pump-dec17-sprint/rank.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/lixiong8703/pump-dec17-sprint/reward.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)

A deterministic paper-trading bot for make.fun's `pumpfun-replay`
template (`pumpfun-forward-6h`, ranked by `net_pnl`). Paper money only:
10 SOL of simulated capital, no real funds, no network, no wallet
signing. The final score comes from 6 hours of fresh pump.fun chain
data that do not exist yet when entries close.

## How it trades

Two sleeves share the five position slots the caps allow:

- **Rider (0.20 SOL, once per mint)** — the money sleeve. It only buys
  curves that have already proved demand: real reserve at least 20 SOL,
  spot price at least 1.5x the creation price, at least 8 distinct
  buyers and at least 2 SOL of net inflow in the last 30 slots, spot
  still within 5% of that window's high, and never tainted (creator
  sell or any sell of 3 SOL or more). Exits at spot +25% / -8% / taint /
  1500 slots.
- **Probe (0.012 SOL, 22 filled targeted)** — the guardrail sleeve. The
  bar is a round trip of at least 0.01 SOL on at least 20 mints with
  max drawdown at most 50%; probes buy that compliance as cheaply as
  possible, on a schedule (first due at elapsed slot 2000, then one
  every 700 slots), into the deepest fresh untainted curve, exiting at
  +10% / -5% / 1800 slots. Before elapsed slot 40000 probes leave the
  fifth position slot free for riders.

Exits are queued before entries in every reply, so the per-batch order
cap (16) can never truncate a sell behind fresh buys. All price tests
are bigint cross-multiplications; there is no clock, randomness,
environment or network read anywhere, so the harness's two executions
emit byte-identical orders.

## Layout

- `main.ts` — batch decision loop (exits, riders, probe)
- `config.ts` — round-number constants, scanned on the dev window
- `book.ts` — per-mint memory folded from batches and fills
- `signals.ts` — rider entry test and exit tests
- `vendor/makefun-bot.ts` — kit SDK (hello/batch/orders protocol)
- `STRATEGY.md` — dev results, parameter scan, and honest limits

## Dev-window result (this kit, grade-local)

Net PnL +0.022433 SOL (22,433,157 lamports) on 10 SOL paper capital,
61 fills, 28 distinct mints, 30 round trips, max drawdown 1.68%,
0 rejected orders, 3 failed txs, fees 0.051977 SOL. Guardrails met
(28 >= 20 mints, 1.68% <= 50%). At 2x fees the same trades net
-0.035983 SOL. The top coins carry the result: without the best coins
the dev net is deeply negative (see STRATEGY.md). A positive dev score
does not guarantee a positive final window; if the final 6 hours offer
no rider candidates, probe bleed alone can leave net PnL at or below
zero and no paid place. Nothing here guarantees profit.

## Run

Node 22.18+ runs the TypeScript directly:

```
node main.ts
```

It speaks the agent-fun/replay/v2 hello/batch/orders protocol on
stdin/stdout; grading is done by the make.fun harness.
