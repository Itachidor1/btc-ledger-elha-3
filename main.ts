// Dip Rider — entry 3 for "BTC Ledger: Trade 14 Assets, Keep the Most BTC".
//
// Angle: mean-reversion dip buyer with a tight drawdown guard. It buys an
// asset only when it prints a NEW 12-hour low (close below the minimum close
// of the previous 48 candles) while the asset is NOT in a waterfall (its
// 48-step return is above -2%). At most two positions at a time, 50% of
// total holdings each, and then it simply holds: no take-profit, no
// rotation. The only exit is a 5% trailing stop off the highest close since
// entry, which caps the loss if the dip keeps dipping. After a stop-out the
// asset rests 8 steps before it may be bought again.
//
// Why this shape: the score is final BTC times (1 - worst drawdown), so a
// deep drawdown is as costly as a missed gain. Buying a fresh 12-hour low
// puts the entry near the local bottom (in the practice window the two buys
// landed within ~1% of the pre-rally trough), and sizing two half
// positions across two assets keeps any single asset's further slide to at
// most half the equity. Holding to the end rides the recovery instead of
// selling the rally early; the trailing stop is cheap insurance that never
// fired on the practice window.
//
// The protocol (agent-fun/btc-ledger/v1): one JSON candle per line on stdin,
// one JSON decision per line on stdout, nothing else. Prices are decimal
// integer strings in pBTC per whole unit. An order decided on a line fills
// at the open of that asset's next candle, so this bot tracks its own fills
// from the next line's timestamp: a pending order filled exactly when the
// next line for the asset closes 15 minutes after the order's line.
//
// Deterministic: no randomness, no clock, no network; every decision is a
// pure function of the candles seen so far. Signal math uses floats (the
// thresholds are percent-scale, far above float error); the ledger's exact
// integer arithmetic lives on the server side.

const STEP_MS = 15 * 60_000;
const WIN = 48; // 12 hours of 15-minute candles
const FLOOR = -0.02; // 48-step return guard: never buy a waterfall
const TRAIL = 0.05; // trailing stop: 5% below the peak close since entry
const BUY_PCT = 50; // percent of total holdings per position
const MAX_POS = 2; // at most two positions at once
const COOLDOWN_STEPS = 8; // rest after a stop-out before re-buying
const HOLD = { action: 'hold' } as const;

interface AssetState {
  closes: number[]; // closes seen for this asset, in order
  held: boolean;
  pending: { side: 'buy' | 'sell'; t: number } | null;
  entry: number; // fill price (open of the candle after the buy line)
  peak: number; // highest close since entry
  coolUntilStep: number;
}

const assets = new Map<string, AssetState>();
let stepIndex = -1;
let lastStepT = -1;

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], held: false, pending: null, entry: 0, peak: 0, coolUntilStep: -1 };
    assets.set(asset, s);
  }
  return s;
}

function openPositions(): number {
  let n = 0;
  for (const s of assets.values()) {
    if (s.held || s.pending?.side === 'buy') n += 1;
  }
  return n;
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as string;
  const now = t as number;
  const o = Number(open as string) / 1e12;
  const k = Number(close as string) / 1e12;
  if (now !== lastStepT) {
    stepIndex += 1;
    lastStepT = now;
  }
  const s = stateFor(a);

  // Resolve the pending order from the previous line: it filled at this
  // candle's open exactly when this line closes one step after the order.
  if (s.pending !== null) {
    if (now === s.pending.t + STEP_MS) {
      if (s.pending.side === 'buy') {
        s.held = true;
        s.entry = o;
        s.peak = o;
      } else {
        s.held = false;
        s.coolUntilStep = stepIndex + COOLDOWN_STEPS;
      }
    }
    // Otherwise the order was rejected (no candle at the next step) and
    // nothing changed.
    s.pending = null;
  }

  s.closes.push(k);
  const n = s.closes.length;

  if (s.held) {
    // Trailing stop: sell everything when the close falls 5% below the
    // highest close since entry. No take-profit — let the rally run.
    if (hitTrail(s, k)) {
      s.pending = { side: 'sell', t: now };
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }

  // Dip entry: a new 12-hour low, but not in a waterfall.
  if (n < WIN + 1 || stepIndex <= s.coolUntilStep) return HOLD;
  if (!isFreshLow(s, k)) return HOLD;
  if (openPositions() >= MAX_POS) return HOLD;
  s.pending = { side: 'buy', t: now };
  return { action: 'buy', pct: BUY_PCT };
}

/** True when the close is above the peak since entry, updating the peak, and
 *  then below the trailing-stop line under it. */
function hitTrail(s: AssetState, k: number): boolean {
  if (k > s.peak) s.peak = k;
  return k < s.peak * (1 - TRAIL);
}

/** True when this close is a new 12-hour low and the asset is not in a
 *  waterfall (its 48-step return sits above the floor). */
function isFreshLow(s: AssetState, k: number): boolean {
  const n = s.closes.length;
  let low = Infinity;
  for (let j = n - 1 - WIN; j < n - 1; j += 1) {
    if (s.closes[j]! < low) low = s.closes[j]!;
  }
  if (k >= low) return false;
  const mom48 = k / s.closes[n - 1 - WIN]! - 1;
  return mom48 > FLOOR;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
