import { test } from 'node:test';
import assert from 'node:assert/strict';
import { privToAddress, puzzleRange, addressToHash160, hash160ToAddress, bytesToHex } from '../src/keys.ts';
import { readFileSync } from 'node:fs';
const puzzles: { n: number; addr: string }[] = JSON.parse(readFileSync(new URL('../data/puzzles.json', import.meta.url), 'utf8'));
const addr = (n: number) => puzzles.find((p) => p.n === n)!.addr;

test('puzzle ranges are [2^(N-1), 2^N)', () => {
  assert.deepEqual(puzzleRange(1), { start: 1n, end: 2n, size: 1n });
  assert.equal(puzzleRange(71).start, 1n << 70n);
  assert.equal(puzzleRange(71).size, 1n << 70n);
  assert.throws(() => puzzleRange(0));
});

test('known solved keys derive the real puzzle addresses (from the 2015 transaction)', () => {
  // These keys are public knowledge (solved puzzles).
  assert.equal(privToAddress(1n), addr(1));
  assert.equal(privToAddress(3n), addr(2));
  assert.equal(privToAddress(7n), addr(3));
  assert.equal(privToAddress(0xd2c55n), addr(20));
});

test('base58check round-trips', () => {
  for (const n of [1, 20, 71, 160]) {
    const h = addressToHash160(addr(n));
    assert.equal(h.length, 20);
    assert.equal(hash160ToAddress(h), addr(n));
  }
  assert.throws(() => addressToHash160(addr(71).slice(0, -1) + 'X'));
  assert.ok(bytesToHex(addressToHash160(addr(71))).length === 40);
});
