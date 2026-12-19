'use strict';
const E = Engine, $ = id => document.getElementById(id), esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ICON = { play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor"/>', pause: '<path d="M6 4.5h4v15H6zM14 4.5h4v15h-4z" fill="currentColor"/>', more: '<path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>', del: '<path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' };
const svg = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;

/* ---------- Verbindung zum Mac ---------- */
const bridge = window.webkit && webkit.messageHandlers && webkit.messageHandlers.bridge;
let rawWrite = true;
async function rpc(cmd, a = {}) {
  if (bridge) return bridge.postMessage(Object.assign({ cmd }, a));
  const r = await fetch('/rpc', { method: 'POST', body: JSON.stringify(Object.assign({ cmd }, a)) }), j = await r.json(); if (j && j.error) throw new Error(j.error); return j.value;
}
const q = o => Object.entries(o).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
const b64 = d => { let s = ''; for (let i = 0; i < d.length; i += 32768) s += String.fromCharCode.apply(null, d.subarray(i, i + 32768)); return btoa(s); };
const host = {
  async read(path, off, len) { if (len <= 0) return new Uint8Array(0); const r = await fetch('/read?' + q({ path, off, len })); if (!r.ok) throw new Error('Die Datei „' + path.split('/').pop() + '“ lässt sich nicht lesen. Liegt sie noch am selben Ort?'); return new Uint8Array(await r.arrayBuffer()); },
  async write(path, off, d) {
    if (rawWrite) { const r = await fetch('/write?' + q({ path, off, len: d.length }), { method: 'POST', body: d.byteLength === d.buffer.byteLength ? d.buffer : d.slice().buffer }); if (r.ok) return; if (r.status !== 422) throw new Error('Speichern ging nicht. Ist noch genug Platz auf der Festplatte?'); rawWrite = false; }
    for (let i = 0; i < d.length || i === 0; i += 786432) await rpc('write64', { path, off: off + i, data: b64(d.subarray(i, i + 786432)) });
  },
  size: path => rpc('size', { path }), list: path => rpc('list', { path }), exists: path => rpc('exists', { path }), mkdir: path => rpc('mkdir', { path }), remove: path => rpc('remove', { path }),
};

/* ---------- Zustand ---------- */
const blank = () => ({ title: '', performer: '', songwriter: '', composer: '', arranger: '', message: '', genre: 0, genreText: '', upc: '', year: '', masterId: '', language: 9, tracks: [] });
const S = { tab: 'new', draft: blank(), ddp: null, edit: null, checked: null, wave: null };
const disc = () => S.tab === 'new' ? S.draft : S.edit;
try { const d = JSON.parse(localStorage.getItem('entwurf')); if (d && d.tracks) S.draft = Object.assign(blank(), d); } catch (e) {}
const save = () => { try { localStorage.setItem('entwurf', JSON.stringify(S.draft)); } catch (e) {} };
function planned() {
  const d = disc(); if (S.tab === 'open') return d;
  const p = E.layout(d.tracks.map(t => ({ frames: t.audio.frames, pause: t.pause }))); return Object.assign({}, d, { leadOut: p.leadOut, tracks: d.tracks.map((t, i) => Object.assign({}, t, p.tracks[i])) });
}
const changed = () => S.ddp && JSON.stringify(strip(S.edit)) !== JSON.stringify(strip(S.ddp.disc));
const strip = d => { const { year, ...r } = d; return r; };

/* ---------- Anzeige ---------- */
const ALBUM = [['title', 'Albumtitel'], ['performer', 'Album-Interpret'], ['upc', 'EAN / UPC'], ['genre', 'Genre'], ['year', 'Jahr']], ALBUM2 = [['songwriter', 'Text'], ['composer', 'Komposition'], ['arranger', 'Arrangement'], ['message', 'Mitteilung'], ['masterId', 'Master-ID / Katalognr.']];
function field([k, l], o) { return k === 'genre' ? `<label class="f">${l}<select data-k="genre">${E.GENRES.map((g, i) => `<option value="${i}"${i === (o.genre || 0) ? ' selected' : ''}>${esc(g || 'Keins')}</option>`).join('')}</select></label>` : `<label class="f">${l}<input type="text" data-k="${k}" value="${esc(o[k])}" autocomplete="off" spellcheck="false"${k === 'year' ? ' title="Steht nur in MP3 und WAV, nicht auf der CD"' : ''}${k === 'masterId' ? ' maxlength="48"' : ''}></label>`; }
function show() {
  const d = disc(), neu = S.tab === 'new', has = d && d.tracks.length;
  $('tNew').setAttribute('aria-selected', neu); $('tOpen').setAttribute('aria-selected', !neu);
  $('vEmpty').hidden = !!has; $('vDisc').hidden = !has; $('foot').hidden = !has;
  if (!has) {
    $('eH').textContent = neu ? 'Neues CD-Master' : 'DDP anhören und prüfen';
    $('eP').textContent = neu ? 'Zieh deine fertigen Titel als WAV oder AIFF hierher, einen pro Datei.' : 'Zieh den DDP-Ordner hierher. Darin liegen Dateien wie DDPID und IMAGE.DAT.';
    $('eB').textContent = neu ? 'Audiodateien wählen' : 'DDP-Ordner wählen'; return;
  }
  $('player').hidden = neu; $('add').hidden = !neu; $('hP').textContent = neu ? 'Pause (s)' : 'Start'; $('reset').textContent = neu ? 'Alles leeren' : 'Anderes DDP öffnen';
  $('album').innerHTML = ALBUM.map(f => field(f, d)).join(''); $('album2').innerHTML = ALBUM2.map(f => field(f, d)).join('');
  $('acts').innerHTML = neu ? '<button class="b p" id="make">DDP erstellen</button>' : '<button class="b" id="pq">Protokoll</button><button class="b" id="resave">Als neues DDP speichern</button><button class="b" id="exp">In WAV oder MP3 umwandeln</button><button class="b p" id="chk">DDP prüfen</button>';
  rows(); $('check').hidden = true; if (!neu) { results(); drawWave(); playerText(); }
}
const openRows = new Set();
function rows() {
  const d = disc(), neu = S.tab === 'new', p = planned();
  $('rows').innerHTML = d.tracks.map((t, i) => {
    const open = openRows.has(i), len = neu ? t.audio.frames / 588 : E.trackEnd(d, i) - t.start;
    return `<tr data-i="${i}"${neu ? '' : ` id="r${i}"`}><td class="n">${neu ? `<span class="grip" draggable="true" title="Ziehen zum Umsortieren">${i + 1}</span>` : `<button class="ib" data-a="play" aria-label="Titel ${i + 1} abspielen">${svg('play')}</button>`}</td>
<td><input type="text" data-k="title" value="${esc(t.title)}" aria-label="Titel ${i + 1}" placeholder="Titel ${i + 1}" autocomplete="off" spellcheck="false"></td><td><input type="text" data-k="performer" value="${esc(t.performer)}" aria-label="Interpret ${i + 1}" autocomplete="off" spellcheck="false"></td>
<td><input type="text" class="num" style="text-align:left" data-k="isrc" value="${esc(E.showISRC(E.cleanISRC(t.isrc)))}" aria-label="ISRC ${i + 1}" placeholder="DE-A12-26-00001" autocomplete="off" spellcheck="false"></td>
<td class="num">${neu ? `<input type="text" class="num" data-k="pause" value="${String(t.pause).replace('.', ',')}" aria-label="Pause vor Titel ${i + 1} in Sekunden" inputmode="decimal">` : E.clock(t.start)}</td><td class="num">${E.clock(len)}</td>
<td style="text-align:right"><button class="ib" data-a="more" aria-label="Mehr zu Titel ${i + 1}" aria-expanded="${open}">${svg('more')}</button>${neu ? `<button class="ib" data-a="del" aria-label="Titel ${i + 1} entfernen">${svg('del')}</button>` : ''}</td></tr>${open ? `<tr class="det" data-i="${i}"><td colspan="7"><div class="fields">${ALBUM2.slice(0, 4).map(f => field(f, t)).join('')}</div><div class="row" style="margin-top:8px"><label class="chk"><input type="checkbox" data-k="copy"${t.copy ? ' checked' : ''}> Digitale Kopie erlaubt</label><label class="chk"><input type="checkbox" data-k="emphasis"${t.emphasis ? ' checked' : ''}> Pre-Emphasis (fast nie nötig)</label><span class="sp"></span>${neu ? `<button class="b" data-a="up"${i ? '' : ' disabled'}>Nach oben</button><button class="b" data-a="down"${i < d.tracks.length - 1 ? '' : ' disabled'}>Nach unten</button>` : ''}</div>${neu ? `<p class="src">${esc(t.audio.path.split('/').pop())}: ${(t.audio.rate / 1000).toLocaleString('de')} kHz, ${t.audio.bits} Bit${t.audio.native ? ', wird bitgenau übernommen' : ', wird auf 44,1 kHz / 16 Bit umgerechnet'}${t.audio.channels === 1 ? ', Mono auf beide Kanäle' : ''}</p>` : `<p class="src">Pause davor ${E.msf(t.start - t.pregap)}, Start ${E.msf(t.start)} (Min:Sek:Frames)${S.ddp.peaks ? ', Spitzenpegel ' + (S.ddp.peaks[i] === -Infinity ? 'Stille' : S.ddp.peaks[i].toFixed(1).replace('.', ',') + ' dBFS') : ''}</p>`}</td></tr>` : ''}`;
  }).join(''); status();
}
function status() {
  const d = planned(), v = E.validate(d), neu = S.tab === 'new', max = 360000, bad = v.filter(x => x.level === 'error'), h = $('hint');
  $('total').textContent = d.tracks.length + ' Titel, ' + E.clock(d.leadOut) + ' von 80:00 Minuten'; $('fill').style.width = Math.min(100, d.leadOut / max * 100) + '%'; $('fill').style.background = d.leadOut > max ? 'var(--err)' : '';
  const w = bad[0] || v[0]; h.className = 'hint ' + (w ? w.level : ''); h.textContent = w ? w.text + (v.length > 1 ? ' (+' + (v.length - 1) + ' weitere)' : '') : neu ? 'Alles bereit fürs Presswerk.' : 'Angaben vollständig.'; h.title = v.map(x => x.text).join('\n');
  if (neu) $('make').disabled = !!bad.length; else $('resave').disabled = !changed() || !!bad.length;
  document.querySelectorAll('#rows input[data-k=isrc]').forEach((el, i) => { const s = E.cleanISRC(d.tracks[i].isrc); el.classList.toggle('bad', !!s && !E.validISRC(s)); });
  const u = document.querySelector('#album [data-k=upc]'), c = E.cleanEAN(d.upc); if (u) u.classList.toggle('bad', !!c && !E.validEAN(c));
}
function results() {
  const c = S.checked; $('check').hidden = !c; if (!c) return;
  $('verdict').textContent = c.errors ? 'Nicht fertig fürs Presswerk: ' + c.errors + (c.errors === 1 ? ' Fehler' : ' Fehler') : c.warnings ? 'Technisch in Ordnung, mit ' + c.warnings + (c.warnings === 1 ? ' Hinweis' : ' Hinweisen') : 'Alles in Ordnung';
  $('res').innerHTML = c.list.map(x => `<li class="${x.level}"><b>${{ error: 'Fehler', warn: 'Hinweis', ok: 'OK' }[x.level]}</b><span>${esc(x.text)}</span></li>`).join('');
}

/* ---------- Dialoge ---------- */
const dlg = $('dlg'); let job = null;
dlg.addEventListener('cancel', e => { if (job) e.preventDefault(); });
function ask(html, onOpen) { return new Promise(res => { dlg.innerHTML = '<form method="dialog">' + html + '</form>'; dlg.returnValue = ''; dlg.onclose = () => res(dlg.returnValue); if (onOpen) onOpen(dlg); dlg.showModal(); }); }
const message = (h, p) => ask(`<h2>${esc(h)}</h2><p>${esc(p)}</p><div class="row"><button class="b p" value="ok">OK</button></div>`);
async function run(title, fn) {
  if (job) return; rpc('busy', { on: true }); job = { cancel: false, progress(p, t) { const b = $('jp'); if (b) { b.value = p; $('jt').textContent = t || ''; } } }; stop();
  dlg.onclose = null; dlg.innerHTML = `<h2>${esc(title)}</h2><progress id="jp" max="1" value="0" aria-label="Fortschritt"></progress><p class="num" id="jt" style="margin-top:8px;color:var(--mute)">Einen Moment …</p><div class="row"><button class="b" id="jc">Abbrechen</button></div>`;
  $('jc').onclick = () => { job.cancel = true; $('jc').disabled = true; }; dlg.showModal(); let r, err;
  try { r = await fn(job); } catch (e) { err = e; } job = null; rpc('busy', { on: false }); dlg.close();
  if (err) { if (!err.cancelled) await message('Das hat nicht geklappt', err.message || String(err)); return null; } return r;
}
async function done(title, text, dir) { if (await ask(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row"><button class="b" value="show">Im Finder zeigen</button><button class="b p" value="ok">Fertig</button></div>`) === 'show') rpc('reveal', { path: dir }); }

/* ---------- Aktionen ---------- */
const nice = p => p.split('/').pop().replace(/\.[^.]+$/, '').replace(/^\s*\d{1,2}\s*[-._)]*\s+(?=\S)/, '').replace(/_/g, ' ').trim();
async function addFiles(paths) {
  const bad = []; S.tab = 'new'; const d = S.draft;
  for (const p of paths.slice().sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))) {
    try { const a = await E.probe(host, p), m = a.meta; delete a.meta; if (!d.title && m.album) d.title = m.album; if (!d.performer && m.performer) d.performer = m.performer;
      d.tracks.push({ title: m.title || nice(p), performer: m.performer || d.performer, songwriter: m.songwriter || '', composer: m.composer || '', arranger: '', message: '', isrc: m.isrc || '', pause: 2, copy: false, emphasis: false, audio: a }); } catch (e) { bad.push(p.split('/').pop() + ': ' + e.message); }
  }
  save(); show(); if (bad.length) await message('Nicht alle Dateien passen', bad.slice(0, 4).join(' ') + (bad.length > 4 ? ' Und ' + (bad.length - 4) + ' weitere.' : ''));
}
async function openFolder(dir) {
  stop(); try { const x = await E.openDDP(host, dir); S.ddp = x; S.edit = JSON.parse(JSON.stringify(x.disc)); S.edit.year = ''; S.tab = 'open'; S.checked = x.issues.length ? { list: x.issues, errors: x.issues.filter(i => i.level === 'error').length, warnings: x.issues.filter(i => i.level === 'warn').length } : null; S.wave = null; P.at = x.disc.tracks[0].start; openRows.clear(); show();
    const w = await E.waveform(host, x, 500); if (S.ddp === x) { S.wave = w; drawWave(); } return true; } catch (e) { await message('DDP lässt sich nicht öffnen', e.message); return false; }
}
async function dropped(paths) {
  if (job || dlg.open) return; const files = [];
  for (const p of paths) { let l = null; try { l = await host.list(p); } catch (e) {}
    if (l) { if (l.some(f => /^DDPID$/i.test(f.name))) return openFolder(p); files.push(...l.filter(f => /\.(wav|aiff?|aifc|bwf)$/i.test(f.name)).map(f => E.join(p, f.name))); }
    else if (/\/(DDPID|DDPMS|IMAGE\.DAT|PQDESCR|SD)$/i.test(p)) return openFolder(p.replace(/\/[^/]+$/, '')); else files.push(p); }
  if (files.length) return addFiles(files); return message('Nichts Passendes gefunden', 'In dem Ordner liegen weder ein DDP noch WAV- oder AIFF-Dateien.');
}
const pickFiles = async () => { const p = await rpc('pick', { kind: 'audio' }); if (p && p.length) await addFiles(p); };
const pickDDP = async () => { const p = await rpc('pick', { kind: 'ddp' }); if (p && p.length) await openFolder(p[0]); };
const target = async msg => { const p = await rpc('pick', { kind: 'target', message: msg }); return p && p[0]; };
async function verify(quiet) { const r = await run('DDP wird geprüft', j => E.checkDDP(host, S.ddp, j)); if (r) { S.checked = r; show(); if (!quiet) $('check').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } return r; }
async function finishDDP(r) {
  if (!r || !await openFolder(r.dir)) return; const c = await verify(true); if (!c) return; c.list.unshift(...r.notes); c.warnings += r.notes.length; results();
  await done(c.errors ? 'DDP gespeichert, aber mit Fehlern' : 'DDP ist fertig und geprüft', (c.errors ? 'Sieh dir bitte die Fehlerliste an. ' : 'Schick den ganzen Ordner ans Presswerk, am besten als ZIP. Hör ihn vorher einmal hier durch. ') + 'Ordner: ' + r.dir.split('/').pop(), r.dir);
}
async function make() { const t = await target('Wo soll der DDP-Ordner gespeichert werden?'); if (t) await finishDDP(await run('DDP wird erstellt', j => E.createDDP(host, S.draft, t, j))); }
async function resave() { const t = await target('Wo soll das geänderte DDP gespeichert werden?'); if (t) { const y = S.edit.year; await finishDDP(await run('Neues DDP wird gespeichert', j => E.resaveDDP(host, S.ddp, S.edit, t, j))); S.edit.year = y; } }
async function protocol() { await rpc('save', { name: E.safeName((S.edit.title || 'DDP') + ' Protokoll') + '.txt', text: '\ufeff' + E.sheet(S.edit, S.ddp) }); }
let encoder = null; const getEncoder = async () => encoder || (encoder = await WasmMediaEncoder.createEncoder('audio/mpeg', new Uint8Array(await (await fetch('mp3.wasm')).arrayBuffer())));
async function exporting() {
  const d = S.edit; let cover = null;
  const r = await ask(`<h2>Titel umwandeln</h2><div class="g"><div class="seg"><label><input type="radio" name="fmt" value="wav" checked> WAV, volle Qualität</label><label><input type="radio" name="fmt" value="mp3"> MP3</label></div>
<label class="f">Welche Titel<select id="xT"><option value="">Alle ${d.tracks.length} Titel</option>${d.tracks.map((t, i) => `<option value="${i}">${i + 1}. ${esc(t.title || 'ohne Namen')}</option>`).join('')}</select></label>
<label class="f" id="xB" hidden>MP3-Qualität<select id="xR"><option value="320">320 kbit/s (beste)</option><option value="256">256 kbit/s</option><option value="192">192 kbit/s</option><option value="128">128 kbit/s (klein)</option></select></label>
<div id="xC" hidden><button type="button" class="b" id="xCb">Coverbild wählen</button> <span id="xCn" class="src"></span></div>
<label class="chk"><input type="checkbox" id="xP"> Pausen ans Ende der Titel anhängen</label><p class="src">Titel, Interpret, Album, ISRC und EAN werden in die Dateien geschrieben.</p></div><div class="row"><button class="b" value="" formnovalidate>Abbrechen</button><button class="b p" value="go">Umwandeln</button></div>`, () => {
    dlg.querySelectorAll('[name=fmt]').forEach(x => x.onchange = () => { $('xB').hidden = $('xC').hidden = x.value !== 'mp3'; });
    $('xCb').onclick = async () => { const p = await rpc('pick', { kind: 'image' }); if (p && p[0]) { const b = await host.read(p[0], 0, await host.size(p[0])); if (b[0] === 137 || b[0] === 255) { cover = b; $('xCn').textContent = p[0].split('/').pop(); } else $('xCn').textContent = 'Bitte ein JPG oder PNG wählen.'; } };
  });
  if (r !== 'go') return; const format = dlg.querySelector('[name=fmt]:checked').value, only = $('xT').value === '' ? null : [+$('xT').value], bitrate = +$('xR').value, withPause = $('xP').checked;
  const t = await target('Wo sollen die Dateien gespeichert werden?'); if (!t) return;
  const x = await run(format === 'mp3' ? 'MP3 werden erstellt' : 'WAV werden erstellt', async j => E.exportTracks(host, S.ddp, d, { format, only, bitrate, withPause, cover, encoder: format === 'mp3' ? await getEncoder() : null }, t, j));
  if (x) await done('Fertig umgewandelt', x.files.length + (x.files.length === 1 ? ' Datei liegt' : ' Dateien liegen') + ' im Ordner „' + x.dir.split('/').pop() + '“.', x.dir);
}

/* ---------- Wiedergabe ---------- */
const P = { on: false, at: 150, ctx: null, run: 0 };
async function start(at) {
  stop(); const x = S.ddp, me = ++P.run; P.at = Math.max(x.dss, Math.min(at, x.disc.leadOut - 1)); P.on = true; playerText();
  try {
    if (!P.ctx) P.ctx = new AudioContext({ sampleRate: 44100 }); await P.ctx.resume(); const c = P.ctx; let pos = P.at, when = c.currentTime + .08; P.from = P.at; P.t0 = when; P.nodes = [];
    while (P.run === me && pos < x.disc.leadOut) {
      const n = Math.min(75, x.disc.leadOut - pos), d = await E.readSectors(host, x, pos, n); if (P.run !== me || !d.length) break;
      const s = new Int16Array(d.slice().buffer), m = s.length / 2, b = c.createBuffer(2, m, 44100), l = b.getChannelData(0), r = b.getChannelData(1); for (let i = 0; i < m; i++) { l[i] = s[2 * i] / 32768; r[i] = s[2 * i + 1] / 32768; }
      const a = c.createBufferSource(); a.buffer = b; a.connect(c.destination); a.start(when); P.nodes.push(a); if (P.nodes.length > 8) P.nodes.shift(); when += m / 44100; pos += n;
      while (P.run === me && when - c.currentTime > 3) await new Promise(r => setTimeout(r, 200));
    }
    while (P.run === me && c.currentTime < when) await new Promise(r => setTimeout(r, 100)); if (P.run === me) { stop(); P.at = x.disc.tracks[0].start; playerText(); }
  } catch (e) { if (P.run === me) { stop(); message('Wiedergabe nicht möglich', e.message); } }
}
function stop() { if (P.on) P.at = now(); P.on = false; P.run++; (P.nodes || []).forEach(n => { try { n.stop(); } catch (e) {} }); P.nodes = []; if (S.ddp && S.tab === 'open') playerText(); }
const now = () => P.on && P.t0 ? Math.floor(Math.max(P.from, P.from + (P.ctx.currentTime - P.t0) * 75)) : P.at;
const trackAt = f => { const t = S.ddp.disc.tracks; let i = 0; while (i + 1 < t.length && f >= t[i + 1].start) i++; return i; };
function playerText() {
  if (!S.ddp || $('player').hidden) return; const f = now(), i = trackAt(f), t = S.edit.tracks[i], rel = f - t.start;
  $('pT').textContent = (i + 1) + '. ' + (t.title || 'Titel ' + (i + 1)); $('pC').textContent = (rel < 0 ? '-' : '') + E.clock(Math.abs(rel)) + ' von ' + E.clock(E.trackEnd(S.ddp.disc, i) - t.start);
  const st = P.on ? 'pause' : 'play'; if ($('play').dataset.s !== st) { $('play').dataset.s = st; $('play').innerHTML = svg(st); $('play').setAttribute('aria-label', P.on ? 'Pause' : 'Abspielen'); }
  document.querySelectorAll('#rows tr.now').forEach(r => r.classList.remove('now')); if (P.on && $('r' + i)) $('r' + i).classList.add('now');
  $('trans').disabled = S.ddp.disc.tracks.length < 2;
}
function drawWave() {
  const c = $('wave'), r = c.getBoundingClientRect(), x = S.ddp; if (!x || !r.width) return; const k = devicePixelRatio || 1; if (c.width !== Math.round(r.width * k)) { c.width = r.width * k; c.height = r.height * k; }
  const g = c.getContext('2d'), w = c.width, h = c.height, pos = (now() - x.dss) / x.dsl * w; g.clearRect(0, 0, w, h); g.fillStyle = '#4A1220'; g.fillRect(0, 0, w, h);
  if (S.wave) { const n = S.wave.length; for (let px = 0; px < w; px += 2 * k) { const v = Math.max(.015, S.wave[Math.min(n - 1, Math.floor(px / w * n))]) * h * .9; g.fillStyle = px < pos ? '#fff' : '#D08C9A'; g.fillRect(px, (h - v) / 2, 1.3 * k, v); } }
  g.font = 10 * k + 'px -apple-system,sans-serif'; let free = 0; x.disc.tracks.forEach((t, i) => { const p = (t.start - x.dss) / x.dsl * w; g.fillStyle = '#ffffff80'; g.fillRect(p, 0, k, h); if (p >= free) { g.fillStyle = '#fff'; g.fillText(i + 1, p + 4 * k, 11 * k); free = p + 20 * k; } });
  g.fillStyle = '#fff'; g.fillRect(pos - k, 0, 2 * k, h);
}
setInterval(() => { if (P.on) { playerText(); drawWave(); } }, 100); addEventListener('resize', () => S.tab === 'open' && drawWave());

/* ---------- Ereignisse ---------- */
$('tNew').onclick = () => { stop(); S.tab = 'new'; openRows.clear(); show(); }; $('tOpen').onclick = () => { S.tab = 'open'; openRows.clear(); show(); };
$('eB').onclick = () => S.tab === 'new' ? pickFiles() : pickDDP(); $('add').onclick = pickFiles;
$('moreB').onclick = () => { const o = $('album2').hidden; $('album2').hidden = !o; $('moreB').setAttribute('aria-expanded', o); $('moreB').textContent = o ? 'Weniger Angaben' : 'Weitere Angaben zum Album'; };
$('reset').onclick = async () => { if (S.tab === 'open') return pickDDP(); if (await ask('<h2>Alles leeren?</h2><p>Die Titelliste und alle Angaben werden entfernt. Deine Audiodateien bleiben unberührt.</p><div class="row"><button class="b" value="">Abbrechen</button><button class="b p" value="go">Leeren</button></div>') === 'go') { S.draft = blank(); openRows.clear(); save(); show(); } };
$('isrcB').onclick = () => { const d = disc(), a = E.cleanISRC(d.tracks[0].isrc); if (!E.validISRC(a)) return message('Zuerst den ISRC von Titel 1 eintragen', 'Danach zählt Pressfertig für alle weiteren Titel hoch. Das Muster ist zum Beispiel DE-A12-26-00001.'); d.tracks.forEach((t, i) => t.isrc = E.nextISRC(a, i)); save(); rows(); };
$('perfB').onclick = () => { const d = disc(); if (!d.performer) return message('Zuerst den Album-Interpreten eintragen', 'Dann übernimmt Pressfertig ihn für alle Titel.'); d.tracks.forEach(t => t.performer = d.performer); save(); rows(); };
$('foot').addEventListener('click', e => ({ make, resave, pq: protocol, exp: exporting, chk: () => verify() }[e.target.id] || (() => {}))());
function edit(e) {
  const k = e.target.dataset.k, d = disc(); if (!k) return; const tr = e.target.closest('tr'), o = tr ? d.tracks[+tr.dataset.i] : d, v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  if (k === 'genre') { d.genre = +v; d.genreText = +v > 1 ? E.GENRES[+v] : ''; } else if (k === 'pause') o.pause = Math.min(60, Math.max(0, parseFloat(v.replace(',', '.')) || 0)); else if (k === 'isrc') o.isrc = E.cleanISRC(v); else o[k] = v;
  if (S.tab === 'new') save(); status();
}
$('vDisc').addEventListener('input', edit);
$('vDisc').addEventListener('change', e => { const k = e.target.dataset.k, d = disc(), tr = e.target.closest('tr'); if (k === 'isrc') e.target.value = E.showISRC(d.tracks[+tr.dataset.i].isrc); if (k === 'pause') e.target.value = String(d.tracks[+tr.dataset.i].pause).replace('.', ','); if (k === 'title' && S.tab === 'open') playerText(); });
$('rows').addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) return; const i = +b.closest('tr').dataset.i, t = S.draft.tracks, a = b.dataset.a;
  if (a === 'play') return start(S.ddp.disc.tracks[i].start); if (a === 'more') { openRows.has(i) ? openRows.delete(i) : openRows.add(i); return rows(); }
  if (a === 'del') { t.splice(i, 1); openRows.clear(); } if (a === 'up' || a === 'down') { const j = a === 'up' ? i - 1 : i + 1;[t[i], t[j]] = [t[j], t[i]]; openRows.clear(); openRows.add(j); } save(); a === 'del' ? show() : rows();
});
let drag = null; const R = $('rows');
R.addEventListener('dragstart', e => { const g = e.target.closest('.grip'); if (!g) return e.preventDefault(); drag = +g.closest('tr').dataset.i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(drag)); });
R.addEventListener('dragover', e => { if (drag === null) return; e.preventDefault(); const r = e.target.closest('tr'); R.querySelectorAll('.over').forEach(x => x !== r && x.classList.remove('over')); if (r) r.classList.add('over'); });
R.addEventListener('drop', e => { const r = e.target.closest('tr'); if (drag === null || !r) return; e.preventDefault(); const t = S.draft.tracks, [m] = t.splice(drag, 1), j = +r.dataset.i; t.splice(j, 0, m); drag = null; openRows.clear(); save(); rows(); });
R.addEventListener('dragend', () => { drag = null; R.querySelectorAll('.over').forEach(x => x.classList.remove('over')); });
$('play').onclick = () => P.on ? (stop(), drawWave()) : start(P.at); $('wave').onclick = e => { const r = e.currentTarget.getBoundingClientRect(), f = S.ddp.dss + (e.clientX - r.left) / r.width * S.ddp.dsl; if (P.on) start(Math.floor(f)); else { P.at = Math.floor(f); playerText(); drawWave(); } };
$('trans').onclick = () => { const t = S.ddp.disc.tracks, f = now(); let i = t.findIndex((x, k) => k && x.pregap - 375 > f); if (i < 1) i = 1; start(t[i].pregap - 375); };
addEventListener('keydown', e => { if (e.code === 'Space' && S.tab === 'open' && S.ddp && !dlg.open && !/INPUT|SELECT|BUTTON/.test(e.target.tagName)) { e.preventDefault(); $('play').click(); } });
window.onNative = m => { if (m.type === 'drop' || m.type === 'open') dropped(m.paths); if (m.type === 'menu') { if (job || dlg.open) return; if (m.what === 'add') { S.tab = 'new'; show(); pickFiles(); } if (m.what === 'ddp') { S.tab = 'open'; show(); pickDDP(); } } };

/* ---------- Selbsttest auf dem Bau-Mac ---------- */
async function selftest(dir) {
  const log = [], step = async (n, f) => { const t = Date.now(); await f(); log.push(n + ' ok (' + (Date.now() - t) + ' ms)'); }, ok = (c, m) => { if (!c) throw new Error(m); }; let code = 0;
  try {
    await step('Schreiben direkt', async () => { const d = new Uint8Array(900000).map((_, i) => i * 7), p = E.join(dir, 'probe.bin'); await host.write(p, 0, d); await host.write(p, d.length, d); log.push('Direktes Schreiben: ' + rawWrite); ok(await host.size(p) === 1800000, 'Größe'); ok(E.md5((await host.read(p, 900000, 900000))) === E.md5(d), 'Inhalt'); rawWrite = false; await host.write(p, 0, d); ok(E.md5(await host.read(p, 0, 900000)) === E.md5(d), 'Base64'); rawWrite = true; });
    const names = ['Morgenlicht', 'Über den Dächern', 'Nachtzug', 'Heimweg']; const files = [];
    await step('Testtöne', async () => { for (let k = 0; k < 4; k++) { const rate = k === 1 ? 48000 : 44100, n = rate * (9 + k * 3), b = new Uint8Array(44 + n * 4), v = new DataView(b.buffer); b.set(E.ascii('RIFF')); v.setUint32(4, 36 + n * 4, true); b.set(E.ascii('WAVEfmt '), 8); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); b.set(E.ascii('data'), 36); v.setUint32(40, n * 4, true);
      for (let i = 0; i < n; i++) { const t = i / rate, a = Math.sin(6.283 * (180 + 60 * k) * t) * (.25 + .5 * Math.abs(Math.sin(t * (1 + k)))) * Math.min(1, t, (n - i) / rate) * 24000; v.setInt16(44 + i * 4, a, true); v.setInt16(46 + i * 4, a * .8, true); } const p = E.join(dir, '0' + (k + 1) + ' ' + names[k] + '.wav'); await host.write(p, 0, b); files.push(p); } });
    await step('Dateien laden', async () => { S.draft = blank(); await addFiles(files); ok(S.draft.tracks.length === 4 && S.draft.tracks[1].title === names[1], 'Titel'); Object.assign(S.draft, { title: 'Stadtlichter', performer: 'Probeband', upc: '4006381333931', genre: 20, genreText: 'Pop' }); S.draft.tracks.forEach((t, i) => { t.performer = 'Probeband'; t.isrc = E.nextISRC('DEA122600001', i); }); show(); });
    await new Promise(r => setTimeout(r, 400)); await rpc('snapshot', { path: E.join(dir, 'erstellen.png') });
    let r; await step('DDP erstellen', async () => { r = await E.createDDP(host, S.draft, dir, {}); });
    await step('DDP öffnen und prüfen', async () => { ok(await openFolder(r.dir), 'öffnen'); S.checked = await E.checkDDP(host, S.ddp, {}); show(); ok(S.checked.errors === 0 && S.checked.warnings === 0, JSON.stringify(S.checked.list)); P.at = 1700; drawWave(); playerText(); });
    await new Promise(r => setTimeout(r, 400)); await rpc('snapshot', { path: E.join(dir, 'oeffnen.png') });
    await step('WAV', () => E.exportTracks(host, S.ddp, S.edit, { format: 'wav' }, dir, {})); const enc = await getEncoder(); await step('MP3', () => E.exportTracks(host, S.ddp, S.edit, { format: 'mp3', bitrate: 320, encoder: enc }, dir, {}));
    await step('Tonausgabe anlegen', async () => { const c = new AudioContext({ sampleRate: 44100 }); ok(c.sampleRate === 44100, 'Rate ' + c.sampleRate); });
    log.push('ALLES OK');
  } catch (e) { code = 1; log.push('FEHLER ' + (e.stack || e) + ' ' + e.message); }
  await rpc('finish', { path: E.join(dir, 'ergebnis.txt'), text: log.join('\n') + '\n', code });
}
show(); rpc('ready').then(i => { if (i && i.selftest) selftest(i.selftest); else if (i && i.open && i.open.length) dropped(i.open); }).catch(() => {});
