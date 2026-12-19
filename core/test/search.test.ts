import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchRange } from '../src/search.ts';
import { addressToHash160, bytesToHex, puzzleRange, privToHash160 } from '../src/keys.ts';
import { readFileSync } from 'node:fs';
const puzzles: { n: number; addr: string }[] = JSON.parse(readFileSync(new URL('../data/puzzles.json', import.meta.url), 'utf8'));
const target = (n: number) => bytesToHex(addressToHash160(puzzles.find((p) => p.n === n)!.addr));

test('every key in a range is really checked (incremental walk == scalar multiply)', () => {
  const from = 1000n, to = 1300n;
  const want = new Set<string>();
  for (let k = from; k < to; k += 37n) want.add(bytesToHex(privToHash160(k)));
  const res = searchRange(from, to, want, { batch: 64 });
  assert.equal(res.checked, 300n);
  assert.deepEqual(res.hits.map((h) => h.key), [...Array(9)].map((_, i) => from + 37n * BigInt(i)));
});

test('finds puzzle #16 from scratch', () => {
  const r = puzzleRange(16);
  const t = target(16);
  const res = searchRange(r.start, r.end, new Set([t]), { stopOn: new Set([t]) });
  assert.equal(res.hits[0].key, 0xc936n);
});

test('finds puzzle #20 from scratch (~340k keys)', { timeout: 60_000 }, () => {
  const r = puzzleRange(20);
  const t = target(20);
  const res = searchRange(r.start, r.end, new Set([t]), { stopOn: new Set([t]) });
  assert.equal(res.hits[0].key, 0xd2c55n);
  assert.ok(res.keysPerSecond > 1000);
});
