// Brücke zwischen Zeitraster und der Mac-Hülle: Speichern-Dialog, Ziehen aus dem Finder, Selbsttest.
(() => {
  const native = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.bridge;
  const call = o => native ? native.postMessage(o) : Promise.resolve(null);
  const b64 = async data => {
    const u = new Uint8Array(await new Blob([data]).arrayBuffer()); let s = '';
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return btoa(s);
  };
  let testDir = null;
  let saved = null;
  const downloads = { save: async ({ filename, data }) => {
    saved = data;
    const ok = await call({ cmd: 'save', name: filename, data: await b64(data), dir: testDir });
    if (!ok) throw { code: 'declined' };
  } };
  // Auszug: Datei bereitlegen, aus dem Fenster ziehen oder auf den Schreibtisch legen
  if (native) window.zrOut = {
    stage: async (name, data) => call({ cmd: 'stage', name, data: await b64(data) }),
    drag: path => call({ cmd: 'drag', path }),
    desk: path => call({ cmd: 'desk', path }),
  };
  window.claude = { use: async n => n === 'downloads' && native ? downloads : null };

  const give = file => {
    const i = document.getElementById('file'), d = new DataTransfer(); d.items.add(file);
    i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true }));
  };
  window.onNative = m => { if (m.what === 'open') document.getElementById('file').click(); if (m.what === 'save') document.getElementById('sProj').click(); };
  addEventListener('dragover', e => { e.preventDefault(); if (!window.zrRaus) document.body.classList.add('ziehen'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('ziehen'); });
  addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('ziehen'); const f = e.dataTransfer.files[0]; if (f && !window.zrRaus) give(f); });

  /* Selbsttest: bedient die echte Oberfläche */
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (f, s, what) => { for (let i = 0; i < s * 5; i++) { if (f()) return; await wait(200); } throw Error('Zeit abgelaufen: ' + what + ' | ' + document.getElementById('status').textContent); };
  const $ = id => document.getElementById(id), stat = () => $('status').textContent, facts = () => $('facts').textContent;
  function wav() { // 1 s C-Dur, 1 s G-Dur, mit Obertönen und Ausklang
    const sr = 44100, n = sr * 2, b = new DataView(new ArrayBuffer(44 + n * 2)), str = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, sr, true); b.setUint32(28, sr * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const t = i / sr, k = t < 1 ? 0 : 1, l = t - k; let v = 0;
      for (const p of [[48, 64, 67, 72], [43, 59, 62, 74]][k]) for (const [h, a] of [[1, 1], [2, .4], [3, .2]]) v += a * Math.sin(2 * Math.PI * 440 * 2 ** ((p - 69) / 12) * h * l);
      b.setInt16(44 + i * 2, v / 7 * 28000 * Math.min(1, l * 200) * Math.exp(-l * 1.2) * Math.min(1, (1 - l) * 50), true); }
    return new File([b.buffer], 'Test.wav');
  }
  window.zeitrasterTest = async () => {
    const log = [], ok = (c, t) => { log.push((c ? 'ok   ' : 'FEHLER ') + t); if (testDir) call({ cmd: 'log', text: log[log.length - 1] }); if (!c) log.bad = true; };
    try {
      $('demo').click(); await wait(300);
      ok(/C-Dur/.test(facts()), 'Beispiel: Tonart C-Dur');
      await document.fonts.ready; ok(document.fonts.check('700 16px Archivo'), 'Schrift liegt in der App');
      const n0 = $('tb').rows.length; $('tfR').click(); await wait(200); ok(/Krebs/.test(stat()), 'Krebs'); $('undo').click(); ok($('tb').rows.length === n0, 'Rückgängig');
      // Bereich aufziehen, kopieren, einfügen, ausschneiden
      const noten = () => +/Noten(\d+)/.exec(facts())[1], kurz = k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: true, bubbles: true, cancelable: true }));
      const zieh2 = (t, x) => { const r = $('main').querySelector('svg').getBoundingClientRect(); $('main').dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 70, pointerType: 'mouse', clientX: r.left + x * 37.7953 * 2 ** +$('zoomX').value, clientY: r.top + 80 })); };
      $('nHome').click(); zieh2('pointerdown', 1); zieh2('pointermove', 2); zieh2('pointermove', 3); zieh2('pointerup', 3);
      ok(+$('tfA').value === 1 && +$('tfB').value === 3 && !document.querySelector('.sel').hidden, 'Bereich aufziehen: ' + $('tfA').value + ' bis ' + $('tfB').value + ' s');
      const v0 = noten(); if (native) { await call({ cmd: 'menu', item: 'copy' }); await wait(300); } else kurz('c'); ok(/kopiert \(10 Noten/.test(stat()), 'Kopieren: ' + stat());
      $('nEnd').click(); if (native) { await call({ cmd: 'menu', item: 'paste' }); await wait(300); } else kurz('v'); ok(noten() === v0 + 10 && /9,00 bis 11,00/.test(stat()), 'Einfügen: ' + noten() + ' Noten, ' + stat());
      await wait(200); kurz('v'); ok(noten() === v0 + 20, 'Noch einmal einfügen'); await wait(200); kurz('x'); ok(noten() === v0 + 10 && /ausgeschnitten/.test(stat()), 'Ausschneiden');
      for (let i = 0; i < 3; i++) $('undo').click(); ok(noten() === v0, 'Alles rückgängig'); $('tfAll').click();
      // Schlagzeug: per Klick setzen, kopieren, löschen
      { const r = $('main').querySelector('svg').getBoundingClientRect(), px = 37.7953 * 2 ** +$('zoomX').value, kl2 = (t, z) => { for (const n of ['pointerdown', 'pointerup']) $('main').dispatchEvent(new PointerEvent(n, { bubbles: true, cancelable: true, button: 0, pointerId: 71, pointerType: 'mouse', clientX: r.left + t * px, clientY: r.bottom - 8 - 16 * (3 - z) - 8 })); }, zahl = () => +/Schläge(\d+)/.exec(facts())[1];
        kl2(1, 3); kl2(1.5, 1); kl2(2, 3); kl2(2, 0); ok(zahl() === 4, 'Schlagzeug setzen: ' + stat()); kl2(2, 0); ok(zahl() === 3, 'Schlag löschen'); for (let i = 0; i < 5; i++) $('undo').click(); ok(zahl() === 0, 'Schlagzeug rückgängig'); }
      give(wav()); await until(() => /Noten erkannt|Konnte/.test(stat()), 180, 'Tonhöhen-Erkennung');
      ok(/Noten erkannt/.test(stat()), 'WAV: ' + stat());
      const ch = [...$('tb').querySelectorAll('input')].map(i => i.value); ok(ch.some(c => /^C/.test(c)) && ch.some(c => /^G/.test(c)), 'Akkorde: ' + ch.join(' '));
      // Aufnahme verwandeln: Original C-Dur dann G-Dur
      const kl = async () => { saved = null; $('status').textContent = ''; $('sWav').click(); await until(() => saved && /gespeichert/.test(stat()), 20, 'WAV'); const c = new OfflineAudioContext(1, 1, 44100); return c.decodeAudioData(saved.buffer.slice(0)); };
      const pegel = (b, f, t) => { const d = b.getChannelData(0), sr = b.sampleRate, n = Math.floor(0.4 * sr), o = Math.floor(t * sr); let c = 0, q = 0; for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n), x = d[o + i] * w; c += x * Math.cos(2 * Math.PI * f * i / sr); q += x * Math.sin(2 * Math.PI * f * i / sr); } return Math.hypot(c, q) / n; };
      const hz = p => 440 * 2 ** ((p - 69) / 12), fertig = () => until(() => /mit verwandelt\./.test(stat()), 60, 'Aufnahme verwandeln');
      if (testDir) {
        const o = await kl(); ok(pegel(o, hz(48), .2) > 5 * pegel(o, hz(43), .2), 'Aufnahme sichern');
        $('tfR').click(); await fertig(); let w = await kl(); ok(pegel(w, hz(43), .2) > 5 * pegel(w, hz(48), .2) && pegel(w, hz(48), 1.3) > 5 * pegel(w, hz(43), 1.3), 'Aufnahme: Krebs'); $('undo').click(); await wait(300);
        $('tfTr').click(); await fertig(); w = await kl(); ok(Math.abs(w.duration - o.duration) < .05 && pegel(w, hz(55), .2) > .5 * pegel(o, hz(48), .2) && pegel(w, hz(55), .2) > 5 * pegel(w, hz(48), .2), 'Aufnahme: Quinte höher, gleich lang'); $('undo').click(); await wait(300);
        $('tfAug').click(); await fertig(); w = await kl(); ok(Math.abs(w.duration - 2 * o.duration) < .1 && pegel(w, hz(48), .8) > .3 * pegel(o, hz(48), .4) && pegel(w, hz(43), 2.6) > 5 * pegel(w, hz(48), 2.6), 'Aufnahme: doppelt so lang, Tonhöhe bleibt (' + w.duration.toFixed(2) + ' s)');
        $('tfAug').click(); await fertig(); w = await kl(); ok(Math.abs(w.duration - 4 * o.duration) < .2, 'Zweimal gedehnt (' + w.duration.toFixed(2) + ' s)');
        const z = $('zoomX'), zoom = v => { z.value = v; z.dispatchEvent(new Event('input')); }; zoom('2'); await wait(200); $('nEnd').click(); await wait(1200); const e = $('roll').scrollLeft; $('nHome').click(); await wait(1200); ok(e > 50 && $('roll').scrollLeft < 2, 'Zum Ende und zum Anfang'); zoom('0'); await wait(200);
        $('undo').click(); await wait(300); $('undo').click(); await wait(300);
        // Malen: H statt C oben, muss Akkord, Noten und Klang ändern
        const laut = pegel(await kl(), hz(71), .3), svg = () => $('main').querySelector('svg').getBoundingClientRect(), cm = 37.7953;
        const c5 = [...$('axis').querySelectorAll('text')].find(t => t.textContent === 'C5').getBoundingClientRect(), yH = c5.top + c5.height / 2 + 0.2 * cm;
        document.querySelector('[data-t=top]').click();
        const ev = (t, x) => $('main').dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 77, clientX: svg().left + x * cm, clientY: yH }));
        ev('pointerdown', .05); for (let x = .1; x < .95; x += .05) ev('pointermove', x); 
        ok(document.querySelector('.tip').textContent.startsWith('H4') && document.querySelector('.axt').textContent === 'H4', 'Tonname beim Malen: ' + document.querySelector('.tip').textContent);
        ev('pointerup', .95); await wait(300);
        ok(/ersetzt/.test(stat()), 'Malen: ' + stat()); const a1 = $('tb').querySelector('input').value; ok(a1 !== 'C', 'Malen ändert den Akkord: C wird ' + a1);
        ok(pegel(await kl(), hz(71), .3) > 4 * laut, 'Gemaltes klingt in der Aufnahme mit');
        $('srcN').click(); await wait(100); const nb = await kl(); ok(pegel(nb, hz(71), .3) > 5 * pegel(nb, hz(72), .3), 'Umschalten auf Noten: gemalter Ton statt altem'); $('srcA').click(); await wait(100); ok($('srcA').getAttribute('aria-pressed') === 'true', 'Zurück zur Aufnahme');
        // Vierteltöne: C5 +50 Cent im höheren Papier
        const y2 = $('zoomY'), hoch = v => { y2.value = v; y2.dispatchEvent(new Event('input')); }; $('step').value = '0.5'; $('step').dispatchEvent(new Event('change')); hoch('1.5'); await wait(200);
        const c6 = [...$('axis').querySelectorAll('text')].find(t => t.textContent === 'C5').getBoundingClientRect(), semi = 0.2 * cm * 2 ** 1.5, R = $('main').getBoundingClientRect();
        const cy = R.top + +[...$('axis').querySelectorAll('text')].find(t => t.textContent === 'C5').getAttribute('y') - 4 - semi / 2, e2 = (t, x, y) => $('main').dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 78, clientX: svg().left + x * cm, clientY: y }));
        ok($('axis').textContent.includes('F♯4'), 'Papier höher: alle Halbtöne beschriftet');
        e2('pointerdown', 1.05, cy); for (let x = 1.1; x < 1.95; x += .05) e2('pointermove', x, cy); const nm = document.querySelector('.tip').textContent; e2('pointerup', 1.95, cy); await wait(300);
        ok(nm.startsWith('C5 +50 ct'), 'Viertelton malen: ' + nm);
        $('srcN').click(); await wait(100); const mk = await kl(); ok(pegel(mk, hz(72.5), 1.3) > 5 * pegel(mk, hz(72), 1.3) && pegel(mk, hz(72.5), 1.3) > 5 * pegel(mk, hz(73), 1.3), 'Viertelton klingt genau dazwischen'); $('srcA').click();
        // Laufstrich ziehen
        const zieh = (t, x) => (t === 'pointerdown' ? $('ph').querySelector('i') : window).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 79, clientX: svg().left + x * cm, clientY: R.top + 10 })); $('nHome').click(); await wait(300);
        zieh('pointerdown', 0); zieh('pointermove', 1.5); const p1 = parseFloat($('ph').style.left) / cm; zieh('pointermove', .5); const p2 = parseFloat($('ph').style.left) / cm; zieh('pointerup', .5); ok(Math.abs(p1 - 1.5) < .05 && Math.abs(p2 - .5) < .05, 'Laufstrich ziehen: ' + p1.toFixed(2) + ' s, zurück auf ' + p2.toFixed(2) + ' s');
        // Audiomaterial: Umkehrung klingt mit den Teiltönen der Aufnahme, nicht nach Midi
        hoch('0'); $('step').value = '1'; $('step').dispatchEvent(new Event('change')); await wait(200);
        const m = $('mat'), an = v => { if (m.checked !== v) m.click(); }; $('srcN').click(); an(true); $('hear').value = 'all'; $('tfAx').value = '60'; $('tfI').click(); await wait(200);
        const mt = await kl(); an(false); const mi = await kl(); an(true); // G2 (43) wird F5 (77), 2. Teilton: Aufnahme 0,4, Midi fast 0
        ok(pegel(mt, hz(77), 1.3) > 20 * pegel(mt, hz(77.5), 1.3), 'Umkehrung aus Audiomaterial: Tonhöhe stimmt'); ok(pegel(mt, hz(89), 1.3) / pegel(mt, hz(77), 1.3) > 5 * pegel(mi, hz(89), 1.3) / pegel(mi, hz(77), 1.3), 'Klangfarbe kommt aus der Aufnahme');
        $('undo').click(); await wait(300); $('srcA').click(); await wait(100);
        hoch('0'); $('step').value = '1'; $('step').dispatchEvent(new Event('change')); await wait(200);
        document.querySelector('[data-t=view]').click();
        // Auszug aus der markierten Fläche: MIDI, WAV, MP3
        { let da = null; const alt = window.zrOut.stage; window.zrOut.stage = async (n, d) => { da = { n, d }; return alt(n, d); };
          $('nHome').click(); await wait(300); zieh2('pointerdown', 1); zieh2('pointermove', 1.5); zieh2('pointermove', 2); zieh2('pointerup', 2);
          const chip = f => document.querySelector(`.sel .aus [data-f=${f}]`), raus = async f => { da = null; $('status').textContent = ''; chip(f).click(); await until(() => /Schreibtisch\.$/.test(stat()), 30, 'Auszug ' + f); return da; };
          await call({ cmd: 'snapshot', path: testDir + '/auszug.png' });
          const mi = new Midi(new Uint8Array((await raus('MIDI')).d)), al = mi.tracks.flatMap(t => t.notes); ok(al.length > 0 && al.every(n => n.time >= 0 && n.time + n.duration < 1.02) && al.some(n => n.midi === 43), 'Auszug MIDI: ' + da.n + ', ' + al.length + ' Noten, beginnt bei 0');
          const lies = async d => new OfflineAudioContext(1, 1, 44100).decodeAudioData(new Uint8Array(d).buffer);
          const wa = await lies((await raus('WAV')).d); ok(Math.abs(wa.duration - 1) < .01 && pegel(wa, hz(43), .2) > 5 * pegel(wa, hz(48), .2), 'Auszug WAV: ' + da.n + ', ' + wa.duration.toFixed(2) + ' s');
          const m3 = await lies((await raus('MP3')).d); ok(Math.abs(m3.duration - 1) < .1 && pegel(m3, hz(43), .2) > 5 * pegel(m3, hz(48), .2), 'Auszug MP3: ' + da.n + ', ' + m3.duration.toFixed(2) + ' s');
          const p = await alt('Zieh.mid', da.d), t = await call({ cmd: 'dragtest', path: p }); ok(t === p, 'Ziehen übergibt die Datei an andere Programme');
          ok(await window.zrOut.drag(p) === false, 'Ziehen ohne gedrückte Maustaste tut nichts'); window.zrOut.stage = alt; $('tfAll').click(); }
        const rec = await new Promise(r => { const q = indexedDB.open('zeitraster', 1); q.onerror = () => r(null); q.onsuccess = () => { try { const g = q.result.transaction('rec').objectStore('rec').get('last'); g.onsuccess = () => r(g.result); g.onerror = () => r(null); } catch (e) { r(null); } }; }); ok(rec && rec.name === 'Test.wav' && rec.buf.byteLength > 1e5, 'Aufnahme bleibt in der App gespeichert');
      }
      if (testDir) {
        for (const id of ['sProj', 'sMidi', 'sCsv', 'sSvg']) { $('status').textContent = ''; $(id).click(); await until(() => stat(), 20, id); ok(/gespeichert/.test(stat()), stat()); }
        await call({ cmd: 'snapshot', path: testDir + '/bild.png' });
        if (window.zrZieh) { // ein zweites Programm bewegt die echte Maus vom Knopf auf den Schreibtisch
          $('tfAll').click(); await call({ cmd: 'klein' }); await wait(1500); const b = $('aus').querySelector('[data-f=WAV]'); b.scrollIntoView({ block: 'center' }); await wait(500); const r = b.getBoundingClientRect(); $('status').textContent = '';
          await call({ cmd: 'pos', x: r.left + r.width / 2, y: r.top + r.height / 2 }); for (let i = 0; i < 200 && !/abgelegt/.test(stat()); i++) await wait(200);
          const t = 'Echte Maus: ' + stat(); await call({ cmd: 'log', text: t }); log.push(t);
        }
      }
    } catch (e) { ok(false, String(e && e.message || e)); }
    log.push(log.bad ? 'FEHLGESCHLAGEN' : 'ALLES OK'); return log.join('\n') + '\n';
  };
  addEventListener('load', async () => {
    const r = await call({ cmd: 'ready' });
    if (r && r.selftest) { testDir = r.selftest; window.zrCpu = !!r.cpu; window.zrZieh = !!r.zieh; /* Prüfrechner ohne Grafikkarte */ await wait(1000); await call({ cmd: 'finish', text: await window.zeitrasterTest() }); }
  });
})();
