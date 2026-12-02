/* غرد بالقرآن — محرك التجويد
 * نقلٌ إلى جافاسكربت لمحرك HisnLabs Tajweed v2 (Apache-2.0):
 *   - النموذج: Hisnlabs/tajweed-v2 (onnx/model-int8.onnx) يسمع التلاوة ويكتبها بالرسم الصوتي للقرآن.
 *   - محرك القواعد imam.py: يقارن ما سُمع بالنطق الصحيح المتوقع ويسمّي الفرق كما يسميه المعلم.
 * النطق المتوقع لكل آية محسوب مسبقًا بالمكتبة الأصلية (tools/tajweed/build_refs.py) ومحفوظ في tj/SSS.json.
 * رواية حفص عن عاصم. الملاحظات بالعربية. يعمل كله على الجهاز دون إنترنت.
 */
(function (root) {
'use strict';

/* ================= الثوابت (من imam.py) ================= */
const LONG = { 'ا': 'alif', 'ۥ': 'waw', 'ۦ': 'yaa' };
const isLong = c => c === 'ا' || c === 'ۥ' || c === 'ۦ';
const ONSET = 3;
const HARAKAT = new Set(['َ', 'ُ', 'ِ']);
const KINDS = ['madd', 'qalqalah', 'ikhfa', 'iqlab', 'ghunnah', 'idgham_ghunnah', 'shadda', 'idgham'];
const MADD = {
  NormalMaddRule: [[2], 'المد الطبيعي'],
  MonfaselMaddRule: [[2, 4, 5], 'المد المنفصل'],
  MottaselMaddRule: [[4, 5, 6], 'المد المتصل'],
  MottaselMaddPauseRule: [[4, 5, 6], 'المد المتصل وقفا'],
  LazemMaddRule: [[6], 'المد اللازم'],
  AaredMaddRule: [[2, 4, 6], 'المد العارض للسكون'],
  LeenMaddRule: [[2, 4, 6], 'مد اللين'],
  BadalMadd: [[2], 'مد البدل'],
  LeenHamzaMadd: [[4, 6], 'مد اللين المهموز'],
};
const RULES = [''].concat(Object.keys(MADD));
const TIME_SIX = 8.3, TIME_FIVE = 7.0;
const COUNTS = { 2: 'حركتان', 3: 'ثلاث حركات', 4: 'أربع حركات', 5: 'خمس حركات', 6: 'ست حركات' };
const counts = n => n ? (COUNTS[n] || `${n} حركات`) : 'بلا مد';
const T = {
  madd_short: '{name}: {heard} بدل {want}',
  madd_long: '{name}: {heard} بدل {want}',
  madd_missing: '{name}: المد محذوف',
  madd_added: 'مد زائد في غير موضعه',
  madd_uneven: '{name}: سوِّ بين المدود ({lens})',
  ghunnah_short: 'الغنة ناقصة: أطِل الغنة حركتين',
  ikhfa_izhar: 'إخفاء: أظهرتَ النون، والصواب إخفاؤها مع الغنة',
  ikhfa_short: 'إخفاء: الغنة قصيرة',
  iqlab_missed: 'إقلاب: تُقلب النون ميمًا مخفاة مع الغنة',
  idgham_missed: 'إدغام: أظهرتَ النون، والصواب إدغامها في {letter}',
  idgham_ghunnah_short: 'إدغام بغنة: الغنة ناقصة',
  shadda_missing: 'الشدة على {letter} غير ظاهرة',
  qalqalah_missing: 'القلقلة غير ظاهرة على {letter}',
  letter: 'نطقتَ {heard} بدل {want}',
  vowel: 'الحركة: {heard} بدل {want}',
  dropped: 'سقط حرف: {want}',
  added: 'زيادة: {heard}',
  word_missing: 'لم تُقرأ هذه الكلمة',
};
const msg = (kind, k = {}) => T[kind].replace(/\{(\w+)\}/g, (_, x) => k[x] === undefined ? '' : String(k[x]));
const VOWEL_NAME = { 'َ': 'فتحة', 'ُ': 'ضمة', 'ِ': 'كسرة' };

/* round() في بايثون: التقريب إلى الزوجي عند النصف */
function pyRound(x) { const f = Math.floor(x), d = x - f; if (d > 0.5) return f + 1; if (d < 0.5) return f; return f % 2 === 0 ? f : f + 1; }

/* ================= مسافة ليفنشتاين ومواضع الاختلاف (مطابقة لمكتبة rapidfuzz) ================= */
function levDistance(a, b) {
  let s = 0; const n0 = a.length, m0 = b.length;
  while (s < n0 && s < m0 && a[s] === b[s]) s++;
  let e = 0; while (e < n0 - s && e < m0 - s && a[n0 - 1 - e] === b[m0 - 1 - e]) e++;
  a = a.slice(s, n0 - e); b = b.slice(s, m0 - e);
  const n = a.length, m = b.length; if (!n) return m; if (!m) return n;
  let p = new Uint32Array(m + 1), c = new Uint32Array(m + 1);
  for (let j = 0; j <= m; j++) p[j] = j;
  for (let i = 1; i <= n; i++) {
    c[0] = i; const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) { const x = p[j - 1] + (ai === b.charCodeAt(j - 1) ? 0 : 1), y = p[j] + 1, z = c[j - 1] + 1; c[j] = x < y ? (x < z ? x : z) : (y < z ? y : z); }
    const t = p; p = c; c = t;
  }
  return p[m];
}

function editops(s1, s2) {
  const N = s1.length, M = s2.length;
  let pre = 0; while (pre < N && pre < M && s1[pre] === s2[pre]) pre++;
  let suf = 0; while (suf < N - pre && suf < M - pre && s1[N - 1 - suf] === s2[M - 1 - suf]) suf++;
  const a = s1.slice(pre, N - suf), b = s2.slice(pre, M - suf), n = a.length, m = b.length;
  const ops = [];
  if (!n && !m) return ops;
  // D[i][j]: المسافة بين a[:i] و b[:j]
  const W = m + 1, D = new Uint32Array((n + 1) * W);
  for (let j = 0; j <= m; j++) D[j] = j;
  for (let i = 1; i <= n; i++) {
    const r = i * W, q = r - W, ai = a.charCodeAt(i - 1); D[r] = i;
    for (let j = 1; j <= m; j++) { const x = D[q + j - 1] + (ai === b.charCodeAt(j - 1) ? 0 : 1), y = D[q + j] + 1, z = D[r + j - 1] + 1; D[r + j] = x < y ? (x < z ? x : z) : (y < z ? y : z); }
  }
  const dv = (i, j) => D[i * W + j] - D[(i - 1) * W + j]; // الفرق الرأسي (على طول s1)
  let col = n, row = m;
  while (row && col) {
    if (dv(col, row) === 1) { col--; ops.push(['delete', col + pre, row + pre]); }
    else {
      row--;
      if (row && dv(col, row) === -1) ops.push(['insert', col + pre, row + pre]);
      else { col--; if (a[col] !== b[row]) ops.push(['replace', col + pre, row + pre]); }
    }
  }
  while (col) { col--; ops.push(['delete', col + pre, row + pre]); }
  while (row) { row--; ops.push(['insert', col + pre, row + pre]); }
  return ops.reverse();
}

function opcodes(s1, s2) {
  const ops = editops(s1, s2), out = [];
  let sp = 0, dp = 0, i = 0;
  while (i < ops.length) {
    if (sp < ops[i][1] || dp < ops[i][2]) { out.push(['equal', sp, ops[i][1], dp, ops[i][2]]); sp = ops[i][1]; dp = ops[i][2]; }
    const sb = sp, db = dp, tag = ops[i][0];
    while (i < ops.length && ops[i][0] === tag && sp === ops[i][1] && dp === ops[i][2]) {
      if (tag === 'replace') { sp++; dp++; } else if (tag === 'insert') dp++; else sp++;
      i++;
    }
    out.push([tag, sb, sp, db, dp]);
  }
  if (sp < s1.length || dp < s2.length) out.push(['equal', sp, s1.length, dp, s2.length]);
  return out;
}

/* ================= بيانات الآيات (النطق المتوقع) ================= */
function unpack(r) {
  const [ph, sp, us] = r, spans = [];
  for (let i = 0; i < sp.length; i += 2) spans.push([sp[i], sp[i + 1]]);
  const units = us.map(u => ({ s: u[0], e: u[1], kind: KINDS[u[2]], word: u[3], golden: u[4], rule: RULES[u[5]], char: u[6],
    allowed: u[5] ? MADD[RULES[u[5]]][0] : [] }));
  return { phonemes: ph, spans, units };
}

function join(parts, words) {
  let ph = ''; const W = [], spans = [], units = [], index = [], ends = [];
  for (const [r, a, b] of parts) {
    const o = ph.length, w0 = W.length;
    for (let k = a; k < b; k++) { W.push(words[k]); index.push(k); }
    for (const [x, y] of r.spans) spans.push([x + o, y + o]);
    for (const u of r.units) units.push(Object.assign({}, u, { s: u.s + o, e: u.e + o, word: u.word + w0 }));
    ph += r.phonemes; ends.push(W.length - 1);
  }
  return { words: W, phonemes: ph, spans, units, index, ends };
}

/* where the reciter stopped (waqf) — بحث جشع بين مواضع الوقف المعلّمة في المصحف (imam.recited) */
function recited(ay, heard, margin = 3) {
  heard = heard.replace(/ /g, '');
  const cache = {};
  const ref = (a, b) => { const k = a + ',' + b; return cache[k] || (cache[k] = unpack(ay.r[k])); };
  const cost = phr => levDistance(phr.map(([a, b]) => ref(a, b).phonemes).join(''), heard);
  const B = ay.b;
  let phr = [[0, ay.w.length]], best = cost(phr);
  for (;;) {
    let bc = Infinity, bp = null;
    phr.forEach(([a, b], i) => {
      for (const k of B) if (k > a && k < b) {
        const x = phr.slice(0, i).concat([[a, k], [k, b]], phr.slice(i + 1)), c = cost(x);
        if (c < bc) { bc = c; bp = x; }
      }
    });
    if (!bp || bc > best - margin) break;
    best = bc; phr = bp;
  }
  return join(phr.map(([a, b]) => [ref(a, b), a, b]), ay.w);
}

/* ================= الاستماع: ملاحظات التجويد لكل كلمة (imam.listen) ================= */
function boundaries(ref, heard) {
  const b = new Array(ref.length + 1).fill(0);
  for (const [, i1, i2, j1, j2] of opcodes(ref, heard))
    for (let k = i1; k <= i2; k++) b[k] = j1 + (i2 > i1 ? pyRound((k - i1) * (j2 - j1) / (i2 - i1)) : 0);
  b[ref.length] = heard.length;
  return b;
}
function run(heard, a, b, c) {
  let k = -1; for (let x = a; x < b; x++) if (heard[x] === c) { k = x; break; }
  if (k < 0) return [0, a, a];
  let s = k, e = k;
  while (s > 0 && heard[s - 1] === c) s--;
  while (e < heard.length && heard[e] === c) e++;
  return [e - s, s, e];
}
function dur(heard, times, s, e) {
  const a = s && HARAKAT.has(heard[s - 1]) ? times[s - 1] : times[s];
  return Math.max(0, times[Math.min(e, times.length - 1)] - a);
}
function tempoOf(ref, heard, b, times, tempo) {
  if (!times || times.length !== heard.length + 1) return null;
  const ends = new Set(ref.ends && ref.ends.length ? ref.ends : [ref.words.length - 1]);
  let nat = [];
  for (const u of ref.units) {
    if (u.kind === 'madd' && u.rule === 'NormalMaddRule' && !ends.has(u.word)) {
      const [n, s, e] = run(heard, Math.max(0, b[u.s] - 1), Math.min(heard.length, b[u.e] + 1), u.char);
      if (n >= 1 && n <= 3) nat.push(dur(heard, times, s, e));
    }
  }
  nat = nat.filter(d => d > 0.08 && d < 2.0);
  if (tempo) { tempo.push(...nat); if (tempo.length > 40) tempo.splice(0, tempo.length - 40); }
  const src = nat.length >= 2 ? nat : (tempo && tempo.length >= 3 ? tempo : []);
  if (!src.length) return null;
  const srt = src.slice().sort((x, y) => x - y);
  return srt[Math.floor(srt.length / 2)] / 2;
}
function stripLen(s) {
  const out = [];
  for (const c of s) { if (out.length && out[out.length - 1] === c) continue; out.push(c); }
  return out.filter(c => !isLong(c) && c !== 'ں' && c !== 'ڇ' && c !== '۾').join('');
}
const subset = (s, set) => { for (const c of s) if (!set.has(c)) return false; return true; };
const count = (s, c) => { let n = 0; for (const x of s) if (x === c) n++; return n; };

function listen(ref, heard, o = {}) {
  const probs = o.probs || null, times = o.times || null, minProb = o.minProb ?? 0.3, jaliThr = o.minProbJali ?? 0.7;
  heard = heard.replace(/ /g, '');
  const P = ref.phonemes, b = boundaries(P, heard);
  const notes = ref.words.map(() => []), covered = new Array(P.length).fill(false);
  let pos = null, span = [0, 0];
  const unsure = (hs, he, thr) => {
    if (!probs || !probs.length) return false;
    const seg = probs.slice(Math.max(0, hs - 1), Math.min(probs.length, he + 1));
    return seg.length > 0 && Math.min(...seg) < (thr ?? minProb);
  };
  const add = (w, rule, sev, exp, got, kind, k) => {
    if (unsure(span[0], span[1])) return;
    notes[w].push({ rule, severity: sev, expected: exp, heard: got, pos, msg: msg(kind, k) });
  };
  const moreNun = (u, hs, he) => count(heard.slice(Math.max(0, hs - 2), he), 'ن') > count(P.slice(Math.max(0, u.s - 2), u.e), 'ن');

  const maddSeen = new Map(), maddHeard = ref.words.map(() => []);
  const unit = tempoOf(ref, heard, b, times, o.tempo);
  for (const u of ref.units) {
    for (let x = u.s; x < u.e; x++) covered[x] = true;
    const hs = b[u.s], he = b[u.e];
    pos = u.s; span = [hs, he];
    if (u.kind === 'madd') {
      let [n, rs, re] = run(heard, Math.max(0, hs - 1), Math.min(heard.length, he + 1), u.char);
      if (u.rule.startsWith('Leen') && n > 0) n += 1;
      const sym = n, allowed = u.allowed;
      let shown = n ? (n <= 3 ? 2 : n <= 5 ? 4 : 6) : 0;
      if (unit && (n === 4 || n === 5)) {
        const tc = dur(heard, times, rs, re) / unit;
        n = tc >= TIME_SIX ? 6 : tc >= TIME_FIVE ? 5 : 4;
        shown = tc >= TIME_SIX ? 6 : 4;
      }
      const name = MADD[u.rule][1];
      let near = allowed[0]; for (const a of allowed) if (Math.abs(a - n) < Math.abs(near - n)) near = a;
      if (!maddSeen.has(u.rule)) maddSeen.set(u.rule, []);
      maddSeen.get(u.rule).push([u.word, sym]);
      if (shown && u.rule !== 'NormalMaddRule') maddHeard[u.word].push({ rule: u.rule, heard: shown, name });
      if (n === 0 && !u.rule.startsWith('Leen')) add(u.word, u.rule, 'jali', u.golden, 0, 'madd_missing', { name });
      else if (Math.abs(n - near) > 1 && !unsure(hs, he)) {
        const want = counts(u.allowed.includes(u.golden) ? u.golden : near);
        notes[u.word].push({ rule: u.rule, severity: 'khafi', expected: allowed.slice(), heard: n, pos: u.s,
          msg: msg(n > near ? 'madd_long' : 'madd_short', { name, heard: counts(n), want }) });
      }
    } else if (u.kind === 'qalqalah') {
      if (!heard.slice(Math.max(0, hs - 1), he + 1).includes('ڇ'))
        add(u.word, 'qalqalah', 'khafi', 'ڇ', '', 'qalqalah_missing', { letter: u.s ? P[u.s - 1] : '' });
    } else if (u.kind === 'ikhfa') {
      const [n] = run(heard, hs, Math.max(he, hs + 1), 'ں');
      if (n === 0 && heard.slice(hs, he + 1).includes('ن')) add(u.word, 'ikhfa', 'khafi', u.golden, 0, 'ikhfa_izhar');
      else if (n && n < u.golden - 1) add(u.word, 'ikhfa', 'khafi', u.golden, n, 'ikhfa_short');
    } else if (u.kind === 'iqlab') {
      if (!heard.slice(Math.max(0, hs - 1), he + 1).includes('۾')) add(u.word, 'iqlab', 'khafi', u.golden, 0, 'iqlab_missed');
    } else if (u.kind === 'ghunnah' || u.kind === 'idgham_ghunnah') {
      const [n] = run(heard, Math.max(0, hs - 1), Math.min(heard.length, he + 1), u.char);
      if (u.kind === 'idgham_ghunnah' && u.char !== 'ن' && moreNun(u, hs, he)) add(u.word, 'idgham', 'khafi', u.golden, n, 'idgham_missed', { letter: u.char });
      else if (n < u.golden) add(u.word, u.kind, 'khafi', u.golden, n, u.kind === 'ghunnah' ? 'ghunnah_short' : 'idgham_ghunnah_short');
    } else if (u.kind === 'shadda' || u.kind === 'idgham') {
      const [n] = run(heard, Math.max(0, hs - 1), Math.min(heard.length, he + 1), u.char);
      if (u.kind === 'idgham' && moreNun(u, hs, he)) add(u.word, 'idgham', 'khafi', 2, n, 'idgham_missed', { letter: u.char });
      else if (n === 1) add(u.word, 'shadda', 'jali', 2, 1, 'shadda_missing', { letter: u.char });
    }
  }

  const OK_SET = new Set(['ڇ', 'ں', '۾', 'ن', 'م', 'ا', 'ۥ', 'ۦ']);
  const LONG_SET = new Set(['ا', 'ۥ', 'ۦ']), LH = new Set(['ا', 'ۥ', 'ۦ', 'َ', 'ُ', 'ِ']);
  for (const [tag, i1, i2, j1, j2] of opcodes(P, heard)) {
    if (tag === 'equal') continue;
    const exp = P.slice(i1, i2), got = heard.slice(j1, j2);
    if (i2 > i1 && covered.slice(i1, i2).every(Boolean)) {
      const allow = new Set([...exp, ...OK_SET]);
      if (!got || subset(got, allow)) continue;
    }
    if (tag === 'insert' && ref.units.some(u => u.kind === 'madd' && u.s <= i1 && i1 <= u.e && subset(got, new Set([u.char])))) continue;
    let w = ref.spans.findIndex(([a, z]) => a <= i1 && i1 < z); if (w < 0) w = ref.words.length - 1;
    pos = i1; span = [j1, j2];
    if (i1 < ONSET) continue;
    const ec = stripLen(exp), gc = stripLen(got);
    if (ec === gc) continue;
    if (unsure(j1, j2, jaliThr)) continue;
    if (tag === 'replace' && ec.length === 1 && gc.length === 1 && HARAKAT.has(ec) && HARAKAT.has(gc)) {
      notes[w].push({ rule: 'vowel', severity: 'jali', expected: exp, heard: got, pos: i1, msg: msg('vowel', { want: VOWEL_NAME[ec], heard: VOWEL_NAME[gc] }) });
    } else if (tag === 'replace') add(w, 'letter', 'jali', exp, got, 'letter', { want: exp, heard: got });
    else if (tag === 'delete') {
      if (subset(exp, LH) && exp.length === 1) continue;
      add(w, 'dropped', 'jali', exp, '', 'dropped', { want: exp });
    } else if (tag === 'insert') {
      if (i1 === 0 || i1 === P.length) continue;
      if (subset(got, LONG_SET)) { if (got.length >= 2) add(w, 'madd_added', 'khafi', '', got, 'madd_added'); continue; }
      if (got.length === 1 && HARAKAT.has(got)) continue;
      add(w, 'added', 'jali', '', got, 'added', { heard: got });
    }
  }

  ref.spans.forEach(([a, z], k) => {
    if (z > a && b[z] - b[a] <= Math.max(0, Math.floor((z - a) / 4)))
      notes[k] = [{ rule: 'word', severity: 'jali', expected: P.slice(a, z), heard: heard.slice(b[a], b[z]), pos: a, msg: msg('word_missing') }];
  });

  for (const [rule, seen] of maddSeen) {
    if (['MonfaselMaddRule', 'MottaselMaddRule', 'AaredMaddRule', 'BadalMadd'].includes(rule) && seen.length >= 2) {
      const lens = seen.map(x => x[1]).filter(Boolean);
      if (lens.length && Math.max(...lens) - Math.min(...lens) >= 2) {
        const avg = pyRound(lens.reduce((x, y) => x + y, 0) / lens.length);
        let bw = seen[0]; for (const x of seen) if (Math.abs(x[1] - avg) > Math.abs(bw[1] - avg)) bw = x;
        notes[bw[0]].push({ rule: rule + ':uneven', severity: 'khafi', expected: 'same', heard: lens, pos: null,
          msg: msg('madd_uneven', { name: MADD[rule][1], lens: lens.join(' / ') }) });
      }
    }
  }

  const idx = ref.index || ref.words.map((_, k) => k), ends = ref.ends || [];
  return ref.words.map((w, k) => ({ word: w, index: idx[k], stop: ends.slice(0, -1).includes(k), ok: !notes[k].length,
    notes: notes[k], madd: maddHeard[k], span: ref.spans[k], hspan: [b[ref.spans[k][0]], b[ref.spans[k][1]]] }));
}

/* ================= الطيف الصوتي (log-mel مطابق لـ faster-whisper) ================= */
const NFFT = 400, HOP = 160, NMEL = 80;
let MELF = null, WIN = null, TW = null;
function melFilters() {
  const sr = 16000, nb = NFFT / 2 + 1, fft = new Float64Array(nb);
  for (let i = 0; i < nb; i++) fft[i] = i * sr / NFFT;
  const maxMel = 45.245640471924965, f_sp = 200 / 3, minLogHz = 1000, minLogMel = minLogHz / f_sp, logstep = Math.log(6.4) / 27;
  const mf = new Float64Array(NMEL + 2);
  for (let i = 0; i < NMEL + 2; i++) { const m = maxMel * i / (NMEL + 1); mf[i] = m >= minLogMel ? minLogHz * Math.exp(logstep * (m - minLogMel)) : f_sp * m; }
  const W = [];
  for (let i = 0; i < NMEL; i++) {
    const row = new Float32Array(nb), en = 2 / (mf[i + 2] - mf[i]);
    for (let k = 0; k < nb; k++) {
      const lo = (fft[k] - mf[i]) / (mf[i + 1] - mf[i]), hi = (mf[i + 2] - fft[k]) / (mf[i + 2] - mf[i + 1]);
      row[k] = Math.max(0, Math.min(lo, hi)) * en;
    }
    W.push(row);
  }
  return W;
}
/* تحويل فورييه لطول 400 = 2⁴×5² (مختلط الأساس) */
function dftRec(xr, xi, n, stride, off, oR, oI, oOff) {
  if (n === 1) { oR[oOff] = xr[off]; oI[oOff] = xi[off]; return; }
  const p = n % 2 === 0 ? 2 : n % 5 === 0 ? 5 : n, m = n / p, step = NFFT / n;
  for (let q = 0; q < p; q++) dftRec(xr, xi, m, stride * p, off + q * stride, oR, oI, oOff + q * m);
  const tR = new Float64Array(n), tI = new Float64Array(n), C = TW[0], S = TW[1];
  for (let k = 0; k < m; k++) for (let r = 0; r < p; r++) {
    let sr = 0, si = 0;
    for (let q = 0; q < p; q++) {
      const yr = oR[oOff + q * m + k], yi = oI[oOff + q * m + k], e = (q * (k + r * m) * step) % NFFT;
      sr += yr * C[e] - yi * S[e]; si += yr * S[e] + yi * C[e];
    }
    tR[k + r * m] = sr; tI[k + r * m] = si;
  }
  oR.set(tR, oOff); oI.set(tI, oOff);
}
function logMel(x) {
  if (!MELF) {
    MELF = melFilters(); WIN = new Float64Array(NFFT);
    for (let i = 0; i < NFFT; i++) WIN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NFFT);
    TW = [new Float64Array(NFFT), new Float64Array(NFFT)];
    for (let i = 0; i < NFFT; i++) { TW[0][i] = Math.cos(-2 * Math.PI * i / NFFT); TW[1][i] = Math.sin(-2 * Math.PI * i / NFFT); }
  }
  const pad = NFFT / 2, L = x.length, nFrames = 1 + Math.floor(L / HOP), F = nFrames - 1, nb = NFFT / 2 + 1;
  const at = i => { // reflect padding
    if (i < 0) i = -i; if (i >= L) i = 2 * (L - 1) - i; return x[Math.max(0, Math.min(L - 1, i))];
  };
  const out = new Float32Array(NMEL * F), re = new Float64Array(NFFT), im = new Float64Array(NFFT), oR = new Float64Array(NFFT), oI = new Float64Array(NFFT), pw = new Float64Array(nb);
  let mx = -Infinity;
  for (let f = 0; f < F; f++) {
    const st = f * HOP - pad;
    for (let i = 0; i < NFFT; i++) { re[i] = at(st + i) * WIN[i]; im[i] = 0; }
    dftRec(re, im, NFFT, 1, 0, oR, oI, 0);
    for (let k = 0; k < nb; k++) pw[k] = oR[k] * oR[k] + oI[k] * oI[k];
    for (let m = 0; m < NMEL; m++) {
      const w = MELF[m]; let s = 0; for (let k = 0; k < nb; k++) s += w[k] * pw[k];
      const v = Math.log10(Math.max(s, 1e-10)); out[m * F + f] = v; if (v > mx) mx = v;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(out[i], mx - 8) + 4) / 4;
  return { data: out, frames: F };
}

/* ================= النموذج ================= */
const LEAD = Math.floor(16000 * 0.4);
let PH = null, SESSION = null, ORT = null;
async function hearChunk(audio) {
  const a = new Float32Array(audio.length + 2 * LEAD); a.set(audio, LEAD);
  const { data, frames } = logMel(a);
  const F = Math.min(3000, Math.floor(frames / 2) * 2);
  const mel = new Float32Array(NMEL * F);
  for (let m = 0; m < NMEL; m++) mel.set(data.subarray(m * frames, m * frames + F), m * F);
  const feeds = { mel: new ORT.Tensor('float32', mel, [1, NMEL, F]), riwaya: new ORT.Tensor('int64', BigInt64Array.from([0n]), [1]) };
  const res = await SESSION.run(feeds), lp = res.logprobs, T_ = lp.dims[1], V = lp.dims[2], d = lp.data;
  const step = a.length / 16000 / T_, ld = LEAD / 16000;
  const out = [], probs = [], times = []; let prev = 0, last = -1;
  for (let t = 0; t < T_; t++) {
    let bi = 0, bv = -Infinity; for (let v = 0; v < V; v++) { const x = d[t * V + v]; if (x > bv) { bv = x; bi = v; } }
    if (bi !== prev && bi !== 0) { out.push(PH[bi - 1]); probs.push(Math.exp(bv)); times.push((t + 0.5) * step - ld); }
    if (bi !== 0) last = t;
    prev = bi;
  }
  times.push(last >= 0 ? (last + 1) * step - ld : 0);
  return { heard: out.join(''), probs, times };
}
/* يقسم التسجيل الطويل عند السكتات إلى مقاطع ≤ 28 ثانية (حد النموذج 30 ثانية) */
function splitAudio(x, maxS = 28) {
  const maxN = maxS * 16000; if (x.length <= maxN) return [[0, x.length]];
  const h = 320, n = Math.floor(x.length / h), e = new Float32Array(n);
  for (let f = 0; f < n; f++) { let s = 0; for (let i = 0; i < h; i++) { const v = x[f * h + i]; s += v * v; } e[f] = s / h; }
  const seg = []; let a = 0;
  while (x.length - a > maxN) {
    const lo = Math.floor((a + maxN * 0.45) / h), hi = Math.floor((a + maxN) / h);
    let best = hi, bv = Infinity;
    for (let f = lo; f < hi; f++) { let s = 0; for (let k = -10; k <= 10; k++) s += e[Math.min(n - 1, Math.max(0, f + k))]; if (s < bv) { bv = s; best = f; } }
    seg.push([a, best * h]); a = best * h;
  }
  seg.push([a, x.length]);
  return seg;
}
async function hear(x) {
  let heard = '', probs = [], times = [];
  for (const [a, b] of splitAudio(x)) {
    const r = await hearChunk(x.subarray(a, b)), off = a / 16000;
    heard += r.heard; probs = probs.concat(r.probs);
    if (times.length) times.pop();
    times = times.concat(r.times.map(t => t + off));
  }
  return { heard, probs, times };
}

/* ================= التحميل ================= */
const CFG = { ortBase: null, model: null, refs: 'tj/' };
const REFS = new Map();
async function loadSurah(s) {
  if (REFS.has(s)) return REFS.get(s);
  const r = await fetch(CFG.refs + String(s).padStart(3, '0') + '.json');
  if (!r.ok) throw new Error('بيانات التجويد غير موجودة لهذه السورة');
  const j = await r.json(); if (REFS.size > 6) REFS.clear(); REFS.set(s, j); return j;
}
function loadScript(src) { return new Promise((res, rej) => { const e = document.createElement('script'); e.src = src; e.onload = res; e.onerror = () => rej(new Error('تعذر تحميل ' + src)); document.head.appendChild(e); }); }
let loading = null;
async function init(onMsg) {
  if (SESSION) return;
  if (loading) return loading;
  loading = (async () => {
    const say = m => { try { onMsg && onMsg(m); } catch (e) {} };
    if (!root.ort) { say('جارٍ تحميل محرك التشغيل…'); if (typeof importScripts === 'function' && !root.document) importScripts(CFG.ortBase + 'ort.wasm.min.js'); else await loadScript(CFG.ortBase + 'ort.wasm.min.js'); }
    ORT = root.ort;
    const abs = u => new URL(u, root.document ? root.document.baseURI : root.location ? root.location.href : 'file:///').href;
    ORT.env.wasm.wasmPaths = abs(CFG.ortBase); ORT.env.wasm.numThreads = 1; ORT.env.wasm.proxy = false;
    PH = CFG.phonemes;
    const models = CFG.models && CFG.models.length ? CFG.models : [CFG.model];
    const inApp = /androidplatform\.net$/.test(root.location ? root.location.hostname : '');
    let lastErr = null;
    for (const m of models) {
      try {
        say('جارٍ تحميل نموذج التجويد…');
        const url = abs(m);
        let buf = null;
        if (!inApp && 'caches' in root && /^https:/.test(url)) {
          try { const c = await caches.open('ghared-tajweed'); let r = await c.match(url); if (!r) { r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); await c.put(url, r.clone()); } buf = await r.arrayBuffer(); } catch (e) { buf = null; }
        }
        if (!buf) { const r = await fetch(url); if (!r.ok) throw new Error('تعذر تحميل النموذج: HTTP ' + r.status); buf = await r.arrayBuffer(); }
        say('جارٍ تجهيز النموذج…');
        SESSION = await ORT.InferenceSession.create(new Uint8Array(buf), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
        CFG.loaded = m;
        return;
      } catch (e) { lastErr = e; SESSION = null; }
    }
    throw lastErr || new Error('تعذر تحميل النموذج');
  })();
  try { await loading; } finally { loading = null; }
}

/* تحليل تلاوة آية: x = صوت 16 كيلوهرتز (Float32Array) */
async function analyze(s, a, x, o = {}) {
  const sj = await loadSurah(s), ay = sj.a[a - 1];
  if (!ay) throw new Error('رقم الآية غير صحيح');
  const h = await (o.hear || hear)(x);
  const ref = recited(ay, h.heard);
  const words = listen(ref, h.heard, { probs: h.probs, times: h.times, tempo: o.tempo, minProb: 0.3, minProbJali: 0.7 });
  // زمن كل كلمة في التسجيل (لإسماع موضع الخطأ)
  for (const w of words) { const [x0, x1] = w.hspan; w.t = x1 > x0 ? [h.times[x0] ?? 0, h.times[Math.min(x1, h.times.length - 1)] ?? 0] : null; }
  return { s, a, heard: h.heard, words, ends: ref.ends };
}


/* ================= التسميع: تتبّع موضع القارئ في المقطع كله ================= */
function refOf(ay, kind, a, b) {
  ay._c = ay._c || {};
  const key = kind + a + ',' + b;
  if (ay._c[key]) return ay._c[key];
  let r;
  if (kind === 'i') r = ay.i && ay.i[a] ? unpack(ay.i[a]) : null;
  else r = unpack(ay.r[a + ',' + b]);
  return (ay._c[key] = r);
}
function sliceRef(r, u, v) {
  const a = r.spans[u][0], z = r.spans[v - 1][1];
  return {
    phonemes: r.phonemes.slice(a, z), spans: r.spans.slice(u, v).map(([x, y]) => [Math.max(0, x - a), Math.max(0, y - a)]),
    units: r.units.filter(t => t.word >= u && t.word < v && t.s >= a && t.e <= z).map(t => Object.assign({}, t, { s: t.s - a, e: t.e - a, word: t.word - u })),
  };
}
function dropHead(r, d) {
  return { phonemes: r.phonemes.slice(d), spans: r.spans.map(([x, y]) => [Math.max(0, x - d), Math.max(0, y - d)]),
    units: r.units.filter(t => t.s >= d).map(t => Object.assign({}, t, { s: t.s - d, e: t.e - d })) };
}
function catRefs(list) {
  let ph = ''; const spans = [], units = []; let w = 0;
  for (const r of list) {
    const o = ph.length;
    for (const [x, y] of r.spans) spans.push([x + o, y + o]);
    for (const u of r.units) units.push(Object.assign({}, u, { s: u.s + o, e: u.e + o, word: u.word + w }));
    ph += r.phonemes; w += r.spans.length;
  }
  return { phonemes: ph, spans, units };
}
/* النطق المتوقع لكلمات الآية [from,to) لمن ابتدأ عند from ووقف عند to */
function pieceRef(ay, from, to) {
  const B = ay.b;
  let bs = 0; for (const x of B) if (x <= from) bs = x;
  if (B.includes(to)) return ibtida(sliceRef(refOf(ay, 'r', bs, to), from - bs, to - bs), from !== bs);
  let be = ay.w.length; for (let i = B.length - 1; i >= 0; i--) if (B[i] >= to) be = B[i];
  const seg = refOf(ay, 'r', bs, be);
  let iso = refOf(ay, 'i', to - 1);
  if (!iso) return ibtida(sliceRef(seg, from - bs, to - bs), from !== bs);
  if (to - 1 === from) return iso;
  const head = sliceRef(seg, from - bs, to - 1 - bs), wsl = sliceRef(seg, to - 1 - bs, to - bs);
  // همزة الوصل تُنطق في الابتداء فقط
  if (iso.phonemes[0] === 'ء' && HARAKAT.has(iso.phonemes[1]) && wsl.phonemes[0] !== 'ء') iso = dropHead(iso, 2);
  // ما أُدغم في أول الكلمة من آخر ما قبلها (تضعيف الحرف أو الغنة) يبقى كما في الوصل
  const c0 = wsl.phonemes[0];
  if (c0 && iso.phonemes[0] === c0) {
    let k = 0; while (wsl.phonemes[k] === c0) k++;
    let j = 0; while (iso.phonemes[j] === c0) j++;
    if (k > j) {
      const d = k - j;
      iso = { phonemes: wsl.phonemes.slice(0, d) + iso.phonemes, spans: iso.spans.map(([x, y], i) => [i ? x + d : 0, y + d]),
        units: wsl.units.filter(u => u.e <= k).concat(iso.units.map(u => Object.assign({}, u, { s: u.s + d, e: u.e + d }))) };
    }
  }
  return ibtida(catRefs([head, iso]), from !== bs);
}
/* من ابتدأ من وسط المقطع لا يُدغم أول كلمته فيما قبلها: تُحذف أحكام الإدغام والغنة التي تصل أولها بما قبله */
function ibtida(r, mid) {
  if (!mid) return r;
  return Object.assign({}, r, { units: r.units.filter(u => !(u.s < ONSET && u.word === 0 && u.kind !== 'madd')) });
}

/* الجلسة: قائمة الآيات، وكل آية {s,a,ay} حيث ay بيانات tj */
function Tracker(ayat) {
  this.A = []; this.off = []; this.N = 0; this.pos = 0;
  for (const x of ayat) this.add(x);
}
Tracker.prototype.add = function (x) { this.A.push(x); this.off.push(this.N); this.N += x.ay.w.length; };
Tracker.prototype.where = function (g) { // كلمة عامة → [رقم الآية في الجلسة، رقم الكلمة]
  let lo = 0, hi = this.off.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.off[m] <= g) lo = m; else hi = m - 1; }
  return [lo, g - this.off[lo]];
};
/* سلسلة المرجع (وصلًا داخل الآية ووقفًا عند آخرها) بين كلمتين عامتين */
Tracker.prototype.stream = function (lo, hi) {
  let ph = ''; const cw = [], ws = [];
  for (let g = lo; g < hi;) {
    const [ai, k] = this.where(g), ay = this.A[ai].ay, n = ay.w.length, full = refOf(ay, 'r', 0, n);
    const e = Math.min(n, k + (hi - g));
    for (let t = k; t < e; t++) {
      const [x, y] = full.spans[t]; ws.push(ph.length);
      ph += full.phonemes.slice(x, y); for (let c = x; c < y; c++) cw.push((g - k) + t);
    }
    g += e - k;
  }
  return { ph, cw, ws }; // ws[i]: بداية الكلمة lo+i في السلسلة
};
/* محاذاة مرنة: أين يقع ما سُمع في السلسلة؟ (بداية عند حدود كلمة، مع كلفة للقفز والتكرار) */
Tracker.prototype.locate = function (heard, o = {}) {
  heard = heard.replace(/ /g, '');
  const back = o.back ?? 12, ahead = o.ahead ?? 320, pos = this.pos;
  const lo = Math.max(0, pos - back), hi = Math.min(this.N, pos + ahead);
  if (!heard.length || lo >= hi) return null;
  const { ph, cw, ws } = this.stream(lo, hi), L = ph.length, m = heard.length;
  const startPen = g => g === pos ? 0 : g < pos ? 1 + 0.25 * (pos - g) : 2 + 0.15 * Math.min(60, g - pos);
  const isStart = new Float64Array(L + 1).fill(Infinity);
  ws.forEach((c, i) => { isStart[c] = Math.min(isStart[c], startPen(lo + i)); });
  let prev = new Float64Array(L + 1), cur = new Float64Array(L + 1), po = new Int32Array(L + 1), co = new Int32Array(L + 1);
  for (let j = 0; j <= L; j++) {
    const a = isStart[j], b = j ? prev[j - 1] + 1 : Infinity;
    if (a <= b) { prev[j] = a; po[j] = j; } else { prev[j] = b; po[j] = po[j - 1]; }
  }
  // القفز داخل النَّفَس الواحد (من آخر كلمة إلى أول كلمة بعدها بمسافة): لمن ترك آيات دون أن يقف
  const isWS = new Uint8Array(L + 1); for (const c of ws) isWS[c] = 1;
  const JUMP = o.jump ?? 4, PER = o.jumpPer ?? 0.02;
  for (let i = 1; i <= m; i++) {
    const hc = heard.charCodeAt(i - 1);
    cur[0] = prev[0] + 1; co[0] = po[0];
    let run = Infinity, ro = 0;
    for (let j = 1; j <= L; j++) {
      let v = prev[j - 1] + (ph.charCodeAt(j - 1) === hc ? 0 : 1), org = po[j - 1];
      const ins = prev[j] + 1; if (ins < v) { v = ins; org = po[j]; }
      const del = cur[j - 1] + 1; if (del < v) { v = del; org = co[j - 1]; }
      run += PER;
      if (isWS[j] && run + JUMP < v) { v = run + JUMP; org = ro; }
      cur[j] = v; co[j] = org;
      if (isWS[j] && v < run) { run = v; ro = org; }
    }
    let t = prev; prev = cur; cur = t; const t2 = po; po = co; co = t2;
  }
  const wEnd = new Uint8Array(L + 1); for (let i = 0; i < ws.length; i++) wEnd[i + 1 < ws.length ? ws[i + 1] : L] = 1;
  let best = Infinity, bj = -1;
  for (let j = 1; j <= L; j++) { const v = prev[j] + (wEnd[j] ? 0 : 0.5); if (v < best) { best = v; bj = j; } }
  if (bj < 0) return null;
  const sc = po[bj], x = cw[Math.min(sc, L - 1)], y = cw[bj - 1];
  const raw = prev[bj] - (isStart[sc] < Infinity ? isStart[sc] : 0);
  return { x, y, cost: raw, ratio: raw / Math.max(m, 1), len: m };
};
/* النطق المتوقع للكلمات العامة [x..y] كما قُرئت في نَفَس واحد */
/* مثل process لكن دون تحريك الموضع: للحكم على النَّفَس وهو لم يكتمل بعد */
Tracker.prototype.peek = function (h, o = {}) { const p = this.pos, r = this.process(h, o); this.pos = p; return r; };
Tracker.prototype.breathRef = function (x, y) {
  const parts = [], words = [], glob = [], ends = [];
  for (let g = x; g <= y;) {
    const [ai, k] = this.where(g), ay = this.A[ai].ay, n = ay.w.length, e = Math.min(n, k + (y - g + 1));
    parts.push(pieceRef(ay, k, e));
    for (let t = k; t < e; t++) { words.push(ay.w[t]); glob.push(g + t - k); }
    ends.push(words.length - 1);
    g += e - k;
  }
  const r = catRefs(parts);
  return Object.assign(r, { words, index: glob, ends });
};
/* نَفَس جديد: يحدد موضعه ويحكم عليه. يعيد {skipped:[g...], words:[{g, ok, notes...}], x, y} */
Tracker.prototype.process = function (h, o = {}) {
  const L = this.locate(h.heard, o);
  if (!L) return { empty: true };
  const res = { x: L.x, y: L.y, ratio: L.ratio, skipped: [], words: [], from: this.pos };
  if (L.ratio > (o.maxRatio ?? 0.55)) { res.unclear = true; return res; }
  let x = L.x;
  // قفز قصير داخل الآية نفسها: نحكم من موضعه، ويقرر محرك القواعد أهي كلمات ساقطة أم مقروءة خطأً
  if (x > this.pos && x - this.pos <= 3 && this.where(x)[0] === this.where(this.pos)[0]) x = this.pos;
  if (x > this.pos) for (let g = this.pos; g < x; g++) res.skipped.push(g);
  res.x = x;
  const ref = this.breathRef(x, L.y);
  const out = listen(ref, h.heard, { probs: h.probs, times: h.times, tempo: o.tempo, minProb: o.minProb ?? 0.3, minProbJali: o.minProbJali ?? 0.7 });
  out.forEach((w, i) => { w.g = ref.index[i]; if (w.t === undefined && h.times) { const [a, b] = w.hspan; w.t = b > a ? [h.times[a] ?? 0, h.times[Math.min(b, h.times.length - 1)] ?? 0] : null; } });
  res.words = out;
  this.pos = Math.max(this.pos, L.y + 1);
  return res;
};

const API = { CFG, init, analyze, hear, listen, recited, unpack, join, logMel, levDistance, editops, opcodes, ready: () => !!SESSION,
  Tracker, pieceRef, sliceRef, catRefs, loadSurah, hearChunk, splitAudio,
  _set: (ort, session, ph) => { ORT = ort; SESSION = session; PH = ph; } };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
root.Tajweed = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
