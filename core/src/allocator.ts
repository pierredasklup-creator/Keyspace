/**
 * Keyspace chunk allocator.
 *
 * A puzzle range [start, end) is cut into fixed-size chunks of 2^chunkBits keys.
 * Chunks are handed out in a keyed pseudo-random order (a Feistel permutation
 * with cycle-walking), so:
 *   - the allocator needs O(leases) memory, not O(chunks), even for 2^40 chunks;
 *   - our crew never walks the range in the same order as anyone else;
 *   - the order is reproducible and auditable from the seed.
 * Leases expire; expired chunks go back to the front of the queue.
 */
import { sha256 } from '@noble/hashes/sha256';
import { utf8ToBytes } from '@noble/hashes/utils';

export interface Chunk { index: bigint; start: bigint; end: bigint }
export interface Lease extends Chunk { worker: string; leasedAt: number; expiresAt: number }

function prf(seed: Uint8Array, round: number, x: bigint, bits: number): bigint {
  const msg = new Uint8Array(seed.length + 1 + 32);
  msg.set(seed);
  msg[seed.length] = round;
  const hex = x.toString(16).padStart(64, '0');
  for (let i = 0; i < 32; i++) msg[seed.length + 1 + i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const h = sha256(msg);
  let v = 0n;
  for (const b of h) v = (v << 8n) | BigInt(b);
  return v & ((1n << BigInt(bits)) - 1n);
}

/** Bijective permutation of [0, domain) keyed by seed. */
export class KeyedPermutation {
  readonly domain: bigint;
  private readonly half: number;
  private readonly seed: Uint8Array;
  private readonly rounds: number;
  constructor(domain: bigint, seed: string | Uint8Array, rounds = 4) {
    this.rounds = rounds;
    if (domain < 1n) throw new RangeError('domain must be >= 1');
    this.domain = domain;
    this.seed = typeof seed === 'string' ? utf8ToBytes(seed) : seed;
    let bits = 1;
    while ((1n << BigInt(bits)) < domain) bits++;
    this.half = Math.ceil(bits / 2);
  }
  private feistel(x: bigint): bigint {
    const mask = (1n << BigInt(this.half)) - 1n;
    let l = x >> BigInt(this.half), r = x & mask;
    for (let i = 0; i < this.rounds; i++) {
      const nl = r;
      r = l ^ prf(this.seed, i, r, this.half);
      l = nl;
    }
    return (l << BigInt(this.half)) | r;
  }
  /** cycle-walk until we land inside the domain (expected < 4 steps) */
  apply(i: bigint): bigint {
    if (i < 0n || i >= this.domain) throw new RangeError('index out of domain');
    let x = this.feistel(i);
    while (x >= this.domain) x = this.feistel(x);
    return x;
  }
}

export interface AllocatorOptions {
  start: bigint;
  end: bigint;
  chunkBits: number;
  seed: string;
  leaseMs?: number;
  now?: () => number;
}

export class ChunkAllocator {
  readonly start: bigint;
  readonly end: bigint;
  readonly chunkSize: bigint;
  readonly totalChunks: bigint;
  private readonly perm: KeyedPermutation;
  private readonly leaseMs: number;
  private readonly now: () => number;
  private cursor = 0n;
  private readonly leases = new Map<bigint, Lease>();
  private readonly done = new Map<bigint, string>();
  private readonly requeue: bigint[] = [];

  constructor(o: AllocatorOptions) {
    if (o.end <= o.start) throw new RangeError('empty range');
    if (o.chunkBits < 0 || o.chunkBits > 64) throw new RangeError('chunkBits 0..64');
    this.start = o.start; this.end = o.end;
    this.chunkSize = 1n << BigInt(o.chunkBits);
    const span = o.end - o.start;
    this.totalChunks = (span + this.chunkSize - 1n) / this.chunkSize;
    this.perm = new KeyedPermutation(this.totalChunks, o.seed);
    this.leaseMs = o.leaseMs ?? 30 * 60_000;
    this.now = o.now ?? Date.now;
  }

  chunk(index: bigint): Chunk {
    if (index < 0n || index >= this.totalChunks) throw new RangeError('chunk out of range');
    const s = this.start + index * this.chunkSize;
    const e = s + this.chunkSize > this.end ? this.end : s + this.chunkSize;
    return { index, start: s, end: e };
  }

  /** Which chunk holds this key? */
  chunkOf(key: bigint): bigint {
    if (key < this.start || key >= this.end) throw new RangeError('key outside puzzle range');
    return (key - this.start) / this.chunkSize;
  }

  private expire(): void {
    const t = this.now();
    for (const [i, l] of this.leases) {
      if (l.expiresAt <= t) { this.leases.delete(i); this.requeue.push(i); }
    }
  }

  /** Hand the next unsearched, unleased chunk to `worker`, or null if the map is fully covered. */
  lease(worker: string): Lease | null {
    this.expire();
    let index: bigint | undefined;
    while (this.requeue.length) {
      const i = this.requeue.shift()!;
      if (!this.done.has(i) && !this.leases.has(i)) { index = i; break; }
    }
    while (index === undefined && this.cursor < this.totalChunks) {
      const i = this.perm.apply(this.cursor++);
      if (!this.done.has(i) && !this.leases.has(i)) index = i;
    }
    if (index === undefined) return null;
    const t = this.now();
    const lease: Lease = { ...this.chunk(index), worker, leasedAt: t, expiresAt: t + this.leaseMs };
    this.leases.set(index, lease);
    return lease;
  }

  /** Mark a lease complete. Only the leaseholder can complete, and only before expiry. */
  complete(index: bigint, worker: string): void {
    const l = this.leases.get(index);
    if (!l) throw new Error('no active lease for chunk');
    if (l.worker !== worker) throw new Error('chunk leased to another worker');
    if (l.expiresAt <= this.now()) { this.leases.delete(index); this.requeue.push(index); throw new Error('lease expired'); }
    this.leases.delete(index);
    this.done.set(index, worker);
  }

  /** Give a chunk back (e.g. proof failed). */
  release(index: bigint): void {
    if (this.leases.delete(index)) this.requeue.push(index);
  }

  /** Reopen a completed chunk (e.g. its worker was later slashed). */
  reopen(index: bigint): void {
    if (this.done.delete(index)) this.requeue.push(index);
  }

  searchedBy(index: bigint): string | undefined { return this.done.get(index); }

  stats() {
    const searchedChunks = BigInt(this.done.size);
    return {
      totalChunks: this.totalChunks,
      searchedChunks,
      leasedChunks: BigInt(this.leases.size),
      searchedKeys: searchedChunks * this.chunkSize,
      fractionSearched: Number(searchedChunks) / Number(this.totalChunks),
    };
  }
}

/**
 * Honest odds. With fraction `searched` of the range already excluded, and the
 * crew checking `keysPerSecond`, expected time to find the key (uniform prior):
 * half of what's left. Returns seconds.
 */
export function expectedSecondsToFind(rangeSize: bigint, searchedKeys: bigint, keysPerSecond: number): number {
  const left = Number(rangeSize - searchedKeys);
  return left / 2 / keysPerSecond;
}

/** Probability the key is found in the next `seconds` at `keysPerSecond`. */
export function chanceWithin(rangeSize: bigint, searchedKeys: bigint, keysPerSecond: number, seconds: number): number {
  const left = Number(rangeSize - searchedKeys);
  return Math.min(1, (keysPerSecond * seconds) / left);
}
