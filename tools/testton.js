// Testtöne für Nur MP3: 440 Hz, halber Pegel
const fs = require('fs'), dir = process.argv[2];
for (const [n, rate, ch, sec] of [['w44', 44100, 2, 5], ['w48', 48000, 2, 5], ['w96', 96000, 2, 6], ['mono22', 22050, 1, 5]]) {
  const N = rate * sec, b = Buffer.alloc(44 + N * ch * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + N * ch * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(ch, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * ch * 2, 28); b.writeUInt16LE(ch * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(N * ch * 2, 40);
  for (let i = 0; i < N; i++) for (let c = 0; c < ch; c++) b.writeInt16LE(Math.round(16384 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + (i * ch + c) * 2);
  fs.writeFileSync(dir + '/' + n + '.wav', b);
}
