'use strict';
// Gemeinsam: Hilfen und Verbindung zur Mac-Hülle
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

