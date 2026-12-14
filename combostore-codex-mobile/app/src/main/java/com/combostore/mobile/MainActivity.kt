package com.combostore.mobile

import android.annotation.SuppressLint
import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.provider.Settings
import android.view.ViewGroup
import rikka.shizuku.Shizuku
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var musicWebView: WebView
    private lateinit var workspaceDir: File
    private val activeCalls = ConcurrentHashMap<String, Call>()
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile private var musicActive = false
    @Volatile private var musicPaused = false
    @Volatile private var musicVolume = 0.7f
    @Volatile private var musicMuted = false
    @Volatile private var shizukuBinderAlive = false
    @Volatile private var shizukuGranted = false
    @Volatile private var usqueProcess: java.lang.Process? = null
    @Volatile private var usqueActive = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var nativePickMode = false

    private val voiceLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK && result.data != null) {
            val matches = result.data?.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS)
            val text = matches?.firstOrNull()?.trim() ?: ""
            if (text.isNotEmpty()) {
                val jsText = JSONObject.quote(text)
                runOnUiThread {
                    webView.evaluateJavascript("window.__comboVoiceResult && window.__comboVoiceResult($jsText);", null)
                }
            }
        }
    }

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uris = mutableListOf<Uri>()
        val data = result.data
        if (result.resultCode == RESULT_OK && data != null) {
            data.clipData?.let { clip ->
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { uris.add(it) }
                }
            }
            if (uris.isEmpty()) {
                data.data?.let { uris.add(it) }
            }
        }
        if (nativePickMode) {
            nativePickMode = false
            handleNativePickedFiles(uris)
        } else {
            filePathCallback?.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
            filePathCallback = null
        }
    }

    private fun resolveDisplayName(uri: Uri): String {
        try {
            contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val name = c.getString(0)
                    if (!name.isNullOrBlank()) return name
                }
            }
        } catch (_: Exception) {}
        val seg = uri.lastPathSegment ?: "anexo_${System.currentTimeMillis()}"
        return seg.substringAfterLast('/').substringAfterLast(':')
    }

    private fun handleNativePickedFiles(uris: List<Uri>) {
        if (uris.isEmpty()) return
        Thread {
            val attachDir = File(workspaceDir, "attachments").apply { mkdirs() }
            val outArr = JSONArray()
            for (uri in uris) {
                try {
                    val rawName = resolveDisplayName(uri).replace(Regex("[\\\\/:*?\"<>|]"), "_")
                    var dest = File(attachDir, rawName)
                    if (dest.exists()) {
                        val base = rawName.substringBeforeLast('.', rawName)
                        val ext = if ('.' in rawName) "." + rawName.substringAfterLast('.') else ""
                        dest = File(attachDir, "${base}_${System.currentTimeMillis() % 10000}$ext")
                    }
                    contentResolver.openInputStream(uri)?.use { input ->
                        dest.outputStream().use { output ->
                            input.copyTo(output, 65536)
                        }
                    }
                    val size = dest.length()
                    val head = ByteArray(minOf(4096L, size).toInt())
                    if (head.isNotEmpty()) {
                        dest.inputStream().use { it.read(head) }
                    }
                    val isText = head.isNotEmpty() && head.none { b ->
                        val u = b.toInt() and 0xFF
                        u < 0x09 || (u in 0x0E..0x1F && u != 0x1B)
                    }
                    val preview = if (isText && size <= 16384) {
                        dest.readText(Charsets.UTF_8).take(8000)
                    } else ""
                    val relPath = "attachments/${dest.name}"
                    outArr.put(
                        JSONObject()
                            .put("name", dest.name)
                            .put("relPath", relPath)
                            .put("absPath", dest.absolutePath)
                            .put("size", size)
                            .put("isText", isText)
                            .put("preview", preview)
                    )
                } catch (e: Exception) {
                    outArr.put(JSONObject().put("name", "erro").put("error", e.message ?: "Falha ao copiar"))
                }
            }
            val arg = JSONObject.quote(outArr.toString())
            runOnUiThread {
                webView.evaluateJavascript("window.__comboPickedFiles && window.__comboPickedFiles($arg)", null)
            }
        }.start()
    }

    private val shizukuPermCode = 1001
    private val binderReceivedListener = Shizuku.OnBinderReceivedListener {
        shizukuBinderAlive = true
        shizukuGranted = try {
            Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED
        } catch (_: Exception) { false }
    }
    private val binderDeadListener = Shizuku.OnBinderDeadListener {
        shizukuBinderAlive = false
        shizukuGranted = false
    }
    private val shizukuPermListener = Shizuku.OnRequestPermissionResultListener { requestCode, grantResult ->
        if (requestCode == shizukuPermCode) {
            shizukuGranted = grantResult == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun refreshShizukuState() {
        shizukuBinderAlive = try { Shizuku.pingBinder() } catch (_: Exception) { false }
        shizukuGranted = if (shizukuBinderAlive) {
            try { Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED } catch (_: Exception) { false }
        } else false
    }

    private fun hasUsageStatsPermission(): Boolean {
        return try {
            val appOps = getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), packageName)
            } else {
                @Suppress("DEPRECATION")
                appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), packageName)
            }
            mode == AppOpsManager.MODE_ALLOWED
        } catch (_: Exception) {
            false
        }
    }

    private fun runShizukuShell(cmd: String, timeoutSec: Long = 10): Triple<Int, String, String>? {
        refreshShizukuState()
        if (!shizukuBinderAlive || !shizukuGranted) return null
        return try {
            val method = Shizuku::class.java.getDeclaredMethod(
                "newProcess",
                Array<String>::class.java,
                Array<String>::class.java,
                String::class.java
            ).apply { isAccessible = true }
            val proc = method.invoke(null, arrayOf("sh", "-c", cmd), null, null) as java.lang.Process
            val finished = proc.waitFor(timeoutSec, TimeUnit.SECONDS)
            if (!finished) {
                proc.destroyForcibly()
                return Triple(-1, "", "Timeout após ${timeoutSec}s")
            }
            val stdout = proc.inputStream.bufferedReader().readText()
            val stderr = proc.errorStream.bufferedReader().readText()
            Triple(proc.exitValue(), stdout, stderr)
        } catch (e: Exception) {
            Triple(-1, "", e.message ?: "Erro Shizuku")
        }
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(25, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val usqueHttpClient by lazy {
        httpClient.newBuilder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(35, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", 18089)))
            .build()
    }

    private fun clientForUrl(urlStr: String): OkHttpClient {
        if (usqueActive && (urlStr.contains("opencode.ai", true) || urlStr.contains("ipify.org", true))) {
            if (waitForLocalPort(18089, 250)) {
                return usqueHttpClient
            }
            usqueActive = false
        }
        return httpClient
    }

    private fun waitForLocalPort(port: Int, timeoutMs: Long): Boolean {
        val start = System.currentTimeMillis()
        while (System.currentTimeMillis() - start < timeoutMs) {
            try {
                Socket().use { s ->
                    s.connect(InetSocketAddress("127.0.0.1", port), 400)
                    return true
                }
            } catch (_: Exception) {
                try { Thread.sleep(250) } catch (_: Exception) { break }
            }
        }
        return false
    }

    private val musicTicker = object : Runnable {
        override fun run() {
            if (!musicActive) return
            val vol = if (musicMuted) 0f else musicVolume
            val wantPaused = musicPaused
            val js = """
                (() => {
                  const consent = document.querySelector('form[action*="consent"] button, button[aria-label*="Accept"], button[aria-label*="Aceitar"], button[aria-label*="Reject all"]');
                  if (consent) consent.click();
                  const v = document.querySelector('video');
                  if (!v) return JSON.stringify({ noVideo: true, title: document.title.slice(0, 60) });
                  if (!v.duration || v.duration === 0) {
                    const playBtn = document.querySelector('.ytp-large-play-button, button[aria-label="Play"], button[aria-label="Reproduzir"], .ytm-player-play-button');
                    if (playBtn) playBtn.click();
                  }
                  const skipBtn = document.querySelector('.ytp-ad-skip-button, .ytp-skip-ad-button');
                  if (skipBtn) skipBtn.click();
                  v.volume = $vol;
                  v.muted = ${musicMuted};
                  if (${wantPaused} && !v.paused) v.pause();
                  if (!${wantPaused} && v.paused) v.play().catch(() => {});
                  return JSON.stringify({ t: v.currentTime || 0, d: v.duration || 0, p: v.paused, e: v.ended, rs: v.readyState, err: v.error ? v.error.code : 0, title: document.title.slice(0, 40) });
                })();
            """.trimIndent()
            musicWebView.evaluateJavascript(js) { raw ->
                android.util.Log.i("ComboMusic", "tick=$raw")
                if (raw != null && raw != "null" && raw.length > 2) {
                    val unquoted = try {
                        JSONObject("{\"s\":$raw}").getString("s")
                    } catch (_: Exception) { "" }
                    if (unquoted.startsWith("{")) {
                        val arg = JSONObject.quote(unquoted)
                        webView.evaluateJavascript("window.__comboMobileAudioTick && window.__comboMobileAudioTick($arg)", null)
                    }
                }
            }
            mainHandler.postDelayed(this, 600)
        }
    }

    inner class ComboAndroidBridge {
        @JavascriptInterface
        fun getWorkspacePath(): String = workspaceDir.absolutePath

        private fun resolveSafe(relPath: String): File {
            val clean = relPath.trim().ifEmpty { "." }
            val target = if (clean.startsWith("/")) File(clean) else File(workspaceDir, clean)
            return target.canonicalFile
        }

        @JavascriptInterface
        fun listFiles(relPath: String): String {
            return try {
                val dir = resolveSafe(relPath)
                if (!dir.exists() || !dir.isDirectory) return JSONObject().put("error", "Diretório não encontrado").toString()
                val arr = JSONArray()
                dir.listFiles()?.sortedBy { it.name.lowercase() }?.forEach { f ->
                    arr.put(
                        JSONObject()
                            .put("name", f.name)
                            .put("isDir", f.isDirectory)
                            .put("size", if (f.isFile) f.length() else 0)
                    )
                }
                JSONObject().put("files", arr).toString()
            } catch (e: Exception) {
                JSONObject().put("error", e.message ?: "Erro ao listar").toString()
            }
        }

        @JavascriptInterface
        fun readFile(relPath: String): String {
            return try {
                val f = resolveSafe(relPath)
                if (!f.exists() || !f.isFile) return JSONObject().put("error", "Arquivo não encontrado: $relPath").toString()
                val text = f.readText(Charsets.UTF_8)
                val clipped = if (text.length > 32000) text.substring(0, 32000) + "\n...[truncado]" else text
                JSONObject().put("content", clipped).toString()
            } catch (e: Exception) {
                JSONObject().put("error", e.message ?: "Erro ao ler").toString()
            }
        }

        @JavascriptInterface
        fun writeFile(relPath: String, content: String): String {
            return try {
                val f = resolveSafe(relPath)
                f.parentFile?.mkdirs()
                f.writeText(content, Charsets.UTF_8)
                JSONObject().put("ok", true).put("path", f.absolutePath).toString()
            } catch (e: Exception) {
                JSONObject().put("error", e.message ?: "Erro ao escrever").toString()
            }
        }

        @JavascriptInterface
        fun runCommand(cmd: String): String {
            return try {
                val proc = ProcessBuilder("sh", "-c", cmd)
                    .directory(workspaceDir)
                    .redirectErrorStream(false)
                    .start()
                val finished = proc.waitFor(15, TimeUnit.SECONDS)
                if (!finished) {
                    proc.destroyForcibly()
                    return JSONObject().put("code", -1).put("stdout", "").put("stderr", "Timeout após 15s").toString()
                }
                val stdout = proc.inputStream.bufferedReader().readText()
                val stderr = proc.errorStream.bufferedReader().readText()
                JSONObject()
                    .put("code", proc.exitValue())
                    .put("stdout", stdout.take(16000))
                    .put("stderr", stderr.take(8000))
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("code", -1).put("stdout", "").put("stderr", e.message ?: "Erro ao executar").toString()
            }
        }

        @JavascriptInterface
        fun requestUsageStatsPermission(): String {
            return try {
                val already = hasUsageStatsPermission()
                if (!already) {
                    runOnUiThread {
                        try {
                            startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, Uri.parse("package:$packageName")))
                        } catch (_: Exception) {
                            try {
                                startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
                            } catch (_: Exception) {}
                        }
                    }
                }
                JSONObject().put("granted", already).put("openedSettings", !already).toString()
            } catch (e: Exception) {
                JSONObject().put("granted", false).put("error", e.message ?: "Erro").toString()
            }
        }

        @JavascriptInterface
        fun requestShizukuPermission(): String {
            refreshShizukuState()
            if (!shizukuBinderAlive) {
                return JSONObject()
                    .put("binderAlive", false)
                    .put("granted", false)
                    .put("message", "Shizuku não está rodando. Abra o app Shizuku e ative via Depuração por Wi-Fi.")
                    .toString()
            }
            if (!shizukuGranted) {
                try {
                    Shizuku.requestPermission(shizukuPermCode)
                } catch (e: Exception) {
                    return JSONObject()
                        .put("binderAlive", true)
                        .put("granted", false)
                        .put("error", e.message ?: "Erro ao pedir permissão Shizuku")
                        .toString()
                }
            }
            return JSONObject()
                .put("binderAlive", true)
                .put("granted", shizukuGranted)
                .toString()
        }

        @JavascriptInterface
        fun runShizukuCommand(cmd: String): String {
            val res = runShizukuShell(cmd, 15)
                ?: return JSONObject()
                    .put("code", -1)
                    .put("stdout", "")
                    .put("stderr", "Shizuku inativo ou sem permissão")
                    .toString()
            return JSONObject()
                .put("code", res.first)
                .put("stdout", res.second.take(16000))
                .put("stderr", res.third.take(8000))
                .toString()
        }

        @JavascriptInterface
        fun listProcesses(): String {
            return try {
                refreshShizukuState()
                val usageGranted = hasUsageStatsPermission()
                val entries = JSONArray()
                val seenPids = HashSet<Int>()

                // 1. Shizuku (shell UID 2000) — full ps -A without root
                var psOut = ""
                if (shizukuBinderAlive && shizukuGranted) {
                    val shizukuPs = runShizukuShell("ps -A -o PID,UID,USER,NAME 2>/dev/null || ps -A", 8)
                    if (shizukuPs != null && shizukuPs.second.isNotBlank()) {
                        psOut = shizukuPs.second.take(16000)
                        shizukuPs.second.lineSequence().drop(1).forEach { line ->
                            val parts = line.trim().split(Regex("\\s+"))
                            val pid = parts.firstOrNull()?.toIntOrNull()
                            if (pid != null && seenPids.add(pid)) {
                                val name = parts.lastOrNull() ?: ""
                                val obj = JSONObject()
                                    .put("pid", pid)
                                    .put("name", name)
                                    .put("source", "shizuku")
                                if (parts.size >= 3) obj.put("user", parts[2])
                                entries.put(obj)
                            }
                        }
                    }
                }

                // 2. Direct /proc fallback (own UID on non-root Android)
                val procDir = File("/proc")
                procDir.listFiles()?.forEach { f ->
                    val pid = f.name.toIntOrNull() ?: return@forEach
                    if (!seenPids.add(pid)) return@forEach
                    val cmdline = try {
                        File(f, "cmdline").readText(Charsets.UTF_8).replace('\u0000', ' ').trim()
                    } catch (_: Exception) { "" }
                    val comm = try {
                        File(f, "comm").readText(Charsets.UTF_8).trim()
                    } catch (_: Exception) { "" }
                    val name = cmdline.ifEmpty { comm }
                    if (name.isNotEmpty()) {
                        entries.put(JSONObject().put("pid", pid).put("name", name).put("source", "proc"))
                    }
                }

                if (psOut.isEmpty()) {
                    psOut = try {
                        val p = ProcessBuilder("sh", "-c", "ps -A -o PID,NAME 2>/dev/null || ps").start()
                        p.waitFor(5, TimeUnit.SECONDS)
                        p.inputStream.bufferedReader().readText().take(12000)
                    } catch (_: Exception) { "" }
                }

                // 3. UsageStatsManager (active/recent apps without root or Shizuku)
                val activeApps = JSONArray()
                if (usageGranted) {
                    try {
                        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
                        val now = System.currentTimeMillis()
                        val fgMap = HashMap<String, Boolean>()
                        val events = usm.queryEvents(now - 10 * 60 * 1000L, now)
                        val ev = UsageEvents.Event()
                        while (events.hasNextEvent()) {
                            events.getNextEvent(ev)
                            @Suppress("DEPRECATION")
                            when (ev.eventType) {
                                UsageEvents.Event.ACTIVITY_RESUMED, UsageEvents.Event.MOVE_TO_FOREGROUND -> fgMap[ev.packageName] = true
                                UsageEvents.Event.ACTIVITY_PAUSED, UsageEvents.Event.MOVE_TO_BACKGROUND -> fgMap[ev.packageName] = false
                            }
                        }
                        val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 60 * 60 * 1000L, now)
                        stats?.filter { it.lastTimeUsed > now - 30 * 60 * 1000L }
                            ?.sortedByDescending { it.lastTimeUsed }
                            ?.distinctBy { it.packageName }
                            ?.take(60)
                            ?.forEach { st ->
                                val label = try {
                                    val ai = packageManager.getApplicationInfo(st.packageName, 0)
                                    packageManager.getApplicationLabel(ai).toString()
                                } catch (_: Exception) { st.packageName }
                                activeApps.put(
                                    JSONObject()
                                        .put("packageName", st.packageName)
                                        .put("label", label)
                                        .put("lastTimeUsed", st.lastTimeUsed)
                                        .put("foreground", fgMap[st.packageName] == true)
                                )
                            }
                    } catch (_: Exception) {}
                }

                // 4. All installed packages (QUERY_ALL_PACKAGES)
                val pkgs = JSONArray()
                try {
                    val pm = packageManager
                    pm.getInstalledApplications(0).take(250).forEach { app ->
                        pkgs.put(app.packageName)
                    }
                } catch (_: Exception) {}

                val hints = mutableListOf<String>()
                if (!usageGranted) hints.add("Ative 'Acesso a dados de uso' nas Configurações (chame requestUsageStatsPermission) para listar apps ativos.")
                if (!shizukuBinderAlive) hints.add("Para listar todos os PIDs sem root, abra o Shizuku (Depuração por Wi-Fi).")
                else if (!shizukuGranted) hints.add("Shizuku ativo: chame requestShizukuPermission() para autorizar ps -A completo.")

                JSONObject()
                    .put("procCount", entries.length())
                    .put("processes", entries)
                    .put("psOutput", psOut)
                    .put("activeAppsCount", activeApps.length())
                    .put("activeApps", activeApps)
                    .put("installedPackages", pkgs)
                    .put("usageStatsGranted", usageGranted)
                    .put("shizukuBinder", shizukuBinderAlive)
                    .put("shizukuGranted", shizukuGranted)
                    .put("hint", hints.joinToString(" "))
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("error", e.message ?: "Erro ao listar processos").toString()
            }
        }

        @JavascriptInterface
        fun inspectProcess(pidOrName: String): String {
            return try {
                refreshShizukuState()
                val q = pidOrName.trim()
                val procDir = File("/proc")
                var targetPid = q.toIntOrNull()
                if (targetPid == null && q.isNotEmpty()) {
                    procDir.listFiles()?.forEach { f ->
                        val pid = f.name.toIntOrNull() ?: return@forEach
                        val cmd = try { File(f, "cmdline").readText().replace('\u0000', ' ') } catch (_: Exception) { "" }
                        val comm = try { File(f, "comm").readText() } catch (_: Exception) { "" }
                        if (cmd.contains(q, true) || comm.contains(q, true)) {
                            targetPid = pid
                            return@forEach
                        }
                    }
                }
                if (targetPid == null && q.isNotEmpty() && shizukuBinderAlive && shizukuGranted) {
                    val psRes = runShizukuShell("ps -A -o PID,NAME 2>/dev/null || ps -A", 5)
                    psRes?.second?.lineSequence()?.forEach { line ->
                        if (line.contains(q, ignoreCase = true)) {
                            val pid = line.trim().split(Regex("\\s+")).firstOrNull()?.toIntOrNull()
                            if (pid != null) {
                                targetPid = pid
                                return@forEach
                            }
                        }
                    }
                }
                if (targetPid == null) return JSONObject().put("error", "Processo não encontrado: $q").toString()
                val pDir = File(procDir, targetPid.toString())
                var status = try { File(pDir, "status").readText().take(4000) } catch (e: Exception) { "Sem permissão: ${e.message}" }
                var maps = try { File(pDir, "maps").readLines().take(80).joinToString("\n") } catch (e: Exception) { "Sem permissão: ${e.message}" }
                var cmd = try { File(pDir, "cmdline").readText().replace('\u0000', ' ').trim() } catch (_: Exception) { "" }

                if (status.startsWith("Sem permissão") && shizukuBinderAlive && shizukuGranted) {
                    val shCmd = "cat /proc/$targetPid/cmdline 2>/dev/null | tr '\\0' ' '; echo ''; echo '---STATUS---'; cat /proc/$targetPid/status 2>&1; echo '---MAPS---'; head -n 80 /proc/$targetPid/maps 2>&1"
                    val shRes = runShizukuShell(shCmd, 6)
                    if (shRes != null && shRes.second.isNotBlank()) {
                        val out = shRes.second
                        val partsStatus = out.split("---STATUS---", limit = 2)
                        if (cmd.isEmpty()) cmd = partsStatus[0].trim()
                        val rest = partsStatus.getOrElse(1) { "" }
                        val partsMaps = rest.split("---MAPS---", limit = 2)
                        status = partsMaps[0].trim().take(4000)
                        maps = partsMaps.getOrElse(1) { "" }.trim().take(8000)
                    }
                }

                JSONObject()
                    .put("pid", targetPid)
                    .put("cmdline", cmd)
                    .put("status", status)
                    .put("mapsPreview", maps)
                    .put("shizukuUsed", shizukuBinderAlive && shizukuGranted)
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("error", e.message ?: "Erro ao inspecionar").toString()
            }
        }

        @JavascriptInterface
        fun deviceInfo(): String {
            return try {
                refreshShizukuState()
                val hasSu = listOf("/system/bin/su", "/system/xbin/su", "/sbin/su").any { File(it).exists() }
                JSONObject()
                    .put("brand", android.os.Build.BRAND)
                    .put("model", android.os.Build.MODEL)
                    .put("device", android.os.Build.DEVICE)
                    .put("sdkInt", android.os.Build.VERSION.SDK_INT)
                    .put("abis", JSONArray(android.os.Build.SUPPORTED_ABIS.toList()))
                    .put("hasSu", hasSu)
                    .put("usageStatsGranted", hasUsageStatsPermission())
                    .put("shizukuBinder", shizukuBinderAlive)
                    .put("shizukuGranted", shizukuGranted)
                    .put("workspace", workspaceDir.absolutePath)
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("error", e.message ?: "Erro").toString()
            }
        }

        @JavascriptInterface
        fun pickAnyFiles() {
            runOnUiThread {
                nativePickMode = true
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                try {
                    filePickerLauncher.launch(Intent.createChooser(intent, "Anexar arquivo (.exe, .sys, .zip, etc.)"))
                } catch (_: Exception) {
                    nativePickMode = false
                }
            }
        }

        @JavascriptInterface
        fun musicStreamPlay(reqId: String, query: String, volume: Float, muted: Boolean) {
            musicVolume = volume.coerceIn(0f, 1f)
            musicMuted = muted
            musicPaused = false

            Thread {
                val result = try {
                    val searchPayload = JSONObject()
                        .put(
                            "context",
                            JSONObject().put(
                                "client",
                                JSONObject()
                                    .put("clientName", "WEB")
                                    .put("clientVersion", "2.20241201.00.00")
                            )
                        )
                        .put("query", query)
                        .toString()

                    val apiReq = Request.Builder()
                        .url("https://www.youtube.com/youtubei/v1/search")
                        .post(searchPayload.toRequestBody("application/json; charset=utf-8".toMediaType()))
                        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36")
                        .header("Accept-Language", "en-US,en;q=0.9")
                        .build()

                    var jsonBody = httpClient.newCall(apiReq).execute().use { resp ->
                        val b = resp.body?.string() ?: ""
                        android.util.Log.i("ComboMusic", "youtubei status=${resp.code} len=${b.length}")
                        if (resp.isSuccessful) b else ""
                    }
                    var match = Regex("\"videoId\"\\s*:\\s*\"([a-zA-Z0-9_-]{11})\"").find(jsonBody)
                    if (match == null) {
                        val encoded = URLEncoder.encode(query, "UTF-8")
                        val htmlReq = Request.Builder()
                            .url("https://www.youtube.com/results?search_query=$encoded")
                            .header("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36")
                            .header("Accept-Language", "en-US,en;q=0.9")
                            .build()
                        jsonBody = httpClient.newCall(htmlReq).execute().use { resp ->
                            val b = resp.body?.string() ?: ""
                            android.util.Log.i("ComboMusic", "html status=${resp.code} len=${b.length}")
                            if (resp.isSuccessful) b else ""
                        }
                        match = Regex("\"videoId\"\\s*:\\s*\"([a-zA-Z0-9_-]{11})\"").find(jsonBody)
                            ?: Regex("watch\\?v=([a-zA-Z0-9_-]{11})").find(jsonBody)
                    }

                    val videoId = match?.groupValues?.getOrNull(1)
                    android.util.Log.i("ComboMusic", "videoId=$videoId query=$query")
                    if (videoId != null) {
                        musicActive = true
                        runOnUiThread {
                            musicWebView.loadUrl("https://m.youtube.com/watch?v=$videoId")
                            mainHandler.removeCallbacks(musicTicker)
                            mainHandler.postDelayed(musicTicker, 800)
                        }
                        JSONObject().put("ok", true).put("videoId", videoId)
                    } else {
                        JSONObject().put("ok", false)
                    }
                } catch (e: Exception) {
                    android.util.Log.e("ComboMusic", "musicStreamPlay error", e)
                    JSONObject().put("ok", false).put("error", e.message ?: "err")
                }

                val jsArg = JSONObject.quote(result.toString())
                val idArg = JSONObject.quote(reqId)
                runOnUiThread {
                    webView.evaluateJavascript("window.__comboMusicPlayCb && window.__comboMusicPlayCb($idArg, $jsArg)", null)
                }
            }.start()
        }

        @JavascriptInterface
        fun musicControl(action: String, volume: Float, muted: Boolean) {
            musicVolume = volume.coerceIn(0f, 1f)
            musicMuted = muted
            runOnUiThread {
                when (action) {
                    "pause" -> {
                        musicPaused = true
                        musicWebView.evaluateJavascript("(() => { const v = document.querySelector('video'); if (v) v.pause(); })();", null)
                    }
                    "resume" -> {
                        musicPaused = false
                        musicWebView.evaluateJavascript("(() => { const v = document.querySelector('video'); if (v) v.play().catch(()=>{}); })();", null)
                    }
                    "stop" -> {
                        musicActive = false
                        musicPaused = false
                        mainHandler.removeCallbacks(musicTicker)
                        musicWebView.loadUrl("about:blank")
                    }
                    "volume" -> {
                        val eff = if (musicMuted) 0f else musicVolume
                        musicWebView.evaluateJavascript("(() => { const v = document.querySelector('video'); if (v) { v.volume = $eff; v.muted = ${musicMuted}; } })();", null)
                    }
                }
            }
        }

        @JavascriptInterface
        fun httpPostAsync(reqId: String, urlStr: String, headersJson: String, body: String) {
            Thread {
                val payload = try {
                    val reqBuilder = Request.Builder()
                        .url(urlStr)
                        .post(body.toRequestBody("application/json; charset=utf-8".toMediaType()))
                        .header("Accept", "text/event-stream, application/json")
                        .header("User-Agent", "opencode/2.4.4")

                    if (headersJson.isNotBlank()) {
                        val hdrs = JSONObject(headersJson)
                        val keys = hdrs.keys()
                        while (keys.hasNext()) {
                            val k = keys.next()
                            reqBuilder.header(k, hdrs.optString(k, ""))
                        }
                    }

                    val reqBuilt = reqBuilder.build()
                    val chosenClient = clientForUrl(urlStr)
                    var call = chosenClient.newCall(reqBuilt)
                    activeCalls[reqId] = call
                    val responseObj = try {
                        call.execute()
                    } catch (proxyErr: Exception) {
                        if (chosenClient === usqueHttpClient) {
                            usqueActive = false
                            call = httpClient.newCall(reqBuilt)
                            activeCalls[reqId] = call
                            call.execute()
                        } else {
                            throw proxyErr
                        }
                    }
                    responseObj.use { resp ->
                        val code = resp.code
                        val ctype = resp.header("Content-Type") ?: ""
                        if (code in 200..299 && ctype.contains("text/event-stream")) {
                            val contentSb = StringBuilder()
                            val toolCallsMap = LinkedHashMap<Int, JSONObject>()
                            val reader = BufferedReader(resp.body!!.charStream())
                            var line: String?
                            var lastEmit = 0L
                            var thinkingNotified = false
                            while (reader.readLine().also { line = it } != null) {
                                val trimmed = line!!.trim()
                                if (!trimmed.startsWith("data:")) continue
                                val dataStr = trimmed.removePrefix("data:").trim()
                                if (dataStr == "[DONE]") break
                                try {
                                    val chunk = JSONObject(dataStr)
                                    val errObj = chunk.optJSONObject("error")
                                    if (errObj != null) {
                                        val em = errObj.optString("message", errObj.toString())
                                        if (contentSb.isEmpty()) contentSb.append("Erro do provedor: $em")
                                        break
                                    }
                                    val eventType = chunk.optString("type", "")
                                    if (eventType.startsWith("response.")) {
                                        if (eventType == "response.reasoning_summary_text.delta" && !thinkingNotified && contentSb.isEmpty()) {
                                            thinkingNotified = true
                                            val idArg = JSONObject.quote(reqId)
                                            runOnUiThread {
                                                webView.evaluateJavascript("window.__comboHttpDelta && window.__comboHttpDelta($idArg, 'thinking', '')", null)
                                            }
                                        } else if (eventType == "response.output_text.delta") {
                                            val txt = chunk.optString("delta", "").replace("\u200b", "")
                                            if (txt.isNotEmpty() && txt != "null") {
                                                contentSb.append(txt)
                                                val now = System.currentTimeMillis()
                                                if (now - lastEmit > 80) {
                                                    lastEmit = now
                                                    val idArg = JSONObject.quote(reqId)
                                                    val textArg = JSONObject.quote(contentSb.toString())
                                                    runOnUiThread {
                                                        webView.evaluateJavascript("window.__comboHttpDelta && window.__comboHttpDelta($idArg, 'content', $textArg)", null)
                                                    }
                                                }
                                            }
                                        } else if (eventType == "response.output_item.done") {
                                            val item = chunk.optJSONObject("item")
                                            if (item != null && item.optString("type") == "function_call") {
                                                val idx = toolCallsMap.size
                                                toolCallsMap[idx] = JSONObject()
                                                    .put("id", item.optString("call_id", item.optString("id", "call_$idx")))
                                                    .put("type", "function")
                                                    .put(
                                                        "function",
                                                        JSONObject()
                                                            .put("name", item.optString("name", ""))
                                                            .put("arguments", item.optString("arguments", "{}")),
                                                    )
                                            }
                                        }
                                        continue
                                    }

                                    val delta = chunk.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("delta")
                                        ?: continue
                                    val rTxt = delta.optString("reasoning_content", "").ifEmpty { delta.optString("reasoning", "") }
                                    if (rTxt.isNotEmpty() && rTxt != "null" && !thinkingNotified && contentSb.isEmpty()) {
                                        thinkingNotified = true
                                        val idArg = JSONObject.quote(reqId)
                                        runOnUiThread {
                                            webView.evaluateJavascript("window.__comboHttpDelta && window.__comboHttpDelta($idArg, 'thinking', '')", null)
                                        }
                                    }
                                    val txt = delta.optString("content", "")
                                    if (txt.isNotEmpty() && txt != "null") {
                                        contentSb.append(txt)
                                        val now = System.currentTimeMillis()
                                        if (now - lastEmit > 80) {
                                            lastEmit = now
                                            val idArg = JSONObject.quote(reqId)
                                            val textArg = JSONObject.quote(contentSb.toString())
                                            runOnUiThread {
                                                webView.evaluateJavascript("window.__comboHttpDelta && window.__comboHttpDelta($idArg, 'content', $textArg)", null)
                                            }
                                        }
                                    }
                                    val tcArr = delta.optJSONArray("tool_calls")
                                    if (tcArr != null) {
                                        for (i in 0 until tcArr.length()) {
                                            val tc = tcArr.getJSONObject(i)
                                            val idx = tc.optInt("index", i)
                                            val existing = toolCallsMap.getOrPut(idx) {
                                                JSONObject()
                                                    .put("id", tc.optString("id", "call_$idx"))
                                                    .put("type", "function")
                                                    .put("function", JSONObject().put("name", "").put("arguments", ""))
                                            }
                                            val id = tc.optString("id", "")
                                            if (id.isNotEmpty()) existing.put("id", id)
                                            val fn = tc.optJSONObject("function")
                                            if (fn != null) {
                                                val exFn = existing.getJSONObject("function")
                                                val fnName = fn.optString("name", "")
                                                if (fnName.isNotEmpty()) exFn.put("name", exFn.optString("name") + fnName)
                                                val fnArgs = fn.optString("arguments", "")
                                                if (fnArgs.isNotEmpty()) exFn.put("arguments", exFn.optString("arguments") + fnArgs)
                                            }
                                        }
                                    }
                                } catch (_: Exception) {}
                            }
                            val msgObj = JSONObject().put("content", contentSb.toString())
                            if (toolCallsMap.isNotEmpty()) {
                                val arr = JSONArray()
                                toolCallsMap.values.forEach { arr.put(it) }
                                msgObj.put("tool_calls", arr)
                            }
                            val assembled = JSONObject().put("choices", JSONArray().put(JSONObject().put("message", msgObj)))
                            JSONObject().put("status", code).put("body", assembled.toString())
                        } else {
                            val respBody = resp.body?.string() ?: ""
                            JSONObject().put("status", code).put("body", respBody)
                        }
                    }
                } catch (e: Exception) {
                    JSONObject().put("status", 0).put("body", e.message ?: "Cancelado ou erro de rede")
                } finally {
                    activeCalls.remove(reqId)
                }

                val jsArg = JSONObject.quote(payload.toString())
                val idArg = JSONObject.quote(reqId)
                runOnUiThread {
                    webView.evaluateJavascript("window.__comboHttpCb && window.__comboHttpCb($idArg, $jsArg)", null)
                }
            }.start()
        }

        @JavascriptInterface
        fun httpGetAsync(reqId: String, urlStr: String, headersJson: String) {
            Thread {
                val payload = try {
                    val reqBuilder = Request.Builder()
                        .url(urlStr)
                        .get()
                        .header("Accept", "application/json")
                        .header("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36")

                    if (headersJson.isNotBlank()) {
                        val hdrs = JSONObject(headersJson)
                        val keys = hdrs.keys()
                        while (keys.hasNext()) {
                            val k = keys.next()
                            reqBuilder.header(k, hdrs.optString(k, ""))
                        }
                    }

                    val reqBuilt = reqBuilder.build()
                    val chosenClient = clientForUrl(urlStr)
                    var call = chosenClient.newCall(reqBuilt)
                    activeCalls[reqId] = call
                    val responseObj = try {
                        call.execute()
                    } catch (proxyErr: Exception) {
                        if (chosenClient === usqueHttpClient) {
                            usqueActive = false
                            call = httpClient.newCall(reqBuilt)
                            activeCalls[reqId] = call
                            call.execute()
                        } else {
                            throw proxyErr
                        }
                    }
                    responseObj.use { resp ->
                        val code = resp.code
                        val respBody = resp.body?.string() ?: ""
                        JSONObject().put("status", code).put("body", respBody)
                    }
                } catch (e: Exception) {
                    JSONObject().put("status", 0).put("body", e.message ?: "Erro de rede")
                } finally {
                    activeCalls.remove(reqId)
                }

                val jsArg = JSONObject.quote(payload.toString())
                val idArg = JSONObject.quote(reqId)
                runOnUiThread {
                    webView.evaluateJavascript("window.__comboGetCb && window.__comboGetCb($idArg, $jsArg)", null)
                }
            }.start()
        }

        @JavascriptInterface
        fun httpAbort(reqId: String) {
            activeCalls.remove(reqId)?.cancel()
        }

        private fun isPkgInstalled(pkg: String): Boolean {
            return try {
                packageManager.getPackageInfo(pkg, 0)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun networkStatus(): String {
            val hasOrbot = isPkgInstalled("org.torproject.android")
            val hasWarp = isPkgInstalled("com.cloudflare.onedotonedotonedotone")
            var ip = ""
            try {
                val url = "https://api.ipify.org?format=text"
                val req = Request.Builder().url(url).get().build()
                clientForUrl(url).newCall(req).execute().use { resp ->
                    if (resp.isSuccessful) ip = (resp.body?.string() ?: "").trim()
                }
            } catch (_: Exception) {}
            return JSONObject()
                .put("ip", ip)
                .put("hasOrbot", hasOrbot)
                .put("hasWarp", hasWarp)
                .put("embeddedActive", usqueActive)
                .toString()
        }

        @JavascriptInterface
        fun startVoiceInput() {
            runOnUiThread {
                try {
                    val intent = Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                        putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                        putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
                        putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT, "Fale sua mensagem...")
                    }
                    voiceLauncher.launch(intent)
                } catch (_: Exception) {
                    webView.evaluateJavascript("window.__comboVoiceError && window.__comboVoiceError('Voz indisponível neste aparelho.');", null)
                }
            }
        }

        @JavascriptInterface
        fun rotateWarpEmbedded(): String {
            val bin = File(applicationInfo.nativeLibraryDir, "libusque.so")
            if (!bin.exists()) {
                return JSONObject().put("ok", false).put("msg", "Binário libusque.so não encontrado no APK.").toString()
            }
            return try {
                usqueActive = false
                usqueProcess?.destroy()
                usqueProcess = null

                val cfg = File(filesDir, "usque-config.json")
                if (cfg.exists()) cfg.delete()

                val regProc = ProcessBuilder(bin.absolutePath, "-c", cfg.absolutePath, "register", "--accept-tos")
                    .redirectErrorStream(true)
                    .start()
                val regOk = regProc.waitFor(20, TimeUnit.SECONDS) && regProc.exitValue() == 0 && cfg.exists()
                if (!regOk) {
                    val out = try { regProc.inputStream.bufferedReader().readText().take(120) } catch (_: Exception) { "" }
                    regProc.destroy()
                    return JSONObject().put("ok", false).put("msg", "Falha no registro WARP: $out").toString()
                }

                fun launchProxy(http2: Boolean): Boolean {
                    usqueProcess?.destroy()
                    val cmd = mutableListOf(
                        bin.absolutePath, "-c", cfg.absolutePath,
                        "http-proxy", "-b", "127.0.0.1", "-p", "18089", "--always-reconnect"
                    )
                    if (http2) cmd.add("--http2")
                    usqueProcess = ProcessBuilder(cmd).redirectErrorStream(true).start()
                    return waitForLocalPort(18089, 8000)
                }

                var ready = launchProxy(false)
                if (!ready) ready = launchProxy(true)
                if (!ready) {
                    return JSONObject().put("ok", false).put("msg", "Túnel WARP não respondeu na porta 18089.").toString()
                }

                usqueActive = true
                var ip = ""
                try {
                    val req = Request.Builder().url("https://api.ipify.org?format=text").get().build()
                    usqueHttpClient.newCall(req).execute().use { resp ->
                        if (resp.isSuccessful) ip = (resp.body?.string() ?: "").trim()
                    }
                } catch (_: Exception) {}

                JSONObject()
                    .put("ok", true)
                    .put("ip", ip)
                    .put("msg", if (ip.isNotBlank()) "IP rotacionado via WARP embarcado: $ip" else "Túnel WARP embarcado ativo!")
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("msg", e.message ?: "Erro ao rotacionar WARP").toString()
            }
        }

        @JavascriptInterface
        fun openVpnApp(kind: String): Boolean {
            val pkg = if (kind == "tor") "org.torproject.android" else "com.cloudflare.onedotonedotonedotone"
            return try {
                val launch = packageManager.getLaunchIntentForPackage(pkg)
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(launch)
                    true
                } else {
                    val market = Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$pkg"))
                    market.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(market)
                    false
                }
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun installApkUpdate(url: String) {
            Thread {
                fun emit(pct: Int, status: String, err: String? = null) {
                    val qStatus = JSONObject.quote(status)
                    val qErr = if (err != null) JSONObject.quote(err) else "null"
                    runOnUiThread {
                        webView.evaluateJavascript("window.__comboApkUpdateProgress && window.__comboApkUpdateProgress($pct, $qStatus, $qErr)", null)
                    }
                }
                try {
                    emit(5, "Baixando atualização...")
                    val req = Request.Builder().url(url).build()
                    httpClient.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) {
                            emit(0, "", "HTTP ${resp.code} ao baixar APK")
                            return@use
                        }
                        val body = resp.body ?: run {
                            emit(0, "", "Resposta vazia")
                            return@use
                        }
                        val total = body.contentLength()
                        val apkFile = File(cacheDir, "ComboStore-Update.apk")
                        if (apkFile.exists()) apkFile.delete()
                        var received = 0L
                        var lastPct = 5
                        body.byteStream().use { input ->
                            apkFile.outputStream().use { output ->
                                val buf = ByteArray(16384)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n <= 0) break
                                    output.write(buf, 0, n)
                                    received += n
                                    if (total > 0) {
                                        val pct = ((received * 100) / total).toInt().coerceIn(5, 99)
                                        if (pct != lastPct) {
                                            lastPct = pct
                                            emit(pct, "Baixando... ${(received / 1048576.0).let { String.format("%.1f MB", it) }}")
                                        }
                                    }
                                }
                            }
                        }
                        // Save a copy in public Downloads so it survives uninstalling the old app
                        var savedName = "ComboStore-Codex-Atualizacao.apk"
                        try {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                val cv = android.content.ContentValues().apply {
                                    put(android.provider.MediaStore.Downloads.DISPLAY_NAME, savedName)
                                    put(android.provider.MediaStore.Downloads.MIME_TYPE, "application/vnd.android.package-archive")
                                    put(android.provider.MediaStore.Downloads.IS_PENDING, 1)
                                }
                                val resolver = contentResolver
                                val dlUri = resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv)
                                if (dlUri != null) {
                                    resolver.openOutputStream(dlUri)?.use { out ->
                                        apkFile.inputStream().use { inp -> inp.copyTo(out) }
                                    }
                                    cv.clear()
                                    cv.put(android.provider.MediaStore.Downloads.IS_PENDING, 0)
                                    resolver.update(dlUri, cv, null, null)
                                }
                            } else {
                                val dlDir = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS)
                                if (dlDir != null) {
                                    dlDir.mkdirs()
                                    apkFile.copyTo(File(dlDir, savedName), overwrite = true)
                                }
                            }
                        } catch (_: Exception) {}

                        emit(100, "Baixado! Salvo em Downloads/$savedName")
                        val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", apkFile)
                        val installIntent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(uri, "application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        runOnUiThread {
                            try {
                                androidx.appcompat.app.AlertDialog.Builder(this@MainActivity)
                                    .setTitle("Atualização baixada!")
                                    .setMessage("A nova versão foi salva em Downloads/$savedName.\n\nRecomendado: desinstale a versão antiga primeiro e depois instale o arquivo em Downloads.\n\nSe preferir, tente instalar por cima direto.")
                                    .setPositiveButton("Desinstalar Antiga") { _, _ ->
                                        try {
                                            val del = Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName"))
                                            del.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                            startActivity(del)
                                        } catch (_: Exception) {
                                            startActivity(installIntent)
                                        }
                                    }
                                    .setNeutralButton("Instalar por Cima") { _, _ ->
                                        startActivity(installIntent)
                                    }
                                    .setNegativeButton("Cancelar", null)
                                    .show()
                            } catch (_: Exception) {
                                startActivity(installIntent)
                            }
                        }
                    }
                } catch (e: Exception) {
                    emit(0, "", e.message ?: "Falha ao baixar APK")
                }
            }.start()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        workspaceDir = File(getExternalFilesDir(null) ?: filesDir, "ComboStore").apply { mkdirs() }
        try {
            Shizuku.addBinderReceivedListenerSticky(binderReceivedListener)
            Shizuku.addBinderDeadListener(binderDeadListener)
            Shizuku.addRequestPermissionResultListener(shizukuPermListener)
            refreshShizukuState()
        } catch (_: Exception) {}

        WebView.setWebContentsDebuggingEnabled(true)
        window.statusBarColor = Color.parseColor("#050102")
        window.navigationBarColor = Color.parseColor("#050102")

        val container = FrameLayout(this)
        container.setBackgroundColor(Color.parseColor("#050102"))

        // Hidden-underneath active WebView for full-track YouTube audio playback on Android
        musicWebView = WebView(this)
        musicWebView.alpha = 0.01f
        musicWebView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            userAgentString = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
        }
        musicWebView.webViewClient = WebViewClient()
        container.addView(musicWebView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        webView = WebView(this)
        webView.setBackgroundColor(Color.parseColor("#050102"))
        container.addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(container)

        WindowCompat.setDecorFitsSystemWindows(window, true)
        WindowCompat.getInsetsController(window, container).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
            val sys = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(sys.left, sys.top, sys.right, maxOf(sys.bottom, ime.bottom))
            insets
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        settings.setSupportZoom(false)

        webView.addJavascriptInterface(ComboAndroidBridge(), "ComboAndroid")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                request.grant(request.resources)
            }

            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                nativePickMode = false
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                return try {
                    filePickerLauncher.launch(Intent.createChooser(intent, "Anexar arquivo"))
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val url = request.url
                if (url.host == "appassets.androidplatform.net") {
                    val path = url.path ?: "/"
                    if (path == "/" || path.isEmpty()) {
                        return assetLoader.shouldInterceptRequest(Uri.parse("https://appassets.androidplatform.net/index.html"))
                    }
                    val resp = assetLoader.shouldInterceptRequest(url)
                    if (resp != null) return resp
                    if (!path.contains(".")) {
                        return assetLoader.shouldInterceptRequest(Uri.parse("https://appassets.androidplatform.net/index.html"))
                    }
                }
                // Strip X-Frame-Options / CSP frame-ancestors for in-app Brave Browser iframe
                val dest = request.requestHeaders["Sec-Fetch-Dest"] ?: ""
                val accept = request.requestHeaders["Accept"] ?: ""
                if (!request.isForMainFrame &&
                    (url.scheme == "http" || url.scheme == "https") &&
                    url.host != "appassets.androidplatform.net" &&
                    request.method.equals("GET", ignoreCase = true) &&
                    (dest == "iframe" || accept.contains("text/html"))
                ) {
                    try {
                        val reqBuilder = Request.Builder()
                            .url(url.toString())
                            .header("User-Agent", "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36")
                            .header("Accept", accept.ifEmpty { "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" })
                            .header("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8")
                        val resp = httpClient.newCall(reqBuilder.build()).execute()
                        val ct = resp.header("Content-Type") ?: "text/html; charset=utf-8"
                        val mime = ct.substringBefore(";").trim().ifEmpty { "text/html" }
                        val charset = Regex("charset=([^;\\s]+)", RegexOption.IGNORE_CASE).find(ct)?.groupValues?.get(1) ?: "utf-8"
                        val cleanHeaders = mutableMapOf<String, String>()
                        for (i in 0 until resp.headers.size) {
                            val k = resp.headers.name(i)
                            val kl = k.lowercase()
                            if (kl == "x-frame-options" || kl == "content-security-policy" || kl == "content-security-policy-report-only" || kl == "cross-origin-embedder-policy" || kl == "cross-origin-opener-policy") {
                                continue
                            }
                            cleanHeaders[k] = resp.headers.value(i)
                        }
                        val bytes = resp.body?.bytes() ?: ByteArray(0)
                        val reason = resp.message.ifEmpty { "OK" }
                        val code = if (resp.code in 200..599) resp.code else 200
                        resp.close()
                        return WebResourceResponse(mime, charset, code, reason, cleanHeaders, bytes.inputStream())
                    } catch (_: Exception) {
                    }
                }
                return null
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) {
                    return false
                }
                val uri = request.url
                val host = uri.host ?: ""
                if (host == "appassets.androidplatform.net" || host == "open.spotify.com" || host == "accounts.spotify.com") {
                    return false
                }
                if (uri.scheme == "http" || uri.scheme == "https") {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                    return true
                }
                return false
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/")
    }

    override fun onDestroy() {
        try {
            Shizuku.removeBinderReceivedListener(binderReceivedListener)
            Shizuku.removeBinderDeadListener(binderDeadListener)
            Shizuku.removeRequestPermissionResultListener(shizukuPermListener)
        } catch (_: Exception) {}
        mainHandler.removeCallbacks(musicTicker)
        usqueProcess?.destroy()
        musicWebView.destroy()
        super.onDestroy()
    }
}
