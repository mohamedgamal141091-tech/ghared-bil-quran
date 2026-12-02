"""اختبار في متصفح كروم حقيقي: يفتح نسخة الموقع، يدخل «مصحح التجويد»، يضغط «ابدأ التسجيل»،
ويُسمِع البرنامج ملف تلاوة كأنه الميكروفون، ثم يقرأ التصحيح الذي ظهر.

python browser_smoke.py WEB_DIR WAV SURAH AYAH
"""
import functools, http.server, sys, threading, time
from playwright.sync_api import sync_playwright

web, wav, s, a = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=web)
H.extensions_map.update({'.mjs': 'text/javascript', '.wasm': 'application/wasm', '.js': 'text/javascript'})
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8123), H)
srv.RequestHandlerClass.log_message = lambda *x: None
threading.Thread(target=srv.serve_forever, daemon=True).start()

ok = False
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', headless=True, args=[
        '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
        f'--use-file-for-fake-audio-capture={wav}%noloop', '--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(permissions=['microphone'])
    pg = ctx.new_page()
    logs = []
    pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    pg.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    pg.goto('http://127.0.0.1:8123/index.html')
    pg.wait_for_selector('#pick:not([hidden])', timeout=120000)
    pg.click('nav button[data-tab="pJ"]')
    pg.select_option('#jSurah', s)
    pg.fill('#jA', a); pg.dispatch_event('#jA', 'change')
    print('الآية:', pg.inner_text('#jText'))
    t0 = time.time()
    pg.click('#jRec')
    last = ''
    while time.time() - t0 < 150:
        out, m = pg.inner_text('#jOut'), pg.inner_text('#jMsg')
        if m != last: print(f'{time.time() - t0:5.1f}ث  {m}'); last = m
        if out.strip():
            print('النتيجة:\n' + out); ok = True; break
        if 'تعذر' in m: break
        time.sleep(0.5)
    for l in logs[-15:]: print('  ', l)
    b.close()
srv.shutdown()
sys.exit(0 if ok else 1)
