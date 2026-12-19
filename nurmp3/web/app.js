'use strict';
const AUDIO = /\.(wav|wave|bwf|w64|rf64|aiff?|aifc|caf|flac|m4a|m4b|m4r|mp4|m4v|mov|aac|adts|alac|mp3|mp2|mp1|mpga|ac3|eac3|ec3|amr|3gp|3g2|au|snd|sd2|ogg|oga|opus)$/i, HOPELESS = /\.(wma|ape|wv|mpc|tak|tta|dsf|dff|ra|rm|shn|m4p|aax)$/i;
let items = [], uid = 0, job = null, drag = null; const R = $('rows'), dlg = $('dlg');
const KIND = p => ({ m4a: 'M4A', aif: 'AIFF', aiff: 'AIFF' }[(p.split('.').pop() || '').toLowerCase()] || p.split('.').pop().toUpperCase());
const base = p => p.split('/').pop();
const nice = p => base(p).replace(/\.[^.]+$/, '').replace(/^\s*\d{1,3}\s*[-._)]*\s+(?=\S)/, '').replace(/_/g, ' ').trim() || base(p);
function ask(html) { return new Promise(res => { dlg.innerHTML = '<form method="dialog">' + html + '</form>'; dlg.returnValue = ''; dlg.onclose = () => res(dlg.returnValue); dlg.showModal(); }); }
const message = (h, p) => ask(`<h2>${esc(h)}</h2><p>${esc(p)}</p><div class="row"><button class="b p" value="ok">OK</button></div>`);

/* ---------- Dateien erkennen ---------- */
const vorbisTags = (b, at, m) => { // Vorbis-Kommentare (FLAC, Ogg, Opus)
  const v = new DataView(b.buffer, b.byteOffset, b.length), td = new TextDecoder(), map = { TITLE: 'title', ARTIST: 'performer', ALBUM: 'album', ALBUMARTIST: 'albumArtist', COMPOSER: 'composer', LYRICIST: 'songwriter', ISRC: 'isrc', DATE: 'year', GENRE: 'genre' };
  try { let i = at + 4 + v.getUint32(at, true), n = v.getUint32(i, true); i += 4; while (n-- > 0) { const l = v.getUint32(i, true); i += 4; if (i + l > b.length) break; const s = td.decode(b.subarray(i, i + Math.min(l, 2000))), k = s.indexOf('='), key = map[s.slice(0, k).toUpperCase()]; if (key && !m[key]) m[key] = s.slice(k + 1).trim(); i += l; } } catch (e) {}
};
const findText = (b, t) => { for (let i = 0; i + t.length < b.length; i++) { let k = 0; while (k < t.length && b[i + k] === t.charCodeAt(k)) k++; if (k === t.length) return i; } return -1; };
async function tags(path) {
  const m = {}, size = await host.size(path), h = await host.read(path, 0, Math.min(size, 65536)), id = E.latin(h.subarray(0, 4));
  if (id.startsWith('ID3')) { const n = 10 + (h[6] << 21 | h[7] << 14 | h[8] << 7 | h[9]); E.readID3(n > h.length ? await host.read(path, 0, Math.min(n, size, 3e7)) : h, m); }
  else if (id === 'fLaC') { let at = 4; for (;;) { const b = await host.read(path, at, 4); if (b.length < 4) break; const n = b[1] << 16 | b[2] << 8 | b[3], t = b[0] & 127; if (t === 4) vorbisTags(await host.read(path, at + 4, n), 0, m); if (t === 6 && n < 3e7 && !m.cover) { const d = await host.read(path, at + 4, n), v = new DataView(d.buffer, d.byteOffset, d.length); let i = 8 + v.getUint32(4); i += 4 + v.getUint32(i) + 16; const c = d.slice(i + 4, i + 4 + v.getUint32(i)); if (c[0] === 255 || c[0] === 137) m.cover = c; } at += 4 + n; if (b[0] & 128) break; } }
  else if (id === 'OggS') { const o = findText(h, 'OpusTags'), v = findText(h, '\x03vorbis'); if (o >= 0) vorbisTags(h, o + 8, m); else if (v >= 0) vorbisTags(h, v + 7, m); m.ogg = findText(h, 'OpusHead') >= 0 ? 'opus' : findText(h, '\x01vorbis') >= 0 ? 'vorbis' : ''; const t = await host.read(path, Math.max(0, size - 65536), Math.min(size, 65536)); for (let i = t.length - 14; i >= 0; i--) if (t[i] === 79 && t[i + 1] === 103 && t[i + 2] === 103 && t[i + 3] === 83) { const g = new DataView(t.buffer, t.byteOffset).getUint32(i + 6, true), r = m.ogg === 'opus' ? 48000 : new DataView(h.buffer, h.byteOffset).getUint32(v >= 0 ? findText(h, '\x01vorbis') + 12 : 0, true); m.seconds = g / r; break; } }
  else if (/^(RIFF|RF64|BW64|FORM)$/.test(id)) { try { Object.assign(m, (await E.probe(host, path)).meta); } catch (e) {} }
  return m;
}
async function addOne(path, bad) {
  if (HOPELESS.test(path)) return bad.push(base(path) + ' (' + KIND(path) + ' kann der Mac nicht lesen)');
  try {
    const m = await tags(path); let i = { seconds: m.seconds, rate: 0 };
    if (!m.ogg) { i = await rpc('audio.info', { path }); for (const k in i.meta || {}) if (!m[k]) m[k] = i.meta[k]; if (!m.cover && i.cover) m.cover = Uint8Array.from(atob(i.cover), c => c.charCodeAt(0)); }
    items.push({ id: ++uid, type: 'file', path, kind: KIND(path), title: m.title || nice(path), performer: m.performer || '', seconds: i.seconds, meta: m, state: '' });
  } catch (e) { bad.push(base(path) + ' (' + (e.message || e) + ')'); }
}
async function addDDP(dir, bad) {
  try { const x = await E.openDDP(host, dir), d = x.disc; d.tracks.forEach((t, i) => items.push({ id: ++uid, type: 'ddp', ddp: x, index: i, kind: 'DDP: ' + (d.title || base(dir)), title: t.title || 'Titel ' + (i + 1), performer: t.performer || d.performer, seconds: (E.trackEnd(d, i) - t.start) / 75, meta: { album: d.title, albumArtist: d.performer, isrc: t.isrc, composer: t.composer || d.composer, songwriter: t.songwriter || d.songwriter, genre: d.genreText }, state: '' })); } catch (e) { bad.push(base(dir) + ' (' + e.message + ')'); }
}
async function walk(dir, bad, depth) {
  const l = await host.list(dir); if (l.some(f => /^DDPID$/i.test(f.name))) return addDDP(dir, bad);
  l.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
  for (const f of l) { const p = E.join(dir, f.name); if (f.dir) { if (depth < 8) await walk(p, bad, depth + 1); } else if (AUDIO.test(f.name)) await addOne(p, bad); else if (HOPELESS.test(f.name)) bad.push(f.name + ' (' + KIND(p) + ' kann der Mac nicht lesen)'); hint('Dateien werden gelesen: ' + items.length); }
}
let loading = false;
async function dropped(paths) {
  if (job || loading || dlg.open) return; loading = true; const bad = [], before = items.length; $('foot').hidden = false; $('go').disabled = true;
  try {
    for (const p of paths.slice().sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))) {
      let dir = false; try { await host.list(p); dir = true; } catch (e) {}
      if (dir) await walk(p, bad, 0); else if (/\/(DDPID|DDPMS)$/i.test(p)) { if (!paths.some(x => x !== p && /\/DDPID$/i.test(x) && x < p && x.replace(/\/[^/]+$/, '') === p.replace(/\/[^/]+$/, ''))) await addDDP(p.replace(/\/[^/]+$/, ''), bad); } else await addOne(p, bad);
    }
  } catch (e) { bad.push(e.message); }
  loading = false; show(); if (bad.length) await message(items.length > before ? 'Einige Dateien gehen nicht' : 'Das geht leider nicht', bad.slice(0, 5).join(', ') + (bad.length > 5 ? ' und ' + (bad.length - 5) + ' weitere' : '') + '.');
  else if (items.length === before) await message('Keine Musik gefunden', 'In diesem Ordner liegen keine Audiodateien und kein DDP.');
}

/* ---------- Anzeige ---------- */
const hint = (t, c) => { $('hint').textContent = t; $('hint').className = 'hint ' + (c || ''); };
const len = s => s ? E.clock(Math.round(s * 75)) : '';
function show() {
  $('empty').hidden = !!items.length; $('list').hidden = $('foot').hidden = !items.length; if (!items.length) return;
  R.innerHTML = items.map((x, i) => `<tr data-i="${i}"><td class="n"><span class="grip" draggable="${!job}" title="Ziehen zum Umsortieren">${i + 1}</span></td><td><input type="text" data-k="title" value="${esc(x.title)}" aria-label="Titel ${i + 1}" autocomplete="off" spellcheck="false"></td><td><input type="text" data-k="performer" value="${esc(x.performer)}" aria-label="Interpret ${i + 1}" autocomplete="off" spellcheck="false"></td><td class="kind" title="${esc(x.path || x.ddp.dir)}">${esc(x.kind)}</td><td class="num">${len(x.seconds)}</td><td style="padding-left:16px"><span class="st ${x.state}" id="s${x.id}">${esc(x.note || '')}</span></td><td><button class="ib" data-a="del" aria-label="Titel ${i + 1} entfernen"${job ? ' disabled' : ''}>${svg('del')}</button></td></tr>`).join('');
  $('total').textContent = items.length + (items.length === 1 ? ' Titel, ' : ' Titel, ') + len(items.reduce((s, x) => s + (x.seconds || 0), 0)) + ' Minuten';
  for (const b of ['add', 'clear', 'num', 'name']) $(b).disabled = !!job; $('go').disabled = !!job || loading; $('stop').hidden = !job; if (!job) { $('fill').style.width = 0; hint('Schon vorhandene MP3s werden unverändert kopiert.'); }
}
const state = (x, s, n) => { x.state = s; x.note = n; const e = $('s' + x.id); if (e) { e.className = 'st ' + s; e.textContent = n; } };

/* ---------- Umwandeln ---------- */
let encoder = null; const getEncoder = async () => encoder || (encoder = await WasmMediaEncoder.createEncoder('audio/mpeg', new Uint8Array(await (await fetch('mp3.wasm')).arrayBuffer())));
const tagList = (x, nr, of) => { const m = x.meta; return [['TIT2', x.title], ['TPE1', x.performer], ['TALB', m.album], ['TPE2', m.albumArtist], ['TRCK', nr ? nr + '/' + of : ''], ['TYER', (/\d{4}/.exec(m.year || '') || [''])[0]], ['TCON', m.genre], ['TCOM', m.composer], ['TEXT', m.songwriter], ['TSRC', E.validISRC(E.cleanISRC(m.isrc)) ? E.cleanISRC(m.isrc) : '']]; };
const target = r => r === 48000 || r === 44100 || r === 32000 ? r : r > 48000 && r % 48000 === 0 ? 48000 : 44100; // 320 kbit/s gibt es nur ab 32 kHz
async function source(x) { // -> {rate, total(Samples), read, close}
  if (x.type === 'ddp') { const d = x.ddp.disc, a = d.tracks[x.index].start, n = E.trackEnd(d, x.index) - a; let o = 0; return { rate: 44100, total: n * 588, close() {}, read: async () => { if (o >= n) return null; const c = Math.min(75, n - o), b = await E.readSectors(host, x.ddp, a + o, c); if (b.length !== c * 2352) throw new Error('DDP ist unvollständig'); o += c; const s = new Int16Array(b.slice().buffer), m = s.length / 2, l = new Float32Array(m), r = new Float32Array(m); for (let i = 0; i < m; i++) { l[i] = s[2 * i] / 32768; r[i] = s[2 * i + 1] / 32768; } return [l, r]; } }; }
  if (x.meta.ogg) {
    const D = x.meta.ogg === 'opus' ? window['ogg-opus-decoder'].OggOpusDecoder : window['ogg-vorbis-decoder'].OggVorbisDecoder, dec = new D({ forceStereo: true }); await dec.ready;
    const size = await host.size(x.path); let at = 0, first = null, rate = 0;
    const pull = async () => { for (;;) { if (at > size) return null; let r; if (at >= size) { at = size + 1; r = await dec.flush(); } else { const b = await host.read(x.path, at, Math.min(262144, size - at)); at += b.length; r = await dec.decode(b); } if (r.samplesDecoded) { rate = r.sampleRate; const c = r.channelData.map(y => y.slice(0, r.samplesDecoded)); if (c.length > 2) throw new Error('Mehrkanal-Ogg geht nicht'); return [c[0], c[1] || c[0]]; } } };
    first = await pull(); if (!first) { dec.free(); throw new Error('Datei ist leer oder beschädigt'); }
    return { rate, total: (x.seconds || 0) * rate, close: () => dec.free(), read: async () => { if (first) { const f = first; first = null; return f; } return pull(); } };
  }
  const i = await rpc('audio.open', { path: x.path });
  return { rate: i.rate, total: i.seconds * i.rate, close: () => rpc('audio.close', { id: i.id }), read: async () => { const r = await fetch('/pcm?' + q({ id: i.id })); if (!r.ok) throw new Error('Datei ist beschädigt oder geschützt'); const f = new Float32Array(await r.arrayBuffer()), m = f.length / 2; if (!m) return null; const a = new Float32Array(m), b = new Float32Array(m); for (let k = 0; k < m; k++) { a[k] = f[2 * k]; b[k] = f[2 * k + 1]; } return [a, b]; } };
}
async function convert(x, path, nr, of, onp) {
  const head = E.id3(tagList(x, nr, of), x.meta.cover), w = new E.Writer(host, path); await w.add(head);
  if (x.kind === 'MP3') { // nur neue Tags, Ton unangetastet
    const size = await host.size(x.path), h = await host.read(x.path, 0, 10); let at = E.latin(h.subarray(0, 3)) === 'ID3' ? 10 + (h[6] << 21 | h[7] << 14 | h[8] << 7 | h[9]) + (h[5] & 16 ? 10 : 0) : 0;
    const tail = await host.read(x.path, Math.max(0, size - 128), 128), end = E.latin(tail.subarray(0, 3)) === 'TAG' ? size - 128 : size;
    if (at >= end) throw new Error('Datei ist leer'); for (; at < end;) { E.guard(job); const b = await host.read(x.path, at, Math.min(1 << 20, end - at)); if (!b.length) throw new Error('Datei ist nicht lesbar'); await w.add(b); at += b.length; onp(at / end); }
    return w.flush();
  }
  const s = await source(x);
  try {
    const rate = target(s.rate), st = new E.Stream(s.read, s.rate, rate), enc = await getEncoder(); enc.configure({ sampleRate: rate, channels: 2, bitrate: 320 }); let done = 0;
    for (;;) { E.guard(job); const [l, r] = await st.nextFloat(44100); if (!l.length) break; done += l.length; await w.add(enc.encode([l, r]).slice()); onp(s.total ? Math.min(1, done / (s.total * rate / s.rate)) : 0); await E.tick(); }
    if (!done) throw new Error('Kein Ton in der Datei'); x.out = done / rate; await w.add(enc.finalize().slice()); await w.flush();
  } finally { await s.close(); }
}
async function runAll(parent) {
  job = { cancel: false }; rpc('busy', { on: true }); items.forEach(x => { x.state = ''; x.note = 'wartet'; }); show(); const all = items.reduce((s, x) => s + (x.seconds || 60), 0), used = new Set(), num = $('num').checked, wide = Math.max(2, String(items.length).length); let sum = 0, ok = 0, err = 0, dir = null, files = [];
  try {
    dir = await E.newFolder(host, parent, $('name').value || 'Meine MP3s');
    for (let i = 0; i < items.length; i++) {
      const x = items[i]; let n = (num ? String(i + 1).padStart(wide, '0') + ' ' : '') + E.safeName((x.performer ? x.performer + ' - ' : '') + x.title), name = n, k = 2; while (used.has(name.toLowerCase())) name = n + ' ' + k++; used.add(name.toLowerCase()); name += '.mp3';
      hint('Titel ' + (i + 1) + ' von ' + items.length + ': ' + x.title); const path = E.join(dir, name);
      try { await convert(x, path, num ? i + 1 : 0, items.length, p => { state(x, '', Math.round(p * 100) + ' %'); $('fill').style.width = (sum + p * (x.seconds || 60)) / all * 100 + '%'; }); state(x, 'ok', x.kind === 'MP3' ? 'kopiert' : 'fertig'); ok++; files.push(name); }
      catch (e) { if (await host.exists(path)) await host.remove(path); if (e.cancelled) throw e; const t = e.message || String(e); state(x, 'error', t.length > 60 ? 'nicht lesbar oder beschädigt' : t); err++; }
      sum += x.seconds || 60;
    }
  } catch (e) { if (e.cancelled) items.forEach(x => { if (x.state !== 'ok' && x.state !== 'error') { x.note = 'abgebrochen'; } }); else { job = null; rpc('busy', { on: false }); show(); await message('Das hat nicht geklappt', e.message); return null; } }
  const c = job.cancel; job = null; rpc('busy', { on: false }); show(); if (!ok && dir) { await host.remove(dir); dir = null; } return { ok, err, dir, files, cancelled: c };
}
async function go() {
  const t = await rpc('pick', { kind: 'target', message: 'Wo soll der Ordner mit den MP3s gespeichert werden?' }); if (!t || !t[0]) return; const r = await runAll(t[0]); if (!r || (r.cancelled && !r.ok)) return;
  if (!r.ok) return message('Keine Datei ließ sich umwandeln', 'Die Gründe stehen in der Liste.');
  if (await ask(`<h2>${r.cancelled ? 'Abgebrochen' : r.err ? 'Fertig, aber nicht alles ging' : 'Fertig'}</h2><p>${r.ok} ${r.ok === 1 ? 'MP3 liegt' : 'MP3s liegen'} im Ordner „${esc(base(r.dir))}“.${r.err ? ' ' + r.err + (r.err === 1 ? ' Datei ging' : ' Dateien gingen') + ' nicht, die Gründe stehen in der Liste.' : ''}</p><div class="row"><button class="b" value="show">Im Finder zeigen</button><button class="b p" value="ok">OK</button></div>`) === 'show') rpc('reveal', { path: r.dir });
}

/* ---------- Ereignisse ---------- */
const pick = async () => { const p = await rpc('pick', { kind: 'media' }); if (p && p.length) await dropped(p); };
$('pick0').onclick = $('add').onclick = pick; $('go').onclick = go; $('stop').onclick = () => { if (job) job.cancel = true; }; $('clear').onclick = () => { items = []; show(); };
$('name').value = 'Meine MP3s'; $('num').checked = true;
R.addEventListener('input', e => { const k = e.target.dataset.k; if (k) items[+e.target.closest('tr').dataset.i][k] = e.target.value; });
R.addEventListener('click', e => { const b = e.target.closest('[data-a=del]'); if (b && !job) { items.splice(+b.closest('tr').dataset.i, 1); show(); } });
R.addEventListener('dragstart', e => { const g = e.target.closest('.grip'); if (!g || job) return e.preventDefault(); drag = +g.closest('tr').dataset.i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(drag)); });
R.addEventListener('dragover', e => { if (drag === null) return; e.preventDefault(); const r = e.target.closest('tr'); R.querySelectorAll('.over').forEach(x => x !== r && x.classList.remove('over')); if (r) r.classList.add('over'); });
R.addEventListener('drop', e => { const r = e.target.closest('tr'); if (drag === null || !r) return; e.preventDefault(); const [m] = items.splice(drag, 1); items.splice(+r.dataset.i, 0, m); drag = null; show(); });
R.addEventListener('dragend', () => { drag = null; R.querySelectorAll('.over').forEach(x => x.classList.remove('over')); });
window.onNative = m => { if (m.type === 'drop' || m.type === 'open') dropped(m.paths); if (m.type === 'menu' && !job && !dlg.open) pick(); };

/* ---------- Selbsttest auf dem Bau-Mac: alles in <ordner>/quellen umwandeln ---------- */
async function selftest(dir) {
  const log = []; let code = 0; const ok = (c, m) => { if (!c) throw new Error(m); };
  try {
    await dropped([E.join(dir, 'quellen')]); if (dlg.open) { log.push('Hinweis: ' + dlg.textContent); dlg.close(); }
    log.push(items.map(x => x.kind + ' | ' + x.title + ' | ' + x.performer + ' | ' + (x.seconds || 0).toFixed(2)).join('\n')); const want = (await host.list(E.join(dir, 'quellen'))).length; ok(items.length >= want, 'Nur ' + items.length + ' von ' + want);
    const r = await runAll(dir); items.forEach(x => log.push(x.kind + ': ' + x.note)); ok(r && r.err === 0, 'Fehler beim Umwandeln');
    for (let i = 0; i < r.files.length; i++) { // Ergebnis zurücklesen: Länge und Lautstärke
      const n = r.files[i], it = { type: 'file', path: E.join(r.dir, n), meta: {}, kind: 'x' }, s = await source(it); let c = 0, pk = 0, pr = 0; for (;;) { const b = await s.read(); if (!b) break; c += b[0].length; for (let k = 0; k < b[0].length; k += 3) { pk = Math.max(pk, Math.abs(b[0][k])); pr = Math.max(pr, Math.abs(b[1][k])); } } await s.close();
      log.push(n + ': ' + (c / s.rate).toFixed(2) + ' s, ' + s.rate + ' Hz, Pegel ' + pk.toFixed(2) + '/' + pr.toFixed(2)); ok(Math.abs(c / s.rate - items[i].seconds) < .2, n + ': Länge'); ok(pk > .4 && pk < .62 && pr > .4 && pr < .62, n + ': Pegel');
    }
    await rpc('snapshot', { path: E.join(dir, 'nurmp3.png') }); log.push('ALLES OK');
  } catch (e) { code = 1; log.push('FEHLER ' + e.message + ' ' + (e.stack || '')); }
  await rpc('finish', { path: E.join(dir, 'ergebnis.txt'), text: log.join('\n') + '\n', code });
}
show(); rpc('ready').then(i => { if (i && i.selftest) selftest(i.selftest); else if (i && i.open && i.open.length) dropped(i.open); }).catch(() => {});
