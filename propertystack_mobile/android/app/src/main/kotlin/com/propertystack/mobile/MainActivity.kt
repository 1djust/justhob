package com.propertystack.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.io.File

class MainActivity : FlutterFragmentActivity() {
    companion object {
        private const val UPDATER_CHANNEL = "com.propertystack.mobile/app_updater"
        private const val UPDATER_EVENTS_CHANNEL = "com.propertystack.mobile/app_updater_events"
        private const val NOTIF_PERMISSION_REQUEST_CODE = 9042
    }

    private var downloadEventListener: ((Map<String, Any?>) -> Unit)? = null

    override fun onDestroy() {
        downloadEventListener?.let { AppUpdateDownloadService.removeListener(it) }
        downloadEventListener = null
        super.onDestroy()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        EventChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            UPDATER_EVENTS_CHANNEL,
        ).setStreamHandler(object : EventChannel.StreamHandler {
            override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                if (events == null) return
                val listener: (Map<String, Any?>) -> Unit = { snapshot ->
                    events.success(snapshot)
                }
                downloadEventListener = listener
                AppUpdateDownloadService.addListener(listener)
                val current = AppUpdateDownloadService.getCurrentSnapshot()
                if (current["status"] != "idle") {
                    events.success(current)
                }
            }

            override fun onCancel(arguments: Any?) {
                downloadEventListener?.let { AppUpdateDownloadService.removeListener(it) }
                downloadEventListener = null
            }
        })

        MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            UPDATER_CHANNEL,
        ).setMethodCallHandler { call, result ->
            when (call.method) {
                "canRequestPackageInstalls" -> {
                    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                        packageManager.canRequestPackageInstalls()
                    result.success(allowed)
                }

                "openInstallPermissionSettings" -> {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                        result.success(true)
                        return@setMethodCallHandler
                    }
                    try {
                        val intent = Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:${applicationContext.packageName}"),
                        ).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(intent)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error(
                            "PERMISSION_SETTINGS_ERROR",
                            e.message ?: "Unable to open install permission settings.",
                            null,
                        )
                    }
                }

                "installApk" -> {
                    val filePath = call.argument<String>("filePath")
                    if (filePath.isNullOrBlank()) {
                        result.error("INSTALL_ERROR", "Missing APK file path.", null)
                        return@setMethodCallHandler
                    }

                    try {
                        val apkFile = File(filePath)
                        val updatesDir = File(cacheDir, "app_updates")
                        val canonicalUpdatesDir = updatesDir.canonicalPath + File.separator
                        if (!apkFile.exists() || !apkFile.canonicalPath.startsWith(canonicalUpdatesDir)) {
                            result.error(
                                "INSTALL_ERROR",
                                "Invalid or missing update package path.",
                                null,
                            )
                            return@setMethodCallHandler
                        }

                        val contentUri = FileProvider.getUriForFile(
                            this,
                            "${applicationContext.packageName}.update_provider",
                            apkFile,
                        )
                        val installIntent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(contentUri, "application/vnd.android.package-archive")
                            addFlags(
                                Intent.FLAG_ACTIVITY_NEW_TASK or
                                    Intent.FLAG_GRANT_READ_URI_PERMISSION,
                            )
                        }
                        startActivity(installIntent)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error(
                            "INSTALL_ERROR",
                            e.message ?: "Unable to launch Android installer.",
                            null,
                        )
                    }
                }

                "startBackgroundDownload" -> {
                    val url = call.argument<String>("url")
                    val version = call.argument<String>("version")
                    val buildNumber = (call.argument<Number>("buildNumber"))?.toInt() ?: 0
                    val sha256 = call.argument<String>("sha256")
                    if (url.isNullOrBlank() || version.isNullOrBlank()) {
                        result.error("DOWNLOAD_ERROR", "Missing update download parameters.", null)
                        return@setMethodCallHandler
                    }

                    // Request notification permission on Android 13+ (non-blocking)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                        ContextCompat.checkSelfPermission(
                            this,
                            Manifest.permission.POST_NOTIFICATIONS,
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        ActivityCompat.requestPermissions(
                            this,
                            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                            NOTIF_PERMISSION_REQUEST_CODE,
                        )
                    }

                    try {
                        val serviceIntent = Intent(this, AppUpdateDownloadService::class.java).apply {
                            action = AppUpdateDownloadService.ACTION_START
                            putExtra(AppUpdateDownloadService.EXTRA_URL, url)
                            putExtra(AppUpdateDownloadService.EXTRA_VERSION, version)
                            putExtra(AppUpdateDownloadService.EXTRA_BUILD_NUMBER, buildNumber)
                            if (!sha256.isNullOrBlank()) {
                                putExtra(AppUpdateDownloadService.EXTRA_SHA256, sha256)
                            }
                        }
                        ContextCompat.startForegroundService(this, serviceIntent)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error(
                            "DOWNLOAD_START_ERROR",
                            e.message ?: "Unable to start background update download.",
                            null,
                        )
                    }
                }

                "getBackgroundDownloadState" -> {
                    val version = call.argument<String>("version") ?: ""
                    val buildNumber = (call.argument<Number>("buildNumber"))?.toInt() ?: 0
                    val sha256 = call.argument<String>("sha256")
                    result.success(
                        AppUpdateDownloadService.queryState(this, version, buildNumber, sha256),
                    )
                }

                "cancelBackgroundDownload" -> {
                    try {
                        val cancelIntent = Intent(this, AppUpdateDownloadService::class.java).apply {
                            action = AppUpdateDownloadService.ACTION_CANCEL
                        }
                        startService(cancelIntent)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error(
                            "DOWNLOAD_CANCEL_ERROR",
                            e.message ?: "Unable to cancel background update download.",
                            null,
                        )
                    }
                }

                else -> result.notImplemented()
            }
        }
    }
}
