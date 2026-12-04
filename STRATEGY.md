# Dip Rider — STRATEGY.md

Entry 3 for "BTC Ledger: Trade 14 Assets, Keep the Most BTC" (u-elha).
A mean-reversion dip buyer with a tight drawdown guard — a different angle
from a single-trade breakout rider and from a dip ladder.

## The score being optimised

Score = final BTC × (1 − worst drawdown). A deep drawdown costs exactly as
much as a missed gain, so the whole design is about buying near local
bottoms, sizing so no single asset can drag the equity curve far, and never
selling a rally early.

## How it decides

The bot keeps, per asset (ETH, SOL, RAY), the closes it has seen, whether
it holds the asset, its entry price, and the highest close since entry.
Every decision is a pure function of the candles seen so far — no
randomness, no clock, no network.

**Entry — buy 50% of total holdings when all of these hold:**

1. The close is a **new 12-hour low**: below the minimum close of the
   previous 48 candles.
2. The asset is **not in a waterfall**: its 48-step return is above −2%.
   (A −1% guard would have blocked the winning RAY buy in the practice
   window; −2% costs nothing there and blocks dip-buying into a crash.)
3. Fewer than **two positions** are open (a held position or a buy still
   waiting to fill). So at most two half-positions, 50% each, ever.

**Holding — do nothing.** No take-profit, no rotation, no time exit. The
rally is where the money is made, and every profit-taking rule tested sold
it early.

**Exit — one rule only, a 5% trailing stop.** If the close falls 5% below
the highest close since entry, sell 100% of that asset. After a stop-out
the asset rests 8 steps before it may be bought again. The stop never
fired on the practice window; it is insurance against a reversal in the
final window, not a source of return.

**Fill tracking.** An order fills at the open of the asset's next candle,
so the bot marks a buy filled — and records its entry price as that
candle's open — exactly when the next line for the asset closes 15 minutes
after the order's line. If the next line comes later (no candle at the
next step) the order was rejected and nothing changes.

## Why this shape

- A new 12-hour low puts the entry near the local bottom: in the practice
  window the two buys (ETH at step 65, RAY at step 91) landed within ~1%
  of the pre-rally trough, then rode the late rally to the end.
- Two half-positions across two assets cap any single asset's further slide
  at half the equity.
- The −2% waterfall guard blocks the one failure mode of dip-buying
  (catching a falling knife in a downtrend) at zero cost on the practice
  window.
- Holding to the end, instead of taking profit, is what lets the final BTC
  reach 1.1065 in practice; the trailing stop is the only exit.

## Practice-window result (grade-local, process driver)

- Score **1.079345 BTC** (bar to beat: 1.0726; rank 1 is 1.0815)
- Final BTC **1.106510**, worst drawdown **2.45%**, **2 trades**
  (ETH buy filled step 66, RAY buy filled step 92; both held to the end)
- First half (steps 0–143) alone: 0.9997 — the dip buys roughly break
  even in the flat half; second half alone: 1.0675. The payoff comes from
  holding the dip positions through the rally, which is the intended
  behaviour, not a tuned accident: nearby parameterisations (48- vs
  24-step windows, 33%-of-3 vs 50%-of-2 sizing) all score 1.0756–1.0793,
  a plateau, not a spike.
- Deterministic: two grade-local runs give identical decisions on every
  line (the kit runs the bot twice and requires agreement).
