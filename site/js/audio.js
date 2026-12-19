// Sound design, off by default. Pure WebAudio synthesis, no files.
export function initSound() {
  const btn = document.getElementById('sound');
  let ac = null, master = null, on = false, drone = null;
  function start() {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    master = master || ac.createGain();
    master.gain.value = 0;
    master.connect(ac.destination);
    if (!drone) {
      drone = [];
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520; lp.Q.value = 0.6; lp.connect(master);
      for (const [f, g] of [[55, 0.05], [82.4, 0.03], [110.3, 0.02], [164.8, 0.012]]) {
        const o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = f;
        const lfo = ac.createOscillator(); lfo.frequency.value = 0.05 + Math.random() * 0.08;
        const lg = ac.createGain(); lg.gain.value = f * 0.004; lfo.connect(lg); lg.connect(o.frequency);
        const gn = ac.createGain(); gn.gain.value = g; o.connect(gn); gn.connect(lp);
        o.start(); lfo.start(); drone.push(o, lfo);
      }
    }
    ac.resume();
    master.gain.cancelScheduledValues(ac.currentTime);
    master.gain.setTargetAtTime(0.9, ac.currentTime, 0.8);
  }
  function stop() { if (master) master.gain.setTargetAtTime(0, ac.currentTime, 0.3); }
  function blip(freq, dur = 0.12, type = 'sine', vol = 0.06, slide = 0) {
    if (!on || !ac) return;
    const t = ac.currentTime;
    const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    const g = ac.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  btn.addEventListener('click', () => {
    on = !on;
    btn.setAttribute('aria-pressed', on);
    btn.setAttribute('aria-label', on ? 'Sound on. Turn sound off' : 'Sound off. Turn sound on');
    try { on ? start() : stop(); } catch { on = false; }
    if (on) blip(880, 0.25, 'sine', 0.05, 1.5);
  });
  // hover ticks on interactive things
  document.addEventListener('pointerover', (e) => {
    if (!on || e.pointerType !== 'mouse') return;
    if (e.target.closest && e.target.closest('.btn,.chip,.cell,.vault,nav a,.icon-btn')) blip(1800 + Math.random() * 300, 0.04, 'triangle', 0.018);
  });
  return {
    cue(kind) {
      if (kind === 'tick') blip(660, 0.15, 'sine', 0.04);
      else if (kind === 'chime') { blip(1318, 0.5, 'sine', 0.025); setTimeout(() => blip(1975, 0.6, 'sine', 0.018), 70); }
      else if (kind === 'alarm') { for (let i = 0; i < 4; i++) setTimeout(() => blip(220, 0.18, 'sawtooth', 0.025, 0.7), i * 120); }
      else if (kind === 'seal') { blip(392, 0.6, 'sine', 0.05, 2); setTimeout(() => blip(784, 0.9, 'sine', 0.03), 200); }
      else if (kind === 'key') blip(2400 + Math.random() * 800, 0.03, 'square', 0.006);
    },
    get on() { return on; },
  };
}
