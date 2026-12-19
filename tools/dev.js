// Testserver: gleiche Schnittstelle wie die Mac-App.  node tools/dev.js <arbeitsordner> [port]
const http = require('http'), fs = require('fs'), path = require('path'), host = require('../test/nodehost.js'), APP = process.env.APP === 'nurmp3' ? path.join(__dirname, '../nurmp3/web') : null, WEB = path.join(__dirname, '../web'), cp = require('child_process'), open = {}, dir = process.argv[2], picks = [];
http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x'), P = u.searchParams, body = async () => { const c = []; for await (const d of q) c.push(d); return Buffer.concat(c); };
  try {
    if (u.pathname === '/read') return s.end(Buffer.from(await host.read(P.get('path'), +P.get('off'), +P.get('len'))));
    if (u.pathname === '/write') { await host.write(P.get('path'), +P.get('off'), await body()); return s.end(); }
    if (u.pathname === '/pcm') { const o = open[P.get('id')], d = o.d.subarray(o.at, o.at + 524288); o.at += d.length; return s.end(d); }
    if (u.pathname === '/rpc') {
      const a = JSON.parse(await body()); let v = null; s.setHeader('content-type', 'application/json');
      if (['size', 'list', 'exists', 'mkdir', 'remove'].includes(a.cmd)) v = await host[a.cmd](a.path) ?? null;
      else if (a.cmd.startsWith('audio.')) {
        if (a.cmd === 'audio.close') delete open[a.id]; else {
          const i = JSON.parse(cp.execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate:format=duration:format_tags', '-of', 'json', a.path])), g = i.format.tags || {}; v = { rate: +i.streams[0].sample_rate, seconds: +i.format.duration, meta: { title: g.title, performer: g.artist, album: g.album } };
          if (a.cmd === 'audio.open') { v.id = String(Math.random()); open[v.id] = { at: 0, d: cp.execFileSync('ffmpeg', ['-v', 'error', '-i', a.path, '-vn', '-ac', '2', '-f', 'f32le', '-'], { maxBuffer: 2 ** 30 }) }; }
        }
      }
      else if (a.cmd === 'ready') v = { selftest: process.env.SELFTEST ? dir : null }; else if (a.cmd === 'write64') await host.write(a.path, a.off, Buffer.from(a.data, 'base64'));
      else if (a.cmd === 'queue') picks.push(a.paths); else if (a.cmd === 'pick') v = picks.shift() || (a.kind === 'target' ? [dir] : []); else if (a.cmd === 'save') fs.writeFileSync(path.join(dir, a.name), a.text);
      else if (a.cmd === 'finish') { fs.writeFileSync(a.path, a.text); console.log(a.text); } return s.end(JSON.stringify({ value: v }));
    }
    const n = u.pathname === '/' ? 'index.html' : path.normalize(u.pathname), f = APP && fs.existsSync(path.join(APP, n)) ? path.join(APP, n) : path.join(WEB, n); s.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' }[path.extname(f)] || 'application/octet-stream'); s.end(fs.readFileSync(f));
  } catch (e) { if (u.pathname === '/rpc') s.end(JSON.stringify({ error: e.message })); else { s.statusCode = 500; s.end(e.message); } }
}).listen(+process.argv[3] || 8123, '127.0.0.1');
