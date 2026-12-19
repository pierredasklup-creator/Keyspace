import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkpointKeys, makeTask, verifyProof, cheatPassProbability, seedCommitment } from '../src/checkpoints.ts';
import { ChunkAllocator } from '../src/allocator.ts';
import { searchRange } from '../src/search.ts';
import { puzzleRange } from '../src/keys.ts';

const seed = new Uint8Array(32).fill(7);
const r = puzzleRange(18);
const alloc = new ChunkAllocator({ start: r.start, end: r.end, chunkBits: 12, seed: 'x' });
const chunk = alloc.chunk(5n);
const K = 8;

test('checkpoints are deterministic, distinct and inside the chunk', () => {
  const a = checkpointKeys(seed, 18, chunk, K), b = checkpointKeys(seed, 18, chunk, K);
  assert.deepEqual(a, b);
  assert.equal(new Set(a).size, K);
  for (const k of a) assert.ok(k >= chunk.start && k < chunk.end);
  assert.notDeepEqual(checkpointKeys(new Uint8Array(32).fill(8), 18, chunk, K), a);
});

test('an honest worker who really searches passes', () => {
  const task = makeTask(seed, 18, chunk, K);
  assert.equal(task.fingerprints.length, K);
  const res = searchRange(chunk.start, chunk.end, new Set(task.fingerprints));
  const v = verifyProof(seed, chunk, K, { puzzle: 18, chunk: chunk.index, keys: res.hits.map((h) => h.key) });
  assert.deepEqual(v, { ok: true });
});

test('a lazy worker who skips half the chunk is caught', () => {
  const task = makeTask(seed, 18, chunk, K);
  const half = chunk.start + (chunk.end - chunk.start) / 2n;
  const res = searchRange(chunk.start, half, new Set(task.fingerprints));
  const v = verifyProof(seed, chunk, K, { puzzle: 18, chunk: chunk.index, keys: res.hits.map((h) => h.key) });
  assert.equal(v.ok, false);
});

test('forged or out-of-chunk proofs are rejected', () => {
  const real = checkpointKeys(seed, 18, chunk, K);
  assert.equal(verifyProof(seed, chunk, K, { puzzle: 18, chunk: chunk.index, keys: [...real.slice(1), chunk.end] }).ok, false);
  assert.equal(verifyProof(seed, chunk, K, { puzzle: 18, chunk: 6n, keys: real }).ok, false);
  assert.equal(verifyProof(seed, chunk, K, { puzzle: 18, chunk: chunk.index, keys: [...real, chunk.start] }).ok, false);
});

test('cheating odds and seed commitment', () => {
  assert.ok(cheatPassProbability(0.5, 16) < 2e-5);
  assert.equal(cheatPassProbability(0, 16), 1);
  assert.equal(seedCommitment(seed).length, 64);
});
