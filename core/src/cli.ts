#!/usr/bin/env node
/**
 * KEYSPACE CPU client (reference implementation).
 *
 *   node src/cli.ts find <puzzle>            brute-force a (solved, small) puzzle's whole range
 *   node src/cli.ts crew <puzzle> [workers]  run a full simulated crew: allocator -> checkpoints
 *                                            -> real search -> proof verification -> find
 */
import { addressToHash160, bytesToHex, puzzleRange, privToAddress } from './keys.ts';
import { searchRange } from './search.ts';
import { ChunkAllocator } from './allocator.ts';
import { makeTask, verifyProof, seedCommitment } from './checkpoints.ts';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const puzzles: { n: number; addr: string }[] = JSON.parse(readFileSync(new URL('../data/puzzles.json', import.meta.url), 'utf8'));
const [cmd, nArg, wArg] = process.argv.slice(2);
const n = Number(nArg);
const p = puzzles.find((x) => x.n === n);
if (!p || !['find', 'crew'].includes(cmd)) {
  console.log('usage: node src/cli.ts find <1-32> | crew <1-32> [workers]');
  process.exit(1);
}
if (n > 32) { console.log('refusing: puzzles above #32 take far too long for a demo on one CPU.'); process.exit(1); }
const target = bytesToHex(addressToHash160(p.addr));
const r = puzzleRange(n);
console.log(`Puzzle #${n}  ${p.addr}\nRange   0x${r.start.toString(16)} .. 0x${(r.end - 1n).toString(16)}  (${r.size.toLocaleString()} keys)`);

if (cmd === 'find') {
  const res = searchRange(r.start, r.end, new Set([target]), { stopOn: new Set([target]) });
  const hit = res.hits[0];
  console.log(hit ? `FOUND  key 0x${hit.key.toString(16)} -> ${privToAddress(hit.key)}` : 'not found (?)');
  console.log(`${res.checked.toLocaleString()} keys in ${(res.elapsedMs / 1000).toFixed(2)}s  (${Math.round(res.keysPerSecond).toLocaleString()} keys/s)`);
} else {
  const workers = Array.from({ length: Number(wArg ?? 4) }, (_, i) => `worker-${i + 1}`);
  const seed = randomBytes(32);
  console.log(`Epoch seed commitment (published on chain): ${seedCommitment(seed)}`);
  const chunkBits = Math.max(8, n - 7);
  const alloc = new ChunkAllocator({ start: r.start, end: r.end, chunkBits, seed: 'crew-demo' });
  const K = 8;
  const t0 = performance.now();
  let found: { key: bigint; by: string } | null = null;
  let round = 0;
  while (!found) {
    for (const w of workers) {
      const lease = alloc.lease(w);
      if (!lease) break;
      const task = makeTask(seed, n, lease, K);
      const fp = new Set(task.fingerprints);
      const all = new Set([...fp, target]);
      const res = searchRange(lease.start, lease.end, all);
      const proofKeys = res.hits.filter((h) => fp.has(h.hash160)).map((h) => h.key);
      const v = verifyProof(seed, lease, K, { puzzle: n, chunk: lease.index, keys: proofKeys });
      if (!v.ok) { alloc.release(lease.index); console.log(`  ${w} chunk ${lease.index} REJECTED: ${v.reason}`); continue; }
      alloc.complete(lease.index, w);
      const win = res.hits.find((h) => h.hash160 === target);
      if (win) { found = { key: win.key, by: w }; break; }
    }
    round++;
    const s = alloc.stats();
    process.stdout.write(`\r  round ${round}: ${s.searchedChunks}/${s.totalChunks} chunks proven (${(s.fractionSearched * 100).toFixed(1)}%)   `);
    if (alloc.stats().searchedChunks === alloc.totalChunks && !found) break;
  }
  console.log();
  if (found) console.log(`FOUND by ${found.by}: key 0x${found.key.toString(16)} -> ${privToAddress(found.key)}  in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  else console.log('Range exhausted without a hit (should never happen for a real puzzle).');
}
