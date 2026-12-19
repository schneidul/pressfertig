// Testserver: gleiche Schnittstelle wie die Mac-App.  node tools/dev.js <arbeitsordner> [port]
const http = require('http'), fs = require('fs'), path = require('path'), host = require('../test/nodehost.js'), W = path.join(__dirname, '../web'), dir = process.argv[2], picks = [];
http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x'), P = u.searchParams, body = async () => { const c = []; for await (const d of q) c.push(d); return Buffer.concat(c); };
  try {
    if (u.pathname === '/read') return s.end(Buffer.from(await host.read(P.get('path'), +P.get('off'), +P.get('len'))));
    if (u.pathname === '/write') { await host.write(P.get('path'), +P.get('off'), await body()); return s.end(); }
    if (u.pathname === '/rpc') {
      const a = JSON.parse(await body()); let v = null; s.setHeader('content-type', 'application/json');
      if (['size', 'list', 'exists', 'mkdir', 'remove'].includes(a.cmd)) v = await host[a.cmd](a.path) ?? null;
      else if (a.cmd === 'ready') v = { selftest: process.env.SELFTEST ? dir : null }; else if (a.cmd === 'write64') await host.write(a.path, a.off, Buffer.from(a.data, 'base64'));
      else if (a.cmd === 'queue') picks.push(a.paths); else if (a.cmd === 'pick') v = picks.shift() || (a.kind === 'target' ? [dir] : []); else if (a.cmd === 'save') fs.writeFileSync(path.join(dir, a.name), a.text);
      else if (a.cmd === 'finish') { fs.writeFileSync(a.path, a.text); console.log(a.text); } return s.end(JSON.stringify({ value: v }));
    }
    const f = path.join(W, u.pathname === '/' ? 'index.html' : path.normalize(u.pathname)); s.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' }[path.extname(f)] || 'application/octet-stream'); s.end(fs.readFileSync(f));
  } catch (e) { if (u.pathname === '/rpc') s.end(JSON.stringify({ error: e.message })); else { s.statusCode = 500; s.end(e.message); } }
}).listen(+process.argv[3] || 8123, '127.0.0.1');
