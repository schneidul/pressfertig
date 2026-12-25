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
  window.claude = { use: async n => n === 'downloads' && native ? downloads : null };

  const give = file => {
    const i = document.getElementById('file'), d = new DataTransfer(); d.items.add(file);
    i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true }));
  };
  window.onNative = m => { if (m.what === 'open') document.getElementById('file').click(); if (m.what === 'save') document.getElementById('sProj').click(); };
  addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('ziehen'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('ziehen'); });
  addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('ziehen'); const f = e.dataTransfer.files[0]; if (f) give(f); });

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
    const log = [], ok = (c, t) => { log.push((c ? 'ok   ' : 'FEHLER ') + t); if (!c) log.bad = true; };
    try {
      $('demo').click(); await wait(300);
      ok(/C-Dur/.test(facts()), 'Beispiel: Tonart C-Dur');
      await document.fonts.ready; ok(document.fonts.check('700 16px Archivo'), 'Schrift liegt in der App');
      const n0 = $('tb').rows.length; $('tfR').click(); await wait(200); ok(/Krebs/.test(stat()), 'Krebs'); $('undo').click(); ok($('tb').rows.length === n0, 'Rückgängig');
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
        const z = $('zoom'); z.value = '4'; z.dispatchEvent(new Event('change')); $('nEnd').click(); await wait(1200); const e = $('roll').scrollLeft; $('nHome').click(); await wait(1200); ok(e > 50 && $('roll').scrollLeft < 2, 'Zum Ende und zum Anfang'); z.value = '1'; z.dispatchEvent(new Event('change'));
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
        document.querySelector('[data-t=view]').click();
        const rec = await new Promise(r => { const q = indexedDB.open('zeitraster', 1); q.onerror = () => r(null); q.onsuccess = () => { try { const g = q.result.transaction('rec').objectStore('rec').get('last'); g.onsuccess = () => r(g.result); g.onerror = () => r(null); } catch (e) { r(null); } }; }); ok(rec && rec.name === 'Test.wav' && rec.buf.byteLength > 1e5, 'Aufnahme bleibt in der App gespeichert');
      }
      if (testDir) {
        for (const id of ['sProj', 'sMidi', 'sCsv', 'sSvg']) { $('status').textContent = ''; $(id).click(); await until(() => stat(), 20, id); ok(/gespeichert/.test(stat()), stat()); }
        await call({ cmd: 'snapshot', path: testDir + '/bild.png' });
      }
    } catch (e) { ok(false, String(e && e.message || e)); }
    log.push(log.bad ? 'FEHLGESCHLAGEN' : 'ALLES OK'); return log.join('\n') + '\n';
  };
  addEventListener('load', async () => {
    const r = await call({ cmd: 'ready' });
    if (r && r.selftest) { testDir = r.selftest; await wait(1000); await call({ cmd: 'finish', text: await window.zeitrasterTest() }); }
  });
})();
