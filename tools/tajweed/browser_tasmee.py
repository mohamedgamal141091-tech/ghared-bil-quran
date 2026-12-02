"""اختبار جلسة تسميع كاملة في كروم حقيقي: يُسمِع البرنامجَ تلاوةً (ملف صوت كأنه الميكروفون)
ثم ينتظر تقرير التسميع ويطبعه.

python browser_tasmee.py WEB_DIR WAV SURAH FROM TO [EXPECT_TEXT ...]
"""
import functools, http.server, sys, threading, time
from playwright.sync_api import sync_playwright

web, wav, s, f, t = sys.argv[1:6]
expect = sys.argv[6:]


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = dict(http.server.SimpleHTTPRequestHandler.extensions_map,
                          **{'.mjs': 'text/javascript', '.wasm': 'application/wasm', '.js': 'text/javascript'})
    def log_message(self, *x): pass


srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8124), functools.partial(Handler, directory=web))
threading.Thread(target=srv.serve_forever, daemon=True).start()
ok = False
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', headless=True, args=[
        '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
        f'--use-file-for-fake-audio-capture={wav}%noloop', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_context(permissions=['microphone']).new_page()
    logs = []
    pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    pg.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    pg.goto('http://127.0.0.1:8124/index.html')
    pg.wait_for_selector('#pick:not([hidden])', timeout=120000)
    # إعدادات الاختبار: محرك التجويد، بلا نطق (الملف الصوتي لا يتوقف ليستمع)، والتصحيح مع المتابعة
    pg.evaluate("""()=>{const set=(id,v)=>{const e=document.getElementById(id);if(!e)return;if(e.type==='checkbox')e.checked=v;else e.value=v;e.dispatchEvent(new Event('change'))};
      set('s_eng','tj');set('s_tts',false);set('s_onErr','go');set('s_hint','0');set('s_beep',false);set('s_raw',true)}""")
    pg.select_option('#selType', 'surah'); pg.dispatch_event('#selType', 'change')
    pg.select_option('#selSurah', s); pg.dispatch_event('#selSurah', 'change')
    pg.fill('#fromA', f); pg.dispatch_event('#fromA', 'change')
    pg.fill('#toA', t); pg.dispatch_event('#toA', 'change')
    pg.select_option('#mode', 'prog')
    t0 = time.time()
    pg.click('#btnStart')
    last = ''
    while time.time() - t0 < 420:
        if pg.is_visible('#report'):
            rep = pg.inner_text('#report'); print('التقرير:\n' + rep)
            ok = all(e in rep for e in expect)
            if not ok: print('لم يرد في التقرير:', [e for e in expect if e not in rep])
            break
        st = ' | '.join(x for x in [pg.inner_text('#liveState'), pg.inner_text('#alert'), pg.inner_text('#raw')[:90]] if x)
        if st != last: print(f'{time.time() - t0:5.1f}ث  {st}'); last = st
        time.sleep(0.5)
    else:
        print('انتهت المهلة دون تقرير. الكلمات:', pg.inner_text('#words'))
    for l in logs[-40:]: print('  ', l)
    b.close()
srv.shutdown()
sys.exit(0 if ok else 1)
