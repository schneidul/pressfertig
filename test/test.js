const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const E = require('../web/engine.js'), host = require('./nodehost.js'), T = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-')), fx = path.join(__dirname, 'fixtures');
let n = 0; const t = async (name, f) => { const s = Date.now(); await f(); n++; console.log('ok  ' + name + '  ' + (Date.now() - s) + ' ms'); };
const sha = b => crypto.createHash('md5').update(b).digest('hex'), rd = (...p) => fs.readFileSync(path.join(...p));
function wav(name, { sec = 5, rate = 44100, bits = 16, ch = 2, f = 440, float = false, aiff = false, amp = .5, gen } = {}) {
  const N = Math.round(sec * rate), by = bits / 8, d = Buffer.alloc(N * ch * by); gen = gen || (i => amp * Math.sin(2 * Math.PI * f * i / rate));
  for (let i = 0; i < N; i++) for (let c = 0; c < ch; c++) { const v = gen(i, c), o = (i * ch + c) * by, q = Math.round(v * (2 ** (bits - 1) - 1)); if (float) d.writeFloatLE(v, o); else aiff ? d.writeIntBE(q, o, by) : d.writeIntLE(q, o, by); }
  let h; if (aiff) { h = Buffer.alloc(54); h.write('FORM', 0); h.writeUInt32BE(46 + d.length, 4); h.write('AIFFCOMM', 8); h.writeUInt32BE(18, 16); h.writeUInt16BE(ch, 20); h.writeUInt32BE(N, 22); h.writeUInt16BE(bits, 26); const e = Math.floor(Math.log2(rate)); h.writeUInt16BE(16383 + e, 28); h.writeUInt32BE(rate * 2 ** (31 - e), 30); h.write('SSND', 38); h.writeUInt32BE(d.length + 8, 42); }
  else { h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(float ? 3 : 1, 20); h.writeUInt16LE(ch, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * ch * by, 28); h.writeUInt16LE(ch * by, 32); h.writeUInt16LE(bits, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40); }
  const p = path.join(T, name); fs.writeFileSync(p, Buffer.concat([h, d])); return p;
}
const read = async p => { const a = await E.probe(host, p), s = new E.Source(host, a), o = []; for (;;) { const b = await s.next(5000); if (!b.length) break; o.push(Buffer.from(b)); } const b = Buffer.concat(o); return { a, s: new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), over: s.over }; };
(async () => {
  await t('MD5 wie Node', () => { for (const k of [0, 1, 55, 56, 63, 64, 65, 1000, 70001]) { const b = crypto.randomBytes(k), m = new E.MD5(); for (let i = 0; i < k; i += 777) m.update(new Uint8Array(b.subarray(i, i + 777))); assert.equal(m.hex(), sha(b)); } });
  // Echte DDP-Dateien aus HOFA CD-Burn.DDP.Master
  const mk = (src, dst) => { fs.cpSync(src, dst, { recursive: true }); };
  let hofa;
  await t('HOFA-DDP lesen', async () => {
    const d = path.join(T, 'hofa'); mk(path.join(fx, 'hofa'), d); fs.writeFileSync(path.join(d, 'IMAGE.DAT'), Buffer.alloc(6468 * 2352));
    hofa = await E.openDDP(host, d); assert.deepEqual(hofa.issues, []); assert.equal(hofa.disc.tracks.length, 4); assert.equal(hofa.disc.upc, '4006381333931'); assert.equal(hofa.disc.tracks[1].isrc, 'GBXYZ2600002'); assert.equal(hofa.disc.leadOut, 6468);
    console.log('    ', hofa.disc.title, '|', hofa.disc.performer, '|', hofa.disc.tracks.map(x => x.title).join(', '));
  });
  await t('PQ, DDPMS und CD-Text Byte für Byte wie HOFA', () => {
    const pq = Buffer.from(E.buildPQ(hofa.disc)); assert.equal(pq.toString('latin1'), rd(fx, 'hofa', 'PQDESCR').toString('latin1'));
    const ct = Buffer.from(E.encodeCDText(hofa.disc)), ref = rd(fx, 'hofa', 'CDTEXT.BIN');
    assert.equal(Buffer.from(E.buildDDPMS(hofa.disc, pq.length, ct.length)).toString('latin1'), rd(fx, 'hofa', 'DDPMS').toString('latin1'));
    assert.equal(ct.toString('hex'), ref.toString('hex'));
    assert.equal(Buffer.from(E.buildDDPID(hofa.disc)).toString('latin1').slice(0, 89), rd(fx, 'hofa', 'DDPID').toString('latin1').slice(0, 89));
  });
  await t('cue2ddp-DDP lesen', async () => {
    const d = path.join(T, 'cue'); mk(path.join(fx, 'cue2ddp'), d); fs.writeFileSync(path.join(d, 'IMAGE.DAT'), Buffer.alloc(2100 * 2352));
    const x = await E.openDDP(host, d); assert.deepEqual(x.issues, []); assert.equal(x.disc.tracks.length, 3); assert.equal(x.disc.tracks[0].indexes[0], 525); assert.ok(x.disc.tracks[1].copy);
    assert.equal(Buffer.from(E.encodeCDText(x.disc)).toString('hex'), rd(fx, 'cue2ddp', 'CDTEXT.BIN').toString('hex'));
  });
  await t('Formate: 24 Bit, Float, AIFF, Mono', async () => {
    const ref = (await read(wav('ref.wav'))).s;
    for (const p of [wav('24.wav', { bits: 24 }), wav('f.wav', { bits: 32, float: true }), wav('a24.aiff', { bits: 24, aiff: true }), wav('m.wav', { ch: 1 }), wav('a16.aif', { aiff: true })]) { const r = await read(p); assert.equal(r.s.length, ref.length); let m = 0; for (let i = 0; i < ref.length; i++) m = Math.max(m, Math.abs(r.s[i] - ref[i])); assert.ok(m <= 2, p + ' ' + m); }
  });
  for (const [rate, f] of [[48000, 1000], [48000, 19000], [96000, 1000], [88200, 5000], [32000, 1000]]) await t('Umrechnen ' + rate + ' Hz, Ton ' + f, async () => {
    const r = await read(wav('r.wav', { rate, f, bits: 24, sec: 3 })), s = r.s; assert.equal(r.a.frames, 132300); let e = 0, k = 0;
    for (let i = 3000; i < 129000; i++) { const d = s[i * 2] / 32768 - .5 * Math.sin(2 * Math.PI * f * i / 44100); e += d * d; k++; }
    const db = 10 * Math.log10(e / k / .125); console.log('     Fehler ' + db.toFixed(1) + ' dB'); assert.ok(db < -85);
  });
  await t('Keine Spiegelungen: 30 kHz aus 96 kHz', async () => { const s = (await read(wav('al.wav', { rate: 96000, f: 30000, bits: 24, sec: 2 }))).s; let m = 0; for (let i = 2000; i < s.length - 2000; i++) m = Math.max(m, Math.abs(s[i])); assert.ok(m <= 3, 'Rest ' + m); });
  let made, files, disc;
  await t('DDP erstellen, öffnen, prüfen', async () => {
    const noise = s => { let x = s; return () => { x = Math.imul(x, 1103515245) + 12345 | 0; return x / 2 ** 33; }; };
    files = [wav('1.wav', { sec: 6.123, gen: noise(1) }), wav('2.wav', { sec: 5.0101, gen: noise(2) }), wav('3.wav', { sec: 4.777, rate: 48000, bits: 24 }), wav('4.wav', { sec: 8, gen: noise(4) })];
    disc = { title: 'Größe & Glück', performer: 'Die Prüfer', upc: '4006381333931', genre: 20, genreText: 'Pop', year: '2026', masterId: 'PF-001', tracks: [] };
    for (let i = 0; i < 4; i++) disc.tracks.push({ title: 'Stück „' + (i + 1) + '“', performer: i === 2 ? 'Gast' : 'Die Prüfer', isrc: E.showISRC(E.nextISRC('DE-A12-26-00007', i)), pause: i === 3 ? 0 : 2, copy: i === 1, audio: await E.probe(host, files[i]) });
    made = await E.createDDP(host, disc, T, {}); const x = await E.openDDP(host, made.dir); assert.deepEqual(x.issues, []);
    const c = await E.checkDDP(host, x, {}); assert.equal(c.errors, 0, JSON.stringify(c.list)); c.list.forEach(l => console.log('     ' + l.level + ' ' + l.text));
    assert.equal(x.disc.title, 'Größe & Glück'); assert.equal(x.disc.tracks[0].title, 'Stück "1"'); assert.equal(x.disc.tracks[2].isrc, 'DEA122600009'); assert.ok(x.disc.tracks[1].copy); made.x = x;
    const img = rd(made.dir, 'IMAGE.DAT'), a = rd(files[0]).subarray(44); assert.ok(img.subarray(0, 150 * 2352).every(b => !b)); assert.ok(img.subarray(150 * 2352, 150 * 2352 + a.length).equals(a), 'bitgenau');
    const plan = E.layout(disc.tracks.map(t => ({ frames: t.audio.frames, pause: t.pause }))), g = rd(files[3]).subarray(44); assert.ok(img.subarray(plan.tracks[3].at * 4, plan.tracks[3].at * 4 + g.length).equals(g), 'lückenlos'); assert.equal(plan.tracks[3].at, plan.tracks[2].at + disc.tracks[2].audio.frames);
  });
  await t('System-md5sum bestätigt Prüfsummen', () => { if (process.platform === 'linux') console.log('     ' + execFileSync('sh', ['-c', "tr -d '\\r' < CHECKSUM.MD5 | md5sum -c"], { cwd: made.dir }).toString().trim().replace(/\n/g, '\n     ')); });
  await t('Beschädigung wird erkannt', async () => { const d = path.join(T, 'kaputt'); mk(made.dir, d); const f = fs.openSync(path.join(d, 'IMAGE.DAT'), 'r+'); fs.writeSync(f, Buffer.from([99]), 0, 1, 700001); fs.closeSync(f); const c = await E.checkDDP(host, await E.openDDP(host, d), {}); assert.ok(c.errors === 1 && /Prüfsumme/.test(c.list[0].text)); });
  await t('Metadaten ändern, Ton bleibt gleich', async () => { const d = JSON.parse(JSON.stringify(made.x.disc)); d.title = 'Neu'; d.tracks[0].isrc = 'DE-XYZ-26-00001'; const r = await E.resaveDDP(host, made.x, d, T, {}), y = await E.openDDP(host, r.dir); assert.equal(y.disc.title, 'Neu'); assert.equal(y.disc.tracks[0].isrc, 'DEXYZ2600001'); assert.equal((await E.checkDDP(host, y, {})).errors, 0); assert.equal(sha(rd(r.dir, 'IMAGE.DAT')), sha(rd(made.dir, 'IMAGE.DAT'))); });
  await t('WAV ausgeben', async () => { const d = Object.assign({}, made.x.disc, { year: '2026' }), r = await E.exportTracks(host, made.x, d, { format: 'wav' }, T, {}); const a = rd(r.dir, r.files[0]), o = rd(files[0]).subarray(44); assert.ok(a.subarray(44, 44 + o.length).equals(o)); const p = await E.probe(host, path.join(r.dir, r.files[2])); assert.equal(p.meta.isrc, 'DEA122600009'); assert.equal(p.meta.performer, 'Gast'); console.log('     ' + r.files.join(', ')); });
  await t('MP3 ausgeben', async () => {
    const W = require('../web/mp3.js'), enc = await (W.createEncoder || globalThis.WasmMediaEncoder.createEncoder)('audio/mpeg', new Uint8Array(rd(__dirname, '../web/mp3.wasm')));
    const d = Object.assign({}, made.x.disc, { year: '2026' }), r = await E.exportTracks(host, made.x, d, { format: 'mp3', bitrate: 320, encoder: enc }, T, {}); console.log('     ' + r.files.join(', '));
    try { console.log(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,bit_rate:format_tags', '-of', 'default=nw=1', path.join(r.dir, r.files[2])]).toString().replace(/^/gm, '     ')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  });
  await t('Fehlerfälle', async () => {
    const bad = (o, re) => assert.ok(E.validate(Object.assign({}, made.x.disc, o)).some(x => x.level === 'error' && re.test(x.text)), String(re));
    bad({ upc: '4006381333932' }, /Prüfziffer/); bad({ upc: '123' }, /Ziffern/); bad({ title: '日本' }, /Zeichen/); bad({ tracks: made.x.disc.tracks.map(t => ({ ...t, isrc: 'X1' })) }, /ISRC/); bad({ tracks: made.x.disc.tracks.map(t => ({ ...t, isrc: 'DEA122600009' })) }, /denselben/); bad({ message: 'x'.repeat(4000) }, /Zu viel/);
    await assert.rejects(E.openDDP(host, fx), /kein DDP/); const job = { cancel: true }; await assert.rejects(E.createDDP(host, { ...disc, title: 'Abbruch' }, T, job), /Abgebrochen/); assert.ok(!fs.existsSync(path.join(T, 'Abbruch DDP')));
  });
  console.log('\n' + E.sheet(made.x.disc, made.x)); fs.rmSync(T, { recursive: true, force: true }); console.log(n + ' Prüfungen bestanden');
})().catch(e => { console.error('FEHLER', e); process.exit(1); });
