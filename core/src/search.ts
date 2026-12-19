/**
 * The CPU search worker.
 *
 * Walks a contiguous range of private keys [from, to), computing the compressed
 * public key and HASH160 for every single key, and compares against a set of
 * targets (the real puzzle address + the coordinator's hidden checkpoints).
 *
 * Speed trick (standard in every serious puzzle client): instead of a full
 * scalar multiplication per key, compute P = from*G once, then step P += G.
 * Points are kept in projective coordinates and converted to affine in batches
 * with a single shared field inversion (Montgomery's trick, via normalizeZ).
 */
import { Point, type PointT, hash160, bytesToHex } from './keys.ts';

export interface SearchHit { key: bigint; hash160: string }
export interface SearchResult {
  hits: SearchHit[];
  checked: bigint;
  elapsedMs: number;
  keysPerSecond: number;
}
export interface SearchOptions {
  batch?: number;
  /** called after every batch; return false to stop early */
  onProgress?: (checked: bigint, lastKey: bigint, lastHash160: string) => boolean | void;
  /** stop as soon as any of these hash160s is hit */
  stopOn?: Set<string>;
}

export function searchRange(from: bigint, to: bigint, targets: Set<string>, opts: SearchOptions = {}): SearchResult {
  if (from < 1n || to <= from) throw new RangeError('empty or invalid range');
  const batch = opts.batch ?? 512;
  const t0 = performance.now();
  const hits: SearchHit[] = [];
  const G = Point.BASE;
  let P: PointT = G.multiply(from);
  let k = from;
  let checked = 0n;
  const buf: PointT[] = new Array(batch);
  outer: while (k < to) {
    const n = Number(to - k < BigInt(batch) ? to - k : BigInt(batch));
    for (let i = 0; i < n; i++) { buf[i] = P; P = P.add(G); }
    const affine = Point.normalizeZ(buf.slice(0, n));
    let lastHex = '';
    for (let i = 0; i < n; i++) {
      const h = bytesToHex(hash160(affine[i].toRawBytes(true)));
      lastHex = h;
      if (targets.has(h)) {
        hits.push({ key: k + BigInt(i), hash160: h });
        if (opts.stopOn?.has(h)) { checked += BigInt(i + 1); break outer; }
      }
    }
    k += BigInt(n);
    checked += BigInt(n);
    if (opts.onProgress && opts.onProgress(checked, k - 1n, lastHex) === false) break;
  }
  const elapsedMs = performance.now() - t0;
  return { hits, checked, elapsedMs, keysPerSecond: Number(checked) / Math.max(elapsedMs / 1000, 1e-9) };
}
