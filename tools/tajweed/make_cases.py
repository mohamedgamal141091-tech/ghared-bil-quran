"""حالات اختبار: يشغّل محرك HisnLabs الأصلي (بايثون) على تلاوات «مسموعة» مصطنعة فيها أخطاء،
ويحفظ ملاحظاته، ليُقارَن بها المحرك المنقول إلى جافاسكربت (check_cases.js).

python make_cases.py OUT.json [WAV_DIR]
"""
import json, os, random, sys, wave

HERE = os.path.dirname(os.path.abspath(__file__))
HL = os.path.join(HERE, '..', '..', 'third_party', 'hisnlabs')
sys.path.insert(0, HL)
import imam  # noqa: E402
import Levenshtein  # noqa: E402
from quran_transcript import Aya  # noqa: E402

rnd = random.Random(7)
SYMS = json.load(open(os.path.join(HL, 'config.json'), encoding='utf-8'))['phonemes']
HAR = 'َُِ'


def mutate(p, k):
    p = list(p)
    for _ in range(k):
        if not p: break
        t = rnd.choice(['del', 'vowel', 'letter', 'shorten', 'lengthen', 'qalq', 'ikhfa', 'ins', 'dup', 'undup'])
        i = rnd.randrange(len(p))
        if t == 'del': del p[i]
        elif t == 'vowel':
            idx = [j for j, c in enumerate(p) if c in HAR]
            if idx: j = rnd.choice(idx); p[j] = rnd.choice([c for c in HAR if c != p[j]])
        elif t == 'letter': p[i] = rnd.choice(SYMS[:28])
        elif t == 'shorten':
            idx = [j for j in range(1, len(p)) if p[j] in 'اۥۦ' and p[j - 1] == p[j]]
            if idx: j = rnd.choice(idx); del p[j]
        elif t == 'lengthen':
            idx = [j for j, c in enumerate(p) if c in 'اۥۦ']
            if idx: j = rnd.choice(idx); p[j:j] = [p[j]] * rnd.choice([1, 2, 3])
        elif t == 'qalq':
            idx = [j for j, c in enumerate(p) if c == 'ڇ']
            if idx: del p[rnd.choice(idx)]
        elif t == 'ikhfa':
            idx = [j for j, c in enumerate(p) if c == 'ں']
            if idx:
                j = rnd.choice(idx); k = j
                while k < len(p) and p[k] == 'ں': k += 1
                p[j:k] = ['ن']
        elif t == 'ins': p.insert(i, rnd.choice(SYMS))
        elif t == 'dup': p.insert(i, p[i])
        elif t == 'undup':
            idx = [j for j in range(1, len(p)) if p[j] == p[j - 1] and p[j] not in 'اۥۦ']
            if idx: del p[rnd.choice(idx)]
    return ''.join(p)


def fake_probs_times(h):
    probs = [round(rnd.uniform(0.15, 1.0) if rnd.random() < 0.15 else rnd.uniform(0.75, 1.0), 4) for _ in h]
    t, times = 0.3, []
    for c in h:
        times.append(round(t, 4)); t += rnd.uniform(0.04, 0.12) * (2.5 if c in 'اۥۦ' and rnd.random() < 0.3 else 1)
    times.append(round(t, 4))
    return probs, times


def slim(res):
    return [[w['ok'], [n['msg']['ar'] for n in w['notes']], [m['heard'] for m in w['madd']]] for w in res]


def main():
    out = sys.argv[1]
    cases = {'opcodes': [], 'listen': [], 'recited': []}
    for _ in range(400):
        a = ''.join(rnd.choice(SYMS[:8] + list(HAR) + ['ا']) for _ in range(rnd.randint(0, 40)))
        b = mutate(a, rnd.randint(0, 6)) if rnd.random() < 0.8 else ''.join(rnd.choice(SYMS[:8]) for _ in range(rnd.randint(0, 30)))
        cases['opcodes'].append([a, b, Levenshtein.distance(a, b), [list(o) for o in Levenshtein.opcodes(a, b)]])
    ayat = [(1, a) for a in range(1, 8)] + [(112, a) for a in range(1, 5)] + [(113, a) for a in range(1, 6)] + \
           [(114, a) for a in range(1, 7)] + [(2, a) for a in range(1, 30)] + [(2, 255), (2, 282), (18, 1), (36, 1)]
    while len(ayat) < 260:
        s = rnd.randint(1, 114); n = Aya(s, 1).get().num_ayat_in_sura; ayat.append((s, rnd.randint(1, n)))
    for s, a in ayat:
        words = Aya(s, a).get().uthmani.split(' ')
        ref = imam.expected(words)
        for v in range(4):
            h = ref.phonemes if v == 0 else mutate(ref.phonemes, rnd.randint(1, 5))
            pt = v % 2 == 1
            probs, times = fake_probs_times(h) if pt else (None, None)
            res = imam.listen(ref, h, heard_probs=probs, min_prob=0.3, min_prob_jali=0.7, langs=('ar',), heard_times=times)
            cases['listen'].append({'s': s, 'a': a, 'heard': h, 'probs': probs, 'times': times, 'py': slim(res)})
    # الوقف: تلاوة صحيحة وقف صاحبها عند علامة وقف
    for s, a in ayat[:120]:
        words = Aya(s, a).get().uthmani.split(' ')
        if len(words) < 6: continue
        k = rnd.randint(2, len(words) - 2)
        h = imam.expected(words[:k]).phonemes + imam.expected(words[k:]).phonemes
        r = imam.recited(words, h)
        cases['recited'].append({'s': s, 'a': a, 'k': k, 'heard': h, 'py_ends': r.ends, 'py_ph': r.phonemes})
    # التسميع: أنفاس تبدأ وتنتهي في أي موضع (النطق الصحيح الحقيقي للوقف والابتداء)
    cases['breaths'] = []
    for s, a in ayat[:200]:
        words = Aya(s, a).get().uthmani.split(' ')
        n = len(words)
        for _ in range(3):
            f = rnd.randint(0, n - 1); t = rnd.randint(f + 1, n)
            cases['breaths'].append({'s': s, 'a': a, 'f': f, 't': t, 'heard': imam.expected(words[f:t]).phonemes})
    # تلاوات حقيقية (ملفات wav إن وُجدت): ما يسمعه النموذج الأصلي
    if len(sys.argv) > 2 and os.path.isdir(sys.argv[2]):
        import numpy as np
        from inference import hear
        from faster_whisper.feature_extractor import FeatureExtractor
        cases['audio'] = []
        for f in sorted(os.listdir(sys.argv[2])):
            if not f.endswith('.wav'): continue
            with wave.open(os.path.join(sys.argv[2], f)) as w:
                x = np.frombuffer(w.readframes(w.getnframes()), '<i2').astype(np.float32) / 32768
            if len(x) > 16000 * 28: continue
            s, a = int(f[-10:-7]), int(f[-7:-4])
            heard, probs, times = hear(x)
            words = Aya(s, a).get().uthmani.split(' ')
            ref = imam.recited(words, heard)
            res = imam.listen(ref, heard, heard_probs=probs, min_prob=0.3, min_prob_jali=0.7, langs=('ar',), heard_times=times)
            mel = FeatureExtractor(feature_size=80)(x[:16000 * 3], padding=0)
            cases['audio'].append({'file': f, 's': s, 'a': a, 'heard': heard, 'probs': [round(p, 4) for p in probs],
                                   'py': slim(res), 'mel3s': np.round(mel, 5).tolist()})
            print(f, heard)
    json.dump(cases, open(out, 'w', encoding='utf-8'), ensure_ascii=False)
    print({k: len(v) for k, v in cases.items()})


if __name__ == '__main__':
    main()
