import com.ghared.quran.TajweedCore;

import javax.sound.sampled.AudioInputStream;
import javax.sound.sampled.AudioSystem;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

/** يختبر محرك السماع الأصلي (جافا) مقابل المحرك الأصلي في بايثون.
 *  java TajweedCoreTest MODEL PHONEMES.txt LIST.tsv   (LIST: ملف_wav <tab> ما سمعه بايثون) */
public class TajweedCoreTest {
    public static void main(String[] a) throws Exception {
        byte[] model = Files.readAllBytes(new File(a[0]).toPath());
        List<String> ph = Files.readAllLines(new File(a[1]).toPath(), StandardCharsets.UTF_8);
        long t0 = System.currentTimeMillis();
        TajweedCore core = new TajweedCore(model, 4);
        System.out.println("تحميل النموذج: " + (System.currentTimeMillis() - t0) + " م.ث");
        int bad = 0, n = 0;
        for (String line : Files.readAllLines(new File(a[2]).toPath(), StandardCharsets.UTF_8)) {
            String[] f = line.split("\t");
            if (f.length < 2) continue;
            AudioInputStream in = AudioSystem.getAudioInputStream(new File(f[0]));
            byte[] b = in.readAllBytes();
            float[] x = new float[b.length / 2];
            for (int i = 0; i < x.length; i++) x[i] = ((short) ((b[2 * i] & 0xff) | (b[2 * i + 1] << 8))) / 32768f;
            long t = System.currentTimeMillis();
            TajweedCore.Heard h = core.hear(x);
            long ms = System.currentTimeMillis() - t;
            StringBuilder s = new StringBuilder();
            for (int id : h.ids) s.append(ph.get(id - 1));
            int d = lev(s.toString(), f[1]);
            n++;
            if (d > 2) bad++;
            System.out.printf("%s: %.1fث صوت في %d م.ث، الفرق عن بايثون %d%n", new File(f[0]).getName(), x.length / 16000.0, ms, d);
            if (d > 0) System.out.println("  جافا: " + s + "\n  بايثون: " + f[1]);
        }
        System.out.println(bad == 0 && n > 0 ? "النتيجة: المحرك الأصلي مطابق" : "النتيجة: يحتاج مراجعة (" + bad + "/" + n + ")");
        System.exit(bad == 0 && n > 0 ? 0 : 1);
    }

    static int lev(String a, String b) {
        int[] p = new int[b.length() + 1], c = new int[b.length() + 1];
        for (int j = 0; j <= b.length(); j++) p[j] = j;
        for (int i = 1; i <= a.length(); i++) {
            c[0] = i;
            for (int j = 1; j <= b.length(); j++)
                c[j] = Math.min(Math.min(c[j - 1] + 1, p[j] + 1), p[j - 1] + (a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1));
            int[] t = p; p = c; c = t;
        }
        return p[b.length()];
    }
}
