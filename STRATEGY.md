# Strategy notes — Dec 17 paper sprint

Paper only: 10 SOL simulated capital on make.fun's `pumpfun-replay`
template, ranked by net_pnl after all fees. No real funds are traded.

## Design

Two sleeves over the 5 position slots:

- Rider (0.20 SOL, once per mint): real reserve >= 20 SOL, spot >= 1.5x
  creation price, >= 8 distinct buyers and >= 2 SOL net inflow in the
  last 30 slots, spot within 5% of that window's high, never tainted
  (creator sell or any sell >= 3 SOL). Exit +25% / -8% / taint /
  1500 slots. The 0.20 SOL size is exactly 100 bps of the 20 SOL
  reserve floor, the largest round size the order cap never blocks at
  the floor.
- Probe (0.012 SOL, goal 22 filled): scheduled from elapsed slot 2000,
  one due every 700 slots, deepest fresh untainted curve, exit
  +10% / -5% / 1800 slots. Probes exist only to clear the guardrail
  (round trip >= 0.01 SOL on >= 20 mints, drawdown <= 50%) cheaply;
  before elapsed slot 40000 they leave the fifth slot to riders.

Exits queue before entries; failed-sell cooldown 60 slots (taint exits
ignore it); no fresh rider after elapsed slot 52500; late probe
freshness relaxes to 4000 slots so the guardrail cannot starve.
All price tests are bigint cross-multiplications. No clock, randomness,
environment or network: the two harness executions are byte-identical.

## Dev-window measurement (this kit, grade-local, process driver)

Note: this kit's dev dataset hash (b661ceee...) is the same dev window
as the Dec 16 sprint kit, so the scan below is same-window reuse, not
fresh-window evidence. The final window is unseen either way.

Baseline shipped parameters:

- net_pnl +22,433,157 lamports (+0.022433 SOL), beats hold-cash (0)
- 61 fills, 28 distinct mints, 30 round trips, max drawdown 1.68%
- fees 51,977,152 lamports (tx fees 6,720,000), 0 rejected, 3 failed
- guardrails met: 28 >= 20 mints, 1.68% <= 50% drawdown
- at 2x fees the same trades net -35,982,820 lamports (-0.035983 SOL)
- concentration: the best coins carry the result; net without the top
  gainers is about -0.175 SOL, so the dev profit leans on a few coins
- stress (grade-local --stress 10, rebuilt copies of the dev window):
  median -0.05 SOL, p10 -0.07, p90 +0.07; 7 of 10 copies lost money
  and the dev score sits above 7 of 10. The copies are a spread, not
  a forecast, but they say plainly that this dev score leans on this
  window's particular coins

## One-at-a-time parameter scan on this kit's dev window

| Variant | net SOL | fills | mints | round trips |
|---|---|---|---|---|
| baseline (shipped) | +0.022433 | 61 | 28 | 30 |
| reserve floor 15 SOL | +0.022433 | 61 | 28 | 30 |
| reserve floor 25 SOL | -0.024346 | 54 | 24 | 27 |
| rider size 0.15 SOL | +0.014502 | 61 | 28 | 30 |
| rider size 0.25 SOL | -0.030418 | 54 | 24 | 27 |
| take +15% | -0.003233 | 61 | 28 | 30 |
| take +40% | -0.064853 | 61 | 28 | 30 |
| cut -12% | +0.011097 | 61 | 28 | 30 |
| cut -5% | -0.126807 | 61 | 28 | 30 |
| burst buyers >= 6 | +0.022524 | 61 | 28 | 30 |
| burst buyers >= 10 | -0.018121 | 59 | 26 | 29 |
| probe goal 20 | +0.023539 | 57 | 26 | 28 |
| probe goal 24 | +0.020604 | 65 | 30 | 32 |

The shipped point sits on a small plateau (reserve 15 identical,
buyers 6 and probe goal 20/24 within noise, size 0.15 and cut -12%
still positive), not on a single spike. Probe goal stays 22 rather
than 20: the extra two probes cost about 0.001 SOL of dev net and buy
guardrail margin against failed fills in the unseen final window.
Sharper variants (take +15%/+40%, cut -5%, buyers >= 10, reserve 25,
size 0.25) all score worse on dev, so none is adopted.

## Honest limits

- The final window is 6 hours of future chain data; it may offer no
  rider candidates, in which case probe bleed can leave net_pnl <= 0
  and no paid place, whatever the dev score says.
- Dev profit is concentrated in a few coins and turns negative at 2x
  fees; the strategy is right-tail dependent by construction.
- Coins created before the window have no creation baseline and are
  probe-only. A completed curve has no sell path; a position there is
  stranded to window end.
- Spot-value exit marks overstate sell proceeds after curve fees and
  price impact, so take-profit fires a little early and the cut a
  little late.
- Nothing here guarantees profit, a paid place, or beating the house
  baseline in the final window.
