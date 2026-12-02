"""يجهّز «النطق الصحيح المتوقع» لكل آية برواية حفص، بمحرك HisnLabs الأصلي (imam.expected) ومكتبة quran-transcript.

يعمل أثناء بناء التطبيق على GitHub Actions، ويكتب ملفًا لكل سورة: tj/001.json ... tj/114.json
يقرؤها محرك التجويد داخل التطبيق (tajweed.js) فيعمل دون إنترنت ودون بايثون.

لكل آية: كلماتها بالرسم العثماني، ومواضع الوقف فيها (علامات الوقف في المصحف)، والنطق المتوقع لكل مقطع
بين موضعَي وقف (لأن الكلمة التي يقف عليها القارئ تتغير: تنوين → ألف أو سكون، ة → ه ...).

python build_refs.py OUT_DIR [quran-uthmani.json]
"""
import json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'third_party', 'hisnlabs'))
import imam  # noqa: E402
from quran_transcript import Aya  # noqa: E402

KINDS = ['madd', 'qalqalah', 'ikhfa', 'iqlab', 'ghunnah', 'idgham_ghunnah', 'shadda', 'idgham']
RULES = [''] + list(imam.MADD)
PAUSE = set('ۖۗۘۙۚۛ')
SKIP = set('۞۩')


def pause_points(tokens):
    """tokens of the alquran.cloud Uthmani ayah → (words, indices k: a stop is allowed after word k-1)"""
    words, stops = [], []
    for t in tokens:
        core = ''.join(c for c in t if c not in PAUSE and c not in SKIP)
        if not core:
            if any(c in PAUSE for c in t) and words: stops.append(len(words))
            continue
        words.append(core)
    return words, stops


def pack(r):
    units = [[u.s, u.e, KINDS.index(u.kind), u.word, u.golden, RULES.index(u.rule), u.char] for u in r.units]
    return [r.phonemes, [x for sp in r.spans for x in sp], units]


CLOUD = None


def surah(job):
    s, out = job
    cloud = CLOUD
    total = nseg = mism = chars = 0
    if True:
        n = Aya(s, 1).get().num_ayat_in_sura
        if s == 1: print('مثال كلمة منفردة:', imam.expected(['ٱلْمُسْتَقِيمَ']).phonemes, imam.expected(['عَلِيمًا']).phonemes, flush=True)
        ay = []
        for a in range(1, n + 1):
            words = Aya(s, a).get().uthmani.split(' ')
            bnd = [0, len(words)]
            if cloud:
                toks = cloud[s - 1]['ayahs'][a - 1]['text'].replace('﻿', '').split()
                cw, stops = pause_points(toks)
                if a == 1 and s not in (1, 9) and len(cw) > len(words):  # البسملة في أول السورة عند alquran.cloud
                    d = len(cw) - len(words); cw = cw[d:]; stops = [k - d for k in stops if k - d > 0]
                if len(cw) == len(words):
                    bnd = sorted(set([0, len(words)] + [k for k in stops if 0 < k < len(words)]))
                else:
                    mism += 1
            refs = {}
            for i, x in enumerate(bnd):
                for y in bnd[i + 1:]:
                    r = imam.expected(words[x:y])
                    refs[f'{x},{y}'] = pack(r)
                    nseg += 1; chars += len(r.phonemes)
            # كل كلمة منفردة (ابتداءً بها ووقفًا عليها): لمن يقف أو يبتدئ في غير موضع وقف
            iso = []
            for w in words:
                try: iso.append(pack(imam.expected([w])))
                except Exception: iso.append(None)
            ay.append({'w': words, 'b': bnd, 'r': refs, 'i': iso})
            total += 1
        with open(os.path.join(out, f'{s:03d}.json'), 'w', encoding='utf-8') as f:
            json.dump({'s': s, 'a': ay}, f, ensure_ascii=False, separators=(',', ':'))
    return total, nseg, mism, chars


def main():
    global CLOUD
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    if len(sys.argv) > 2 and os.path.exists(sys.argv[2]):
        try: CLOUD = json.load(open(sys.argv[2], encoding='utf-8'))['data']['surahs']
        except Exception as e: print('لا علامات وقف:', e)
    t0 = time.time()
    from multiprocessing import Pool
    with Pool(os.cpu_count() or 2) as pool:
        res = []
        for i, r in enumerate(pool.imap_unordered(surah, [(s, out) for s in range(1, 115)])):
            res.append(r)
            if i % 20 == 19: print(f'{i + 1} سورة، {time.time() - t0:.0f} ث', flush=True)
    total, nseg, mism, chars = (sum(x[k] for x in res) for k in range(4))
    meta = {'kinds': KINDS, 'rules': RULES, 'ayat': total, 'segments': nseg, 'phonemes': chars, 'pause_mismatch': mism}
    json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), ensure_ascii=False)
    print(meta)
    if total != 6236: sys.exit('عدد الآيات غير صحيح')


if __name__ == '__main__':
    main()
