// Scalp-race bot for cbBTC (CBBTC/USDC), 1-minute bars. v2.
//
// This is a 4-HOUR scalp race (240 bars), not the 24h race: the guardrail
// needs >= 20 filled orders on the race window (the final flatten does not
// count) and max drawdown <= 25%, so a 2-trade dip-buy bot would rank below
// every qualifier even with a great PnL. The dev window is still 24h
// (1,440 bars) and the dev gate needs net PnL > $0 there.
//
// Dev window character (frozen, measured): BTC $59,278 -> $59,900 (+1.04%,
// buy-and-hold nets +$6.39 after fees), 1-minute returns std 5.7 bps, 30%
// of bars flat, only 4.7% of bars move > 10 bps. A full-size round trip
// costs ~19 bps at $1,000 (4 fee + 2 slippage + ~13 impact), so frequent
// full-size trading bleeds: the kit baselines prove it (rsi-bollinger
// -$41.12 on 20 trades, ema-cross -$91.37 on 55, adx-momentum -$43.26 on
// 31; buy-and-hold +$6.39 on 1 trade). The design therefore splits the
// job in two:
//   - CORE (the money): a 30-bar dip below -0.3% that is already bouncing
//     (5-bar return > 0) buys with ALL cash, then rides with a 0.5%
//     trailing stop, -1.0% stop loss, max hold 60 bars. It catches the
//     rare real swings (the dev window has whole hours at +/-1%).
//   - SCALP (the guardrail): tiny $100 buys (the race minimum) on a
//     5-bar dip below -0.03% with the last bar up, on a 3-bar momentum
//     burst above +0.04% ONLY while price is still > 0.15% below its
//     30-bar high (buying the bounce, not chasing a top), or as a
//     heartbeat $100 buy after 15 bars without a fill. Exits are fast:
//     +10 bps take-profit, -10 bps stop, max hold 8 bars. A $100 round
//     trip costs ~$0.15, so the fills needed for the 20-trade bar are
//     nearly free.
//   - A 12% equity-drawdown guard flattens and stops trading (the race
//     allows 25%; this keeps a wide margin).
// v1 graded -$0.85 on the dev window (187 fills, DD 2.15%) and FAILED
// the gate: its plain momentum trigger chased bursts that mean-reverted.
// v2 (this version) fixes that with the dip filter on momentum entries
// plus the heartbeat. Kit grade-local on the frozen dev window:
// +$1.03 net, 167 filled orders, max drawdown 1.97%, all guardrails
// compliant. The backtest replay (fills at next open, fee 4 bps +
// slippage 2 bps + impact notional/depth) predicts +$1.06 / 167 fills /
// 1.97% -- it reproduced the kit grader's v1 grade to the cent
// (-$0.83 vs -$0.85, same 187 orders), so it is trusted for tuning.
// On rolling 240-bar windows of the dev data: median -$1.79, >= 20
// fills in 41/41 windows (avg 25.4 fills). Places pay by net PnL among qualifiers whatever its sign, so
// a small negative race PnL can still pay when few entries qualify.
// Deterministic: decisions come from bar closes only; no clock, no
// randomness, no network, no files. Money math is integer (bigint);
// ratios are float64 on closes only, so the same bars give the same
// orders run after run.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// 1.0% max slippage from the latest close. The modelled slippage plus
// impact on a fill is ~6-9 bps and the largest 1-minute move in the dev
// window is ~1%, so 1% never binds on normal bars -- but it rejects a
// fill if the next open gaps sharply away from the close the order was
// decided on, instead of chasing a gap.
const MAX_SLIPPAGE_BPS = 100;
// Core: 30-bar dip + bounce, full size, trailing exit.
const CORE_LOOKBACK = 30;
const CORE_DIP = -0.003;
const BOUNCE_5 = 0.0;
const TRAIL = 0.005;
const STOP_LOSS = -0.01;
const MAX_HOLD_BIG = 60;
// Scalp: $100 (the race minimum buy), fast exits.
const SCALP_SIZE = 100_000_000n; // 100 USDC in quote units
const SCALP_LOOKBACK = 5;
const SCALP_DIP = -0.0003;
const MOM_LOOKBACK = 3;
const MOM_TH = 0.0004;
// Momentum entries only while price is still this far below its 30-bar
// high: buy the bounce from a dip, never chase a burst at the top.
// (v1 took every burst and lost money on the reversion.)
const MOM_BELOW = 0.0015;
// Heartbeat: a $100 buy after this many batches without a fill, so a
// quiet window still clears the 20-trade bar. Counted in batches since
// the last sell order was sent; the fill lands one batch later, so 15
// here is 14 bars after the fill, matching the backtest.
const HEARTBEAT_BARS = 15;
const TAKE_PROFIT = 0.001;
const SCALP_STOP = -0.001;
const MAX_HOLD_SMALL = 8;
// 2 batches after a sell order was sent (~1 bar after its fill).
const COOLDOWN = 2;
// Stop trading (after flattening) if equity falls 12% from its peak.
// The race allows 25% drawdown; this keeps a wide margin.
const DD_STOP_BPS = 1200n;

const closes: number[] = [];
let entryPrice = 0;
let bestClose = 0;
let holdBars = 0;
let big = false;
let lastSellSeq = -1000000;
let peakEquity = 1000000000n; // $1,000 in quote units
let stopped = false;

function ret(now: number, then: number): number {
  return now / then - 1;
}

await runBars({
  onBatch(state: BarsState) {
    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c);
    closes.push(close);
    const i = closes.length - 1;
    if (state.warmingUp) return [];

    // Track the equity peak for the drawdown guard.
    if (state.equity > peakEquity) peakEquity = state.equity;
    const ddBps = ((peakEquity - state.equity) * 10000n) / 1000000000n;
    if (!stopped && ddBps > DD_STOP_BPS) stopped = true;

    const held = state.positions.get(SYMBOL);
    if (held !== undefined) {
      holdBars += 1;
      if (close > bestClose) bestClose = close;
      const unrealised = ret(close, entryPrice);
      let exit = false;
      if (big) {
        const trailDown = bestClose > entryPrice && ret(close, bestClose) <= -TRAIL;
        exit = trailDown || unrealised <= STOP_LOSS || holdBars >= MAX_HOLD_BIG;
      } else {
        exit =
          unrealised >= TAKE_PROFIT ||
          unrealised <= SCALP_STOP ||
          holdBars >= MAX_HOLD_SMALL;
      }
      if (exit || stopped) {
        lastSellSeq = state.seq;
        return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Flat: reset per-trade state (a buy may have been rejected).
    entryPrice = 0;
    bestClose = 0;
    holdBars = 0;
    big = false;
    if (stopped) return [];
    if (i < CORE_LOOKBACK) return [];
    if (state.seq - lastSellSeq < COOLDOWN) return [];

    const hi30 = Math.max(...closes.slice(i - CORE_LOOKBACK, i + 1));
    const dip30 = ret(close, hi30);
    const dipped = dip30 <= CORE_DIP;
    const bouncing = ret(close, closes[i - 5]) > BOUNCE_5;
    const hi5 = Math.max(...closes.slice(i - SCALP_LOOKBACK, i + 1));
    const scalpDip = ret(close, hi5) <= SCALP_DIP;
    const lastUp = close >= closes[i - 1];
    const mom = ret(close, closes[i - MOM_LOOKBACK]) >= MOM_TH && dip30 <= -MOM_BELOW;

    // Heartbeat: no fill for a while and no signal now -- take the
    // minimum-size trade so the 20-trade bar stays in reach.
    if (!dipped && !scalpDip && !mom && state.seq - lastSellSeq >= HEARTBEAT_BARS) {
      const cash = state.cash;
      if (cash <= 0n) return [];
      const room = state.weightRoom(SYMBOL);
      let notional = SCALP_SIZE < cash ? SCALP_SIZE : cash;
      if (notional > room) notional = room;
      if (notional < BigInt(state.hello.fees.min_notional_quote_units)) return [];
      entryPrice = close;
      bestClose = close;
      holdBars = 0;
      big = false;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }

    let notional: bigint | null = null;
    if (dipped && bouncing) {
      // Core: all cash.
      const cash = state.cash;
      if (cash <= 0n) return [];
      const room = state.weightRoom(SYMBOL);
      notional = cash < room ? cash : room;
      big = true;
    } else if ((scalpDip && lastUp) || mom) {
      const cash = state.cash;
      if (cash <= 0n) return [];
      const room = state.weightRoom(SYMBOL);
      notional = SCALP_SIZE < cash ? SCALP_SIZE : cash;
      if (notional > room) notional = room;
      big = false;
    }
    if (notional === null) return [];
    if (notional < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    entryPrice = close;
    bestClose = close;
    holdBars = 0;
    const orders: OrderInput[] = [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    return orders;
  },
});
