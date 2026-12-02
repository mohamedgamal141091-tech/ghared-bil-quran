package com.ghared.quran;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;

import java.nio.FloatBuffer;
import java.nio.LongBuffer;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * محرك السماع الأصلي (دون متصفح ولا إنترنت): نموذج HisnLabs Tajweed v2 بمكتبة onnxruntime على المعالج مباشرة.
 * يطابق tajweed.js حرفًا حرفًا: الطيف الصوتي (log-mel كما في faster-whisper) ثم النموذج ثم فك CTC.
 * جافا خالصة بلا أندرويد، لتُختبر على جت هاب بمكتبة onnxruntime لجافا.
 */
public class TajweedCore {
    static final int SR = 16000, NFFT = 400, HOP = 160, NMEL = 80, LEAD = (int) (16000 * 0.4);
    private final OrtEnvironment env;
    private final OrtSession session;
    private static float[][] MELF;
    private static double[] WIN, TWC, TWS;

    public TajweedCore(byte[] model, int threads) throws OrtException {
        env = OrtEnvironment.getEnvironment();
        OrtSession.SessionOptions o = new OrtSession.SessionOptions();
        o.setIntraOpNumThreads(Math.max(1, threads));
        o.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
        session = env.createSession(model, o);
    }

    /** نتيجة السماع: رموز الرسم الصوتي (1..42) وثقتها وزمن كل رمز، وزمن النهاية */
    public static class Heard {
        public int[] ids;
        public float[] probs;
        public float[] times; // طولها ids.length + 1
    }

    private static synchronized void prepare() {
        if (MELF != null) return;
        int nb = NFFT / 2 + 1;
        double[] fft = new double[nb];
        for (int i = 0; i < nb; i++) fft[i] = i * (double) SR / NFFT;
        double maxMel = 45.245640471924965, fsp = 200.0 / 3, minLogHz = 1000, minLogMel = minLogHz / fsp, logstep = Math.log(6.4) / 27;
        double[] mf = new double[NMEL + 2];
        for (int i = 0; i < NMEL + 2; i++) {
            double m = maxMel * i / (NMEL + 1);
            mf[i] = m >= minLogMel ? minLogHz * Math.exp(logstep * (m - minLogMel)) : fsp * m;
        }
        float[][] w = new float[NMEL][nb];
        for (int i = 0; i < NMEL; i++) {
            double en = 2 / (mf[i + 2] - mf[i]);
            for (int k = 0; k < nb; k++) {
                double lo = (fft[k] - mf[i]) / (mf[i + 1] - mf[i]), hi = (mf[i + 2] - fft[k]) / (mf[i + 2] - mf[i + 1]);
                w[i][k] = (float) (Math.max(0, Math.min(lo, hi)) * en);
            }
        }
        WIN = new double[NFFT];
        for (int i = 0; i < NFFT; i++) WIN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NFFT);
        TWC = new double[NFFT];
        TWS = new double[NFFT];
        for (int i = 0; i < NFFT; i++) { TWC[i] = Math.cos(-2 * Math.PI * i / NFFT); TWS[i] = Math.sin(-2 * Math.PI * i / NFFT); }
        MELF = w;
    }

    /* تحويل فورييه لطول 400 = 2⁴×5² (مختلط الأساس)، مطابق لـ tajweed.js */
    private static void dft(double[] xr, double[] xi, int n, int stride, int off, double[] oR, double[] oI, int oOff) {
        if (n == 1) { oR[oOff] = xr[off]; oI[oOff] = xi[off]; return; }
        int p = n % 2 == 0 ? 2 : n % 5 == 0 ? 5 : n, m = n / p, step = NFFT / n;
        for (int q = 0; q < p; q++) dft(xr, xi, m, stride * p, off + q * stride, oR, oI, oOff + q * m);
        double[] tR = new double[n], tI = new double[n];
        for (int k = 0; k < m; k++)
            for (int r = 0; r < p; r++) {
                double sr = 0, si = 0;
                for (int q = 0; q < p; q++) {
                    double yr = oR[oOff + q * m + k], yi = oI[oOff + q * m + k];
                    int e = (q * (k + r * m) * step) % NFFT;
                    sr += yr * TWC[e] - yi * TWS[e];
                    si += yr * TWS[e] + yi * TWC[e];
                }
                tR[k + r * m] = sr;
                tI[k + r * m] = si;
            }
        System.arraycopy(tR, 0, oR, oOff, n);
        System.arraycopy(tI, 0, oI, oOff, n);
    }

    /** الطيف الصوتي: [80][F] مسطّحًا صفًا صفًا، و F = عدد الإطارات */
    public static float[] logMel(float[] x, int[] framesOut) {
        prepare();
        int pad = NFFT / 2, L = x.length, nFrames = 1 + L / HOP, F = nFrames - 1, nb = NFFT / 2 + 1;
        float[] out = new float[NMEL * Math.max(F, 0)];
        double[] re = new double[NFFT], im = new double[NFFT], oR = new double[NFFT], oI = new double[NFFT], pw = new double[nb];
        double mx = Double.NEGATIVE_INFINITY;
        for (int f = 0; f < F; f++) {
            int st = f * HOP - pad;
            for (int i = 0; i < NFFT; i++) {
                int j = st + i;
                if (j < 0) j = -j;
                if (j >= L) j = 2 * (L - 1) - j;
                j = Math.max(0, Math.min(L - 1, j));
                re[i] = x[j] * WIN[i];
                im[i] = 0;
            }
            dft(re, im, NFFT, 1, 0, oR, oI, 0);
            for (int k = 0; k < nb; k++) pw[k] = oR[k] * oR[k] + oI[k] * oI[k];
            for (int m = 0; m < NMEL; m++) {
                float[] w = MELF[m];
                double s = 0;
                for (int k = 0; k < nb; k++) s += w[k] * pw[k];
                double v = Math.log10(Math.max(s, 1e-10));
                out[m * F + f] = (float) v;
                if (v > mx) mx = v;
            }
        }
        for (int i = 0; i < out.length; i++) out[i] = (float) ((Math.max(out[i], mx - 8) + 4) / 4);
        framesOut[0] = F;
        return out;
    }

    /** يسمع مقطعًا (≤ 28 ثانية) من صوت 16 كيلوهرتز */
    public synchronized Heard hear(float[] audio) throws OrtException {
        float[] a = new float[audio.length + 2 * LEAD];
        System.arraycopy(audio, 0, a, LEAD, audio.length);
        int[] fr = new int[1];
        float[] data = logMel(a, fr);
        int frames = fr[0], F = Math.min(3000, (frames / 2) * 2);
        float[] mel = new float[NMEL * F];
        for (int m = 0; m < NMEL; m++) System.arraycopy(data, m * frames, mel, m * F, F);
        Map<String, OnnxTensor> in = new HashMap<>();
        try (OnnxTensor tm = OnnxTensor.createTensor(env, FloatBuffer.wrap(mel), new long[]{1, NMEL, F});
             OnnxTensor tr = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{0}), new long[]{1})) {
            in.put("mel", tm);
            in.put("riwaya", tr);
            try (OrtSession.Result res = session.run(in, Collections.singleton("logprobs"))) {
                float[][][] lp = (float[][][]) res.get(0).getValue();
                int T = lp[0].length, V = lp[0][0].length;
                double step = a.length / (double) SR / T, ld = LEAD / (double) SR;
                int[] ids = new int[T];
                float[] probs = new float[T], times = new float[T + 1];
                int n = 0, prev = 0, last = -1;
                for (int t = 0; t < T; t++) {
                    float[] row = lp[0][t];
                    int bi = 0;
                    float bv = Float.NEGATIVE_INFINITY;
                    for (int v = 0; v < V; v++) if (row[v] > bv) { bv = row[v]; bi = v; }
                    if (bi != prev && bi != 0) {
                        ids[n] = bi;
                        probs[n] = (float) Math.exp(bv);
                        times[n] = (float) ((t + 0.5) * step - ld);
                        n++;
                    }
                    if (bi != 0) last = t;
                    prev = bi;
                }
                Heard h = new Heard();
                h.ids = java.util.Arrays.copyOf(ids, n);
                h.probs = java.util.Arrays.copyOf(probs, n);
                h.times = java.util.Arrays.copyOf(times, n + 1);
                h.times[n] = (float) (last >= 0 ? (last + 1) * step - ld : 0);
                return h;
            }
        }
    }

    /** النتيجة نصًا (JSON) لإرسالها إلى الواجهة */
    public static String toJson(Heard h, long ms) {
        StringBuilder b = new StringBuilder(h.ids.length * 24 + 64);
        b.append("{\"ms\":").append(ms).append(",\"ids\":[");
        for (int i = 0; i < h.ids.length; i++) { if (i > 0) b.append(','); b.append(h.ids[i]); }
        b.append("],\"p\":[");
        for (int i = 0; i < h.probs.length; i++) { if (i > 0) b.append(','); b.append(Math.round(h.probs[i] * 10000) / 10000.0); }
        b.append("],\"t\":[");
        for (int i = 0; i < h.times.length; i++) { if (i > 0) b.append(','); b.append(Math.round(h.times[i] * 10000) / 10000.0); }
        return b.append("]}").toString();
    }
}
