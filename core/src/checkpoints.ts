/**
 * Proof of honest search ("checkpoints").
 *
 * For each chunk the coordinator secretly picks k keys inside it, derived from a
 * secret epoch seed: key_i = chunkStart + HMAC(seed, puzzle|chunk|i) mod chunkLen.
 * The worker is handed only their HASH160 fingerprints, shuffled. HASH160 can't be
 * reversed, so the only way to learn which keys they are is to actually search the
 * chunk. The worker must return all k private keys.
 *
 * A worker who skips a fraction f of the chunk passes with probability (1-f)^k.
 * k = 16 and skipping half the work: 0.0015% chance of getting away with it.
 *
 * Accountability for the coordinator: it publishes sha256(seed) on chain at the
 * start of an epoch and reveals the seed afterwards, so anyone can recompute every
 * checkpoint and confirm nobody was framed or slashed unfairly.
 */
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { privToHash160 } from './keys.ts';
import type { Chunk } from './allocator.ts';

export interface CheckpointTask { puzzle: number; chunk: bigint; fingerprints: string[] }
export interface CheckpointProof { puzzle: number; chunk: bigint; keys: bigint[] }

function toBig(b: Uint8Array): bigint {
  let v = 0n;
  for (const x of b) v = (v << 8n) | BigInt(x);
  return v;
}

export function seedCommitment(seed: Uint8Array): string {
  return bytesToHex(sha256(seed));
}

export function checkpointKeys(seed: Uint8Array, puzzle: number, chunk: Chunk, k: number): bigint[] {
  const len = chunk.end - chunk.start;
  if (BigInt(k) > len) throw new RangeError('more checkpoints than keys in chunk');
  const out: bigint[] = [];
  const seen = new Set<bigint>();
  let ctr = 0;
  while (out.length < k) {
    const mac = hmac(sha256, seed, utf8ToBytes(`keyspace/v1|${puzzle}|${chunk.index}|${ctr++}`));
    const key = chunk.start + (toBig(mac) % len);
    if (!seen.has(key)) { seen.add(key); out.push(key); }
  }
  return out;
}

/** What the coordinator sends a worker: fingerprints only, sorted (order leaks nothing). */
export function makeTask(seed: Uint8Array, puzzle: number, chunk: Chunk, k: number): CheckpointTask {
  const fps = checkpointKeys(seed, puzzle, chunk, k).map((x) => bytesToHex(privToHash160(x))).sort();
  return { puzzle, chunk: chunk.index, fingerprints: fps };
}

export type Verdict = { ok: true } | { ok: false; reason: string; missing: number };

/** Coordinator-side check. Pure function of the seed, so anyone can re-run it after reveal. */
export function verifyProof(seed: Uint8Array, chunk: Chunk, k: number, proof: CheckpointProof): Verdict {
  if (proof.chunk !== chunk.index) return { ok: false, reason: 'wrong chunk', missing: k };
  const expected = new Set(checkpointKeys(seed, proof.puzzle, chunk, k).map(String));
  const got = new Set(proof.keys.map(String));
  for (const key of proof.keys) {
    if (key < chunk.start || key >= chunk.end) return { ok: false, reason: 'key outside chunk', missing: k };
  }
  let missing = 0;
  for (const e of expected) if (!got.has(e)) missing++;
  if (missing) return { ok: false, reason: `missing ${missing}/${k} checkpoints`, missing };
  if (got.size !== expected.size) return { ok: false, reason: 'extra keys submitted', missing: 0 };
  return { ok: true };
}

/** Chance a cheater who skipped fraction f of a chunk still passes k checkpoints. */
export function cheatPassProbability(skipFraction: number, k: number): number {
  return Math.pow(1 - skipFraction, k);
}
