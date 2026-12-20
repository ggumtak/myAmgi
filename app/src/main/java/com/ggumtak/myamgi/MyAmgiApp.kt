package com.ggumtak.myamgi

import android.app.Application
import com.ggumtak.myamgi.engine.AndroidEngine
import com.ggumtak.myamgi.engine.AnkiEngine
import com.ggumtak.myamgi.host.AndroidAssetSource
import com.ggumtak.myamgi.host.AndroidPlatform
import com.ggumtak.myamgi.host.HostServer
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File

class MyAmgiApp : Application() {
    val uiReconciled = CompletableDeferred<Unit>()
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    lateinit var hostPlatform: AndroidPlatform
        private set

    @Volatile
    var hostServer: HostServer? = null
        private set

    @Volatile
    var hostStartError: Throwable? = null
        private set

    override fun onCreate() {
        super.onCreate()
        AndroidEngine.install(this)

        hostPlatform = AndroidPlatform(this)
        ensureHostServer()

        appScope.launch(Dispatchers.IO) {
            // Load librsdroid.so and warm the collection off the main thread;
            // on failure the error resurfaces via collection.status / RPC.
            runCatching { AnkiEngine.ensureNativeLoaded() }
            runCatching { AnkiEngine.ensureOpen() }
        }
    }

    @Synchronized
    fun ensureHostServer(): HostServer? {
        hostServer?.let { return it }
        return try {
            val uiOtaDir = File(filesDir, "ui-ota")
            val hostDataDir = File(filesDir, "host_data")
            val collectionDir = AndroidEngine.collectionDir(this)
            fun startOnPort(port: Int): HostServer {
                val candidate = HostServer(
                    uiBuiltIn = AndroidAssetSource(assets, "ui/"),
                    uiOtaDir = uiOtaDir,
                    ankiAssets = AndroidAssetSource(assets, "backend/"),
                    dataDir = hostDataDir,
                    platform = hostPlatform,
                    port = port,
                    collectionDir = collectionDir,
                    nativeBuild = BuildConfig.VERSION_CODE,
                    managedOta = { hostPlatform.updates.selection() }
                )
                return try {
                    candidate.start()
                } catch (t: Throwable) {
                    runCatching { candidate.stop() }
                    throw t
                }
            }
            // Prefer a stable loopback port so WebView preserves its V8 Code Cache
            // and HTTP cache across cold starts, falling back to an ephemeral port if unavailable.
            val server = try {
                startOnPort(PREFERRED_PORT)
            } catch (_: Throwable) {
                startOnPort(0)
            }
            appScope.launch {
                try {
                    hostPlatform.updates.reconcile(server.ui.builtInVersion, BuildConfig.VERSION_CODE)
                } finally {
                    uiReconciled.complete(Unit)
                }
            }
            hostPlatform.serverRef = server
            hostServer = server
            hostStartError = null
            server
        } catch (t: Throwable) {
            hostStartError = t
            null
        }
    }

    companion object {
        private const val PREFERRED_PORT = 47123
    }

    override fun onTerminate() {
        runCatching { hostPlatform.shutdown() }
        runCatching { hostServer?.stop() }
        runCatching { AnkiEngine.closeAll() }
        super.onTerminate()
    }
}
