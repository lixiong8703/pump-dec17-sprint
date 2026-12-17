# Operations and Strategy Notes

## Purpose

This repository documents a deterministic paper-trading bot.
It is an offline research artifact, not a live trading system.
No wallet keys are loaded and no orders leave the machine.
All balances are simulated and all fills are replayed.
The goal is to study entry discipline under fast launches.
Reproducibility matters more than headline returns.
Every decision must be explainable from recorded inputs.
Randomness is excluded from the core policy.
Ties are broken by stable identifiers and slot order.
That property makes reruns comparable across machines.

## Replay Window

Evaluation uses a pumpfun 6h forward replay.
The clock starts at token creation for each mint.
Only information available up to the current slot is used.
Future trades never influence an earlier decision.
This forward rule is the main guard against leakage.
Slots are processed in increasing order without skipping.
Gaps in the feed are treated as missing observations.
A missing observation never creates a synthetic fill.
The replay ends after six hours or at stream end.
Results from different windows are not mixed together.

## Capital Model

The account begins with 10 SOL simulated capital.
Cash, open inventory, and realized profit are tracked apart.
Fees and slippage assumptions are applied to every fill.
A fill that would exceed available cash is rejected.
Positions cannot be opened on margin or leverage.
Short selling is not part of this strategy.
Inventory is marked at the last replayed spot price.
Unrealized gains do not increase buying power.
Only settled cash can fund a new entry.
The ledger must reconcile after every slot.

## Rider Sleeve

The rider sleeve risks 0.20 SOL once per mint.
A mint that has been traded cannot be re-entered.
This single-shot rule limits revenge trading after exits.
It also bounds concentration in any one launch.
Position size does not scale with recent wins.
Losses do not trigger a larger recovery bet.
The fixed size keeps outcome attribution simple.
Each mint contributes at most one entry decision.
Exits may be partial only if the policy states so.
Otherwise the full rider position exits together.

## Entry Gates

Entry requires reserve>=20 SOL in the pool.
Entry also requires spot>=1.5x creation price.
At least >=8 buyers must have participated.
Net flow must reach >=2 SOL net inflow last 30 slots.
All four gates must pass in the same evaluation.
Passing three gates is recorded as a non-entry.
Gate values are logged with the decision timestamp.
Thresholds are constants, not fitted per mint.
Changing a threshold creates a new experiment version.
Old results remain tied to their original thresholds.

## Development Result

The dev net +0.022433 SOL 61 fills/28 mints.
That figure is a development sample, not a promise.
It covers only mints inside the replay window.
Fees and slippage are already included in the net.
A small positive net can still hide fragile behavior.
Fill count matters because each fill pays costs.
Mint count matters because breadth limits idiosyncrasy.
Neither count proves the edge will persist.
The result should be read beside the stress section.
Paper money only no real funds were ever at risk.

## Risk Notes

Stress testing found 7 of 10 copies lost money.
That outcome warns against overreading the dev sample.
Small parameter changes can flip the sign of returns.
Launch markets are adversarial and highly reflexive.
Early buyers may be coordinated rather than organic.
Reserve depth can vanish faster than exits execute.
Spot multiples can reflect thin prints, not demand.
Buyer counts can be inflated by related wallets.
Net inflow can reverse within a few slots.
A gate that looks protective can still admit traps.
Slippage in replay may understate live congestion.
Priority fees in live markets would change economics.
Latency would also change which fills are obtainable.
Paper fills assume the quoted state was reachable.
That assumption is optimistic during crowded launches.
Drawdown limits must be set before any live discussion.
Kill switches need an owner and a tested procedure.
No result here justifies risking household funds.
Research capital and living expenses stay separate.
Any future live test needs fresh approval and limits.

## Reproduction Guide

Start from a clean checkout of this repository.
Record the commit hash before running anything.
Use the pinned runtime version from the project files.
Install dependencies exactly as the lockfile specifies.
Place replay inputs in the documented input directory.
Verify input checksums before the first run.
Run the replay command once without parameter changes.
Confirm the account starts at the simulated balance.
Check that each mint is entered at most once.
Confirm gate logs include reserve and spot values.
Confirm buyer and inflow values accompany each decision.
Compare fill count and mint count with expectations.
Compare net profit after fees with the recorded figure.
Investigate any mismatch before tuning thresholds.
Rerun the same inputs to confirm identical outputs.
Different outputs on identical inputs indicate a bug.
Archive logs beside the commit that produced them.
Note machine, runtime, and timezone in the run record.
Keep raw inputs immutable during analysis.
Publish corrections as new commits, never silent edits.
