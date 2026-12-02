package com.ghared.quran;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;

/**
 * غرد بالقرآن — يفتح واجهة التطبيق من داخل ملف التثبيت،
 * ويوفر لها التعرف على الكلام والنطق والاهتزاز من نظام أندرويد نفسه.
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final int REQ_MIC = 1;
    private static final int REQ_FILE = 2;

    private WebView web;
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String srId = "";
    private final Handler ui = new Handler(Looper.getMainLooper());
    private ValueCallback<Uri[]> fileCb;
    private PermissionRequest pendingPerm;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                WebResourceResponse res = loader.shouldInterceptRequest(r.getUrl());
                // محرك التجويد يحتاج أنواعًا صحيحة: وحدة جافاسكربت (mjs) وملف WebAssembly
                if (res != null) {
                    String p = r.getUrl().getPath();
                    if (p != null) {
                        if (p.endsWith(".mjs") || p.endsWith(".js")) res.setMimeType("text/javascript");
                        else if (p.endsWith(".wasm")) res.setMimeType("application/wasm");
                        else if (p.endsWith(".onnx")) res.setMimeType("application/octet-stream");
                        else if (p.endsWith(".json")) res.setMimeType("application/json");
                    }
                }
                return res;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                ui.post(() -> {
                    if (hasMic()) {
                        req.grant(req.getResources());
                    } else {
                        pendingPerm = req;
                        askMic();
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                try {
                    startActivityForResult(p.createIntent(), REQ_FILE);
                } catch (Exception e) {
                    fileCb = null;
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");

        tts = new TextToSpeech(this, status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) tts.setLanguage(new Locale("ar"));
        });
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String id) {
            }

            @Override
            public void onDone(String id) {
                ttsDone(id);
            }

            @Override
            @Deprecated
            public void onError(String id) {
                ttsDone(id);
            }

            @Override
            public void onStop(String id, boolean interrupted) {
                ttsDone(id);
            }
        });

        if (!hasMic()) askMic();
        web.loadUrl("https://" + HOST + "/assets/index.html");
    }

    // ---------- الصلاحيات ----------
    private boolean hasMic() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void askMic() {
        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_MIC && pendingPerm != null) {
            if (hasMic()) pendingPerm.grant(pendingPerm.getResources());
            else pendingPerm.deny();
            pendingPerm = null;
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_FILE && fileCb != null) {
            fileCb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            fileCb = null;
        }
    }

    // ---------- الإرسال إلى الواجهة ----------
    private void js(final String code) {
        ui.post(() -> {
            if (web != null) web.evaluateJavascript(code, null);
        });
    }

    private void ttsDone(String id) {
        js("window.__ttsDone&&window.__ttsDone(" + JSONObject.quote(id) + ")");
    }

    private void srEvt(String type, String payloadJson, boolean fin) {
        js("window.__srEvt&&window.__srEvt(" + JSONObject.quote(srId) + "," + JSONObject.quote(type) + ","
                + payloadJson + "," + fin + ")");
    }

    // ---------- التعرف على الكلام ----------
    private final RecognitionListener listener = new RecognitionListener() {
        @Override
        public void onReadyForSpeech(Bundle p) {
            srEvt("start", "null", false);
        }

        @Override
        public void onBeginningOfSpeech() {
        }

        @Override
        public void onRmsChanged(float v) {
        }

        @Override
        public void onBufferReceived(byte[] b) {
        }

        @Override
        public void onEndOfSpeech() {
        }

        @Override
        public void onError(int e) {
            String m;
            switch (e) {
                case SpeechRecognizer.ERROR_NO_MATCH:
                case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                    m = "no-speech";
                    break;
                case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                    m = "not-allowed";
                    break;
                case SpeechRecognizer.ERROR_NETWORK:
                case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                    m = "network";
                    break;
                case SpeechRecognizer.ERROR_AUDIO:
                    m = "audio-capture";
                    break;
                case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                    m = "busy";
                    resetRecognizer();
                    break;
                default:
                    m = "aborted";
            }
            srEvt("error", JSONObject.quote(m), false);
            srEvt("end", "null", false);
        }

        @Override
        public void onResults(Bundle r) {
            sendResults(r, true);
            srEvt("end", "null", false);
        }

        @Override
        public void onPartialResults(Bundle r) {
            sendResults(r, false);
        }

        @Override
        public void onEvent(int t, Bundle p) {
        }
    };

    private void sendResults(Bundle r, boolean fin) {
        ArrayList<String> l = r.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (l == null || l.isEmpty()) return;
        JSONArray a = new JSONArray();
        for (String x : l) if (x != null) a.put(x);
        srEvt("result", a.toString(), fin);
    }

    private void resetRecognizer() {
        if (recognizer != null) {
            try {
                recognizer.destroy();
            } catch (Exception ignored) {
            }
            recognizer = null;
        }
    }

    /** يكتم نغمة بدء الاستماع القصيرة التي تصدرها بعض الأجهزة عند كل إعادة تشغيل */
    private void muteBeep() {
        try {
            final AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            am.adjustStreamVolume(AudioManager.STREAM_SYSTEM, AudioManager.ADJUST_MUTE, 0);
            am.adjustStreamVolume(AudioManager.STREAM_NOTIFICATION, AudioManager.ADJUST_MUTE, 0);
            ui.postDelayed(() -> {
                try {
                    am.adjustStreamVolume(AudioManager.STREAM_SYSTEM, AudioManager.ADJUST_UNMUTE, 0);
                    am.adjustStreamVolume(AudioManager.STREAM_NOTIFICATION, AudioManager.ADJUST_UNMUTE, 0);
                } catch (Exception ignored) {
                }
            }, 700);
        } catch (Exception ignored) {
        }
    }

    private class Bridge {
        @JavascriptInterface
        public boolean isNative() {
            return true;
        }

        @JavascriptInterface
        public void srStart(final String id, final String lang, final int maxAlt) {
            ui.post(() -> {
                srId = id;
                if (!hasMic()) {
                    srEvt("error", JSONObject.quote("not-allowed"), false);
                    srEvt("end", "null", false);
                    askMic();
                    return;
                }
                if (!SpeechRecognizer.isRecognitionAvailable(MainActivity.this)) {
                    srEvt("error", JSONObject.quote("service-not-allowed"), false);
                    srEvt("end", "null", false);
                    return;
                }
                if (recognizer == null) {
                    recognizer = SpeechRecognizer.createSpeechRecognizer(MainActivity.this);
                    recognizer.setRecognitionListener(listener);
                } else {
                    recognizer.cancel();
                }
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
                i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, Math.max(1, maxAlt));
                i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L);
                muteBeep();
                try {
                    recognizer.startListening(i);
                } catch (Exception e) {
                    resetRecognizer();
                    srEvt("error", JSONObject.quote("aborted"), false);
                    srEvt("end", "null", false);
                }
            });
        }

        @JavascriptInterface
        public void srStop() {
            ui.post(() -> {
                if (recognizer != null) recognizer.stopListening();
            });
        }

        @JavascriptInterface
        public void srAbort() {
            ui.post(() -> {
                if (recognizer != null) recognizer.cancel();
            });
        }

        @JavascriptInterface
        public void ttsSpeak(final String id, final String text, final String lang, final double rate) {
            ui.post(() -> {
                if (!ttsReady || tts == null) {
                    ttsDone(id);
                    return;
                }
                try {
                    tts.setLanguage(Locale.forLanguageTag(lang));
                } catch (Exception ignored) {
                }
                tts.setSpeechRate((float) rate);
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id);
            });
        }

        @JavascriptInterface
        public void ttsStop() {
            ui.post(() -> {
                if (tts != null) tts.stop();
            });
        }

        @JavascriptInterface
        public void vibrate(final String csv) {
            try {
                String[] parts = csv.split(",");
                long[] p = new long[parts.length + 1];
                p[0] = 0;
                for (int k = 0; k < parts.length; k++) p[k + 1] = Long.parseLong(parts[k].trim());
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null) return;
                if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(p, -1));
                else v.vibrate(p, -1);
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void keepScreen(final boolean on) {
            ui.post(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void copyText(final String t) {
            ui.post(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("ghared", t));
            });
        }

        @JavascriptInterface
        public String saveText(String name, String text) {
            try {
                byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    cv.put(MediaStore.Downloads.MIME_TYPE, "application/json");
                    Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (u == null) return "error";
                    try (OutputStream o = getContentResolver().openOutputStream(u)) {
                        if (o == null) return "error";
                        o.write(bytes);
                    }
                    return "downloads";
                } else {
                    File f = new File(getExternalFilesDir(null), name);
                    try (FileOutputStream o = new FileOutputStream(f)) {
                        o.write(bytes);
                    }
                    return f.getAbsolutePath();
                }
            } catch (Exception e) {
                return "error:" + e.getMessage();
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        resetRecognizer();
        if (tts != null) tts.shutdown();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
