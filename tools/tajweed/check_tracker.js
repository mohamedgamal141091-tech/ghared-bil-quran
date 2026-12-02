// اختبار محرك التسميع (التتبع): ترك الآيات، التكرار، الأخطاء، الوقف والابتداء في أي موضع
// node check_tracker.js CASES.json TJ_DIR
const fs = require('fs'), path = require('path');
const T = require(path.join(__dirname, '..', '..', 'tajweed.js'));
const [cf, tjDir] = process.argv.slice(2);
const C = JSON.parse(fs.readFileSync(cf, 'utf8'));
const SUR = {};
const ayah = (s, a) => (SUR[s] || (SUR[s] = JSON.parse(fs.readFileSync(path.join(tjDir, String(s).padStart(3, '0') + '.json'), 'utf8')))).a[a - 1];
const nAy = s => { ayah(s, 1); return SUR[s].a.length; };
let fail = 0;
const check = (ok, ...m) => { if (!ok) { fail++; console.log('✗', ...m); } return ok; };

/* 1) أنفاس تبدأ وتنتهي في أي موضع: هل يجد موضعها، وكم ملاحظة خاطئة على قراءة صحيحة؟ */
let bw = 0, bn = 0, bloc = 0;
const fpByKind = {};
for (const c of C.breaths || []) {
  const list = [];
  for (let a = Math.max(1, c.a - 1); a <= Math.min(nAy(c.s), c.a + 1); a++) list.push({ s: c.s, a, ay: ayah(c.s, a) });
  const tr = new T.Tracker(list);
  const base = tr.off[list.findIndex(x => x.a === c.a)];
  tr.pos = base + c.f;
  const r = tr.process({ heard: c.heard, probs: null, times: null });
  if (r.x === base + c.f && r.y === base + c.t - 1) bloc++;
  else if (bloc + 20 > bw) console.log('  موضع', `${c.s}:${c.a} [${c.f},${c.t})`, '→', r.x - base, r.y - base + 1);
  for (const w of r.words || []) { bw++; if (w.notes.length) { bn++; for (const n of w.notes) fpByKind[n.rule] = (fpByKind[n.rule] || 0) + 1;
    if (bn <= 25) { const ref = tr.breathRef(r.x, r.y); console.log('  ملاحظة خاطئة', `${c.s}:${c.a} [${c.f},${c.t})`, w.word, '|', w.notes.map(n => n.msg).join('؛ '), '| متوقع:', ref.phonemes, '| مسموع:', c.heard); } } }
}
const nb = (C.breaths || []).length;
console.log(`الوقف والابتداء: الموضع صحيح في ${bloc}/${nb}، والملاحظات الخاطئة على قراءة صحيحة ${bn}/${bw} كلمة (${(100 * bn / Math.max(bw, 1)).toFixed(1)}٪)`, JSON.stringify(fpByKind));
check(bloc >= nb * 0.97, 'تحديد موضع الأنفاس');
check(bn <= bw * 0.03, 'ملاحظات خاطئة كثيرة عند الوقف في غير موضعه');

/* 2) جلسات تسميع كاملة بأنفاس صحيحة (مقاطع بين علامات الوقف) */
function breathsOf(s, a) { const ay = ayah(s, a), B = ay.b, out = []; for (let i = 0; i + 1 < B.length; i++) out.push({ s, a, f: B[i], t: B[i + 1], heard: T.unpack(ay.r[B[i] + ',' + B[i + 1]]).phonemes }); return out; }
function session(s, a1, a2, plan, label) {
  const list = []; for (let a = a1; a <= a2; a++) list.push({ s, a, ay: ayah(s, a) });
  const tr = new T.Tracker(list), notes = [], skipped = [];
  for (const b of plan(list)) {
    const r = tr.process({ heard: b.heard, probs: null, times: null });
    if (r.unclear) { notes.push({ unclear: true }); continue; }
    skipped.push(...r.skipped);
    for (const w of r.words) if (w.notes.length) notes.push({ g: w.g, word: w.word, notes: w.notes.map(n => n.msg) });
  }
  return { tr, notes, skipped, list };
}
const ranges = [[1, 1, 7], [2, 1, 25], [36, 1, 20], [78, 1, 40], [2, 255, 257], [55, 1, 30], [112, 1, 4], [67, 1, 15]];
for (const [s, a1, a2] of ranges) {
  const name = `${s}:${a1}-${a2}`;
  const all = l => l.flatMap(x => breathsOf(s, x.a));
  // صحيح
  let r = session(s, a1, a2, all);
  check(r.tr.pos === r.tr.N && !r.skipped.length && r.notes.length <= 1, name, 'قراءة صحيحة', r.tr.pos, r.tr.N, JSON.stringify(r.notes).slice(0, 300), r.skipped.length);
  // ترك آيتين
  if (a2 - a1 >= 4) {
    const k = a1 + 2;
    r = session(s, a1, a2, l => all(l).filter(b => b.a !== k && b.a !== k + 1));
    const want = []; const i0 = k - a1; for (let g = r.tr.off[i0]; g < r.tr.off[i0 + 2]; g++) want.push(g);
    check(JSON.stringify(r.skipped) === JSON.stringify(want) && r.notes.length <= 1, name, `ترك الآيتين ${k} و${k + 1}`, 'سقط:', r.skipped.length, 'المتوقع:', want.length, JSON.stringify(r.notes).slice(0, 200));
    // ترك آية واحدة في الوسط وكلمات من آية
    r = session(s, a1, a2, l => all(l).filter(b => b.a !== k));
    check(r.skipped.length === ayah(s, k).w.length, name, `ترك الآية ${k}`, r.skipped.length);
  }
  // تكرار آية
  r = session(s, a1, a2, l => { const b = all(l); const i = Math.min(3, b.length - 1); return b.slice(0, i + 1).concat(b.slice(i)); });
  check(!r.skipped.length && r.notes.length <= 1 && r.tr.pos === r.tr.N, name, 'تكرار', r.skipped.length, JSON.stringify(r.notes).slice(0, 200));
  // خطأ حركة في نَفَس واحد
  r = session(s, a1, a2, l => all(l).map((b, i) => {
    if (i !== 1) return b;
    const p = b.heard; const j = p.indexOf('َ', 6); if (j < 0) return b;
    return Object.assign({}, b, { heard: p.slice(0, j) + 'ِ' + p.slice(j + 1) });
  }));
  check(r.notes.some(n => n.notes && n.notes.some(m => /الحركة|بدل/.test(m))) && !r.skipped.length, name, 'خطأ الحركة', JSON.stringify(r.notes).slice(0, 200));
  // ترك آيتين داخل نَفَس واحد (وصل الآية بالتي بعد ثلاث)
  if (a2 - a1 >= 5) {
    const k = a1 + 1, list = []; for (let a = a1; a <= a2; a++) list.push({ s, a, ay: ayah(s, a) });
    const tr = new T.Tracker(list); tr.pos = tr.off[k - a1];
    const heard = T.unpack(ayah(s, k).r['0,' + ayah(s, k).w.length]).phonemes + T.unpack(ayah(s, k + 3).r['0,' + ayah(s, k + 3).w.length]).phonemes;
    const r = tr.process({ heard, probs: null, times: null });
    const miss = (r.words || []).filter(w => w.notes.some(n => n.rule === 'word')).map(w => w.g);
    const want = []; for (let g = tr.off[k + 1 - a1]; g < tr.off[k + 3 - a1]; g++) want.push(g);
    check(!r.unclear && JSON.stringify(miss) === JSON.stringify(want) && tr.pos === tr.off[k + 4 - a1], name, `ترك الآيتين ${k + 1} و${k + 2} داخل نَفَس واحد`, r.unclear, r.ratio, miss.length, want.length, tr.pos, tr.off[k + 4 - a1]);
  }
  // قراءة آية من موضع آخر تمامًا (ليست في المقطع)
  r = session(s, a1, a2, l => { const b = all(l); const other = breathsOf(18, 10)[0]; return [b[0], other].concat(b.slice(1)); });
  check(!r.skipped.length && r.tr.pos === r.tr.N, name, 'قراءة من موضع آخر لا تُحسب تركًا', r.skipped.length, r.tr.pos, r.tr.N);
}
console.log(fail ? `النتيجة: ${fail} اختبارًا لم ينجح` : 'النتيجة: محرك التسميع سليم');
process.exit(fail ? 1 : 0);
