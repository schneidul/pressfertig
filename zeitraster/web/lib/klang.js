// Verwandelt die Aufnahme selbst: Krebs, Dehnen (Phasen-Vocoder), Transponieren. Arbeitet in Häppchen, damit das Fenster bedienbar bleibt.
(() => {
  const N = 4096, H = N / 4, TAU = 2 * Math.PI;
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(TAU * i / N));
  const cs = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(TAU * i / N)), sn = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin(TAU * i / N));
  const rev = Uint32Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 1, x = i; b < N; b <<= 1, x >>= 1) r = r << 1 | x & 1; return r; });
  function fft(re, im, inv) {
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, st = N / s;
      for (let i = 0; i < N; i += s) for (let k = 0; k < h; k++) {
        const c = cs[k * st], w = inv ? sn[k * st] : -sn[k * st], a = i + k, b = a + h, x = re[b] * c - im[b] * w, y = re[b] * w + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y; } }
  }
  const princ = x => x - TAU * Math.round(x / TAU);
  let last = 0; const luft = async () => { if (performance.now() - last > 40) { await new Promise(r => setTimeout(r)); last = performance.now(); } };

  // Dauer mal f, Tonhöhe bleibt. chs: 1 oder 2 Kanäle
  async function stretch(chs, f, prog) {
    const len = chs[0].length, outLen = Math.round(len * f), out = chs.map(() => new Float32Array(outLen + N)), two = chs.length > 1, M = N / 2;
    const re = new Float64Array(N), im = new Float64Array(N), ph = new Float64Array(M + 1), pPh = new Float64Array(M + 1), psi = new Float64Array(M + 1), pPsi = new Float64Array(M + 1), mag = new Float64Array(M + 1), rot = new Float64Array(M + 1);
    const total = Math.ceil((outLen + N) / H); let prevPos = 0, prevE = 0;
    for (let u = 0; u < total; u++) {
      const o = u * H - N / 2, pos = Math.round((o + N / 2) / f - N / 2), Ha = pos - prevPos;
      for (let i = 0; i < N; i++) { const p = pos + i, in_ = p >= 0 && p < len; re[i] = in_ ? chs[0][p] * win[i] : 0; im[i] = two && in_ ? chs[1][p] * win[i] : 0; }
      fft(re, im, false); let E = 0;
      for (let k = 0; k <= M; k++) { // L = (X[k]+X*[N-k])/2, R = (X[k]-X*[N-k])/2i; Leitphase: der lautere Kanal
        const q = (N - k) % N; let a = (re[k] + re[q]) / 2, b = (im[k] - im[q]) / 2;
        if (two) { const c = (im[k] + im[q]) / 2, d = (re[q] - re[k]) / 2, sa = a + c, sb = b + d; if (sa * sa + sb * sb > (a * a + b * b + c * c + d * d) * 0.5) { a = sa; b = sb; } else if (c * c + d * d > a * a + b * b) { a = c; b = d; } }
        mag[k] = a * a + b * b; ph[k] = Math.atan2(b, a); E += mag[k]; }
      const reset = u === 0 || Ha <= 0 || E > 3 * prevE + 1e-9;
      if (reset) { psi.set(ph); rot.fill(0); }
      else { const pk = [];
        for (let k = 2; k < M - 1; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > mag[k - 2] && mag[k] >= mag[k + 2]) pk.push(k);
        if (!pk.length) pk.push(1);
        let start = 0;
        for (let i = 0; i < pk.length; i++) { const p = pk[i], w = TAU * p / N, om = w + princ(ph[p] - pPh[p] - w * Ha) / Ha, r = pPsi[p] + om * H - ph[p];
          const end = i + 1 < pk.length ? (p + pk[i + 1]) >> 1 : M; for (let k = start; k <= end; k++) { rot[k] = r; psi[k] = ph[k] + r; } start = end + 1; } }
      for (let k = 0; k <= M; k++) { const c = Math.cos(rot[k]), s = Math.sin(rot[k]), q = (N - k) % N, a = re[k], b = im[k];
        if (k === q) { re[k] = a * c; im[k] = b * c; continue; }
        re[k] = a * c - b * s; im[k] = a * s + b * c; const d = re[q], e = im[q]; re[q] = d * c + e * s; im[q] = e * c - d * s; }
      fft(re, im, true);
      for (let i = 0; i < N; i++) { const p = o + i; if (p < 0 || p >= outLen) continue; const g = win[i] / (N * 1.5); out[0][p] += re[i] * g; if (two) out[1][p] += im[i] * g; }
      pPh.set(ph); pPsi.set(psi); prevPos = pos; prevE = E;
      if (!(u & 7)) { await luft(); if (prog(u / total) === false) return null; }
    }
    return out.map(c => c.subarray(0, outLen));
  }
  // r-mal so schnell lesen (Tonhöhe mal r, Länge geteilt durch r)
  async function resample(chs, r, outLen, prog) {
    const cut = Math.min(1, 1 / r), W = Math.ceil(12 / cut), T = 512, tab = Float32Array.from({ length: (W + 1) * T + 2 }, (_, i) => { const d = i / T, t = Math.PI * d * cut; return d > W + 1 ? 0 : (t < 1e-9 ? 1 : Math.sin(t) / t) * (0.5 + 0.5 * Math.cos(Math.PI * d / (W + 1))); }), out = chs.map(() => new Float32Array(outLen));
    for (let i = 0; i < outLen; i++) { const x = i * r, x0 = Math.floor(x); let A = 0, B = 0, sum = 0;
      for (let j = Math.max(0, x0 - W + 1), e = Math.min(chs[0].length - 1, x0 + W); j <= e; j++) { const d = Math.abs(x - j) * T, k = d | 0, g = tab[k] + (tab[k + 1] - tab[k]) * (d - k); sum += g; A += chs[0][j] * g; if (chs[1]) B += chs[1][j] * g; }
      out[0][i] = sum ? A * cut : 0; if (chs[1]) out[1][i] = sum ? B * cut : 0;
      if (!(i & 8191)) { await luft(); if (prog(i / outLen) === false) return null; } }
    return out;
  }
  // op: {a,b,na,retro,tr,f,app,end}  Zeiten in Sekunden; end: bis zum Schluss des Stücks
  async function apply(buf, op, prog) {
    const sr = buf.sampleRate, nc = Math.min(2, buf.numberOfChannels), src = [...Array(nc)].map((_, c) => buf.getChannelData(c)), L = buf.length;
    const a = Math.min(L, Math.round(op.a * sr)), b = Math.min(L, Math.round(op.b * sr)), want = Math.round((op.b - op.a) * op.f * sr);
    let seg = src.map(c => { const s = new Float32Array(Math.round((op.b - op.a) * sr)); s.set(c.subarray(a, b).subarray(0, s.length)); return s; });
    if (op.retro) seg.forEach(s => s.reverse());
    const r = 2 ** (op.tr / 12), st = op.f * r;
    if (Math.abs(st - 1) > 1e-6) seg = await stretch(seg, st, p => prog(r === 1 ? p : p * 0.6)); if (!seg) return null;
    if (r !== 1) seg = await resample(seg, r, want, p => prog(0.6 + p * 0.4)); if (!seg) return null;
    const n = seg[0].length, F = Math.min(Math.round(0.004 * sr), n >> 1);
    for (const s of seg) for (let i = 0; i < F; i++) { s[i] *= i / F; s[n - 1 - i] *= i / F; }
    const na = Math.round(op.na * sr), rest = op.app || op.end ? 0 : Math.max(0, L - b);
    const out = new AudioBuffer({ numberOfChannels: nc, sampleRate: sr, length: Math.max(1, op.app ? Math.max(L, na + n) : na + n + rest) });
    for (let c = 0; c < nc; c++) { const d = out.getChannelData(c); if (op.app) d.set(src[c]); else { d.set(src[c].subarray(0, Math.min(a, na))); if (rest) d.set(src[c].subarray(b), na + n); }
      for (let i = 0; i < n; i++) d[na + i] += seg[c][i]; }
    return out;
  }
  function wav(buf) { // 24 Bit
    const nc = buf.numberOfChannels, L = buf.length, sr = buf.sampleRate, size = L * nc * 3, u = new Uint8Array(44 + size + (size & 1)), v = new DataView(u.buffer), t = (o, s) => [...s].forEach((c, i) => u[o + i] = c.charCodeAt(0));
    t(0, 'RIFF'); v.setUint32(4, u.length - 8, true); t(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true); v.setUint32(24, sr, true); v.setUint32(28, sr * nc * 3, true); v.setUint16(32, nc * 3, true); v.setUint16(34, 24, true); t(36, 'data'); v.setUint32(40, size, true);
    const ch = [...Array(nc)].map((_, c) => buf.getChannelData(c)); let pk = 1; for (const c of ch) for (let i = 0; i < L; i++) { const x = Math.abs(c[i]); if (x > pk) pk = x; }
    for (let i = 0, o = 44; i < L; i++) for (let c = 0; c < nc; c++, o += 3) { const x = Math.round(ch[c][i] / pk * 8388607); u[o] = x; u[o + 1] = x >> 8; u[o + 2] = x >> 16; }
    return u;
  }
  window.Klang = { apply, wav };
})();
