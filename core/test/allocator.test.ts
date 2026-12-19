import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChunkAllocator, KeyedPermutation, expectedSecondsToFind, chanceWithin } from '../src/allocator.ts';
import { puzzleRange } from '../src/keys.ts';

test('keyed permutation is a bijection', () => {
  for (const d of [1n, 2n, 7n, 1000n, 4096n]) {
    const p = new KeyedPermutation(d, 'seed');
    const seen = new Set<bigint>();
    for (let i = 0n; i < d; i++) seen.add(p.apply(i));
    assert.equal(BigInt(seen.size), d);
    for (const x of seen) assert.ok(x >= 0n && x < d);
  }
});

test('permutation works on astronomically large domains (2^60 chunks)', () => {
  const p = new KeyedPermutation(1n << 60n, 'big');
  const a = p.apply(0n), b = p.apply(1n);
  assert.notEqual(a, b);
  assert.ok(a < 1n << 60n);
});

test('allocator covers every chunk exactly once and tiles the range', () => {
  const t = 0;
  const a = new ChunkAllocator({ start: 1000n, end: 1000n + 1000n, chunkBits: 6, seed: 's', now: () => t });
  assert.equal(a.totalChunks, 16n); // last chunk is partial
  const got: bigint[] = [];
  let l;
  while ((l = a.lease('w'))) { got.push(l.index); a.complete(l.index, 'w'); }
  assert.equal(new Set(got).size, 16);
  assert.equal(a.chunk(15n).end, 2000n);
  assert.equal(a.chunkOf(1000n), 0n);
  assert.equal(a.chunkOf(1999n), 15n);
  assert.equal(a.stats().fractionSearched, 1);
});

test('only the leaseholder can complete; expired leases are re-issued first', () => {
  let t = 0;
  const a = new ChunkAllocator({ start: 0n + 1n, end: 1n + 1024n, chunkBits: 8, seed: 's', leaseMs: 100, now: () => t });
  const l1 = a.lease('alice')!;
  assert.throws(() => a.complete(l1.index, 'mallory'), /another worker/);
  t = 200;
  const l2 = a.lease('bob')!;
  assert.equal(l2.index, l1.index, 'expired chunk goes back to the front');
  assert.throws(() => a.complete(l1.index, 'alice'), /another worker/);
  a.complete(l2.index, 'bob');
  assert.equal(a.searchedBy(l2.index), 'bob');
  a.reopen(l2.index);
  assert.equal(a.lease('carol')!.index, l2.index, 'slashed work is re-searched');
});

test('expected time and odds are honest', () => {
  const r = puzzleRange(71);
  const secs = expectedSecondsToFind(r.size, 0n, 1e12); // 1 trillion keys/s
  assert.ok(Math.abs(secs - Number(r.size) / 2 / 1e12) < 1);
  assert.ok(secs / 86400 / 365 > 18 && secs / 86400 / 365 < 19); // ~18.7 years
  assert.equal(chanceWithin(100n, 0n, 10, 5), 0.5);
});
