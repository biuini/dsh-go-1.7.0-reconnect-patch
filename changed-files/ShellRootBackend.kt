package io.github.ccch1mneyyy.dsh_app.phone.shell

import android.content.Context
import java.io.File

/**
 * KernelSU / Magisk root backend. It never keeps a daemon: each connection is
 * one `su -c app_process` host, and the host exits when its stdin closes.
 */
internal class ShellRootBackend(private val context: Context, private val onChanged: () -> Unit) {
    private val guard = Any()
    @Volatile private var channel: ShellLink? = null

    /** File lookup only; status refresh must not trigger a root prompt. */
    fun status(): Map<String, Any?> = mapOf("available" to (suBinary() != null))

    fun connect(wanted: () -> Boolean): ShellConnection {
        val su = suBinary() ?: return ShellConnection(errorCode = "rootMissing")
        synchronized(guard) { channel?.takeIf { it.alive() }?.let { return ShellConnection(it) } }
        if (!wanted()) return ShellConnection(errorCode = "cancelled")
        val info = context.applicationInfo
        val classpath = (listOf(info.sourceDir) + info.splitSourceDirs.orEmpty()).joinToString(":")
        if (classpath.isBlank() || '\u0000' in classpath) return ShellConnection(errorCode = "invalidArguments")
        val quoted = "'" + classpath.replace("'", "'\\''") + "'"
        // CLASSPATH is the only environment the host needs; uid 0 is verified by probe().
        val command = "CLASSPATH=$quoted exec /system/bin/app_process /system/bin " +
            AndroidShellMain::class.java.name
        val process = try {
            ProcessBuilder(su, "-c", command).redirectErrorStream(false).start()
        } catch (_: Exception) {
            return ShellConnection(errorCode = "rootDenied")
        }
        // The control channel is stdout only; drain stderr so a chatty su cannot block the host.
        Thread({
            runCatching { while (process.errorStream.read() >= 0) { } }
        }, "dsh-shell-root-stderr").apply { isDaemon = true; start() }
        var candidate: ShellLink? = null
        return try {
            val link = ShellLink.streams(
                backend = "root",
                input = process.inputStream,
                output = process.outputStream,
                transportAlive = { process.isAlive },
                retire = { runCatching { process.destroyForcibly() } },
            )
            candidate = link
            if (!wanted()) {
                link.close()
                return ShellConnection(errorCode = "cancelled")
            }
            // A denied prompt or a failed app_process exits before the magic frame.
            if (!link.probe()) {
                link.close()
                return ShellConnection(errorCode = "rootDenied")
            }
            synchronized(guard) {
                if (!wanted()) {
                    link.close()
                    return ShellConnection(errorCode = "cancelled")
                }
                channel?.close()
                channel = link
                ShellConnection(link)
            }
        } catch (_: Exception) {
            candidate?.close()
            runCatching { process.destroyForcibly() }
            ShellConnection(errorCode = "rootDenied")
        } finally {
            onChanged()
        }
    }

    fun disconnect() {
        synchronized(guard) { channel?.close(); channel = null }
    }

    private fun suBinary(): String? {
        val candidates = buildList {
            add("/system/bin/su")
            add("/system/xbin/su")
            add("/sbin/su")
            add("/debug_ramdisk/su")
            System.getenv("PATH")?.split(':')?.forEach { add("$it/su") }
        }
        return candidates.firstOrNull { path -> runCatching { File(path).let { it.isFile && it.canExecute() } }.getOrDefault(false) }
    }
}
