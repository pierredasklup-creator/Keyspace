/**
 * Key math for Bitcoin puzzle hunting.
 * private key (bigint) -> compressed secp256k1 public key -> HASH160 -> P2PKH address.
 * Uses audited @noble libraries. No shortcuts, no fakes.
 */
import { secp256k1 } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export const Point = secp256k1.ProjectivePoint;
export type PointT = InstanceType<typeof Point>;
export const CURVE_N = secp256k1.CURVE.n;

/** Puzzle N's key lies in [2^(N-1), 2^N). Puzzle 1 is the special case [1, 2). */
export function puzzleRange(n: number): { start: bigint; end: bigint; size: bigint } {
  if (!Number.isInteger(n) || n < 1 || n > 256) throw new RangeError('puzzle must be 1..256');
  const start = 1n << BigInt(n - 1);
  const end = 1n << BigInt(n);
  return { start, end, size: end - start };
}

export function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

export function compressedPubKey(priv: bigint): Uint8Array {
  return Point.BASE.multiply(priv).toRawBytes(true);
}

export function pointToCompressed(p: PointT): Uint8Array {
  return p.toRawBytes(true);
}

export function privToHash160(priv: bigint): Uint8Array {
  return hash160(compressedPubKey(priv));
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58check(payload: Uint8Array): string {
  const check = sha256(sha256(payload)).subarray(0, 4);
  const bytes = new Uint8Array(payload.length + 4);
  bytes.set(payload);
  bytes.set(check, payload.length);
  let x = BigInt('0x' + (bytesToHex(bytes) || '0'));
  let out = '';
  while (x > 0n) { out = B58[Number(x % 58n)] + out; x /= 58n; }
  for (const b of bytes) { if (b === 0) out = '1' + out; else break; }
  return out;
}

export function base58checkDecode(addr: string): Uint8Array {
  let x = 0n;
  for (const c of addr) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error('bad base58 char');
    x = x * 58n + BigInt(i);
  }
  let hex = x.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let lead = 0;
  for (const c of addr) { if (c === '1') lead++; else break; }
  const body = hexToBytes(hex);
  const bytes = new Uint8Array(lead + body.length);
  bytes.set(body, lead);
  const payload = bytes.subarray(0, bytes.length - 4);
  const check = sha256(sha256(payload)).subarray(0, 4);
  if (bytesToHex(check) !== bytesToHex(bytes.subarray(bytes.length - 4))) throw new Error('bad checksum');
  return payload;
}

/** P2PKH address (version 0x00) for a HASH160. */
export function hash160ToAddress(h160: Uint8Array): string {
  const p = new Uint8Array(21);
  p.set(h160, 1);
  return base58check(p);
}

export function addressToHash160(addr: string): Uint8Array {
  const p = base58checkDecode(addr);
  if (p.length !== 21 || p[0] !== 0x00) throw new Error('not a P2PKH mainnet address');
  return p.subarray(1);
}

export function privToAddress(priv: bigint): string {
  return hash160ToAddress(privToHash160(priv));
}

export { bytesToHex, hexToBytes };
