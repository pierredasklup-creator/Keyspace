// The #66 front-run, told in four scroll beats, then the KEYSPACE private path.
import { fitCanvas, clamp, smooth, lerp, ease } from './gl.js';
import { rng } from './data.js';

const PUBKEY66 = '024ee2be2d4e9f92d2f5a4a03058617dc45befe22938feed5b7a6b7282dd74cbdd';

export function initHeist({ reduced, sound }) {
  const sec = document.getElementById('heist');
  const cv = document.getElementById('heist-cv');
  const c = cv.getContext('2d');
  const beats = [...document.querySelectorAll('.hbeat')];
  let target = 0, q = 0, visible = false, lastBeat = -1;

  const R = rng(66);
  const pool = Array.from({ length: 90 }, () => ({ a: R() * Math.PI * 2, r: Math.sqrt(R()), s: 0.5 + R(), sp: 0.2 + R() * 0.6 }));
  const bots = Array.from({ length: 46 }, () => ({ a: R() * Math.PI * 2, d: 1.4 + R() * 1.6, s: R(), j: R() }));

  function layout(w, h) {
    const portrait = w / h < 0.95;
    if (portrait) {
      const y = h * 0.3;
      return { portrait, F: [w * 0.13, y], M: [w * 0.5, y], B: [w * 0.86, y], r: Math.min(w * 0.2, h * 0.11) };
    }
    const x0 = w * 0.47;
    return { portrait, F: [x0 + 20, h * 0.5], M: [x0 + (w - x0) * 0.45, h * 0.45], B: [w * 0.87, h * 0.5], r: Math.min(h * 0.25, (w - x0) * 0.22) };
  }
  const mix2 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

  function glow(x, y, r, col, a = 1) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col.replace('A', a)); g.addColorStop(1, col.replace('A', 0));
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }
  const GOLD = 'rgba(243,197,94,A)', RED = 'rgba(255,90,70,A)', CYAN = 'rgba(140,242,228,A)', VEL = 'rgba(242,231,210,A)';

  function node(x, y, label, sub, dpr, col = VEL) {
    c.fillStyle = 'rgba(242,231,210,.9)';
    c.font = `600 ${13 * dpr}px Manrope, sans-serif`;
    c.textAlign = 'center';
    c.fillText(label, x, y + 44 * dpr);
    if (sub) { c.fillStyle = 'rgba(242,231,210,.5)'; c.font = `${12 * dpr}px Manrope, sans-serif`; c.fillText(sub, x, y + 62 * dpr); }
    c.textAlign = 'left';
  }
  function lantern(x, y, dpr, t) {
    glow(x, y, 46 * dpr, GOLD, 0.35 + 0.1 * Math.sin(t * 3));
    c.strokeStyle = 'rgba(243,197,94,.95)'; c.lineWidth = 1.5 * dpr;
    c.beginPath(); c.roundRect(x - 10 * dpr, y - 14 * dpr, 20 * dpr, 26 * dpr, 4 * dpr); c.stroke();
    c.beginPath(); c.moveTo(x - 6 * dpr, y - 18 * dpr); c.lineTo(x + 6 * dpr, y - 18 * dpr); c.stroke();
    c.beginPath(); c.arc(x, y - 22 * dpr, 4 * dpr, Math.PI, 0); c.stroke();
    glow(x, y, 7 * dpr, 'rgba(255,240,200,A)', 1);
  }
  function block(x, y, dpr, t, fill, label) {
    const s = 26 * dpr;
    c.save(); c.translate(x, y);
    c.strokeStyle = 'rgba(242,231,210,.8)'; c.lineWidth = 1.4 * dpr;
    // isometric cube
    c.beginPath(); c.moveTo(0, -s); c.lineTo(s, -s / 2); c.lineTo(0, 0); c.lineTo(-s, -s / 2); c.closePath();
    c.fillStyle = fill ? fill.replace('A', 0.55) : 'rgba(242,231,210,.06)'; c.fill(); c.stroke();
    c.beginPath(); c.moveTo(-s, -s / 2); c.lineTo(-s, s / 2); c.lineTo(0, s); c.lineTo(0, 0); c.closePath();
    c.fillStyle = fill ? fill.replace('A', 0.3) : 'rgba(242,231,210,.03)'; c.fill(); c.stroke();
    c.beginPath(); c.moveTo(s, -s / 2); c.lineTo(s, s / 2); c.lineTo(0, s); c.lineTo(0, 0); c.closePath();
    c.fillStyle = fill ? fill.replace('A', 0.18) : 'rgba(242,231,210,.02)'; c.fill(); c.stroke();
    c.restore();
    if (fill) glow(x, y, 70 * dpr, fill, 0.25);
    if (label) {
      c.font = `600 ${13 * dpr}px "JetBrains Mono", monospace`;
      c.fillStyle = fill ? fill.replace('A', 1) : '#fff';
      c.textAlign = 'center';
      c.fillText(label, Math.min(x, cv.width - c.measureText(label).width / 2 - 8 * dpr), y - 44 * dpr);
      c.textAlign = 'left';
    }
  }

  function draw(t) {
    fitCanvas(cv, 2);
    const w = cv.width, h = cv.height, dpr = w / cv.clientWidth;
    const L = layout(w, h);
    c.fillStyle = '#0a0408'; c.fillRect(0, 0, w, h);
    const bgG = c.createRadialGradient(L.M[0], L.M[1], 0, L.M[0], L.M[1], Math.max(w, h) * 0.7);
    bgG.addColorStop(0, 'rgba(60,18,32,.55)'); bgG.addColorStop(1, 'rgba(10,4,8,0)');
    c.fillStyle = bgG; c.fillRect(0, 0, w, h);

    const b0 = smooth(0.02, 0.2, q);          // claim travels into mempool
    const b1 = smooth(0.27, 0.45, q);         // pubkey revealed
    const b2 = smooth(0.5, 0.72, q);          // bots swarm + replace
    const b3 = smooth(0.77, 0.95, q);         // private tunnel
    const dim = 1 - b3 * 0.55;

    // paths
    c.setLineDash([4 * dpr, 6 * dpr]);
    c.strokeStyle = `rgba(242,231,210,${0.18 * dim})`; c.lineWidth = dpr;
    c.beginPath(); c.moveTo(...L.F); c.lineTo(...L.M); c.lineTo(...L.B); c.stroke();
    c.setLineDash([]);

    // mempool
    c.globalAlpha = dim;
    c.strokeStyle = 'rgba(242,231,210,.25)'; c.lineWidth = dpr;
    c.beginPath(); c.arc(L.M[0], L.M[1], L.r, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(L.M[0], L.M[1], L.r * 1.06, 0, Math.PI * 2); c.strokeStyle = 'rgba(242,231,210,.08)'; c.stroke();
    for (const p of pool) {
      const a = p.a + t * p.sp * 0.15;
      const x = L.M[0] + Math.cos(a) * p.r * L.r * 0.92, y = L.M[1] + Math.sin(a) * p.r * L.r * 0.92;
      c.fillStyle = 'rgba(242,231,210,.35)'; c.fillRect(x, y, 2 * dpr * p.s, 2 * dpr * p.s);
    }
    c.fillStyle = 'rgba(242,231,210,.55)';
    c.font = `italic ${15 * dpr}px "IM Fell English", Georgia, serif`;
    c.textAlign = 'center';
    c.fillText('the mempool · public waiting room', L.M[0], L.M[1] - L.r - 14 * dpr);
    c.textAlign = 'left';
    c.globalAlpha = 1;

    // finder & miner
    lantern(L.F[0], L.F[1], dpr, t);
    node(L.F[0], L.F[1], 'The finder', L.portrait ? '' : 'knows the key to #66', dpr);
    const stolen = b2 > 0.85 && b3 < 0.5;
    block(L.B[0], L.B[1], dpr, t, b3 > 0.85 ? CYAN : stolen ? RED : null, b3 > 0.85 ? 'prize → crew vault' : stolen ? '5.94 BTC → bot' : '');
    node(L.B[0], L.B[1], 'Miner', L.portrait ? '' : (b3 > 0.85 ? 'block mined, privately' : 'next block'), dpr);

    // finder's claim packet
    const pk = mix2(L.F, L.M, ease.inOut(b0));
    const jitter = b0 >= 1 ? [Math.cos(t * 1.3) * 6 * dpr, Math.sin(t * 1.7) * 6 * dpr] : [0, 0];
    const px = pk[0] + jitter[0], py = pk[1] + jitter[1];
    const lost = b2 > 0.75;
    if (b3 < 0.98) {
      c.globalAlpha = dim;
      glow(px, py, 26 * dpr, lost ? 'rgba(120,100,90,A)' : GOLD, 0.7);
      c.fillStyle = lost ? '#6d5f58' : '#ffdf91';
      c.beginPath(); c.roundRect(px - 13 * dpr, py - 9 * dpr, 26 * dpr, 18 * dpr, 3 * dpr); c.fill();
      c.fillStyle = '#2a1406'; c.font = `700 ${10 * dpr}px Manrope, sans-serif`; c.textAlign = 'center';
      c.fillText(lost ? 'gone' : 'claim', px, py + 3.5 * dpr); c.textAlign = 'left';
      if (b0 > 0.05 && b0 < 1) { c.fillStyle = 'rgba(242,231,210,.7)'; c.font = `${12 * dpr}px "JetBrains Mono", monospace`; c.fillText('fee 0.00026 BTC', px + 18 * dpr, py - 14 * dpr); }
      c.globalAlpha = 1;
    }

    // pubkey reveal
    if (b1 > 0 && b3 < 0.6) {
      const a = b1 * (1 - smooth(0.4, 0.6, b3)) * dim;
      c.globalAlpha = a;
      const n = Math.floor(PUBKEY66.length * b1);
      const txt = PUBKEY66.slice(0, n);
      c.font = `${11 * dpr}px "JetBrains Mono", monospace`;
      const tw = L.portrait ? c.measureText(PUBKEY66.slice(0, 33)).width : Math.min(c.measureText(PUBKEY66).width, w * 0.42);
      let tx = L.portrait ? L.M[0] - tw / 2 : L.M[0] - tw / 2, ty = L.M[1] + L.r + 30 * dpr;
      if (L.portrait) ty = L.M[1] + L.r + 22 * dpr;
      c.fillStyle = 'rgba(243,197,94,.95)';
      c.fillText('public key exposed:', tx, ty);
      c.fillStyle = 'rgba(242,231,210,.8)';
      const lines = L.portrait ? [txt.slice(0, 33), txt.slice(33)] : [txt];
      lines.forEach((s, i) => c.fillText(s, tx, ty + (18 + i * 16) * dpr));
      // difficulty collapse bar
      const by = ty + (L.portrait ? 58 : 42) * dpr;
      const full = tw;
      c.fillStyle = 'rgba(242,231,210,.12)'; c.fillRect(tx, by, full, 6 * dpr);
      const shrink = lerp(1, 0.04, smooth(0.3, 1, b1));
      c.fillStyle = shrink > 0.5 ? 'rgba(243,197,94,.9)' : 'rgba(255,90,70,.95)';
      c.fillRect(tx, by, full * shrink, 6 * dpr);
      c.fillStyle = 'rgba(242,231,210,.7)'; c.font = `${12 * dpr}px Manrope, sans-serif`;
      c.fillText(shrink > 0.5 ? 'work left: 2⁶⁵ guesses' : 'work left: ~2³³ steps · seconds for a bot', tx, by + 22 * dpr);
      c.globalAlpha = 1;
    }

    // bots
    if (b2 > 0 || (b3 > 0 && b3 < 1)) {
      const swarm = b2;
      for (let i = 0; i < bots.length; i++) {
        const B = bots[i];
        const conv = clamp(swarm * 1.6 - B.s * 0.6);
        const orbit = L.r * lerp(B.d * 1.3, 0.25 + B.j * 0.2, ease.out(conv));
        const a = B.a + t * (0.6 + B.j) * (b3 > 0 ? 0.3 : 1);
        const x = L.M[0] + Math.cos(a) * orbit, y = L.M[1] + Math.sin(a) * orbit;
        c.globalAlpha = clamp(swarm * 2) * (b3 > 0.5 ? 0.45 : 1);
        glow(x, y, 9 * dpr, RED, 0.6);
        c.fillStyle = '#ff7a66'; c.beginPath(); c.arc(x, y, 2.2 * dpr, 0, Math.PI * 2); c.fill();
      }
      c.globalAlpha = 1;
      // replacement transactions racing to the miner
      if (b2 > 0.45 && b3 < 0.3) {
        for (let k = 0; k < 3; k++) {
          const s = clamp((b2 - 0.45 - k * 0.07) / 0.35);
          if (s <= 0) continue;
          const p = mix2(L.M, L.B, ease.inOut(s));
          const off = (k - 1) * 14 * dpr;
          glow(p[0], p[1] + off, 22 * dpr, RED, 0.8);
          c.fillStyle = '#ff5a46';
          c.beginPath(); c.roundRect(p[0] - 12 * dpr, p[1] + off - 8 * dpr, 24 * dpr, 16 * dpr, 3 * dpr); c.fill();
          if (k === 0 && s < 1) { c.fillStyle = 'rgba(255,170,150,.95)'; c.font = `${12 * dpr}px "JetBrains Mono", monospace`; c.fillText('fee 0.00076 BTC', p[0] + 16 * dpr, p[1] - 14 * dpr); }
        }
      }
    }

    // private tunnel
    if (b3 > 0) {
      const ctrl = L.portrait ? [L.M[0], L.M[1] + L.r * 2.6] : [L.M[0], L.M[1] + L.r * 2.3];
      const bez = (s) => {
        const u = 1 - s;
        return [u * u * L.F[0] + 2 * u * s * ctrl[0] + s * s * L.B[0], u * u * L.F[1] + 2 * u * s * ctrl[1] + s * s * L.B[1]];
      };
      const draw = smooth(0, 0.45, b3);
      c.lineCap = 'round';
      for (const [lw, a] of [[18, 0.08], [9, 0.16], [2.2, 0.9]]) {
        c.strokeStyle = `rgba(140,242,228,${a})`; c.lineWidth = lw * dpr;
        c.beginPath();
        for (let i = 0; i <= 60 * draw; i++) { const p = bez(i / 60); i ? c.lineTo(...p) : c.moveTo(...p); }
        c.stroke();
      }
      // flow dashes
      c.setLineDash([3 * dpr, 12 * dpr]); c.lineDashOffset = -t * 40 * dpr;
      c.strokeStyle = 'rgba(220,255,250,.8)'; c.lineWidth = 1.2 * dpr;
      c.beginPath();
      for (let i = 0; i <= 60 * draw; i++) { const p = bez(i / 60); i ? c.lineTo(...p) : c.moveTo(...p); }
      c.stroke(); c.setLineDash([]);
      const s = smooth(0.4, 0.92, b3);
      if (s > 0 && s < 1) {
        const p = bez(ease.inOut(s));
        glow(p[0], p[1], 30 * dpr, CYAN, 0.9);
        c.fillStyle = '#c9fff7';
        c.beginPath(); c.roundRect(p[0] - 14 * dpr, p[1] - 10 * dpr, 28 * dpr, 20 * dpr, 6 * dpr); c.fill();
        c.strokeStyle = '#0a3b36'; c.lineWidth = 1.5 * dpr;
        c.beginPath(); c.arc(p[0], p[1] - 3 * dpr, 4 * dpr, Math.PI, 0); c.stroke();
        c.fillStyle = '#0a3b36'; c.fillRect(p[0] - 5 * dpr, p[1] - 2 * dpr, 10 * dpr, 7 * dpr);
      }
      const mid = bez(0.5);
      c.globalAlpha = smooth(0.1, 0.4, b3);
      c.fillStyle = 'rgba(140,242,228,.95)';
      c.font = `italic ${16 * dpr}px "IM Fell English", Georgia, serif`;
      c.textAlign = 'center';
      c.fillText('sealed · straight to a miner', mid[0], mid[1] + 30 * dpr);
      c.textAlign = 'left';
      c.globalAlpha = 1;
    }
  }

  function onScroll() {
    const r = sec.getBoundingClientRect();
    target = clamp(-r.top / Math.max(1, sec.offsetHeight - innerHeight));
  }
  function setBeat() {
    const b = q < 0.24 ? 0 : q < 0.48 ? 1 : q < 0.75 ? 2 : 3;
    if (b !== lastBeat) {
      beats.forEach((el, i) => el.classList.toggle('on', i === b));
      if (lastBeat !== -1) sound.cue(b === 2 ? 'alarm' : b === 3 ? 'seal' : 'tick');
      lastBeat = b;
    }
  }
  if (reduced) {
    beats.forEach((el) => el.classList.add('on'));
    const once = () => { q = 0.97; draw(4); };
    once();
    addEventListener('resize', once);
    return;
  }
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; }, { rootMargin: '60px' }).observe(sec);
  onScroll(); q = target;
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (!visible) return;
    q += (target - q) * 0.09;
    draw(now / 1000);
    setBeat();
  };
  requestAnimationFrame(loop);
}
