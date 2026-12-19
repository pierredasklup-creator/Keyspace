// Puzzle data: snapshot from mempool.space plus a light live refresh when the network allows it.
import { PUZZLES, SNAPSHOT_TIME, SNAPSHOT_BTC_USD } from './snapshot.js';

export const state = {
  live: false,
  liveNote: '',
  btcUsd: SNAPSHOT_BTC_USD,
  puzzles: PUZZLES.map(([n, addr, sats, solved, pub, date]) => ({ n, addr, sats, solved: !!solved, pub: !!pub, date })),
};

// Simulated crew (clearly labelled as a demo on the page).
export const CREW = {
  keysPerSec: 4.82e13, // ~9,600 GPUs at ~5 billion keys/s each
  workers: 9612,
  targets: { 71: 0.0191, 140: 0.0063 },
};

export const byN = (n) => state.puzzles.find((p) => p.n === n);
export const open = () => state.puzzles.filter((p) => !p.solved);
export const totals = () => {
  const o = open();
  const sats = o.reduce((a, p) => a + p.sats, 0);
  return { open: o.length, solved: state.puzzles.length - o.length, btc: sats / 1e8, usd: (sats / 1e8) * state.btcUsd };
};

/** expected work (operations) to find a puzzle's key */
export function work(p) {
  const w = Math.pow(2, p.n - 1); // keys in range
  return p.pub ? 2 * Math.sqrt(w) : w / 2; // kangaroo ~2*sqrt(w); brute force expects half the range
}
export function etaSeconds(p, speed = CREW.keysPerSec, searched = CREW.targets[p.n] || 0) {
  return (work(p) * (1 - (p.pub ? 0 : searched))) / speed;
}

// ---------- formatting ----------
export const fmtInt = (x) => Math.round(x).toLocaleString('en-US');
export const fmtBtc = (sats, d = 2) => (sats / 1e8).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export function fmtUsd(x) {
  if (x >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
  if (x >= 1e6) return '$' + (x / 1e6).toFixed(x >= 1e8 ? 0 : 2) + 'M';
  if (x >= 1e3) return '$' + Math.round(x / 1e3) + 'K';
  return '$' + Math.round(x);
}
export function fmtDuration(s) {
  if (!isFinite(s)) return 'forever';
  const m = 60, h = 3600, d = 86400, y = 31557600;
  if (s < m) return Math.max(1, Math.round(s)) + ' seconds';
  if (s < h) return Math.round(s / m) + ' minutes';
  if (s < d) return Math.round(s / h) + ' hours';
  if (s < y) return Math.round(s / d) + ' days';
  const yrs = s / y;
  if (yrs < 1000) return (yrs < 10 ? yrs.toFixed(1) : fmtInt(yrs)) + ' years';
  if (yrs < 1e6) return fmtInt(yrs / 1000) + ' thousand years';
  if (yrs < 1e9) return (yrs / 1e6).toFixed(yrs < 1e7 ? 1 : 0) + ' million years';
  if (yrs < 1e12) return (yrs / 1e9).toFixed(1) + ' billion years';
  return sci(yrs) + ' years';
}
export function sci(x, d = 1) {
  if (x === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(x)));
  const m = x / Math.pow(10, e);
  return `${m.toFixed(d)}×10${sup(e)}`;
}
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
export const sup = (n) => String(n).split('').map((c) => SUP[c]).join('');
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- live refresh ----------
async function getJSON(url, ms = 6000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { signal: ac.signal });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

/** Refresh price + the puzzles closest to falling. Full board stays on the snapshot to be kind to the API. */
export async function refreshLive() {
  try {
    const price = await getJSON('https://mempool.space/api/v1/prices');
    if (price && price.USD) state.btcUsd = price.USD;
    const watch = [71, 72, 73, 74, 76, 140, 145, 160];
    const res = await Promise.allSettled(watch.map((n) => getJSON('https://mempool.space/api/address/' + byN(n).addr)));
    let ok = 0;
    res.forEach((r, i) => {
      if (r.status !== 'fulfilled') return;
      ok++;
      const cs = r.value.chain_stats;
      const p = byN(watch[i]);
      p.sats = cs.funded_txo_sum - cs.spent_txo_sum;
      if (p.sats === 0) p.solved = true;
      if (cs.spent_txo_count > 0) p.pub = true;
    });
    state.live = true;
    state.liveNote = `Live · mempool.space · price and ${ok} frontier puzzles just now · rest from ${SNAPSHOT_TIME}`;
    return true;
  } catch (e) {
    state.liveNote = `Snapshot · mempool.space · ${new Date(SNAPSHOT_TIME + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    return false;
  }
}

export { SNAPSHOT_TIME };

// ---------- Hilbert curve ----------
/** d -> (x,y) on an n×n grid (n power of two) */
export function d2xy(n, d) {
  let x = 0, y = 0, t = d;
  for (let s = 1; s < n; s *= 2) {
    const rx = 1 & (t / 2);
    const ry = 1 & (t ^ rx);
    if (ry === 0) {
      if (rx === 1) { x = s - 1 - x; y = s - 1 - y; }
      const tmp = x; x = y; y = tmp;
    }
    x += s * rx; y += s * ry;
    t = Math.floor(t / 4);
  }
  return [x, y];
}
/** (x,y) -> d on an n×n grid. Works up to n = 2^26 in float maths. */
export function xy2d(n, x, y) {
  let d = 0;
  for (let s = n / 2; s >= 1; s /= 2) {
    const rx = (x & s) > 0 ? 1 : 0;
    const ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) { x = s - 1 - x; y = s - 1 - y; }
      const t = x; x = y; y = t;
    }
  }
  return d;
}

// deterministic pseudo-random
export function hash32(a) {
  a = (a ^ 61) ^ (a >>> 16); a = a + (a << 3); a = a ^ (a >>> 4); a = Math.imul(a, 0x27d4eb2d); a = a ^ (a >>> 15);
  return (a >>> 0) / 4294967296;
}
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}

export const CREWS = ['Lantern', 'Night Cartographers', 'Saltwater', 'Brass Compass', 'Kangaroo Court', 'Deep Field', 'Ninth Wave', 'Old Lighthouse'];
const ADJ = ['sable', 'amber', 'quiet', 'iron', 'tidal', 'ember', 'copper', 'misty', 'polar', 'velvet', 'salt', 'storm', 'lunar', 'ochre', 'cobalt', 'hollow'];
const NOUN = ['fox', 'heron', 'otter', 'lynx', 'raven', 'moth', 'pike', 'wren', 'hare', 'seal', 'kite', 'crane', 'newt', 'stag', 'owl', 'eel'];
export const handle = (i) => `${ADJ[i % 16]}-${NOUN[(i >> 4) % 16]}`;
