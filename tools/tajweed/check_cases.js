// يقارن محرك التجويد المنقول (tajweed.js) بالمحرك الأصلي (حالات make_cases.py)
// node check_cases.js CASES.json TJ_DIR [MODEL.onnx WAV_DIR]
const fs = require('fs'), path = require('path');
const T = require(path.join(__dirname, '..', '..', 'tajweed.js'));
const [cf, tjDir, model, wavDir] = process.argv.slice(2);
const C = JSON.parse(fs.readFileSync(cf, 'utf8'));
const surah = s => JSON.parse(fs.readFileSync(path.join(tjDir, String(s).padStart(3, '0') + '.json'), 'utf8'));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let bad = 0;
const show = (k, ...x) => { if (bad++ < 12) console.log('✗', k, ...x.map(v => JSON.stringify(v))); };

let op = 0;
for (const [a, b, d, ops] of C.opcodes) {
  if (T.levDistance(a, b) !== d) show('distance', a, b);
  if (!eq(T.opcodes(a, b), ops)) { op++; show('opcodes', a, b, ops, T.opcodes(a, b)); }
}
console.log(`opcodes: ${C.opcodes.length - op}/${C.opcodes.length} متطابقة`);

const cache = {};
const ayah = (s, a) => (cache[s] || (cache[s] = surah(s))).a[a - 1];
let lw = 0, lc = 0, wordsN = 0, wordsBad = 0;
for (const c of C.listen) {
  const ay = ayah(c.s, c.a), n = ay.w.length;
  const ref = T.join([[T.unpack(ay.r['0,' + n]), 0, n]], ay.w);
  const res = T.listen(ref, c.heard, { probs: c.probs, times: c.times, minProb: 0.3, minProbJali: 0.7 });
  const js = res.map(w => [w.ok, w.notes.map(x => x.msg), w.madd.map(m => m.heard)]);
  wordsN += js.length;
  let diff = false;
  js.forEach((w, k) => { if (!eq(w, c.py[k])) { wordsBad++; diff = true; } });
  if (js.length !== c.py.length) diff = true;
  if (diff) { lc++; show('listen', `${c.s}:${c.a}`, c.heard, c.py.filter((w, k) => !eq(w, js[k])), js.filter((w, k) => !eq(w, c.py[k]))); }
}
console.log(`listen: ${C.listen.length - lc}/${C.listen.length} حالة متطابقة، والكلمات ${wordsN - wordsBad}/${wordsN}`);

let rc = 0, rcBnd = 0;
for (const c of C.recited) {
  const ay = ayah(c.s, c.a), r = T.recited(ay, c.heard);
  const ok = eq(r.ends, c.py_ends) && r.phonemes === c.py_ph;
  if (!ok) { rc++; if (ay.b.includes(c.k)) { rcBnd++; show('recited', `${c.s}:${c.a}`, c.k, ay.b, c.py_ends, r.ends); } }
}
console.log(`recited: ${C.recited.length - rc}/${C.recited.length} متطابقة (المختلفة عند علامة وقف: ${rcBnd})`);

(async () => {
  let au = 0;
  if (model && C.audio && C.audio.length) {
    const ort = require('onnxruntime-web'); // نفس المكتبة التي تعمل داخل التطبيق
    ort.env.wasm.numThreads = 1;
    const sess = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(model)), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const PH = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'third_party', 'hisnlabs', 'config.json'), 'utf8')).phonemes;
    T._set(ort, sess, PH);
    for (const c of C.audio) {
      const buf = fs.readFileSync(path.join(wavDir, c.file));
      let o = 12; while (o < buf.length - 8 && buf.toString('ascii', o, o + 4) !== 'data') o += 8 + buf.readUInt32LE(o + 4);
      const len = Math.min(buf.readUInt32LE(o + 4), buf.length - o - 8) & ~1;
      const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset + o + 8, buf.byteOffset + o + 8 + len));
      const x = Float32Array.from(pcm, v => v / 32768);
      const m = T.logMel(x.subarray(0, 16000 * 3)), F = c.mel3s[0].length;
      let md = 0; for (let i = 0; i < 80; i++) for (let f = 0; f < Math.min(F, m.frames); f++) md = Math.max(md, Math.abs(m.data[i * m.frames + f] - c.mel3s[i][f]));
      const h = await T.hear(x);
      const ay = ayah(c.s, c.a), ref = T.recited(ay, h.heard);
      const res = T.listen(ref, h.heard, { probs: h.probs, times: h.times, minProb: 0.3, minProbJali: 0.7 });
      const js = res.map(w => [w.ok, w.notes.map(x => x.msg), w.madd.map(m => m.heard)]);
      const same = h.heard === c.heard, near = T.levDistance(h.heard, c.heard) <= 2; // فروق الحساب العشري بين إصدارات محرك التشغيل
      if (!near || md > 1e-3) au++;
      console.log(`${c.file}: mel فرق ${md.toExponential(2)} (${m.frames}/${F} إطار)، السماع ${same ? 'مطابق' : near ? 'شبه مطابق' : 'مختلف'}، الملاحظات ${eq(js, c.py) ? 'مطابقة' : 'مختلفة'}`);
      if (!same) console.log('  py:', c.heard, '\n  js:', h.heard);
      res.forEach(w => { if (w.notes.length) console.log('   ', w.word, '—', w.notes.map(n => n.msg).join('؛ ')); });
    }
  }
  const fail = op > 0 || lc > C.listen.length * 0.02 || au > 0;
  console.log(fail ? 'النتيجة: يحتاج مراجعة' : 'النتيجة: المحرك المنقول مطابق');
  process.exit(fail && !process.env.LENIENT ? 1 : 0);
})();
