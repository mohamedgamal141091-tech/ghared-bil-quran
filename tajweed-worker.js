/* غرد بالقرآن — خيط مستقل يشغّل نموذج التجويد حتى لا تتقطع الواجهة ولا التسجيل أثناء التحليل */
importScripts('tajweed.js');
const TJ = self.Tajweed;
onmessage = async e => {
  const m = e.data;
  try {
    if (m.t === 'init') {
      Object.assign(TJ.CFG, m.cfg);
      await TJ.init(msg => postMessage({ t: 'msg', id: m.id, msg }));
      postMessage({ t: 'ok', id: m.id });
    } else if (m.t === 'hear') {
      const t0 = Date.now(), r = await TJ.hear(m.x);
      postMessage({ t: 'ok', id: m.id, r: Object.assign(r, { ms: Date.now() - t0 }) });
    }
  } catch (err) {
    postMessage({ t: 'err', id: m.id, e: String((err && err.message) || err) });
  }
};
