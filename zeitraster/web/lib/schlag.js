// Rudimentäres Schlagzeug: 0 Becken/Hi-Hat, 1 Snare, 2 Tom, 3 Bassdrum. Erkennen, aus der Aufnahme schneiden, künstlich erzeugen.
(() => {
  const N = 1024, H = 256, TAU = 2 * Math.PI, win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(TAU * i / N));
  function fft(re, im) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let s = 2; s <= n; s <<= 1) { const h = s >> 1; for (let k = 0; k < h; k++) { const c = Math.cos(TAU * k / s), w = -Math.sin(TAU * k / s); for (let i = k; i < n; i += s) { const b = i + h, x = re[b] * c - im[b] * w, y = re[b] * w + im[b] * c; re[b] = re[i] - x; im[b] = im[i] - y; re[i] += x; im[i] += y; } } } }
  const BAND = [[7000, 16000], [1200, 6500], [90, 260], [35, 95]];
  // Energiezuwachs je Band und Zeitschritt; dicht: Anteil der Frequenzen, die gleichzeitig zulegen (Geräusch statt Ton)
  async function flux(buf, prog) {
    const sr = buf.sampleRate, L = buf.length, a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a, T = Math.ceil(L / H), f = BAND.map(() => new Float32Array(T)), dense = BAND.map(() => new Float32Array(T)), re = new Float64Array(N), im = new Float64Array(N), M = N / 2;
    const rng = BAND.map(([x, y]) => [Math.max(1, Math.round(x * N / sr)), Math.min(M - 1, Math.max(Math.round(x * N / sr) + 1, Math.round(y * N / sr)))]); let pr = new Float32Array(M), q = new Float32Array(M), p2 = new Float32Array(M), last = performance.now();
    for (let t = 0; t < T; t++) { const o = t * H - M; for (let i = 0; i < N; i++) { const p = o + i; re[i] = p >= 0 && p < L ? (a[p] + b[p]) * 0.5 * win[i] : 0; im[i] = 0; } fft(re, im);
      const c = new Float32Array(M); for (let k = 0; k < M; k++) c[k] = Math.hypot(re[k], im[k]);
      rng.forEach(([x, y], i) => { let s = 0, d = 0; for (let k = x; k <= y; k++) { const z = c[k] - Math.max(pr[k], p2[k]); if (z > 0) { s += z; if (c[k] > 2 * Math.max(pr[k], p2[k]) + 0.02) d++; } } f[i][t] = s / Math.sqrt(y - x + 1); dense[i][t] = d / (y - x + 1); });
      p2 = pr; pr = c; if (!(t & 63) && performance.now() - last > 40) { if (prog && prog(t / T) === false) return null; await new Promise(r => setTimeout(r)); last = performance.now(); } }
    return { f, dense, T, sec: H / sr };
  }
  function peaks(x, sec) { const T = x.length, mx = x.reduce((a, b) => Math.max(a, b), 0), W = Math.round(0.4 / sec), G = Math.round(0.03 / sec), out = []; if (mx < 0.05) return out; let run = 0; const sum = new Float64Array(T + 1); for (let i = 0; i < T; i++) sum[i + 1] = sum[i] + x[i];
    for (let i = 0; i < T; i++) { const a = Math.max(0, i - W), b = Math.min(T, i + W), m = (sum[b] - sum[a]) / (b - a); if (x[i] < 0.13 * mx || x[i] < 3 * m) continue; let top = true; for (let j = Math.max(0, i - G); j <= Math.min(T - 1, i + G); j++) if (x[j] > x[i] || x[j] === x[i] && j < i) { top = false; break; } if (top) out.push({ i, v: x[i] / mx }); } return out; }
  async function detect(buf, prog) { // -> [{t, k, v}]
    const F = await flux(buf, prog); if (!F) return null; const { f, dense, sec } = F, near = (l, i, w = 0.035) => l.find(p => Math.abs(p.i - i) * sec < w), D = (b, i) => { let m = 0; for (let j = Math.max(0, i - 2); j <= Math.min(F.T - 1, i + 2); j++) m = Math.max(m, dense[b][j]); return m; }, E = (b, i) => { let m = 0; for (let j = Math.max(0, i - 3); j <= Math.min(F.T - 1, i + 3); j++) m = Math.max(m, f[b][j]); return m; };
    const hi = peaks(f[0], sec).filter(p => D(0, p.i) > 0.45), mid = peaks(f[1], sec).filter(p => D(1, p.i) > 0.5), low = peaks(f[3], sec), out = [], add = (p, k) => out.push({ t: Math.max(0, p.i * sec), k, v: Math.max(0.3, Math.min(1, Math.sqrt(p.v))) });
    const snare = mid.filter(p => p.v > 0.25 && E(1, p.i) > 0.5 * E(0, p.i)); snare.forEach(p => add(p, 1));
    // Bassdrum: tiefer Schlag, der rasch abfällt (ein Basston hält an)
    const a = buf.getChannelData(0), sr = buf.sampleRate, lowE = (t0, t1) => { let y = 0, s = 0, n = 0; const c = 1 - Math.exp(-TAU * 110 / sr); for (let i = Math.max(0, Math.round((t0 - 0.02) * sr)), e = Math.min(a.length, Math.round(t1 * sr)); i < e; i++) { y += c * (a[i] - y); if (i > t0 * sr) { s += y * y; n++; } } return s / Math.max(1, n); };
    low.filter(p => p.v > 0.2).forEach(p => { const t = p.i * sec; if (Math.min(lowE(t + 0.14, t + 0.2), lowE(t + 0.22, t + 0.3)) < 0.25 * lowE(t, t + 0.08)) add(p, 3); });
    hi.filter(p => !near(snare, p.i)).forEach(p => add(p, 0)); return out.sort((x, y) => x.t - y.t);
  }
  // Klang eines Schlags aus der Aufnahme: die Stelle mit dem stärksten Einsatz im passenden Band
  async function kit(buf) {
    const F = await flux(buf), sr = buf.sampleRate, nc = Math.min(2, buf.numberOfChannels), len = [0.12, 0.2, 0.28, 0.28], cut = [[6000, 0], [180, 0], [70, 900], [0, 160]], res = [];
    for (let k = 0; k < 4; k++) { let bi = 0, bv = -1; for (let i = 0; i < F.T; i++) { const v = F.f[k][i] * (0.3 + F.dense[k][i]); if (v > bv) { bv = v; bi = i; } }
      const n = Math.round(len[k] * sr), at = Math.max(0, Math.min(buf.length - n, Math.round(bi * F.sec * sr - 0.006 * sr))), c = new OfflineAudioContext(nc, n, sr), s = c.createBufferSource(); s.buffer = buf; let node = s;
      for (const [f, type] of [[cut[k][0], 'highpass'], [cut[k][1], 'lowpass']]) if (f) for (let j = 0; j < 2; j++) { const q = c.createBiquadFilter(); q.type = type; q.frequency.value = f; node.connect(q); node = q; }
      const g = c.createGain(); g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(1, 0.002); g.gain.setTargetAtTime(0, len[k] * 0.35, len[k] * 0.15); node.connect(g).connect(c.destination); s.start(0, at / sr); const o = await c.startRendering(), x = [...Array(nc)].map((_, i) => o.getChannelData(i)); let pk = 1e-6; for (const d of x) for (const v of d) pk = Math.max(pk, Math.abs(v)); for (const d of x) for (let i = 0; i < n; i++) d[i] /= pk; x.pk = pk; res.push(x); }
    return res;
  }
  let noise = null;
  function play(ctx, out, k, at, v) { // künstlicher Schlag
    if (!noise || noise.sampleRate !== ctx.sampleRate) { noise = new AudioBuffer({ length: ctx.sampleRate >> 1, sampleRate: ctx.sampleRate }); const d = noise.getChannelData(0); let s = 1; for (let i = 0; i < d.length; i++) { s = s * 16807 % 2147483647; d[i] = s / 1073741823 - 1; } }
    const env = (a, d) => { const g = ctx.createGain(); g.gain.setValueAtTime(a * v, at); g.gain.exponentialRampToValueAtTime(0.0005, at + d); g.connect(out); return g; }, hiss = (a, d, f) => { const s = ctx.createBufferSource(), q = ctx.createBiquadFilter(); s.buffer = noise; q.type = 'highpass'; q.frequency.value = f; s.connect(q).connect(env(a, d)); s.start(at); s.stop(at + d); }, drum = (a, d, f, g) => { const o = ctx.createOscillator(); o.frequency.setValueAtTime(f, at); o.frequency.exponentialRampToValueAtTime(g, at + d * 0.5); o.connect(env(a, d)); o.start(at); o.stop(at + d); };
    if (k === 0) hiss(0.25, 0.07, 7000); else if (k === 1) { hiss(0.4, 0.17, 1500); drum(0.35, 0.1, 220, 170); } else if (k === 2) drum(0.6, 0.28, 170, 100); else drum(0.9, 0.25, 130, 45);
  }
  const GM = p => p === 35 || p === 36 ? 3 : p >= 37 && p <= 40 ? 1 : [41, 43, 45, 47, 48, 50].includes(p) ? 2 : 0;
  window.Schlag = { detect, kit, play, GM, MIDI: [42, 38, 45, 36], NAME: ['Hi-Hat', 'Snare', 'Tom', 'Bassdrum'] };
})();
