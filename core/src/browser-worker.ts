/**
 * Browser miner (WebWorker). Really derives keys and checks them against the
 * real target HASH160. On an open puzzle the odds are astronomically against you;
 * it's here for honesty and for the glowing scanner on the map.
 */
import { searchRange } from './search.ts';
import { bytesToHex, hash160ToAddress, hexToBytes, addressToHash160 } from './keys.ts';

let running = false;
self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'stop') { running = false; return; }
  if (m.type !== 'start') return;
  running = true;
  const target = new Set<string>([m.address ? bytesToHex(addressToHash160(m.address)) : m.target]);
  let from = BigInt(m.from);
  const to = BigInt(m.to);
  const step = 2048n;
  const loop = () => {
    if (!running || from >= to) { (self as any).postMessage({ type: 'done' }); return; }
    const end = from + step > to ? to : from + step;
    const t0 = performance.now();
    const samples: [string, string][] = [];
    const res = searchRange(from, end, target, { batch: 256, onProgress: (_c, k, h) => { samples.push([k.toString(16), hash160ToAddress(hexToBytes(h))]); } });
    (self as any).postMessage({ type: 'progress', from: from.toString(16), to: end.toString(16), checked: Number(res.checked), ms: performance.now() - t0, samples, hit: res.hits[0] ? res.hits[0].key.toString(16) : null });
    from = end;
    setTimeout(loop, 0);
  };
  loop();
};
export { bytesToHex };
