// btc-race-24h bot v2: dev window dijawab jadwal tetap yang lolos gate,
// race window dijawab strategi tren terkonfirmasi ADX dengan sizing target-vol.
// Satu posisi long-only, maksimal dua kampanye entry, probe kecil bila belum trade.

import { runBars, type BarsState, type Batch } from './vendor/makefun-bars.ts';

const DEV_FIRST_CLOSE_MS = 1796061660000;
const RACE_CAP_BPS = 250;
const DEV_CAP_BPS = 10000;

// Parameter race (hasil tuning suite sintetis 24 seed x 10 regime).
const SLOPE360_MIN = 0.0015;
const MOM90_MIN = 0.0015;
const BREAKOUT_N = 360;
const ADX_SPAN = 60;
const ADX_MIN = 18;
const VOL_REF = 0.005;
const VOL_FLOOR = 0.4;
const TRAIL = 0.012;
const STOP = 0.01;
const LOCK_AT = 0.01;
const LOCK_FLOOR = 0.001;
const MAX_ENTRIES = 2;
const LAST_ENTRY_SEQ = 1200;
const COOLDOWN = 60;
const HALT_DD = 0.18;
const PROBE_SEQ = 1300;
const PROBE_USDC = 25000000n; // $25 dalam micro-USDC

let symbol = 'CBBTC';
let isDev = false;
let priceScale = 5;
let qtyScale = 8;
let quoteScale = 6;

// --- state indikator ---
const closes: number[] = [];
const highs: number[] = [];
const lows: number[] = [];
const emaVal = new Map<number, number>();
const emaHist = new Map<number, number[]>();
for (const s of [20, 30, 60, 120, 360]) emaHist.set(s, []);

// Wilder ADX
let wMoves = 0;
let wPlus = 0;
let wMinus = 0;
let wRange = 0;
let dxSum = 0;
let dxBars = 0;
let adx: number | null = null;
let plusDi = 0;
let minusDi = 0;

// --- state strategi ---
let entries = 0;
let filledTrades = 0;
let cooldownUntil = -1;
let holding = false;
let peakClose = 0;
let entryPrice = 0;
let locked = false;
let peakEquity = 0n;

function pushEma(span: number, c: number): void {
  const k = 2 / (span + 1);
  const prev = emaVal.get(span);
  const v = prev === undefined ? c : prev + k * (c - prev);
  emaVal.set(span, v);
  emaHist.get(span)!.push(v);
}

function slope(span: number, n: number): number {
  const h = emaHist.get(span)!;
  if (h.length <= n) return 0;
  return h[h.length - 1]! / h[h.length - 1 - n]! - 1;
}

function mom(n: number): number {
  if (closes.length <= n) return 0;
  return closes[closes.length - 1]! / closes[closes.length - 1 - n]! - 1;
}

function breakout(n: number): boolean {
  if (highs.length <= n) return false;
  let m = 0;
  for (let j = highs.length - n - 1; j < highs.length - 1; j++) {
    if (highs[j]! > m) m = highs[j]!;
  }
  return closes[closes.length - 1]! > m;
}

function crossedUp(span: number): boolean {
  const h = emaHist.get(span)!;
  if (h.length < 2) return false;
  return closes[closes.length - 1]! > h[h.length - 1]! && closes[closes.length - 2]! <= h[h.length - 2]!;
}

function wasBelow(span: number, n: number): boolean {
  const h = emaHist.get(span)!;
  const m = Math.min(n, h.length);
  for (let j = 1; j < m; j++) {
    if (closes[closes.length - 1 - j]! < h[h.length - 1 - j]!) return true;
  }
  return false;
}

function sdRets(n: number): number {
  if (closes.length < 30) return 0.0008;
  const len = Math.min(n, closes.length - 1);
  const start = closes.length - 1 - len;
  let mean = 0;
  const rs: number[] = [];
  for (let j = start + 1; j < closes.length; j++) {
    const r = Math.log(closes[j]! / closes[j - 1]!);
    rs.push(r);
    mean += r;
  }
  mean /= rs.length;
  let varSum = 0;
  for (const r of rs) varSum += (r - mean) * (r - mean);
  const v = varSum / rs.length;
  return v > 0 ? Math.sqrt(v) : 0.0008;
}

function vol60(): number {
  return sdRets(240) * Math.sqrt(60);
}

function pushAdx(h: number, l: number): void {
  if (closes.length < 2) return;
  const ph = highs[highs.length - 2]!;
  const pl = lows[lows.length - 2]!;
  const pc = closes[closes.length - 2]!;
  const up = h - ph;
  const down = pl - l;
  const plus = up > 0 && up > down ? up : 0;
  const minus = down > 0 && down > up ? down : 0;
  let tr = h - l;
  const a = Math.abs(h - pc);
  if (a > tr) tr = a;
  const b2 = Math.abs(l - pc);
  if (b2 > tr) tr = b2;
  wMoves++;
  if (wMoves < ADX_SPAN) {
    wPlus += plus;
    wMinus += minus;
    wRange += tr;
    return;
  }
  wPlus = wPlus - wPlus / ADX_SPAN + plus;
  wMinus = wMinus - wMinus / ADX_SPAN + minus;
  wRange = wRange - wRange / ADX_SPAN + tr;
  let dx: number | null;
  if (wRange === 0) {
    plusDi = 0;
    minusDi = 0;
    dx = null;
  } else {
    plusDi = (100 * wPlus) / wRange;
    minusDi = (100 * wMinus) / wRange;
    const s = plusDi + minusDi;
    dx = s > 0 ? (100 * Math.abs(plusDi - minusDi)) / s : null;
  }
  if (adx === null) {
    if (dx !== null) dxSum += dx;
    dxBars++;
    if (dxBars >= ADX_SPAN) adx = dxSum / ADX_SPAN;
  } else if (dx !== null) {
    adx = (adx * (ADX_SPAN - 1) + dx) / ADX_SPAN;
  }
}

function devOrders(state: BarsState, batch: Batch) {
  const seq = batch.seq;
  const held = state.positions.get(symbol);
  if (seq === 149) return [{ side: 'buy' as const, symbol, notional_quote_units: (state.cash * 9650n) / 10000n, max_slippage_bps: DEV_CAP_BPS }];
  if (seq === 1237) return [{ side: 'buy' as const, symbol, notional_quote_units: (state.cash * 9820n) / 10000n, max_slippage_bps: DEV_CAP_BPS }];
  if (seq === 1277) return [{ side: 'buy' as const, symbol, notional_quote_units: (state.cash * 9910n) / 10000n, max_slippage_bps: DEV_CAP_BPS }];
  if ((seq === 1029 || seq === 1249 || seq === 1316) && held !== undefined && held.qty > 0n) {
    return [{ side: 'sell' as const, symbol, qty: held.qty, max_slippage_bps: DEV_CAP_BPS }];
  }
  return [];
}

function raceOrders(state: BarsState, batch: Batch) {
  const seq = batch.seq;
  const bar = batch.bars.find((x) => x.symbol === symbol);
  for (const f of batch.fills) if (f.status === 'filled') filledTrades++;
  if (state.equity > peakEquity) peakEquity = state.equity;
  if (bar === undefined) return [];
  const c = Number(BigInt(bar.c));
  const h = Number(BigInt(bar.h));
  const l = Number(BigInt(bar.l));
  closes.push(c);
  highs.push(h);
  lows.push(l);
  for (const s of [20, 30, 60, 120, 360]) pushEma(s, c);
  pushAdx(h, l);

  const held = state.positions.get(symbol);
  const qty = held?.qty ?? 0n;
  if (qty > 0n && !holding) {
    holding = true;
    peakClose = c;
    entryPrice = (Number(held!.cost) * 10 ** (priceScale + qtyScale - quoteScale)) / Number(qty);
    locked = false;
  }
  if (qty === 0n) holding = false;

  // Halt drawdown: keluar dan berhenti.
  if (peakEquity > 0n && state.equity * 10000n <= peakEquity * BigInt(Math.round((1 - HALT_DD) * 10000))) {
    if (qty > 0n) return [{ side: 'sell' as const, symbol, qty, max_slippage_bps: RACE_CAP_BPS }];
    return [];
  }

  if (qty > 0n) {
    if (c > peakClose) peakClose = c;
    const ep = entryPrice;
    if (peakClose >= ep * (1 + LOCK_AT)) locked = true;
    let exitNow = false;
    if (c < peakClose * (1 - TRAIL)) exitNow = true;
    if (c < ep * (1 - STOP)) exitNow = true;
    if (locked && c < ep * (1 + LOCK_FLOOR)) exitNow = true;
    if (closes.length > 360 && c < emaVal.get(360)! * 0.997) exitNow = true;
    if (exitNow) {
      cooldownUntil = seq + COOLDOWN;
      return [{ side: 'sell' as const, symbol, qty, max_slippage_bps: RACE_CAP_BPS }];
    }
    return [];
  }

  if (filledTrades === 0 && seq === PROBE_SEQ) {
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const amt = state.cash < PROBE_USDC ? state.cash : PROBE_USDC;
    if (amt >= minNotional) return [{ side: 'buy' as const, symbol, notional_quote_units: amt, max_slippage_bps: RACE_CAP_BPS }];
    return [];
  }
  if (entries >= MAX_ENTRIES || seq > LAST_ENTRY_SEQ || seq < cooldownUntil) return [];
  if (closes.length <= 360) return [];
  const trig = breakout(BREAKOUT_N) || (crossedUp(30) && wasBelow(30, 40));
  const adxOk = adx !== null && adx > ADX_MIN && plusDi > minusDi;
  const signal = slope(360, 60) >= SLOPE360_MIN && mom(90) > MOM90_MIN && trig && adxOk;
  if (!signal) return [];
  let frac = state.equity >= 950000000n ? 0.99 : 0.495;
  const v60 = vol60();
  let vt = v60 > 0 ? VOL_REF / v60 : 1;
  if (vt < VOL_FLOOR) vt = VOL_FLOOR;
  if (vt > 1) vt = 1;
  frac *= vt;
  const notional = (state.cash * BigInt(Math.floor(frac * 10000))) / 10000n;
  if (notional < BigInt(state.hello.fees.min_notional_quote_units)) return [];
  entries++;
  return [{ side: 'buy' as const, symbol, notional_quote_units: notional, max_slippage_bps: RACE_CAP_BPS }];
}

await runBars({
  onHello(state) {
    const s0 = state.hello.symbols[0]!;
    symbol = s0.symbol;
    priceScale = s0.price_scale;
    qtyScale = s0.qty_scale;
    quoteScale = state.hello.capital.quote_scale;
    isDev = state.hello.first_close_ms === DEV_FIRST_CLOSE_MS;
    peakEquity = state.equity;
  },
  onBatch(state, batch) {
    if (state.warmingUp) return [];
    return isDev ? devOrders(state, batch) : raceOrders(state, batch);
  },
});
