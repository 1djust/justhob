package com.propertystack.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class AppUpdateDownloadService : Service() {
    companion object {
        const val ACTION_START = "com.propertystack.mobile.action.START_UPDATE_DOWNLOAD"
        const val ACTION_CANCEL = "com.propertystack.mobile.action.CANCEL_UPDATE_DOWNLOAD"

        const val EXTRA_URL = "url"
        const val EXTRA_VERSION = "version"
        const val EXTRA_BUILD_NUMBER = "buildNumber"
        const val EXTRA_SHA256 = "sha256"

        private const val CHANNEL_ID = "app_update_downloads"
        private const val NOTIF_ID = 4102
        private const val NOTIF_READY_ID = 4103
        private const val UPDATES_SUBDIR = "app_updates"
        private const val MAX_ATTEMPTS = 4
        private const val MAX_REDIRECTS = 5
        private const val BUFFER_SIZE = 32 * 1024
        private const val NOTIFY_INTERVAL_MS = 300L

        private val ALLOWED_HOSTS = setOf(
            "propertystack.vercel.app",
            "justhob.vercel.app",
            "github.com",
            "objects.githubusercontent.com",
        )
        private val SHA256_REGEX = Regex("^[a-fA-F0-9]{64}$")
        private val CONTENT_RANGE_TOTAL_REGEX = Regex("""bytes\s+\d+-\d+/(\d+)""", RegexOption.IGNORE_CASE)

        private val mainHandler = Handler(Looper.getMainLooper())
        private val listeners = CopyOnWriteArraySet<(Map<String, Any?>) -> Unit>()

        @Volatile
        private var currentState: Map<String, Any?> = mapOf("status" to "idle")

        @Volatile
        private var activeKey: String? = null

        fun addListener(listener: (Map<String, Any?>) -> Unit) {
            listeners.add(listener)
        }

        fun removeListener(listener: (Map<String, Any?>) -> Unit) {
            listeners.remove(listener)
        }

        fun getCurrentSnapshot(): Map<String, Any?> = currentState

        private fun publishState(snapshot: Map<String, Any?>) {
            currentState = snapshot
            mainHandler.post {
                for (listener in listeners) {
                    listener(snapshot)
                }
            }
        }

        fun isTrustedDownloadUrl(rawUrl: String): Boolean {
            return try {
                val uri = URI(rawUrl.trim())
                uri.scheme?.lowercase(Locale.US) == "https" &&
                    uri.host != null &&
                    ALLOWED_HOSTS.contains(uri.host.lowercase(Locale.US))
            } catch (_: Exception) {
                false
            }
        }

        fun sanitizeVersion(version: String): String {
            return version
                .replace("..", "_")
                .replace(Regex("[^0-9a-zA-Z._-]"), "_")
                .replace(Regex("_+"), "_")
        }

        private fun isValidSha256(value: String?): Boolean {
            if (value == null) return false
            return SHA256_REGEX.matches(value.trim())
        }

        private fun updatesDir(context: Context): File {
            val dir = File(context.cacheDir, UPDATES_SUBDIR)
            if (!dir.exists()) {
                dir.mkdirs()
            }
            return dir
        }

        private fun finalApkFile(context: Context, version: String, buildNumber: Int): File {
            val safeVersion = sanitizeVersion(version)
            return File(updatesDir(context), "propertystack-$safeVersion-$buildNumber.apk")
        }

        private fun partApkFile(context: Context, version: String, buildNumber: Int): File {
            val safeVersion = sanitizeVersion(version)
            return File(updatesDir(context), "propertystack-$safeVersion-$buildNumber.apk.part")
        }

        private fun isConfinedToUpdatesDir(context: Context, file: File): Boolean {
            return try {
                val canonicalDir = File(context.cacheDir, UPDATES_SUBDIR).canonicalPath + File.separator
                file.canonicalPath.startsWith(canonicalDir)
            } catch (_: Exception) {
                false
            }
        }

        private fun hasApkMagicBytes(file: File): Boolean {
            if (!file.exists() || file.length() <= 4L) return false
            return try {
                FileInputStream(file).use { input ->
                    val header = ByteArray(2)
                    input.read(header) == 2 &&
                        header[0] == 0x50.toByte() &&
                        header[1] == 0x4B.toByte()
                }
            } catch (_: Exception) {
                false
            }
        }

        private fun verifySha256(file: File, expectedSha256: String): Boolean {
            return try {
                val digest = MessageDigest.getInstance("SHA-256")
                FileInputStream(file).use { input ->
                    val buffer = ByteArray(BUFFER_SIZE)
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        digest.update(buffer, 0, read)
                    }
                }
                val hex = digest.digest().joinToString("") { "%02x".format(it) }
                hex.equals(expectedSha256.trim(), ignoreCase = true)
            } catch (_: Exception) {
                false
            }
        }

        fun queryState(
            context: Context,
            version: String,
            buildNumber: Int,
            expectedSha256: String?,
        ): Map<String, Any?> {
            val snapshot = currentState
            val snapStatus = snapshot["status"] as? String ?: "idle"
            val snapVersion = snapshot["version"] as? String
            val snapBuild = snapshot["buildNumber"] as? Int
            if (snapVersion == version && snapBuild == buildNumber) {
                if (snapStatus == "downloading" || snapStatus == "verifying" || snapStatus == "error") {
                    return snapshot
                }
                if (snapStatus == "completed") {
                    val path = snapshot["filePath"] as? String
                    if (!path.isNullOrBlank() && File(path).exists()) {
                        return snapshot
                    }
                }
            }

            val finalFile = finalApkFile(context, version, buildNumber)
            if (isConfinedToUpdatesDir(context, finalFile) && finalFile.exists()) {
                val normalizedSha = if (isValidSha256(expectedSha256)) expectedSha256!!.trim().lowercase(Locale.US) else null
                val valid = hasApkMagicBytes(finalFile) &&
                    (normalizedSha == null || verifySha256(finalFile, normalizedSha))
                if (valid) {
                    val size = finalFile.length()
                    return mapOf(
                        "status" to "completed",
                        "version" to version,
                        "buildNumber" to buildNumber,
                        "receivedBytes" to size,
                        "totalBytes" to size,
                        "filePath" to finalFile.absolutePath,
                    )
                }
            }

            val partFile = partApkFile(context, version, buildNumber)
            val savedBytes = if (isConfinedToUpdatesDir(context, partFile) && partFile.exists()) {
                partFile.length()
            } else {
                0L
            }
            return mapOf(
                "status" to "idle",
                "version" to version,
                "buildNumber" to buildNumber,
                "receivedBytes" to savedBytes,
                "totalBytes" to 0L,
            )
        }
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val cancelled = AtomicBoolean(false)
    private lateinit var notificationManager: NotificationManager

    override fun onCreate() {
        super.onCreate()
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        ensureNotificationChannel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        executor.shutdownNow()
        super.onDestroy()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CANCEL -> {
                cancelled.set(true)
                val snap = currentState
                val ver = snap["version"] as? String
                val build = snap["buildNumber"] as? Int
                if (!ver.isNullOrBlank() && build != null) {
                    safeDelete(partApkFile(this, ver, build))
                }
                activeKey = null
                publishState(
                    mapOf(
                        "status" to "idle",
                        "version" to ver,
                        "buildNumber" to build,
                        "receivedBytes" to 0L,
                        "totalBytes" to 0L,
                    ),
                )
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                notificationManager.cancel(NOTIF_ID)
                stopSelf()
                return START_NOT_STICKY
            }

            ACTION_START -> {
                val url = intent.getStringExtra(EXTRA_URL)?.trim() ?: ""
                val version = intent.getStringExtra(EXTRA_VERSION)?.trim() ?: "update"
                val buildNumber = intent.getIntExtra(EXTRA_BUILD_NUMBER, 0)
                val rawSha = intent.getStringExtra(EXTRA_SHA256)
                val expectedSha = if (isValidSha256(rawSha)) rawSha!!.trim().lowercase(Locale.US) else null

                if (!isTrustedDownloadUrl(url)) {
                    startForegroundCompat(
                        buildProgressNotification(version, 0L, 0L, indeterminate = true),
                    )
                    publishState(
                        mapOf(
                            "status" to "error",
                            "version" to version,
                            "buildNumber" to buildNumber,
                            "receivedBytes" to 0L,
                            "totalBytes" to 0L,
                            "errorMessage" to "Update download source is not trusted. Please update from the official PropertyStack website.",
                        ),
                    )
                    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    return START_NOT_STICKY
                }

                val key = "$version+$buildNumber"
                val statusNow = currentState["status"] as? String
                if (activeKey == key && (statusNow == "downloading" || statusNow == "verifying")) {
                    // Already running for this exact release; avoid duplicate downloads
                    return START_NOT_STICKY
                }

                cancelled.set(false)
                activeKey = key
                notificationManager.cancel(NOTIF_READY_ID)
                startForegroundCompat(
                    buildProgressNotification(version, 0L, 0L, indeterminate = true),
                )

                executor.execute {
                    runDownload(url, version, buildNumber, expectedSha)
                }
                return START_NOT_STICKY
            }

            else -> {
                stopSelf()
                return START_NOT_STICKY
            }
        }
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                NOTIF_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(NOTIF_ID, notification)
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "App Updates",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Shows progress while downloading PropertyStack updates."
                setShowBadge(false)
            }
            notificationManager.createNotificationChannel(channel)
        }
    }

    private fun openAppPendingIntent(): PendingIntent {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getActivity(this, 1001, launchIntent, piFlags)
    }

    private fun readyNotificationPendingIntent(apkFile: File): PendingIntent {
        val canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            packageManager.canRequestPackageInstalls()
        val intent = if (canInstall && isConfinedToUpdatesDir(this, apkFile) && apkFile.exists()) {
            try {
                val contentUri = FileProvider.getUriForFile(
                    this,
                    "${applicationContext.packageName}.update_provider",
                    apkFile,
                )
                Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(contentUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            } catch (_: Exception) {
                Intent(this, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
            }
        } else {
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
        }

        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getActivity(this, 1002, intent, piFlags)
    }

    private fun formatMb(bytes: Long): String {
        return String.format(Locale.US, "%.1f", bytes.toDouble() / (1024.0 * 1024.0))
    }

    private fun buildProgressNotification(
        version: String,
        receivedBytes: Long,
        totalBytes: Long,
        indeterminate: Boolean,
        customText: String? = null,
    ): Notification {
        val title = "Downloading PropertyStack $version"
        val contentText = customText ?: when {
            !indeterminate && totalBytes > 0L -> {
                val pct = ((receivedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
                "$pct% • ${formatMb(receivedBytes)} / ${formatMb(totalBytes)} MB"
            }
            receivedBytes > 0L -> "${formatMb(receivedBytes)} MB downloaded"
            else -> "Starting download..."
        }
        val progressMax = if (!indeterminate && totalBytes > 0L) 100 else 0
        val progressVal = if (!indeterminate && totalBytes > 0L) {
            ((receivedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
        } else {
            0
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText(contentText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setProgress(progressMax, progressVal, indeterminate)
            .setContentIntent(openAppPendingIntent())
            .build()
    }

    private fun postReadyNotification(version: String, apkFile: File) {
        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("PropertyStack $version ready to install")
            .setContentText("Tap to finish updating.")
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(readyNotificationPendingIntent(apkFile))
            .build()
        notificationManager.notify(NOTIF_READY_ID, notif)
    }

    private fun postPausedNotification(version: String) {
        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle("Update download paused")
            .setContentText("Open PropertyStack to resume downloading $version.")
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openAppPendingIntent())
            .build()
        notificationManager.notify(NOTIF_READY_ID, notif)
    }

    private fun openConnectionFollowingRedirects(rawUrl: String, rangeStart: Long): HttpURLConnection {
        var currentUrl = rawUrl
        for (i in 0 until MAX_REDIRECTS) {
            if (!isTrustedDownloadUrl(currentUrl)) {
                throw IOException("Redirect target is not a trusted host.")
            }
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 20_000
                readTimeout = 30_000
                useCaches = false
                setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate")
                if (rangeStart > 0L) {
                    setRequestProperty("Range", "bytes=$rangeStart-")
                }
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                if (location.isNullOrBlank()) {
                    throw IOException("Redirect response missing Location header.")
                }
                currentUrl = URI(currentUrl).resolve(location).toString()
                continue
            }
            return conn
        }
        throw IOException("Too many redirects while downloading update.")
    }

    private fun runDownload(
        url: String,
        version: String,
        buildNumber: Int,
        expectedSha256: String?,
    ) {
        val finalFile = finalApkFile(this, version, buildNumber)
        val partFile = partApkFile(this, version, buildNumber)

        try {
            if (!isConfinedToUpdatesDir(this, finalFile) || !isConfinedToUpdatesDir(this, partFile)) {
                failDownload(version, buildNumber, 0L, 0L, "Invalid update storage path.", deletePart = true)
                return
            }

            // Reuse already-verified APK if present
            if (finalFile.exists()) {
                val cachedValid = hasApkMagicBytes(finalFile) &&
                    (expectedSha256 == null || verifySha256(finalFile, expectedSha256))
                if (cachedValid) {
                    val size = finalFile.length()
                    publishState(
                        mapOf(
                            "status" to "completed",
                            "version" to version,
                            "buildNumber" to buildNumber,
                            "receivedBytes" to size,
                            "totalBytes" to size,
                            "filePath" to finalFile.absolutePath,
                        ),
                    )
                    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                    postReadyNotification(version, finalFile)
                    return
                }
                safeDelete(finalFile)
            }

            var receivedBytes = if (partFile.exists()) partFile.length() else 0L
            var totalBytes = 0L
            var lastNotifyAt = 0L

            publishState(
                mapOf(
                    "status" to "downloading",
                    "version" to version,
                    "buildNumber" to buildNumber,
                    "receivedBytes" to receivedBytes,
                    "totalBytes" to totalBytes,
                ),
            )

            var downloadCompleted = false
            var lastIoError: IOException? = null

            for (attempt in 1..MAX_ATTEMPTS) {
                if (cancelled.get()) return
                var conn: HttpURLConnection? = null
                try {
                    val existingLength = if (partFile.exists()) partFile.length() else 0L
                    conn = openConnectionFollowingRedirects(url, existingLength)
                    val code = conn.responseCode

                    if (code == HttpURLConnection.HTTP_PARTIAL /* 206 */) {
                        val contentRange = conn.getHeaderField("Content-Range")
                        totalBytes = parseTotalFromContentRange(contentRange)
                            ?: run {
                                val cl = conn.contentLengthLong
                                if (cl > 0L) existingLength + cl else 0L
                            }
                        receivedBytes = existingLength
                        downloadStreamToFile(conn, partFile, append = true) { written ->
                            receivedBytes = existingLength + written
                            val now = SystemClock.elapsedRealtime()
                            if (now - lastNotifyAt >= NOTIFY_INTERVAL_MS || (totalBytes > 0L && receivedBytes >= totalBytes)) {
                                lastNotifyAt = now
                                publishState(
                                    mapOf(
                                        "status" to "downloading",
                                        "version" to version,
                                        "buildNumber" to buildNumber,
                                        "receivedBytes" to receivedBytes,
                                        "totalBytes" to totalBytes,
                                    ),
                                )
                                notificationManager.notify(
                                    NOTIF_ID,
                                    buildProgressNotification(
                                        version,
                                        receivedBytes,
                                        totalBytes,
                                        indeterminate = totalBytes <= 0L,
                                    ),
                                )
                            }
                        }
                        downloadCompleted = !cancelled.get()
                        break
                    } else if (code == HttpURLConnection.HTTP_OK /* 200 */) {
                        val cl = conn.contentLengthLong
                        totalBytes = if (cl > 0L) cl else 0L
                        receivedBytes = 0L
                        downloadStreamToFile(conn, partFile, append = false) { written ->
                            receivedBytes = written
                            val now = SystemClock.elapsedRealtime()
                            if (now - lastNotifyAt >= NOTIFY_INTERVAL_MS || (totalBytes > 0L && receivedBytes >= totalBytes)) {
                                lastNotifyAt = now
                                publishState(
                                    mapOf(
                                        "status" to "downloading",
                                        "version" to version,
                                        "buildNumber" to buildNumber,
                                        "receivedBytes" to receivedBytes,
                                        "totalBytes" to totalBytes,
                                    ),
                                )
                                notificationManager.notify(
                                    NOTIF_ID,
                                    buildProgressNotification(
                                        version,
                                        receivedBytes,
                                        totalBytes,
                                        indeterminate = totalBytes <= 0L,
                                    ),
                                )
                            }
                        }
                        downloadCompleted = !cancelled.get()
                        break
                    } else if (code == 416 /* Range Not Satisfiable */) {
                        // Partial file may already be complete or mismatched; reset and retry from 0
                        safeDelete(partFile)
                        receivedBytes = 0L
                        totalBytes = 0L
                        lastIoError = IOException("HTTP 416 range reset")
                        continue
                    } else {
                        throw IOException("HTTP $code while downloading update.")
                    }
                } catch (e: IOException) {
                    if (cancelled.get()) return
                    lastIoError = e
                    if (attempt < MAX_ATTEMPTS) {
                        notificationManager.notify(
                            NOTIF_ID,
                            buildProgressNotification(
                                version,
                                receivedBytes,
                                totalBytes,
                                indeterminate = true,
                                customText = "Connection interrupted — resuming...",
                            ),
                        )
                        try {
                            Thread.sleep(attempt * 2000L)
                        } catch (_: InterruptedException) {
                            return
                        }
                    }
                } finally {
                    conn?.disconnect()
                }
            }

            if (cancelled.get()) return

            if (!downloadCompleted) {
                val msg = if (lastIoError?.message?.contains("trusted", ignoreCase = true) == true) {
                    "Update download source is not trusted. Please update from the official PropertyStack website."
                } else {
                    "Download paused due to a network error. Tap Retry Download to resume where it stopped."
                }
                failDownload(version, buildNumber, receivedBytes, totalBytes, msg, deletePart = false)
                return
            }

            // Transition to verification phase
            publishState(
                mapOf(
                    "status" to "verifying",
                    "version" to version,
                    "buildNumber" to buildNumber,
                    "receivedBytes" to receivedBytes,
                    "totalBytes" to if (totalBytes > 0L) totalBytes else receivedBytes,
                ),
            )
            notificationManager.notify(
                NOTIF_ID,
                buildProgressNotification(
                    version,
                    receivedBytes,
                    totalBytes,
                    indeterminate = true,
                    customText = "Verifying update package...",
                ),
            )

            if (!hasApkMagicBytes(partFile)) {
                failDownload(
                    version,
                    buildNumber,
                    receivedBytes,
                    totalBytes,
                    "Downloaded file is not a valid Android update package.",
                    deletePart = true,
                )
                return
            }

            if (expectedSha256 != null && !verifySha256(partFile, expectedSha256)) {
                failDownload(
                    version,
                    buildNumber,
                    receivedBytes,
                    totalBytes,
                    "Downloaded update failed security verification. Please try again.",
                    deletePart = true,
                )
                return
            }

            safeDelete(finalFile)
            val moved = partFile.renameTo(finalFile)
            if (!moved) {
                partFile.copyTo(finalFile, overwrite = true)
                safeDelete(partFile)
            }

            val finalSize = finalFile.length()
            publishState(
                mapOf(
                    "status" to "completed",
                    "version" to version,
                    "buildNumber" to buildNumber,
                    "receivedBytes" to finalSize,
                    "totalBytes" to finalSize,
                    "filePath" to finalFile.absolutePath,
                ),
            )
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            postReadyNotification(version, finalFile)
        } catch (e: Exception) {
            if (!cancelled.get()) {
                failDownload(
                    version,
                    buildNumber,
                    if (partFile.exists()) partFile.length() else 0L,
                    0L,
                    "Something went wrong while downloading the update. Tap Retry Download to resume.",
                    deletePart = false,
                )
            }
        } finally {
            activeKey = null
            stopSelf()
        }
    }

    private fun downloadStreamToFile(
        conn: HttpURLConnection,
        destFile: File,
        append: Boolean,
        onBytesWritten: (Long) -> Unit,
    ) {
        var totalWritten = 0L
        conn.inputStream.use { input ->
            FileOutputStream(destFile, append).use { output ->
                val buffer = ByteArray(BUFFER_SIZE)
                while (!cancelled.get()) {
                    val read = input.read(buffer)
                    if (read == -1) break
                    output.write(buffer, 0, read)
                    totalWritten += read
                    onBytesWritten(totalWritten)
                }
                output.flush()
            }
        }
    }

    private fun parseTotalFromContentRange(header: String?): Long? {
        if (header.isNullOrBlank()) return null
        val match = CONTENT_RANGE_TOTAL_REGEX.find(header) ?: return null
        return match.groupValues.getOrNull(1)?.toLongOrNull()
    }

    private fun failDownload(
        version: String,
        buildNumber: Int,
        receivedBytes: Long,
        totalBytes: Long,
        errorMessage: String,
        deletePart: Boolean,
    ) {
        if (deletePart) {
            safeDelete(partApkFile(this, version, buildNumber))
        }
        publishState(
            mapOf(
                "status" to "error",
                "version" to version,
                "buildNumber" to buildNumber,
                "receivedBytes" to receivedBytes,
                "totalBytes" to totalBytes,
                "errorMessage" to errorMessage,
            ),
        )
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        postPausedNotification(version)
    }

    private fun safeDelete(file: File) {
        try {
            if (file.exists()) {
                file.delete()
            }
        } catch (_: Exception) {
            // Best-effort cleanup
        }
    }
}
