const fs = require('fs'), path = require('path');
module.exports = {
  async read(p, o, n) { const f = fs.openSync(p, 'r'); try { const b = new Uint8Array(n); const r = fs.readSync(f, b, 0, n, o); return b.subarray(0, r); } finally { fs.closeSync(f); } },
  async write(p, o, d) { const f = fs.openSync(p, o ? 'r+' : 'w'); try { fs.writeSync(f, d, 0, d.length, o); } finally { fs.closeSync(f); } },
  async size(p) { return fs.statSync(p).size; },
  async list(p) { return fs.readdirSync(p, { withFileTypes: true }).filter(e => !e.name.startsWith('.')).map(e => ({ name: e.name, dir: e.isDirectory() })); },
  async exists(p) { return fs.existsSync(p); }, async mkdir(p) { fs.mkdirSync(p, { recursive: true }); },
  async remove(p) { fs.rmSync(p, { recursive: true, force: true }); },
};
