// Baut Töne aus dem Audiomaterial der Aufnahme: passenden Ton heraussuchen, herauslösen, auf Tonhöhe und Länge bringen.
(() => {
  const TAU = 2 * Math.PI, hz = p => 440 * 2 ** ((p - 69) / 12), kits = {};
  function kit(N) {
    if (kits[N]) return kits[N];
    const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(TAU * i / N)), cs = new Float64Array(N / 2), sn = new Float64Array(N / 2), rev = new Uint32Array(N);
    for (let i = 0; i < N / 2; i++) { cs[i] = Math.cos(TAU * i / N); sn[i] = Math.sin(TAU * i / N); }
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 1, x = i; b < N; b <<= 1, x >>= 1) r = r << 1 | x & 1; rev[i] = r; }
    const fft = (re, im, inv) => {
      for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, st = N / s; for (let i = 0; i < N; i += s) for (let k = 0; k < h; k++) {
        const c = cs[k * st], w = inv ? sn[k * st] : -sn[k * st], a = i + k, b = a + h, x = re[b] * c - im[b] * w, y = re[b] * w + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y; } } };
    return kits[N] = { win, fft, re: new Float64Array(N), im: new Float64Array(N) };
  }
  let last = 0; const luft = async () => { if (performance.now() - last > 40) { await new Promise(r => setTimeout(r)); last = performance.now(); } };

  // buf: Aufnahme, notes: [[s, d, p, v], …] erkannte Töne darin
  function open(buf, notes) {
    const sr = buf.sampleRate, nc = Math.min(2, buf.numberOfChannels), chs = [...Array(nc)].map((_, c) => buf.getChannelData(c)), L = buf.length;
    const src = notes.map(([s, d, p, v]) => ({ s, d, p, v })).filter(n => n.s * sr < L - 200);
    for (const n of src) { let ov = 0; for (const m of src) if (m !== n) ov += Math.max(0, Math.min(n.s + n.d, m.s + m.d) - Math.max(n.s, m.s)); n.ov = ov / Math.max(0.05, n.d); }
    const med = a => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1] || 0; };

    // Tatsächliche Stimmung des Tons (die Erkennung kennt nur ganze Halbtöne)
    function tune(n) {
      if (n.f) return n.f; const len = Math.min(Math.round(Math.min(n.d, 0.5) * sr), 24000), o = Math.min(L - len, Math.round((n.s + Math.min(0.04, n.d * 0.2)) * sr)), f0 = hz(n.p), H = Math.max(1, Math.min(4, Math.floor(sr * 0.4 / f0)));
      const x = new Float32Array(len); for (let i = 0; i < len; i++) x[i] = (chs[0][o + i] + (nc > 1 ? chs[1][o + i] : 0)) * (0.5 - 0.5 * Math.cos(TAU * i / len));
      const pow = ct => { let sum = 0; for (let h = 1; h <= H; h++) { const w = TAU * h * f0 * 2 ** (ct / 1200) / sr, c = 2 * Math.cos(w); let a = 0, b = 0; for (let i = 0; i < len; i++) { const t = x[i] + c * a - b; b = a; a = t; } sum += Math.sqrt(Math.max(0, a * a + b * b - c * a * b)); } return sum; };
      let best = 0, bv = -1; for (let c = -50; c <= 50; c += 10) { const v = pow(c); if (v > bv) { bv = v; best = c; } }
      for (const st of [4, 1.5]) for (const c of [best - st, best + st]) { const v = pow(c); if (v > bv) { bv = v; best = c; } }
      return n.f = f0 * 2 ** (best / 1200);
    }
    // Teiltöne, auf denen gleichzeitig ein höherer Ton sitzt, auf das eigene Maß dämpfen (geschätzt aus den freien Nachbarn)
    function share(n, f0) {
      const K = Math.min(40, Math.floor(sr * 0.45 / f0)), g = new Float32Array(K + 1).fill(1), oth = src.filter(m => m !== n && Math.abs(m.p - n.p) > 0.5 && Math.min(n.s + n.d, m.s + m.d) - Math.max(n.s, m.s) > 0.04), hit = [false];
      for (let h = 1; h <= K; h++) hit[h] = oth.some(m => { const q = h * f0 / hz(m.p), k = Math.round(q); return k >= 1 && k < h && Math.abs(1200 * Math.log2(q / k)) < 45; });
      if (!hit.includes(true)) return g;
      const len = Math.min(Math.round(Math.min(n.d, 0.4) * sr), 16000), o = Math.max(0, Math.min(L - len, Math.round((n.s + n.d * 0.1) * sr))), M = [0];
      for (let h = 1; h <= K; h++) { const w = TAU * h * f0 / sr, c = 2 * Math.cos(w); let a = 0, b = 0; for (let i = 0; i < len; i++) { const t = (chs[0][o + i] + (nc > 1 ? chs[1][o + i] : 0)) * (0.5 - 0.5 * Math.cos(TAU * i / len)) + c * a - b; b = a; a = t; } M[h] = Math.sqrt(Math.max(1e-12, a * a + b * b - c * a * b)); }
      for (let h = 1; h <= K; h++) if (hit[h]) { let l = h - 1, u = h + 1; while (l > 0 && hit[l]) l--; while (u <= K && hit[u]) u++;
        const own = l < 1 ? M[h] : u > K ? M[l] * 0.7 ** (h - l) : M[l] * (M[u] / M[l]) ** ((h - l) / (u - l)); g[h] = Math.min(1, own / M[h]); }
      return g;
    }
    // Den Ton herauslösen: steht er allein, bleibt er unberührt, sonst bleiben nur seine Teiltöne
    function cut(n) {
      const a = Math.max(0, Math.round((n.s - 0.012) * sr)), len = Math.max(64, Math.min(L - a, Math.round((n.d + 0.03) * sr)));
      if (n.ov < 0.08) return chs.map(c => c.slice(a, a + len));
      const f0 = tune(n), N = n.p < 53 ? 8192 : 4096, { win, fft, re, im } = kit(N), H = N / 4, bin = sr / N, g = new Float32Array(N / 2 + 1), out = chs.map(() => new Float32Array(len)), sh = share(n, f0);
      for (let h = 1; h * f0 < sr / 2 && h <= 40; h++) { const f = h * f0, w = Math.max(1.6 * bin, f * 0.012); for (let k = Math.max(1, Math.floor((f - 2 * w) / bin)); k <= Math.min(N / 2, Math.ceil((f + 2 * w) / bin)); k++) { const d = Math.abs(k * bin - f) / w; g[k] = Math.max(g[k], (sh[h] ?? 1) * (d <= 1 ? 1 : d >= 2 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * (d - 1)))); } }
      for (let o = -N + H; o < len; o += H) {
        for (let i = 0; i < N; i++) { const p = a + o + i, ok = p >= 0 && p < L; re[i] = ok ? chs[0][p] * win[i] : 0; im[i] = ok && nc > 1 ? chs[1][p] * win[i] : 0; }
        fft(re, im, false); re[0] = im[0] = 0; for (let k = 1; k <= N / 2; k++) { re[k] *= g[k]; im[k] *= g[k]; if (k < N / 2) { re[N - k] *= g[k]; im[N - k] *= g[k]; } } fft(re, im, true);
        for (let i = Math.max(0, -o); i < N && o + i < len; i++) { const w = win[i] / (N * 1.5); out[0][o + i] += re[i] * w; if (nc > 1) out[1][o + i] += im[i] * w; } }
      return out;
    }
    const level = n => { if (n.rms != null) return n.rms; const x = n.x || cut(n), k = Math.min(x[0].length, Math.round(0.4 * sr)); let s = 0; for (const c of x) for (let i = 0; i < k; i++) s += c[i] * c[i]; return n.rms = Math.sqrt(s / k / nc) || 1e-6; };
    let norm = 0; const normal = () => norm || (norm = med([...src].sort((a, b) => a.ov - b.ov).slice(0, 12).map(level)));

    function pick(p) { let best = null, bv = Infinity;
      for (const n of src) { const v = Math.abs(n.p - p) + Math.min(4, n.ov) * 1.2 + (n.d < 0.12 ? 5 : n.d < 0.3 ? 1.5 : 0) + (1 - n.v) * 2; if (v < bv) { bv = v; best = n; } } return best; }

    function resample(x, r, n) { // liest r-mal so schnell
      const c0 = Math.min(1, 1 / r), W = Math.ceil(10 / c0), T = 256, tab = new Float32Array((W + 1) * T + 2); for (let i = 0; i < tab.length; i++) { const d = i / T, t = Math.PI * d * c0; tab[i] = d > W + 1 ? 0 : (t < 1e-9 ? 1 : Math.sin(t) / t) * (0.5 + 0.5 * Math.cos(Math.PI * d / (W + 1))) * c0; }
      return x.map(c => { const o = new Float32Array(n), E = c.length - 1; for (let i = 0; i < n; i++) { const q = i * r, x0 = Math.floor(q); let s = 0; for (let j = Math.max(0, x0 - W + 1), e = Math.min(E, x0 + W); j <= e; j++) { const d = Math.abs(q - j) * T, k = d | 0; s += c[j] * (tab[k] + (tab[k + 1] - tab[k]) * (d - k)); } o[i] = s; } return o; });
    }
    // Länger machen: Anschlag bleibt, der Klang danach wird gedehnt. Nahtstellen dort, wo die Schwingung zusammenpasst.
    function longer(x, n, per) {
      const A = x[0].length, at = Math.min(Math.round(0.07 * sr), A >> 2), B = Math.min(Math.max(Math.round(0.05 * sr), Math.round(per * 3)), Math.floor((A - at) / 2.5)), h = B >> 1, R = Math.min(Math.ceil(per), Math.max(1, A - at - 2 * B)), out = x.map(() => new Float32Array(n)), m = x[0];
      if (B < 32) return x.map(c => { const o = new Float32Array(n); o.set(c.subarray(0, Math.min(n, A))); return o; });
      x.forEach((c, k) => out[k].set(c.subarray(0, Math.min(n, at + h)))); let o = at, from = at; const room = Math.max(1, A - B - R - h - at), tot = Math.max(1, n - at);
      while (o + h < n) { // Block nach o legen, Überblendung über h
        const want = from, z = o === at ? at : Math.round(at + room * (o - at) / tot); let bi = want, bv = -Infinity;
        if (o !== at) for (let q = Math.max(0, z); q <= z + R && q + B < A; q++) { let s = 0, e = 1e-9; for (let i = 0; i < h; i += 4) { const y = m[q + i]; s += y * m[want + i]; e += y * y; } const v = s / Math.sqrt(e); if (v > bv) { bv = v; bi = q; } }
        x.forEach((c, k) => { const d = out[k]; for (let i = 0; i < B && o + i < n; i++) { const y = c[bi + i] || 0; if (i < h && o !== at) { const w = 0.5 - 0.5 * Math.cos(Math.PI * i / h); d[o + i] = d[o + i] * (1 - w) + y * w; } else d[o + i] = y; } });
        from = Math.min(A - h - 1, bi + h); o += h;
      }
      return out;
    }
    const cache = new Map(); let held = 0;
    function tone(p, d, q) { // -> Kanäle
      const n = (q != null && src[q]) || pick(p); if (!n) return null; const own = q != null && src[q] === n, len = Math.max(Math.round(0.03 * sr), Math.round((d + 0.03) * sr)), key = src.indexOf(n) + '|' + p.toFixed(3) + '|' + len + own, hit = cache.get(key); if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
      let x = cut(n); if (n.rms == null) { n.x = x; level(n); n.x = null; }
      // Unveränderte Töne behalten ihre eigene Stimmung, neue werden genau gestimmt
      const same = own && Math.abs(p - n.p) < 1e-3, r = same ? 1 : hz(p) / tune(n);
      if (Math.abs(r - 1) > 1e-5) x = resample(x, r, Math.max(32, Math.floor(x[0].length / r)));
      x = x[0].length < len - 0.02 * sr ? longer(x, len, sr / hz(p)) : x.map(c => c.slice(0, len));
      const g = own ? 1 : Math.max(0.2, Math.min(5, normal() / level(n))), N = x[0].length, fi = Math.min(N >> 2, Math.round(0.004 * sr)), fo = Math.min(N >> 1, Math.round(0.03 * sr));
      for (const c of x) { for (let i = 0; i < N; i++) c[i] *= g; for (let i = 0; i < fi; i++) c[i] *= i / fi; for (let i = 0; i < fo; i++) c[N - 1 - i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / fo); }
      cache.set(key, x); held += N * nc; while (held > 2e7 && cache.size > 1) { const [k, y] = cache.entries().next().value; cache.delete(k); held -= y[0].length * nc; } return x;
    }
    return {
      leer: !src.length, kit: null, tone, sr, nc,
      blip(p) { const x = tone(p, 0.22); if (!x) return null; const b = new AudioBuffer({ numberOfChannels: nc, sampleRate: sr, length: x[0].length }); x.forEach((c, i) => b.copyToChannel(c, i)); return b; },
      // list: [{s, d, p, v, q}]  ->  AudioBuffer mit allen Tönen
      async render(list, dur, prog) {
        const out = new AudioBuffer({ numberOfChannels: nc, sampleRate: sr, length: Math.max(1, Math.ceil((dur + 0.3) * sr)) }), o = [...Array(nc)].map((_, c) => out.getChannelData(c)), M = o[0].length;
        for (let i = 0; i < list.length; i++) { const n = list[i], hit = n.k != null, x = hit ? this.kit[n.k] : tone(n.p, n.d, n.q); if (x) { const at = Math.max(0, Math.round((n.s - (hit ? 0.006 : 0.012)) * sr)), g = (n.g ?? 1) * (hit ? Math.max(0.12, Math.min(0.9, x.pk * 1.2)) : 1); for (let c = 0; c < nc; c++) for (let j = 0, e = Math.min(x[c].length, M - at); j < e; j++) o[c][at + j] += x[c][j] * g; }
          await luft(); if (prog && prog((i + 1) / list.length) === false) return null; }
        let pk = 0; for (const c of o) for (let i = 0; i < M; i++) { const a = Math.abs(c[i]); if (a > pk) pk = a; } if (pk > 0.98) for (const c of o) for (let i = 0; i < M; i++) c[i] *= 0.98 / pk; return out;
      } };
  }
  window.Material = { open };
})();
