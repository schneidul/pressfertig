/* Pressfertig – Kern: DDP 2.00 schreiben, lesen, prüfen, WAV/MP3 ausgeben.
   Läuft in der Mac-App (WKWebView) und für Tests in Node.
   "host" stellt bereit: read(pfad,ab,länge), write(pfad,ab,daten), size, list, exists, mkdir, remove */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const SEC = 2352, SPF = 588, FPS = 75, BLOCK = SEC * 400; // ca. 0,9 MB
const join = (a, b) => a.replace(/\/+$/, '') + '/' + b;
const ascii = s => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
const latin = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return s; };
const msf = f => { const p = n => String(n).padStart(2, '0'); return p(Math.floor(f / 4500)) + ':' + p(Math.floor(f / 75) % 60) + ':' + p(f % 75); };
const clock = f => { const s = Math.round(f / 75); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
// Kurz Luft holen, damit die Oberfläche bedienbar bleibt. Kein setTimeout: das wird im Hintergrund stark gebremst.
const tick = typeof setImmediate === 'function' ? () => new Promise(r => setImmediate(r)) : (() => { const c = new MessageChannel(), w = []; c.port1.onmessage = () => w.shift()(); return () => new Promise(r => { w.push(r); c.port2.postMessage(0); }); })();
class Cancelled extends Error { constructor() { super('Abgebrochen'); this.cancelled = true; } }
const guard = job => { if (job && job.cancel) throw new Cancelled(); };
const report = (job, p, t) => { if (job && job.progress) job.progress(Math.min(1, p), t); };
function concat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); n = 0; for (const p of parts) { o.set(p, n); n += p.length; } return o; }

/* ---------- MD5 (fortlaufend) ---------- */
const md5Block = (() => {
  const S = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]], v = ['a', 'b', 'c', 'd'];
  let src = 'for(let o=0;o<n;o+=16){let a=s[0],b=s[1],c=s[2],d=s[3];';
  for (let i = 0; i < 64; i++) {
    const r = i >> 4, a = v[(64 - i) % 4], b = v[(65 - i) % 4], c = v[(66 - i) % 4], d = v[(67 - i) % 4];
    const f = [`(${b}&${c}|~${b}&${d})`, `(${d}&${b}|~${d}&${c})`, `(${b}^${c}^${d})`, `(${c}^(${b}|~${d}))`][r];
    const g = [i, (5 * i + 1) % 16, (3 * i + 5) % 16, (7 * i) % 16][r];
    const k = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0, sh = S[r][i % 4];
    src += `${a}=${a}+${f}+x[o+${g}]+(${k})|0;${a}=(${a}<<${sh}|${a}>>>${32 - sh})+${b}|0;`;
  }
  return new Function('s', 'x', 'n', src + 's[0]=s[0]+a|0;s[1]=s[1]+b|0;s[2]=s[2]+c|0;s[3]=s[3]+d|0;}');
})();
class MD5 {
  constructor() { this.s = new Int32Array([0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476]); this.rest = new Uint8Array(64); this.r = 0; this.len = 0; }
  update(d) {
    this.len += d.length; let i = 0;
    if (this.r) {
      const t = Math.min(64 - this.r, d.length); this.rest.set(d.subarray(0, t), this.r); this.r += t; i = t;
      if (this.r < 64) return this;
      md5Block(this.s, new Int32Array(this.rest.buffer), 16); this.r = 0;
    }
    const n = (d.length - i) & ~63;
    if (n) {
      const off = d.byteOffset + i;
      const x = off % 4 === 0 ? new Int32Array(d.buffer, off, n / 4) : new Int32Array(d.slice(i, i + n).buffer);
      md5Block(this.s, x, n / 4); i += n;
    }
    if (i < d.length) { this.rest.set(d.subarray(i), 0); this.r = d.length - i; }
    return this;
  }
  hex() {
    const bits = this.len * 8, pad = new Uint8Array((this.r < 56 ? 56 : 120) - this.r + 8); pad[0] = 128;
    const dv = new DataView(pad.buffer); dv.setUint32(pad.length - 8, bits >>> 0, true); dv.setUint32(pad.length - 4, Math.floor(bits / 4294967296), true);
    this.update(pad);
    return [...new Uint8Array(this.s.buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
}
const md5 = d => new MD5().update(d).hex();

/* ---------- ISRC und EAN ---------- */
const cleanISRC = s => (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const validISRC = s => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(s);
const showISRC = s => validISRC(s) ? s.replace(/^(..)(...)(..)(.....)$/, '$1-$2-$3-$4') : s;
function nextISRC(s, add) { s = cleanISRC(s); const n = +s.slice(7) + add; return validISRC(s) && n <= 99999 ? s.slice(0, 7) + String(n).padStart(5, '0') : ''; }
const eanDigit = s => { let t = 0; for (let i = 0; i < 12; i++) t += +s[i] * (i % 2 ? 3 : 1); return (10 - t % 10) % 10; };
function cleanEAN(s) { s = (s || '').replace(/[\s-]/g, ''); return /^\d{12}$/.test(s) ? '0' + s : s; }
const validEAN = s => /^\d{13}$/.test(s) && eanDigit(s) === +s[12];

/* ---------- CD-Text ---------- */
const FIELDS = ['title', 'performer', 'songwriter', 'composer', 'arranger', 'message'];
const GENRES = ['', 'Nicht festgelegt', 'Adult Contemporary', 'Alternative Rock', 'Kindermusik', 'Klassik', 'Contemporary Christian', 'Country', 'Dance', 'Easy Listening', 'Erotik', 'Folk', 'Gospel', 'Hip-Hop', 'Jazz', 'Latin', 'Musical', 'New Age', 'Oper', 'Operette', 'Pop', 'Rap', 'Reggae', 'Rock', 'Rhythm & Blues', 'Geräusche', 'Gesprochenes Wort', 'Weltmusik'];
const SWAP = { '’': "'", '‘': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '…': '...', '€': 'EUR', 'ẞ': 'ß', 'Œ': 'OE', 'œ': 'oe', 'Š': 'S', 'š': 's', 'Ž': 'Z', 'ž': 'z', '\t': ' ', '\n': ' ', '\r': ' ' };
function toLatin(s) {
  let out = '', bad = '';
  for (const c of (s || '').normalize('NFC')) {
    const r = SWAP[c] !== undefined ? SWAP[c] : c, n = r.charCodeAt(0);
    if (r.length > 1 || (n >= 32 && n < 127) || (n >= 160 && n < 256)) { out += r; continue; }
    const base = c.normalize('NFD')[0], m = base.charCodeAt(0);
    if (m >= 32 && m < 127) out += base; else { out += '?'; bad += c; }
  }
  return { text: out, bad };
}
function crc16(b, n) { let c = 0; for (let i = 0; i < n; i++) { c ^= b[i] << 8; for (let k = 0; k < 8; k++) c = (c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xffff; } return c ^ 0xffff; }
function encodeCDText(disc) {
  const all = [disc, ...disc.tracks], packs = [], counts = new Uint8Array(16);
  if (!all.some(t => FIELDS.some(f => t[f])) && !disc.genre) return new Uint8Array(0);
  const push = (type, track, pos, data) => {
    if (packs.length > 255) throw new Error('Zu viel CD-Text: Auf eine CD passen nur etwa 3000 Zeichen. Bitte kürze Texte, z. B. bei „Mitteilung“.');
    const p = new Uint8Array(18); p[0] = type; p[1] = track; p[2] = packs.length; p[3] = pos; p.set(data, 4);
    const c = crc16(p, 16); p[16] = c >> 8; p[17] = c & 255; packs.push(p); counts[type - 128]++;
  };
  const emit = (type, list) => {
    const s = []; list.forEach((bytes, t) => { bytes.forEach((b, i) => s.push([b, t, i])); s.push([0, t, bytes.length]); });
    for (let i = 0; i < s.length; i += 12) push(type, s[i][1], Math.min(15, s[i][2]), s.slice(i, i + 12).map(x => x[0]));
  };
  FIELDS.forEach((f, k) => { if (k === 0 || all.some(t => t[f])) emit(128 + k, all.map(t => [...ascii(toLatin(t[f]).text)])); });
  if (disc.genre) emit(0x87, [[disc.genre >> 8, disc.genre & 255, ...ascii(toLatin(disc.genreText).text)]]);
  const info = new Uint8Array(36); info[1] = 1; info[2] = disc.tracks.length; counts[15] = 3; info.set(counts, 4); info[20] = packs.length + 2; info[28] = disc.language || 9;
  for (let i = 0; i < 3; i++) push(0x8f, i, 0, info.slice(i * 12, i * 12 + 12));
  return concat(packs);
}
function decodeCDText(buf) {
  const n = Math.floor(buf.length / 18), res = { disc: {}, tracks: {}, badCRC: 0, packs: n, charset: 0, language: 9 };
  const streams = {};
  for (let i = 0; i < n; i++) {
    const p = buf.subarray(i * 18, i * 18 + 18);
    if (crc16(p, 16) !== (p[16] << 8 | p[17])) res.badCRC++;
    if (p[3] & 0x70) continue; // nur der erste Sprachblock
    (streams[p[0]] = streams[p[0]] || []).push(p);
  }
  const sz = streams[0x8f]; if (sz && sz.length >= 3) { res.charset = sz[0][4]; res.language = sz[2][8] || 9; }
  const dec = b => { try { return res.charset === 0x80 ? new TextDecoder('shift_jis').decode(Uint8Array.from(b)) : latin(Uint8Array.from(b)); } catch (e) { return latin(Uint8Array.from(b)); } };
  FIELDS.forEach((f, k) => {
    const st = streams[128 + k]; if (!st) return;
    let track = st[0][1] & 127, cur = [], last = '';
    const dbl = !!(st[0][3] & 128);
    const bytes = concat(st.map(p => p.subarray(4, 16)));
    for (let i = 0; i < bytes.length; i += dbl ? 2 : 1) {
      const end = dbl ? !bytes[i] && !bytes[i + 1] : !bytes[i];
      if (!end) { cur.push(bytes[i]); if (dbl) cur.push(bytes[i + 1]); continue; }
      if (track > 99) break;
      let s = dec(cur); if (s === '\t' || s === '\t\t') s = last; last = s;
      if (s) { if (track === 0) res.disc[f] = s; else (res.tracks[track] = res.tracks[track] || {})[f] = s; }
      cur = []; track++;
    }
  });
  const g = streams[0x87]; if (g) { const b = concat(g.map(p => p.subarray(4, 16))); res.disc.genre = b[0] << 8 | b[1]; const e = b.indexOf(0, 2); res.disc.genreText = dec(b.subarray(2, e < 0 ? b.length : e)); }
  return res;
}

/* ---------- DDP-Dateien schreiben ---------- */
function record(len, fields) { const b = new Uint8Array(len).fill(32); for (const [at, n, v] of fields) b.set(ascii(String(v)).subarray(0, n), at); return b; }
const num = (v, n) => String(v).padStart(n, '0');
const ctrl = t => num((t.copy ? 2 : 0) | (t.emphasis ? 1 : 0), 1) + (t.scms && !t.copy ? 'S' : '1');
function buildPQ(disc) {
  const out = [], upc = disc.upc || '';
  const e = (trk, idx, f, c, isrc) => { const t = msf(f).split(':'); out.push(record(64, [[0, 4, 'VVVS'], [4, 2, trk], [6, 2, num(idx, 2)], [10, 2, t[0]], [12, 2, t[1]], [14, 2, t[2]], [16, 2, c], [20, 12, isrc || ''], [32, 13, upc]])); };
  e('00', 0, 0, '01');
  disc.tracks.forEach((t, i) => {
    const gap = i === 0 || t.pregap < t.start, n = num(i + 1, 2), c = ctrl(t);
    if (gap) e(n, 0, i === 0 ? 0 : t.pregap, c, t.isrc);
    e(n, 1, t.start, c, gap ? '' : t.isrc);
    (t.indexes || []).forEach((x, k) => e(n, k + 2, x, c));
  });
  e('AA', 1, disc.leadOut, '01'); e('AA', 1, disc.leadOut, '01');
  return concat(out);
}
function buildDDPID(disc) { return record(128, [[0, 8, 'DDP 2.00'], [8, 13, disc.upc || ''], [38, 48, toLatin(disc.masterId).text.replace(/[^\x20-\x7e]/g, '?')], [87, 2, 'CD']]); }
function buildDDPMS(disc, pqLen, ctLen) {
  const p = (dst, len, sub, file, extra) => record(128, [[0, 4, 'VVVM'], [4, 2, dst], [14, 8, num(len, 8)], [30, 8, sub], [71, 3, '017'], [74, 17, file], ...(extra || [])]);
  const r = []; if (ctLen) r.push(p('S0', ctLen, 'CDTEXT', 'CDTEXT.BIN'));
  r.push(p('S0', pqLen, 'PQ DESCR', 'PQDESCR'));
  r.push(p('D0', disc.leadOut, '', 'IMAGE.DAT', [[22, 8, '00000000'], [38, 2, 'DA'], [40, 1, '7'], [41, 1, '0'], [46, 4, String(disc.tracks[0].start).padStart(4)]]));
  return concat(r);
}
async function writeDescriptors(host, dir, disc, imageMD5) {
  const pq = buildPQ(disc), ct = encodeCDText(disc), ms = buildDDPMS(disc, pq.length, ct.length), id = buildDDPID(disc);
  const files = [['DDPID', id], ['DDPMS', ms], ['PQDESCR', pq]]; if (ct.length) files.push(['CDTEXT.BIN', ct]);
  let sums = '';
  for (const [n, d] of files) { await host.write(join(dir, n), 0, d); sums += md5(d) + ' *' + n + '\r\n'; }
  sums += imageMD5 + ' *IMAGE.DAT\r\n';
  await host.write(join(dir, 'CHECKSUM.MD5'), 0, ascii(sums));
}

/* ---------- Audiodateien lesen (WAV / AIFF) ---------- */
async function probe(host, path) {
  const size = await host.size(path), h = await host.read(path, 0, 12), id = latin(h.subarray(0, 4)), kind = latin(h.subarray(8, 12));
  const a = { path, size, meta: {} };
  const tail = async (at, n) => host.read(path, at, Math.min(n, Math.max(0, size - at)));
  if ((id === 'RIFF' || id === 'RF64' || id === 'BW64') && kind === 'WAVE') {
    let at = 12, big = null;
    while (at + 8 <= size) {
      const b = await tail(at, 8); if (b.length < 8) break;
      const c = latin(b.subarray(0, 4)); let n = new DataView(b.buffer, b.byteOffset).getUint32(4, true); const body = at + 8;
      if (c === 'ds64') { const d = await tail(body, 28), v = new DataView(d.buffer, d.byteOffset); big = v.getUint32(8, true) + v.getUint32(12, true) * 4294967296; }
      else if (c === 'fmt ') {
        const d = await tail(body, Math.min(n, 40)), v = new DataView(d.buffer, d.byteOffset); let tag = v.getUint16(0, true);
        a.channels = v.getUint16(2, true); a.rate = v.getUint32(4, true); a.align = v.getUint16(12, true); a.bits = v.getUint16(14, true);
        if (tag === 0xfffe && d.length >= 26) tag = v.getUint16(24, true);
        if (tag !== 1 && tag !== 3) throw new Error('Diese WAV-Datei ist komprimiert. Bitte als normale WAV (PCM) speichern.');
        a.float = tag === 3; a.le = true;
      } else if (c === 'data') { if (n === 0xffffffff && big !== null) n = big; a.offset = body; a.bytes = Math.min(n, size - body); n = a.bytes; }
      else if (c === 'LIST' && n < 1e6) readInfo(await tail(body, n), a.meta);
      else if (/^id3 $/i.test(c) && n < 3e7) readID3(await tail(body, n), a.meta);
      at = body + n + (n & 1);
    }
  } else if (id === 'FORM' && (kind === 'AIFF' || kind === 'AIFC')) {
    let at = 12; a.le = false;
    while (at + 8 <= size) {
      const b = await tail(at, 8); if (b.length < 8) break;
      const c = latin(b.subarray(0, 4)), n = new DataView(b.buffer, b.byteOffset).getUint32(4), body = at + 8;
      if (c === 'COMM') {
        const d = await tail(body, Math.min(n, 26)), v = new DataView(d.buffer, d.byteOffset);
        a.channels = v.getUint16(0); a.bits = v.getUint16(6);
        const ex = v.getUint16(8) & 0x7fff; a.rate = Math.round((v.getUint32(10) + v.getUint32(14) / 4294967296) * Math.pow(2, ex - 16383 - 31));
        const comp = kind === 'AIFC' ? latin(d.subarray(18, 22)) : 'NONE';
        if (comp === 'sowt') a.le = true; else if (/^fl32$/i.test(comp)) { a.float = true; a.bits = 32; } else if (/^fl64$/i.test(comp)) { a.float = true; a.bits = 64; }
        else if (comp !== 'NONE' && comp !== 'twos' && comp !== 'in24' && comp !== 'in32') throw new Error('Diese AIFF-Datei ist komprimiert. Bitte unkomprimiert speichern.');
        a.align = a.channels * Math.ceil(a.bits / 8);
      } else if (c === 'SSND') { const d = await tail(body, 8); const o = new DataView(d.buffer, d.byteOffset).getUint32(0); a.offset = body + 8 + o; a.bytes = Math.min(n - 8 - o, size - a.offset); }
      else if (c === 'NAME' && n < 1e4) a.meta.title = a.meta.title || latin(await tail(body, n)).replace(/\0+$/, '').trim();
      else if (c === 'AUTH' && n < 1e4) a.meta.performer = a.meta.performer || latin(await tail(body, n)).replace(/\0+$/, '').trim();
      else if (c === 'ID3 ' && n < 3e7) readID3(await tail(body, n), a.meta);
      at = body + n + (n & 1);
    }
  } else throw new Error('Nur WAV- und AIFF-Dateien gehen hier. Verlustbehaftete Dateien wie MP3 gehören nicht auf ein CD-Master.');
  if (!a.rate || a.offset === undefined) throw new Error('Die Audiodatei ist beschädigt oder leer.');
  if (a.channels > 2) throw new Error('Die Datei hat ' + a.channels + ' Kanäle. Eine CD braucht Stereo.');
  if (!(a.float ? [32, 64] : [16, 24, 32]).includes(a.bits)) throw new Error(a.bits + ' Bit werden nicht unterstützt.');
  a.srcFrames = Math.floor(a.bytes / a.align);
  a.frames = a.rate === 44100 ? a.srcFrames : Math.ceil(a.srcFrames * 44100 / a.rate);
  if (!a.frames) throw new Error('Die Audiodatei ist leer.');
  a.native = a.rate === 44100 && a.bits === 16 && !a.float;
  return a;
}
function readInfo(b, m) {
  if (latin(b.subarray(0, 4)) !== 'INFO') return;
  const dec = d => { const t = d.subarray(0, (d.indexOf(0) + 1 || d.length + 1) - 1); try { return new TextDecoder('utf-8', { fatal: true }).decode(t).trim(); } catch (e) { return latin(t).trim(); } };
  for (let i = 4; i + 8 <= b.length;) {
    const c = latin(b.subarray(i, i + 4)), n = new DataView(b.buffer, b.byteOffset).getUint32(i + 4, true), s = dec(b.subarray(i + 8, i + 8 + n));
    if (c === 'INAM') m.title = m.title || s; if (c === 'IART') m.performer = m.performer || s; if (c === 'IPRD') m.album = m.album || s;
    if (c === 'ISRC' && validISRC(cleanISRC(s))) m.isrc = m.isrc || cleanISRC(s);
    i += 8 + n + (n & 1);
  }
}
function readID3(b, m) {
  if (latin(b.subarray(0, 3)) !== 'ID3' || b[3] < 3) return;
  const syn = i => b[i] << 21 | b[i + 1] << 14 | b[i + 2] << 7 | b[i + 3], end = Math.min(b.length, 10 + syn(6));
  let i = 10; if (b[5] & 64) i += b[3] === 4 ? syn(10) : new DataView(b.buffer, b.byteOffset).getUint32(10) + 4;
  const map = { TIT2: 'title', TPE1: 'performer', TALB: 'album', TCOM: 'composer', TEXT: 'songwriter', TSRC: 'isrc' };
  while (i + 10 <= end && b[i]) {
    const id = latin(b.subarray(i, i + 4)), n = b[3] === 4 ? syn(i + 4) : new DataView(b.buffer, b.byteOffset).getUint32(i + 4);
    if (id === 'APIC' && n > 20 && !m.cover) { const d = b.subarray(i + 10, i + 10 + n); for (let k = 0; k < Math.min(400, d.length - 3); k++) if ((d[k] === 255 && d[k + 1] === 216 && d[k + 2] === 255) || (d[k] === 137 && d[k + 1] === 80 && d[k + 2] === 78)) { m.cover = d.slice(k); break; } }
    if (map[id] && n > 1) {
      const d = b.subarray(i + 11, i + 10 + n);
      let s = [latin, x => new TextDecoder(x[0] === 254 ? 'utf-16be' : 'utf-16le').decode(x), x => new TextDecoder('utf-16be').decode(x), x => new TextDecoder().decode(x)][b[i + 10] & 3](d);
      s = s.replace(/^\ufeff/, '').split('\0')[0].trim();
      if (id === 'TSRC') { s = cleanISRC(s); if (!validISRC(s)) s = ''; }
      if (s) m[map[id]] = s;
    }
    i += 10 + n;
  }
}

/* Liefert fortlaufend 16 Bit / 44,1 kHz / Stereo. Passende Dateien bleiben bitgenau. */
class Source {
  constructor(host, a) {
    this.host = host; this.a = a; this.pos = 0; this.out = 0; this.over = 0; this.seed = 0x1234567 ^ a.frames;
    this.target = 44100; if (a.rate !== 44100) this.initResampler();
  }
  async frames(n) { // -> [L,R] Float32, n Quell-Samples
    const a = this.a; n = Math.min(n, a.srcFrames - this.pos); if (n <= 0) return [new Float32Array(0), new Float32Array(0)];
    const b = await this.host.read(a.path, a.offset + this.pos * a.align, n * a.align);
    if (b.length < n * a.align) throw new Error('Datei konnte nicht vollständig gelesen werden: ' + a.path.split('/').pop());
    this.pos += n;
    const v = new DataView(b.buffer, b.byteOffset, b.length), by = a.bits / 8, le = a.le, L = new Float32Array(n), R = a.channels === 2 ? new Float32Array(n) : L;
    for (let c = 0; c < a.channels; c++) {
      const o = c ? R : L; let p = c * by;
      for (let i = 0; i < n; i++, p += a.align) {
        if (a.float) o[i] = by === 4 ? v.getFloat32(p, le) : v.getFloat64(p, le);
        else if (by === 2) o[i] = v.getInt16(p, le) / 32768;
        else if (by === 3) o[i] = ((le ? b[p] | b[p + 1] << 8 | b[p + 2] << 16 : b[p + 2] | b[p + 1] << 8 | b[p] << 16) << 8) / 2147483648;
        else o[i] = v.getInt32(p, le) / 2147483648;
      }
    }
    return [L, R];
  }
  initResampler() {
    const gcd = (x, y) => y ? gcd(y, x % y) : x, sr = this.a.rate, to = this.target, g = gcd(to, sr);
    this.L = to / g; this.M = sr / g;
    const low = Math.min(to, sr), T = this.T = 2 * Math.ceil(66 * sr / low), fc = 0.4762 * low / sr; // Grenze bei 21 kHz
    const bes = x => { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; }, beta = 10, i0 = bes(beta);
    this.h = new Float32Array(this.L * T);
    for (let p = 0; p < this.L; p++) {
      let sum = 0; const row = new Float64Array(T);
      for (let k = 0; k < T; k++) { const x = k - T / 2 + 1 - p / this.L, w = 1 - (x / (T / 2)) ** 2; row[k] = w <= 0 ? 0 : (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)) * bes(beta * Math.sqrt(w)) / i0; sum += row[k]; }
      for (let k = 0; k < T; k++) this.h[p * T + k] = row[k] / sum;
    }
    this.bufL = new Float32Array(T / 2 - 1); this.bufR = new Float32Array(T / 2 - 1); this.bufStart = -(T / 2 - 1);
  }
  async resampled(n) {
    const { L, M, T, h } = this, first = Math.floor(this.out * M / L) - T / 2 + 1, last = Math.floor((this.out + n - 1) * M / L) + T / 2;
    const need = last + 1 - (this.bufStart + this.bufL.length);
    if (need > 0) {
      let [a, b] = await this.frames(need);
      const cut = Math.max(0, first - this.bufStart), keep = this.bufL.length - cut;
      const j = (old, neu) => { const o = new Float32Array(keep + need); o.set(old.subarray(cut)); o.set(neu, keep); return o; };
      this.bufL = j(this.bufL, a); this.bufR = j(this.bufR, b); this.bufStart += cut;
    }
    const oL = new Float32Array(n), oR = new Float32Array(n), bl = this.bufL, br = this.bufR; let ph = (this.out * M) % L, base = Math.floor(this.out * M / L) - T / 2 + 1 - this.bufStart;
    for (let i = 0; i < n; i++) {
      let x = 0, y = 0; const q = ph * T;
      for (let k = 0; k < T; k++) { const c = h[q + k]; x += bl[base + k] * c; y += br[base + k] * c; }
      oL[i] = x; oR[i] = y; ph += M; while (ph >= L) { ph -= L; base++; }
    }
    return [oL, oR];
  }
  async next(n) { // -> Uint8Array mit n*4 Byte (weniger am Ende)
    const a = this.a; n = Math.min(n, a.frames - this.out); if (n <= 0) return new Uint8Array(0);
    if (a.native && a.le && a.channels === 2) {
      const b = await this.host.read(a.path, a.offset + this.out * 4, n * 4);
      if (b.length < n * 4) throw new Error('Datei konnte nicht vollständig gelesen werden: ' + a.path.split('/').pop());
      this.out += n; return b;
    }
    const [l, r] = a.rate === 44100 ? await this.frames(n) : await this.resampled(n);
    const o = new Int16Array(n * 2), dither = !a.native; let s = this.seed;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) | 0; return (s >>> 0) / 4294967296; };
    for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) {
      let v = (c ? r[i] : l[i]) * 32768; if (dither) v += rnd() - rnd(); v = Math.round(v);
      if (v > 32767) { if (v > 32768) this.over++; v = 32767; } else if (v < -32768) { this.over++; v = -32768; }
      o[i * 2 + c] = v;
    }
    this.seed = s; this.out += n; return new Uint8Array(o.buffer);
  }
}

/* Wie Source, aber für einen laufenden Strom (read() -> [L,R] oder null) und mit freier Zielrate. Liefert Float. */
class Stream extends Source {
  constructor(read, rate, target) { super(null, { rate: 44100, frames: 0 }); this.read = read; this.a = { rate }; this.target = target; this.q = []; this.have = 0; this.total = 0; this.ended = false; if (rate !== target) this.initResampler(); }
  async fill(n) { while (this.have < n && !this.ended) { const b = await this.read(); if (!b || !b[0].length) this.ended = true; else { this.q.push(b); this.have += b[0].length; this.total += b[0].length; } } }
  async frames(n) {
    await this.fill(n); n = Math.min(n, this.have); const L = new Float32Array(n), R = new Float32Array(n); let i = 0;
    while (i < n) { const b = this.q[0], t = Math.min(n - i, b[0].length); L.set(b[0].subarray(0, t), i); R.set(b[1].subarray(0, t), i); i += t; if (t === b[0].length) this.q.shift(); else this.q[0] = [b[0].subarray(t), b[1].subarray(t)]; }
    this.have -= n; return [L, R];
  }
  async nextFloat(n) {
    if (this.a.rate === this.target) return this.frames(n);
    await this.fill(Math.ceil(n * this.a.rate / this.target) + this.T * 2);
    if (this.ended) n = Math.min(n, Math.ceil(this.total * this.target / this.a.rate) - this.out);
    if (n <= 0) return [new Float32Array(0), new Float32Array(0)]; const r = await this.resampled(n); this.out += n; return r;
  }
}

/* ---------- Planung ---------- */
function layout(tracks) { // tracks: {frames, pause(Sekunden)} -> start/pregap in Sektoren, at in Samples
  let cur = 0;
  const t = tracks.map((x, i) => {
    let p = Math.round((+x.pause || 0) * FPS), pregap, start, at; if (i === 0) p = Math.max(150, p);
    if (p > 0) { pregap = Math.ceil(cur / SPF); start = pregap + p; at = start * SPF; } else { start = pregap = Math.floor(cur / SPF); at = cur; }
    cur = at + x.frames; return { start, pregap, at };
  });
  return { tracks: t, leadOut: Math.ceil(cur / SPF) };
}
function validate(disc, reading) { // -> [{level:'error'|'warn', text, track?}]
  const r = [], E = (text, track) => r.push({ level: 'error', text, track }), W = (text, track) => r.push({ level: 'warn', text, track });
  const n = disc.tracks.length;
  if (!n) { E('Noch keine Titel vorhanden.'); return r; }
  if (n > 99) E('Eine CD kann höchstens 99 Titel haben.');
  const upc = cleanEAN(disc.upc);
  if (upc && !/^\d{13}$/.test(upc)) E('Der EAN/UPC-Code braucht 12 oder 13 Ziffern.');
  else if (upc && !validEAN(upc)) E('Beim EAN/UPC-Code stimmt die Prüfziffer nicht (letzte Ziffer müsste ' + eanDigit(upc) + ' sein).');
  else if (!upc) W('Kein EAN/UPC-Code eingetragen.');
  const seen = {}, missing = [];
  disc.tracks.forEach((t, i) => {
    const k = i + 1, s = cleanISRC(t.isrc);
    if (!s) missing.push(k); else if (!validISRC(s)) E('Titel ' + k + ': Der ISRC ist ungültig (Muster: DE-A12-26-00001).', k);
    else if (seen[s]) E('Titel ' + k + ' hat denselben ISRC wie Titel ' + seen[s] + '.', k); else seen[s] = k;
    const next = i + 1 < n ? disc.tracks[i + 1].pregap : disc.leadOut;
    if (next - t.start < 300) E('Titel ' + k + ' ist kürzer als 4 Sekunden. Das erlaubt der CD-Standard nicht.', k);
    if (!reading) for (const f of FIELDS) { const b = toLatin(t[f]).bad; if (b) E('Titel ' + k + ': CD-Text kann diese Zeichen nicht speichern: ' + b, k); }
  });
  if (!reading) for (const f of FIELDS) { const b = toLatin(disc[f]).bad; if (b) E('Album: CD-Text kann diese Zeichen nicht speichern: ' + b); }
  if (missing.length === n) W('Kein Titel hat einen ISRC.'); else if (missing.length) W('Ohne ISRC: Titel ' + missing.join(', ') + '.');
  if (disc.leadOut > 360000) E('Die CD ist mit ' + clock(disc.leadOut) + ' Minuten zu lang. Möglich sind höchstens 80 Minuten.');
  else if (disc.leadOut > 355500) W('Die CD ist länger als 79 Minuten. Frag vorher das Presswerk, ob das geht.');
  if (!disc.title) W('Kein Albumtitel für den CD-Text eingetragen.');
  const u = disc.tracks.map((t, i) => t.title ? 0 : i + 1).filter(Boolean); if (u.length) W('Ohne Namen: Titel ' + u.join(', ') + '.');
  if (!reading) try { encodeCDText(disc); } catch (e) { E(e.message); }
  return r;
}
const normalize = disc => Object.assign({}, disc, { upc: cleanEAN(disc.upc), tracks: disc.tracks.map(t => Object.assign({}, t, { isrc: cleanISRC(t.isrc) })) });
async function newFolder(host, parent, name) {
  name = safeName(name); let d = join(parent, name), k = 2;
  while (await host.exists(d)) d = join(parent, name + ' ' + k++);
  await host.mkdir(d); return d;
}
const safeName = s => (s || '').replace(/[\/\\:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120).trim() || 'Unbenannt';

class Writer { // sammelt kleine Stücke zu großen Blöcken, rechnet MD5 mit
  constructor(host, path) { this.host = host; this.path = path; this.buf = new Uint8Array(BLOCK); this.n = 0; this.at = 0; this.md5 = new MD5(); }
  async add(d) { let i = 0; while (i < d.length) { const t = Math.min(BLOCK - this.n, d.length - i); this.buf.set(d.subarray(i, i + t), this.n); this.n += t; i += t; if (this.n === BLOCK) await this.flush(); } }
  async zeros(n) { const z = new Uint8Array(Math.min(n, BLOCK)); while (n > 0) { const t = Math.min(n, z.length); await this.add(z.subarray(0, t)); n -= t; } }
  async flush() { if (!this.n) return; const d = this.buf.slice(0, this.n); this.md5.update(d); await this.host.write(this.path, this.at, d); this.at += this.n; this.n = 0; }
  get total() { return this.at + this.n; }
}

/* ---------- DDP erstellen ---------- */
async function createDDP(host, disc, parent, job) {
  disc = normalize(disc);
  const plan = layout(disc.tracks.map(t => ({ frames: t.audio.frames, pause: t.pause })));
  disc.leadOut = plan.leadOut; disc.tracks = disc.tracks.map((t, i) => Object.assign({}, t, plan.tracks[i], { indexes: [] }));
  const bad = validate(disc).filter(x => x.level === 'error'); if (bad.length) throw new Error(bad[0].text);
  const dir = await newFolder(host, parent, (disc.title || 'CD') + ' DDP'), notes = [];
  try {
    const w = new Writer(host, join(dir, 'IMAGE.DAT')), total = disc.leadOut * SEC;
    for (let i = 0; i < disc.tracks.length; i++) {
      const t = disc.tracks[i]; await w.zeros(t.at * 4 - w.total);
      const s = new Source(host, t.audio);
      for (;;) { guard(job); const d = await s.next(t.audio.native ? BLOCK / 4 : 22050); if (!d.length) break; await w.add(d); report(job, w.total / total, 'Titel ' + (i + 1) + ' von ' + disc.tracks.length); await tick(); }
      if (s.over) notes.push({ level: 'warn', text: 'Titel ' + (i + 1) + ': ' + s.over + ' Werte waren zu laut und wurden gekappt. Besser das Master etwas leiser ausgeben.' });
    }
    await w.zeros(total - w.total); await w.flush();
    await writeDescriptors(host, dir, disc, w.md5.hex());
  } catch (e) { await host.remove(dir); throw e; }
  return { dir, notes };
}
/* Vorhandenes DDP mit geänderten Metadaten neu speichern – der Ton bleibt bitgenau gleich. */
async function resaveDDP(host, ddp, disc, parent, job) {
  disc = normalize(disc); const bad = validate(disc).filter(x => x.level === 'error'); if (bad.length) throw new Error(bad[0].text);
  const dir = await newFolder(host, parent, (disc.title || 'CD') + ' DDP');
  try {
    const w = new Writer(host, join(dir, 'IMAGE.DAT')); await w.zeros(ddp.dss * SEC);
    const n = (disc.leadOut - ddp.dss) * SEC;
    for (let o = 0; o < n; o += BLOCK) { guard(job); await w.add(await host.read(ddp.image, o, Math.min(BLOCK, n - o))); report(job, o / n, 'Ton wird übernommen'); await tick(); }
    await w.flush(); if (w.at !== disc.leadOut * SEC) throw new Error('Die Audiodatei im DDP ist kürzer als angegeben.');
    await writeDescriptors(host, dir, disc, w.md5.hex());
  } catch (e) { await host.remove(dir); throw e; }
  return { dir, notes: [] };
}

/* ---------- DDP öffnen ---------- */
async function openDDP(host, dir) {
  const names = (await host.list(dir)).filter(f => !f.dir), find = n => { const f = names.find(x => x.name === n) || names.find(x => x.name.toUpperCase() === n.toUpperCase()); return f ? f.name : null; };
  const all = async n => host.read(join(dir, n), 0, await host.size(join(dir, n)));
  const idName = find('DDPID'), msName = find('DDPMS');
  if (!idName || !msName) throw new Error('In diesem Ordner liegt kein DDP. Es fehlt ' + (!idName ? 'DDPID' : 'DDPMS') + '.');
  const id = latin(await all(idName)), ms = latin(await all(msName)), issues = [], I = (level, text) => issues.push({ level, text });
  const f = (s, a, n) => s.substr(a, n).trim();
  if (!/^DDP [12]\.\d\d/.test(id)) throw new Error('Die Datei DDPID ist beschädigt.');
  if (id.length !== 128) I('warn', 'DDPID hat ' + id.length + ' statt 128 Zeichen.');
  const ddp = { dir, level: f(id, 0, 8), masterId: f(id, 38, 48), files: [], issues, dss: 0 };
  const idUPC = f(id, 8, 13); let pq = null, ct = null, main = 0;
  for (let o = 0; o + 128 <= ms.length; o += 128) {
    const p = ms.substr(o, 128); if (p.substr(0, 4) !== 'VVVM') { I('error', 'DDPMS enthält einen ungültigen Eintrag.'); continue; }
    const dst = f(p, 4, 2), sub = f(p, 30, 8), want = f(p, 74, 17), name = find(want), len = parseInt(f(p, 14, 8), 10) || 0;
    if (!name) { I(/^[DS]/.test(dst) ? 'error' : 'warn', 'Die Datei „' + want + '“ fehlt.'); continue; }
    if (name !== want) I('warn', '„' + name + '“ ist anders geschrieben als im DDP angegeben („' + want + '“).');
    const size = await host.size(join(dir, name)); ddp.files.push({ name, dst, sub, len, size });
    if (dst === 'D0') {
      if (++main > 1) { I('error', 'Dieses DDP hat mehrere Audiodateien. Das unterstützt Pressfertig nicht.'); continue; }
      if (f(p, 38, 2) && f(p, 38, 2) !== 'DA') throw new Error('Das ist kein Audio-CD-DDP, sondern ein Daten-Master.');
      ddp.image = join(dir, name); ddp.dsl = len; ddp.dss = parseInt(f(p, 22, 8), 10) || 0; ddp.imageSize = size; ddp.pre2 = f(p, 46, 4);
      if (size !== len * SEC) I('error', 'Die Audiodatei hat nicht die angegebene Länge (' + size + ' statt ' + len * SEC + ' Byte).');
    } else if (dst === 'S0') {
      if (size !== len) I('warn', '„' + name + '“ hat ' + size + ' statt ' + len + ' Byte.');
      if (/^PQ/.test(sub)) pq = latin(await all(name)); else if (/^CDTEXT/.test(sub)) ct = await all(name);
    }
  }
  if (!ddp.image) throw new Error('Im DDP fehlt die Audiodatei.');
  if (!pq) throw new Error('Im DDP fehlt die Titelliste (PQ-Daten).');
  const disc = { title: '', performer: '', songwriter: '', composer: '', arranger: '', message: '', genre: 0, genreText: '', upc: idUPC, masterId: ddp.masterId, language: 9, tracks: [], leadOut: null };
  let last = -1, pqUPC = '', t = null;
  for (let o = 0; o + 64 <= pq.length; o += 64) {
    const p = pq.substr(o, 64); if (p.substr(0, 4) !== 'VVVS') continue;
    const trk = p.substr(4, 2), idx = parseInt(p.substr(6, 2), 10) || 0, mm = +p.substr(10, 2), ss = +p.substr(12, 2), ff = +p.substr(14, 2), at = (mm * 60 + ss) * 75 + ff, c = parseInt(p[16], 16) || 0, isrc = f(p, 20, 12), u = f(p, 32, 13);
    if (u && !/^0+$/.test(u)) { if (pqUPC && u !== pqUPC) I('error', 'In den PQ-Daten stehen verschiedene EAN/UPC-Codes.'); pqUPC = pqUPC || u; }
    if (![mm, ss, ff].every(Number.isFinite) || ss > 59 || ff > 74) { I('error', 'Ungültige Zeitangabe in den PQ-Daten (Titel ' + trk + ').'); continue; }
    if (at < last) I('error', 'Die Zeiten in den PQ-Daten sind nicht aufsteigend (Titel ' + trk + ').'); last = at;
    if (trk === '00') continue; if (trk === 'AA' || trk === 'A2') { if (disc.leadOut === null) disc.leadOut = at; continue; } if (!/^\d\d$/.test(trk)) continue;
    const k = +trk; if (!t || t.no !== k) { if (k !== disc.tracks.length + 1) I('error', 'Die Titelnummern sind nicht fortlaufend.'); t = { no: k, title: '', performer: '', songwriter: '', composer: '', arranger: '', message: '', isrc: '', indexes: [], start: null, pregap: null }; disc.tracks.push(t); }
    if (isrc && !t.isrc) t.isrc = isrc; else if (isrc && isrc !== t.isrc) I('error', 'Titel ' + k + ' hat zwei verschiedene ISRC.');
    if (c & 4) I('error', 'Titel ' + k + ' ist als Daten markiert.');
    if (idx === 0) t.pregap = at; else if (idx === 1) { t.start = at; t.copy = !!(c & 2); t.emphasis = !!(c & 1); t.scms = p[17] === 'S'; } else t.indexes.push(at);
  }
  if (!disc.tracks.length) throw new Error('Die Titelliste im DDP ist leer.');
  if (disc.leadOut === null) { I('error', 'Das Ende der CD (Lead-out) ist nicht angegeben.'); disc.leadOut = ddp.dss + ddp.dsl; }
  disc.tracks.forEach((x, i) => { if (x.start === null) { I('error', 'Titel ' + (i + 1) + ' hat keinen Startpunkt.'); x.start = x.pregap; } if (x.pregap === null) x.pregap = i ? x.start : 0; });
  if (ddp.dss + ddp.dsl !== disc.leadOut) I('error', 'Tonlänge und Ende der CD passen nicht zusammen.');
  if (disc.tracks[0].start < 150) I('error', 'Vor Titel 1 fehlen die vorgeschriebenen 2 Sekunden.');
  if (pqUPC && idUPC && pqUPC !== idUPC) I('warn', 'EAN/UPC ist in DDPID und PQ-Daten verschieden.');
  if (idUPC && !pqUPC) I('warn', 'EAN/UPC steht nur in DDPID, nicht in den PQ-Daten. Auf der CD könnte er fehlen.');
  disc.upc = pqUPC || idUPC;
  if (ct) {
    const d = decodeCDText(ct); Object.assign(disc, d.disc); disc.language = d.language; ddp.cdtext = { packs: d.packs, bad: d.badCRC };
    disc.tracks.forEach((x, i) => Object.assign(x, d.tracks[i + 1] || {})); if (d.badCRC) I('error', 'CD-Text ist beschädigt (' + d.badCRC + ' fehlerhafte Pakete).');
  }
  ddp.disc = disc; ddp.sumFiles = names.filter(x => /\.md5$/i.test(x.name)).map(x => x.name);
  return ddp;
}
const trackEnd = (disc, i, withPause) => i + 1 < disc.tracks.length ? (withPause ? disc.tracks[i + 1].start : disc.tracks[i + 1].pregap) : disc.leadOut;

/* ---------- Prüfen ---------- */
async function checkDDP(host, ddp, job) {
  const res = ddp.issues.slice(), disc = ddp.disc, ok = t => res.push({ level: 'ok', text: t });
  validate(disc, true).forEach(x => res.push(x));
  const sums = {};
  for (const n of ddp.sumFiles) latin(await host.read(join(ddp.dir, n), 0, Math.min(1e5, await host.size(join(ddp.dir, n))))).split(/\r?\n/).forEach(l => {
    const m = /^\s*([0-9a-f]{32})\s*[*=-]?\s*(.*?)\s*$/i.exec(l), r = /^MD5\s*\((.+)\)\s*=\s*([0-9a-f]{32})/i.exec(l);
    if (r) sums[r[1].toUpperCase()] = r[2].toLowerCase(); else if (m) sums[(m[2] || ddp.image.split('/').pop()).split(/[\/\\]/).pop().toUpperCase()] = m[1].toLowerCase();
  });
  const h = new MD5(), size = ddp.imageSize, peaks = disc.tracks.map(() => 0), runs = disc.tracks.map(() => 0); let ti = -1, run = 0, pre = false;
  const bounds = disc.tracks.map(t => (t.start - ddp.dss) * SPF * 2).concat(Infinity);
  for (let o = 0; o < size; o += BLOCK) {
    guard(job); const d = await host.read(ddp.image, o, Math.min(BLOCK, size - o)); if (!d.length) break; h.update(d);
    const s = d.byteOffset % 2 ? new Int16Array(d.slice(0, d.length & ~1).buffer) : new Int16Array(d.buffer, d.byteOffset, d.length >> 1);
    let i = 0; while (i < s.length) {
      const g = o / 2 + i; while (g >= bounds[ti + 1]) ti++;
      const end = Math.min(s.length, bounds[ti + 1] - o / 2); let pk = ti >= 0 ? peaks[ti] : 0;
      for (; i < end; i++) { const v = s[i] < 0 ? -s[i] : s[i]; if (v > pk) pk = v; }
      if (ti >= 0) peaks[ti] = pk; else if (pk) pre = true;
    }
    for (let c = 0; c < 2; c++) { run = 0; for (let j = c; j < s.length; j += 2) if (s[j] >= 32767 || s[j] <= -32767) { if (++run === 4) { const g = o / 2 + j; let k = 0; while (g >= bounds[k + 1]) k++; runs[k]++; } } else run = 0; }
    report(job, o / size, 'Ton und Prüfsummen'); await tick();
  }
  const got = { [ddp.image.split('/').pop().toUpperCase()]: h.hex() }; ddp.imageMD5 = h.hex();
  if (!Object.keys(sums).length) res.push({ level: 'warn', text: 'Keine MD5-Prüfsummen dabei. Übertragungsfehler lassen sich so nicht erkennen.' });
  else {
    let good = 0, listed = await host.list(ddp.dir);
    for (const n in sums) {
      const file = listed.find(x => x.name.toUpperCase() === n);
      if (!file) { res.push({ level: 'error', text: 'Für „' + n + '“ gibt es eine Prüfsumme, aber die Datei fehlt.' }); continue; }
      if (!got[n]) { const p = join(ddp.dir, file.name); got[n] = md5(await host.read(p, 0, await host.size(p))); }
      if (got[n] === sums[n]) good++; else res.push({ level: 'error', text: 'Prüfsumme von „' + file.name + '“ stimmt nicht. Die Datei wurde verändert oder beschädigt.' });
    }
    for (const x of ddp.files) if (!sums[x.name.toUpperCase()]) res.push({ level: 'warn', text: 'Für „' + x.name + '“ gibt es keine Prüfsumme.' });
    if (good === Object.keys(sums).length) ok('Alle ' + good + ' Prüfsummen stimmen.');
  }
  if (pre) res.push({ level: 'warn', text: 'In den 2 Sekunden vor Titel 1 ist Ton. Dort sollte Stille sein.' });
  peaks.forEach((p, i) => { if (!p) res.push({ level: 'warn', text: 'Titel ' + (i + 1) + ' ist komplett still.', track: i + 1 }); if (runs[i] > 20) res.push({ level: 'warn', text: 'Titel ' + (i + 1) + ': an ' + runs[i] + ' Stellen liegt der Ton am Anschlag (mögliche Übersteuerung).', track: i + 1 }); });
  ddp.peaks = peaks.map(p => p ? 20 * Math.log10(p / 32768) : -Infinity);
  if (!res.some(x => x.level === 'error')) { ok('Aufbau, Zeiten und Titelliste sind in Ordnung.'); if (ddp.cdtext) ok('CD-Text ist lesbar und unbeschädigt.'); }
  const ord = { error: 0, warn: 1, ok: 2 }; res.sort((a, b) => ord[a.level] - ord[b.level]);
  return { list: res, errors: res.filter(x => x.level === 'error').length, warnings: res.filter(x => x.level === 'warn').length };
}

/* ---------- Wellenform und Wiedergabe ---------- */
async function waveform(host, ddp, n, job) {
  const out = new Float32Array(n), total = ddp.dsl, size = ddp.imageSize, look = Math.max(1, Math.min(8, Math.floor(total / n)));
  const peak = async i => {
    let m = 0;
    for (let k = 0; k < 3; k++) { const o = Math.floor((i + k / 3) * total / n) * SEC; if (o + SEC > size) break; const d = await host.read(ddp.image, o, Math.min(look * SEC, size - o)), s = new Int16Array(d.slice(0, d.length & ~1).buffer); for (let j = 0; j < s.length; j += 3) { const v = Math.abs(s[j]); if (v > m) m = v; } }
    out[i] = m / 32768;
  };
  for (let i = 0; i < n; i += 24) { if (job && job.cancel) return out; await Promise.all(Array.from({ length: Math.min(24, n - i) }, (_, k) => peak(i + k))); }
  return out;
}
async function readSectors(host, ddp, start, count) {
  const a = Math.max(0, start - ddp.dss) * SEC, n = Math.min(count * SEC, ddp.imageSize - a); return n > 0 ? host.read(ddp.image, a, n) : new Uint8Array(0);
}

/* ---------- WAV und MP3 ---------- */
function id3(tags, cover) {
  const frames = [], be = n => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255];
  const u16 = s => { const o = [255, 254]; for (let i = 0; i < s.length; i++) o.push(s.charCodeAt(i) & 255, s.charCodeAt(i) >> 8); return o; };
  const fr = (id, body) => frames.push(Uint8Array.from([...ascii(id), ...be(body.length), 0, 0]), Uint8Array.from(body));
  for (const [id, v] of tags) { if (!v) continue;
    if (id === 'COMM') fr(id, [1, 100, 101, 117, 255, 254, 0, 0, ...u16(v)]);
    else if (id.startsWith('TXXX:')) fr('TXXX', [1, ...u16(id.slice(5)), 0, 0, ...u16(v)]);
    else if (/^(TRCK|TYER|TSRC)$/.test(id)) fr(id, [0, ...ascii(v)]); else fr(id, [1, ...u16(v)]); }
  if (cover) { const head = [0, ...ascii(cover[0] === 137 ? 'image/png' : 'image/jpeg'), 0, 3, 0]; frames.push(Uint8Array.from([...ascii('APIC'), ...be(head.length + cover.length), 0, 0]), Uint8Array.from(head), cover); }
  const b = concat(frames), n = b.length;
  return concat([Uint8Array.from([73, 68, 51, 3, 0, 0, n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127]), b]);
}
const tagsFor = (disc, i) => { const t = disc.tracks[i]; return [['TIT2', t.title || 'Titel ' + (i + 1)], ['TPE1', t.performer || disc.performer], ['TPE2', disc.performer], ['TALB', disc.title], ['TRCK', (i + 1) + '/' + disc.tracks.length], ['TYER', disc.year], ['TCON', disc.genreText || (disc.genre > 1 ? GENRES[disc.genre] : '')], ['TCOM', t.composer || disc.composer], ['TEXT', t.songwriter || disc.songwriter], ['TSRC', validISRC(cleanISRC(t.isrc)) ? cleanISRC(t.isrc) : ''], ['TXXX:ARRANGER', t.arranger || disc.arranger], ['TXXX:BARCODE', cleanEAN(disc.upc)], ['COMM', t.message || disc.message]]; };
function wavExtras(disc, i) {
  const t = disc.tracks[i], enc = new TextEncoder(), le = n => Uint8Array.from([n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24]);
  const chunk = (id, d) => concat([ascii(id), le(d.length), d, new Uint8Array(d.length & 1)]);
  const info = [['INAM', t.title], ['IART', t.performer || disc.performer], ['IPRD', disc.title], ['ITRK', String(i + 1)], ['ICRD', disc.year], ['ICMT', t.message]].filter(x => x[1]).map(([k, v]) => chunk(k, concat([enc.encode(v), new Uint8Array(1)])));
  return concat([chunk('LIST', concat([ascii('INFO'), ...info])), chunk('id3 ', id3(tagsFor(disc, i)))]);
}
function wavHeader(data, extra) {
  const b = new Uint8Array(44), v = new DataView(b.buffer); b.set(ascii('RIFF')); v.setUint32(4, 36 + data + extra, true); b.set(ascii('WAVEfmt '), 8); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, 44100, true); v.setUint32(28, 176400, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); b.set(ascii('data'), 36); v.setUint32(40, data, true); return b;
}
async function exportTracks(host, ddp, disc, opt, parent, job) { // opt: {format,bitrate,withPause,only:[i],cover,encoder}
  const list = opt.only || disc.tracks.map((_, i) => i), dir = await newFolder(host, parent, (disc.title || ddp.dir.split('/').pop()) + (opt.format === 'mp3' ? ' MP3' : ' WAV')), files = [];
  const len = i => trackEnd(disc, i, opt.withPause) - disc.tracks[i].start, total = list.reduce((s, i) => s + len(i), 0); let done = 0;
  try {
    for (const i of list) {
      const t = disc.tracks[i], name = num(i + 1, 2) + ' ' + safeName(t.title || 'Titel ' + (i + 1)) + '.' + opt.format, path = join(dir, name), w = new Writer(host, path), n = len(i);
      const extra = opt.format === 'wav' ? wavExtras(disc, i) : null;
      if (extra) await w.add(wavHeader(n * SEC, extra.length));
      else { await w.add(id3(tagsFor(disc, i), opt.cover)); opt.encoder.configure({ sampleRate: 44100, channels: 2, bitrate: opt.bitrate || 320 }); }
      const step = extra ? 400 : 75;
      for (let o = 0; o < n; o += step) {
        guard(job); const c = Math.min(step, n - o), d = await readSectors(host, ddp, t.start + o, c); if (d.length !== c * SEC) throw new Error('Die Audiodatei im DDP ist zu kurz.');
        if (extra) await w.add(d); else { const s = new Int16Array(d.slice().buffer), m = s.length / 2, l = new Float32Array(m), r = new Float32Array(m); for (let k = 0; k < m; k++) { l[k] = s[k * 2] / 32768; r[k] = s[k * 2 + 1] / 32768; } await w.add(opt.encoder.encode([l, r]).slice()); }
        done += c; report(job, done / total, 'Titel ' + (i + 1) + ': ' + (t.title || 'ohne Namen')); await tick();
      }
      await w.add(extra || opt.encoder.finalize().slice()); await w.flush(); files.push(name);
    }
  } catch (e) { await host.remove(dir); throw e; }
  return { dir, files };
}

/* ---------- Protokoll ---------- */
function sheet(disc, ddp) {
  const L = ['PQ-Protokoll', '', 'Album:      ' + (disc.title || '-'), 'Interpret:  ' + (disc.performer || '-'), 'EAN/UPC:    ' + (cleanEAN(disc.upc) || '-'), 'Master-ID:  ' + (disc.masterId || '-'), 'Titel:      ' + disc.tracks.length, 'Gesamtzeit: ' + msf(disc.leadOut) + ' (Min:Sek:Frames)', ''];
  L.push('Nr  Pause     Start     Länge     ISRC             Kopie  Titel');
  disc.tracks.forEach((t, i) => L.push([num(i + 1, 2), ' ' + msf(t.start - t.pregap), ' ' + msf(t.start), ' ' + msf(trackEnd(disc, i) - t.start), ' ' + (showISRC(cleanISRC(t.isrc)) || '-').padEnd(16), (t.copy ? 'ja' : 'nein').padEnd(6), (t.performer && t.performer !== disc.performer ? t.performer + ' - ' : '') + (t.title || '-')].join(' ')));
  L.push('AA            ' + msf(disc.leadOut) + '  Ende'); if (ddp && ddp.imageMD5) L.push('', 'MD5 der Audiodatei: ' + ddp.imageMD5); L.push('', 'Erstellt mit Pressfertig'); return L.join('\r\n') + '\r\n';
}

return { id3, readID3, readInfo, Stream, Writer, tagsFor, newFolder, report, guard, tick, MD5, md5, cleanISRC, validISRC, showISRC, nextISRC, cleanEAN, validEAN, eanDigit, toLatin, encodeCDText, decodeCDText, buildPQ, buildDDPID, buildDDPMS, probe, Source, layout, validate, createDDP, resaveDDP, openDDP, checkDDP, waveform, readSectors, exportTracks, trackEnd, sheet, msf, clock, safeName, join, FIELDS, GENRES, SEC, latin, ascii };
});
