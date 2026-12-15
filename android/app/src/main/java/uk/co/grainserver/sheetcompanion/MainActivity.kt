package uk.co.grainserver.sheetcompanion

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.HttpAuthHandler
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebViewDatabase
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

/**
 * The whole app is two web views in one screen.
 *
 * The game view loads the real Foundry game, logged in as the player. Before any of Foundry's own scripts run, the
 * app adds web/loader.js, which switches the map off and loads the sheet from this app's own files, served at
 * /__sheet_companion__/ on the game's address. Nothing is installed on the Foundry server.
 *
 * The local view sits on top until the game has something to show: it asks for the game address, shows the
 * last-known sheet, and explains a failed connection.
 */
class MainActivity : Activity() {

    private lateinit var prefs: SharedPreferences
    private lateinit var root: FrameLayout
    private lateinit var game: WebView
    private lateinit var local: WebView
    private lateinit var loaderJs: String

    private val ui = Handler(Looper.getMainLooper())
    private val logLines = ArrayDeque<String>()
    private var loaderHandler: ScriptHandler? = null
    private var loaderOrigin = ""

    /** True while the game view holds a page of the game (anything but a blank page). */
    private var gameUp = false
    /** True when the app let go of the game by itself while it was in the background. */
    private var releasedInBackground = false
    private var stoppedAt = 0L
    private val releaseWhenIdle = Runnable { releaseGame(inBackground = true) }

    /** A request the game's address answered with "who are you?": the realm is the server's name for what it guards. */
    private class GateRequest(val handler: HttpAuthHandler, val host: String, val realm: String) {
        val key get() = "$host\n$realm"
    }

    /** The open "this address asks for a username and password" window, what it asks for, and the requests waiting. */
    private var gateDialog: AlertDialog? = null
    private var gateKey = ""
    private val gateWaiting = mutableListOf<GateRequest>()
    /** What was typed there, by host and realm, for as long as the app runs ("Remember" also saves it on the phone). */
    private val gateMemory = mutableMapOf<String, Pair<String, String>>()
    /** Requests answered without asking since the game was last opened: a stop against answering in a circle. */
    private var gateSilent = 0

    @Volatile private var updateUrl = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = getSharedPreferences("sheet-companion", MODE_PRIVATE)
        loaderJs = assets.open("web/loader.js").bufferedReader().use { it.readText() }
        WebView.setWebContentsDebuggingEnabled(true)

        root = FrameLayout(this)
        root.setBackgroundColor(getColor(R.color.night))
        game = WebView(this)
        local = WebView(this)
        val fill = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        root.addView(game, fill)
        root.addView(local, FrameLayout.LayoutParams(fill))
        setContentView(root)
        // Android 15 draws apps behind the status and navigation bars. Keep the pages clear of them and the keyboard.
        root.setOnApplyWindowInsetsListener { view, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            } else {
                @Suppress("DEPRECATION")
                view.setPadding(
                    insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight, insets.systemWindowInsetBottom
                )
            }
            // The bars are dealt with here, once. Passing them on would let the pages allow for them a second time.
            if (Build.VERSION.SDK_INT >= 30) WindowInsets.CONSUMED else @Suppress("DEPRECATION") insets.consumeSystemWindowInsets()
        }

        setUpGameView()
        setUpLocalView()
        checkForUpdate()
        start()
    }

    /* ---------- The flow ---------- */

    /** Start over: the local page first, then the game behind it when an address is known. */
    private fun start() {
        ui.removeCallbacks(releaseWhenIdle)
        releasedInBackground = false
        val url = serverUrl()
        showLocal("")
        if (url.isEmpty()) {
            blankGame()
            return
        }
        registerLoader(originOf(Uri.parse(url)))
        gameUp = true
        gateSilent = 0
        addLog("app", "Opening $url/game")
        game.loadUrl("$url/game")
    }

    /** What the page in the game view says it is (web/main.mjs and web/bridge/boot.mjs). */
    private fun onGameState(state: String) {
        if (!gameUp) return
        addLog("app", "Game page: $state")
        // The keyboard used for the password must not stay up over the sheet once the game page has taken over.
        if (state == "loading" || state == "live") hideKeyboard()
        when (state) {
            "join", "loading", "live", "other" -> local.visibility = View.GONE
            "closed" -> fail(getString(R.string.error_closed))
            "failed" -> fail(getString(R.string.error_failed))
        }
    }

    private fun fail(message: String) {
        addLog("app", "Failed: $message")
        blankGame()
        showLocal("?state=error&message=" + Uri.encode(message))
    }

    /** Leave the game, so the login is free for the desktop's join page. */
    private fun releaseGame(inBackground: Boolean) {
        addLog("app", if (inBackground) "Left the game: the app is in the background" else "Disconnected")
        blankGame()
        if (inBackground) {
            releasedInBackground = true
            showLocal("")
        } else {
            showLocal("?state=disconnected")
        }
    }

    private fun hideKeyboard() {
        val keyboard = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
        keyboard.hideSoftInputFromWindow(root.windowToken, 0)
    }

    private fun stayAwake(on: Boolean) {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun blankGame() {
        gameUp = false
        stayAwake(false)
        closeGate()
        game.stopLoading()
        game.loadUrl("about:blank")
    }

    private fun showLocal(query: String) {
        local.loadUrl(LOCAL_PAGE + query)
        local.visibility = View.VISIBLE
    }

    /* ---------- The game view ---------- */

    @SuppressLint("SetJavaScriptEnabled")
    private fun setUpGameView() {
        configure(game)
        CookieManager.getInstance().setAcceptCookie(true)
        // The table's music and dice sounds belong on the desktop, not in a pocket.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO)) WebViewCompat.setAudioMuted(game, true)
        game.addJavascriptInterface(Host(fromGame = true), "SheetCompanionHost")
        game.webChromeClient = WebChromeClient()
        game.webViewClient = object : WebViewClient() {

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                // Older WebViews can't add a script at document start, so add it as early as this allows.
                if (loaderHandler == null && url != null && originOf(Uri.parse(url)) == loaderOrigin) {
                    view.evaluateJavascript(loaderJs, null)
                }
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val path = request.url.path ?: return null
                val at = path.indexOf(SHEET_PATH)
                if (at < 0 || originOf(request.url) != loaderOrigin) return null
                return asset(path.substring(at + SHEET_PATH.length))
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val target = request.url
                if (target.scheme != "http" && target.scheme != "https") {
                    openExternal(target.toString())
                    return true
                }
                if (originOf(target) == loaderOrigin) return false
                // The same server answering on https or another port (a redirect from the typed address): follow it.
                if (request.isRedirect && target.host == Uri.parse(loaderOrigin).host) {
                    val prefix = Uri.parse(serverUrl()).path.orEmpty().trimEnd('/')
                    addLog("app", "The game moved to ${originOf(target)}")
                    saveServerUrl(originOf(target) + prefix)
                    ui.post { start() }
                    return true
                }
                // Anything else is a link out of the game: it opens in the phone's browser.
                openExternal(target.toString())
                return true
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame || !gameUp) return
                fail("${getString(R.string.error_unreachable)} (${error.description})")
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (!request.isForMainFrame || !gameUp || response.statusCode < 400) return
                fail("${getString(R.string.error_unreachable)} (error ${response.statusCode})")
            }

            override fun onReceivedHttpAuthRequest(view: WebView, handler: HttpAuthHandler, host: String, realm: String) {
                onGate(handler, host, realm)
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                if (gameUp && error.url != null && originOf(Uri.parse(error.url)) == loaderOrigin) {
                    fail(getString(R.string.error_certificate))
                }
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean = rebuildAfterCrash()
        }
    }

    /* ---------- A username and password in front of the game ---------- */

    /**
     * Some games sit behind a web server that asks for a username and password of its own (HTTP authentication)
     * before anything of Foundry is reached. A browser shows a small window for that, and so does the app. It
     * answers only for the game's own address. This is not the Foundry password, which the app never keeps.
     */
    private fun onGate(handler: HttpAuthHandler, host: String, realm: String) {
        if (!gameUp || host != Uri.parse(loaderOrigin).host) {
            handler.cancel()
            return
        }
        // One window at a time. Requests that arrive while it is open wait: those for the same realm get its answer,
        // and any for another realm are asked about in their own right afterwards.
        if (gateDialog != null) {
            gateWaiting.add(GateRequest(handler, host, realm))
            return
        }
        val key = "$host\n$realm"
        val saved = WebViewDatabase.getInstance(this).getHttpAuthUsernamePassword(host, realm)
        val known = gateMemory[key] ?: saved?.takeIf { it.size == 2 && it[0] != null }?.let { it[0] to it[1].orEmpty() }
        // False once the server has refused, for this request, the details the web view holds for it.
        val untried = handler.useHttpAuthUsernamePassword() && gateSilent < MAX_SILENT_ANSWERS
        if (known != null && untried) {
            gateSilent++
            handler.proceed(known.first, known.second)
            return
        }
        gateMemory.remove(key)
        askGate(handler, host, realm, refused = known != null, user = known?.first.orEmpty())
    }

    private fun askGate(handler: HttpAuthHandler, host: String, realm: String, refused: Boolean, user: String) {
        addLog("app", if (refused) "The address's own login was refused" else "The address asks for a username and password")
        val pad = (20 * resources.displayMetrics.density).toInt()
        val note = TextView(this).apply {
            text = getString(if (refused) R.string.gate_refused else R.string.gate_text, host)
        }
        val name = EditText(this).apply {
            hint = getString(R.string.gate_user)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setSingleLine()
            setText(user)
        }
        val word = EditText(this).apply {
            hint = getString(R.string.gate_password)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine()
        }
        val keep = CheckBox(this).apply {
            text = getString(R.string.gate_remember)
            isChecked = true
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            addView(note)
            addView(name)
            addView(word)
            addView(keep)
        }
        gateWaiting.add(0, GateRequest(handler, host, realm))
        gateKey = "$host\n$realm"
        gateDialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle(R.string.gate_title)
            .setView(box)
            .setCancelable(false)
            .setPositiveButton(R.string.gate_connect) { _, _ ->
                val answer = name.text.toString() to word.text.toString()
                val store = WebViewDatabase.getInstance(this)
                if (keep.isChecked) store.setHttpAuthUsernamePassword(host, realm, answer.first, answer.second)
                else store.clearHttpAuthUsernamePassword()
                gateMemory[gateKey] = answer
                gateSilent = 0
                gateDialog = null
                val waiting = gateWaiting.toList()
                gateWaiting.clear()
                val (same, others) = waiting.partition { it.key == gateKey }
                same.forEach { it.handler.proceed(answer.first, answer.second) }
                // A different realm is a different lock: it never gets this answer, it gets its own question.
                others.forEach { onGate(it.handler, it.host, it.realm) }
            }
            .setNegativeButton(R.string.gate_cancel) { _, _ ->
                gateDialog = null
                closeGate()
                fail(getString(R.string.error_gate))
            }
            .show()
        (if (user.isEmpty()) name else word).requestFocus()
    }

    /** Take the window down without an answer (cancelled, or the app left the game while it was open). */
    private fun closeGate() {
        val dialog = gateDialog
        val waiting = gateWaiting.toList()
        gateDialog = null
        gateWaiting.clear()
        waiting.forEach { try { it.handler.cancel() } catch (err: Exception) { /* the request is already gone */ } }
        try { dialog?.dismiss() } catch (err: Exception) { /* the window is already gone */ }
    }

    /** Add web/loader.js to every page of the game's own address, before the page's scripts. */
    private fun registerLoader(origin: String) {
        if (origin == loaderOrigin && (loaderHandler != null || !canAddAtStart())) return
        loaderHandler?.remove()
        loaderHandler = null
        loaderOrigin = origin
        if (!canAddAtStart()) return
        loaderHandler = try {
            WebViewCompat.addDocumentStartJavaScript(game, loaderJs, setOf(origin))
        } catch (err: IllegalArgumentException) {
            // An address the rule format can't express (rare). Other addresses never load in this view anyway.
            WebViewCompat.addDocumentStartJavaScript(game, loaderJs, setOf("*"))
        }
    }

    private fun canAddAtStart() = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

    /* ---------- The local view ---------- */

    @SuppressLint("SetJavaScriptEnabled")
    private fun setUpLocalView() {
        configure(local)
        local.addJavascriptInterface(Host(fromGame = false), "SheetCompanionHost")
        local.webChromeClient = WebChromeClient()
        local.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (request.url.host != LOCAL_HOST) return null
                return asset(request.url.path.orEmpty().removePrefix("/web/"))
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame || request.url.host == LOCAL_HOST) return false
                openExternal(request.url.toString())
                return true
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean = rebuildAfterCrash()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configure(view: WebView) {
        view.setBackgroundColor(getColor(R.color.night))
        view.overScrollMode = View.OVER_SCROLL_NEVER
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            useWideViewPort = true
            textZoom = 100
            mediaPlaybackRequiresUserGesture = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
        }
    }

    /** The system killed the page's process (usually for memory). Build the screen again instead of crashing. */
    private fun rebuildAfterCrash(): Boolean {
        val now = SystemClock.elapsedRealtime()
        recentCrashes.removeAll { now - it > CRASH_WINDOW_MS }
        recentCrashes.add(now)
        // A page that dies again and again can't be fixed by trying harder: close rather than spin in a pocket.
        ui.post { if (recentCrashes.size > MAX_CRASHES) finish() else recreate() }
        return true
    }

    /** A file of the web half (assets/web), with the content type a module script needs. */
    private fun asset(relative: String): WebResourceResponse {
        val name = relative.trimStart('/')
        val type = TYPES[name.substringAfterLast('.', "")] ?: "application/octet-stream"
        val headers = mapOf("Cache-Control" to "no-store")
        if (name.isEmpty() || name.contains("..")) return missing(headers)
        return try {
            WebResourceResponse(type, "utf-8", 200, "OK", headers, assets.open("web/$name"))
        } catch (err: IOException) {
            missing(headers)
        }
    }

    private fun missing(headers: Map<String, String>) =
        WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, ByteArrayInputStream(ByteArray(0)))

    /* ---------- What the pages can ask of the app (web/host.mjs) ---------- */

    private inner class Host(private val fromGame: Boolean) {

        @JavascriptInterface
        fun getSnapshot(): String = try { snapshotFile().readText() } catch (err: IOException) { "" }

        @JavascriptInterface
        fun saveSnapshot(json: String) {
            if (!fromGame || json.length > MAX_SNAPSHOT) return
            try { snapshotFile().writeText(json) } catch (err: IOException) { addLog("app", "Could not save the sheet: ${err.message}") }
        }

        @JavascriptInterface
        fun getServerUrl(): String = serverUrl()

        /** Only the app's own setup page may name a game. The game's pages may only forget it ("Change game"). */
        @JavascriptInterface
        fun getLastServerUrl(): String = prefs.getString("lastServerUrl", "").orEmpty()

        @JavascriptInterface
        fun setServerUrl(url: String) {
            if (url.isEmpty()) saveServerUrl("")
            else if (!fromGame && (url.startsWith("http://") || url.startsWith("https://"))) saveServerUrl(url.trimEnd('/'))
        }

        @JavascriptInterface
        fun gameState(state: String) {
            if (fromGame) ui.post { onGameState(state) }
        }

        @JavascriptInterface
        fun log(line: String) = addLine(line.take(2000))

        @JavascriptInterface
        fun getLog(): String = synchronized(logLines) { logLines.joinToString("\n") }

        @JavascriptInterface
        fun copyText(text: String) {
            ui.post {
                val clipboard = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText(getString(R.string.app_name), text))
            }
        }

        @JavascriptInterface
        fun openExternal(url: String) {
            if (url.startsWith("http://") || url.startsWith("https://")) ui.post { this@MainActivity.openExternal(url) }
        }

        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun getUpdateUrl(): String = updateUrl

        @JavascriptInterface
        fun reload() {
            ui.post { start() }
        }

        @JavascriptInterface
        fun disconnect() {
            ui.post { releaseGame(inBackground = false) }
        }

        /** The Encounter page asks for the screen to stay on while it shows a running combat. */
        @JavascriptInterface
        fun keepAwake(on: Boolean) {
            if (fromGame) ui.post { stayAwake(on && gameUp) }
        }
    }

    private fun serverUrl(): String = prefs.getString("serverUrl", "").orEmpty()

    private fun saveServerUrl(url: String) {
        val old = serverUrl()
        if (url != old) {
            snapshotFile().delete() // the last-known sheet belongs to the old game
            // So does a saved username and password for the old address's own login.
            WebViewDatabase.getInstance(this).clearHttpAuthUsernamePassword()
            gateMemory.clear()
        }
        val edit = prefs.edit().putString("serverUrl", url)
        if (old.isNotEmpty()) edit.putString("lastServerUrl", old) // offered again on the setup page
        edit.apply()
    }

    private fun snapshotFile() = File(filesDir, "snapshot.json")

    private fun openExternal(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (err: Exception) {
            addLog("app", "Nothing on this phone can open $url")
        }
    }

    private fun addLog(source: String, text: String) =
        addLine("${SimpleDateFormat("HH:mm:ss", Locale.UK).format(Date())} $source $text")

    private fun addLine(line: String) {
        synchronized(logLines) {
            logLines.addLast(line)
            while (logLines.size > MAX_LOG_LINES) logLines.removeFirst()
        }
    }

    /* ---------- Coming and going ---------- */

    override fun onStart() {
        super.onStart()
        ui.removeCallbacks(releaseWhenIdle)
        val away = if (stoppedAt > 0) SystemClock.elapsedRealtime() - stoppedAt else 0
        stoppedAt = 0
        // After a long time away the game's connection is gone or stale, so load it fresh.
        if (releasedInBackground || (gameUp && away > IDLE_MS)) start()
    }

    override fun onStop() {
        super.onStop()
        CookieManager.getInstance().flush()
        stoppedAt = SystemClock.elapsedRealtime()
        // Don't hold the login from a pocket: let go of the game shortly after the app leaves the screen.
        if (gameUp) ui.postDelayed(releaseWhenIdle, IDLE_MS)
    }

    override fun onDestroy() {
        ui.removeCallbacksAndMessages(null)
        closeGate()
        root.removeAllViews()
        game.destroy()
        local.destroy()
        super.onDestroy()
    }

    /** Back closes what is open on the sheet (a panel, a roll window). With nothing open, the app steps aside. */
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val onLocal = local.visibility == View.VISIBLE
        val view = if (onLocal) local else game
        val call = if (onLocal) "globalThis.sheetCompanionLocal?.back?.()" else "globalThis.__sheetCompanion?.back?.()"
        view.evaluateJavascript("(function(){try{return !!($call)}catch(e){return false}})()") { handled ->
            if (handled != "true") moveTaskToBack(true)
        }
    }

    /* ---------- Updates ---------- */

    /** Ask GitHub for the newest release once per start. The sheet's More page offers the download when there is one. */
    private fun checkForUpdate() {
        thread(name = "update-check", isDaemon = true) {
            try {
                val connection = URL(RELEASE_API).openConnection() as HttpURLConnection
                connection.connectTimeout = 8000
                connection.readTimeout = 8000
                connection.setRequestProperty("Accept", "application/vnd.github+json")
                connection.setRequestProperty("User-Agent", "sheet-companion-app")
                try {
                    if (connection.responseCode != 200) return@thread
                    val release = JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
                    val latest = release.optString("tag_name").removePrefix("v")
                    if (!isNewer(latest, BuildConfig.VERSION_NAME)) return@thread
                    var url = release.optString("html_url")
                    val files = release.optJSONArray("assets")
                    for (i in 0 until (files?.length() ?: 0)) {
                        val file = files!!.getJSONObject(i)
                        if (file.optString("name") == APK_NAME) url = file.optString("browser_download_url", url)
                    }
                    if (url.startsWith("https://github.com/")) updateUrl = url
                    addLog("app", "Update available: $latest")
                } finally {
                    connection.disconnect()
                }
            } catch (err: Exception) {
                addLog("app", "Update check failed: ${err.message}")
            }
        }
    }

    companion object {
        private const val LOCAL_HOST = "appassets.androidplatform.net"
        private const val LOCAL_PAGE = "https://$LOCAL_HOST/web/local.html"
        private const val SHEET_PATH = "/__sheet_companion__/"
        private const val RELEASE_API = "https://api.github.com/repos/graindotpy/foundry-sheet-companion/releases/latest"
        private const val APK_NAME = "sheet-companion.apk"
        /**
         * How long the game is kept after the app leaves the screen. Android freezes a background app within about
         * ten seconds, and a frozen app can neither run a timer nor close its connection, so this has to be short.
         */
        private const val IDLE_MS = 5_000L
        private const val MAX_LOG_LINES = 300
        private const val MAX_SNAPSHOT = 4_000_000
        private const val MAX_CRASHES = 3
        private const val MAX_SILENT_ANSWERS = 100
        private const val CRASH_WINDOW_MS = 60_000L
        private val recentCrashes = mutableListOf<Long>()

        private val TYPES = mapOf(
            "mjs" to "text/javascript", "js" to "text/javascript", "css" to "text/css", "html" to "text/html",
            "json" to "application/json", "svg" to "image/svg+xml", "png" to "image/png", "webp" to "image/webp"
        )

        /** "https://example.com:8443/foundry/game" gives "https://example.com:8443". */
        fun originOf(uri: Uri): String = "${uri.scheme}://${uri.encodedAuthority.orEmpty()}"

        /** True when dotted version [candidate] is higher than [current] ("0.2.14" against "0.1.30"). */
        fun isNewer(candidate: String, current: String): Boolean {
            val a = candidate.split('.').map { it.toIntOrNull() ?: return false }
            val b = current.split('.').map { it.toIntOrNull() ?: 0 }
            for (i in 0 until maxOf(a.size, b.size)) {
                val x = a.getOrElse(i) { 0 }
                val y = b.getOrElse(i) { 0 }
                if (x != y) return x > y
            }
            return false
        }
    }
}
