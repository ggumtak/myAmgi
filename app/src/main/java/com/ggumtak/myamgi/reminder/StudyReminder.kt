package com.ggumtak.myamgi.reminder

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log
import com.ggumtak.myamgi.MyAmgiApp
import com.ggumtak.myamgi.R
import com.ggumtak.myamgi.engine.AnkiEngine
import com.ggumtak.myamgi.ui.MainActivity
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZonedDateTime

internal data class ReviewStatus(val rollover: Int, val studied: Boolean, val dueCount: Int)

/** Read both values under one collection lock. A parent already includes its subdecks. */
internal fun todayForReminder(): ReviewStatus = AnkiEngine.withBackend { backend ->
    val graph = backend.graphs("", 1)
    val studied = graph.today.answerCount > 0
    val remaining = if (studied) 0 else {
        val tree = backend.deckTree(System.currentTimeMillis() / 1000L)
        tree.childrenList.sumOf { it.newCount + it.learnCount + it.reviewCount }
    }
    ReviewStatus(graph.rolloverHour, studied, remaining)
}

/** One local alarm per device. No network or cached web counters are involved. */
class StudyReminder(private val app: Context) {
    private val prefs = app.getSharedPreferences("study-reminder", Context.MODE_PRIVATE)
    private val notifications = requireNotNull(app.getSystemService(NotificationManager::class.java))
    val enabled get() = prefs.getBoolean("enabled", false)
    val minuteOfDay get() = prefs.getInt("minute", 20 * 60)
    private val channelBlocked get() =
        notifications.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE
    val allowed get() = notifications.areNotificationsEnabled() && !channelBlocked

    fun settingsIntent(): Intent =
        if (notifications.areNotificationsEnabled() && channelBlocked) {
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL)
        } else {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        }.putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)

    fun configure(enable: Boolean, minute: Int) = synchronized(lock) {
        require(minute in 0..1439)
        val alarm = requireNotNull(app.getSystemService(AlarmManager::class.java))
        val next = if (enable) ReminderSchedule.next(ZonedDateTime.now(), minute).toInstant().toEpochMilli() else 0L
        val intent = Intent(app, StudyReminderReceiver::class.java).setAction(ACTION).putExtra("due", next)
        val operation = PendingIntent.getBroadcast(
            app, ID, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        if (enable) {
            notifications.createNotificationChannel(
                NotificationChannel(CHANNEL, "학습 알림", NotificationManager.IMPORTANCE_DEFAULT)
            )
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
        } else {
            alarm.cancel(operation)
            notifications.cancel(ID)
        }
        prefs.edit().putBoolean("enabled", enable).putInt("minute", minute).putLong("due", next).apply()
    }

    /** An app force-stop removes alarms. Restore a missing one on the next user launch. */
    fun onAppOpened() = synchronized(lock) {
        if (!enabled) return@synchronized
        notifications.cancel(ID)
        val pending = PendingIntent.getBroadcast(
            app, ID, Intent(app, StudyReminderReceiver::class.java).setAction(ACTION),
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        if (pending == null || prefs.getLong("due", 0L) < System.currentTimeMillis() - 2 * 60 * 60 * 1000L) {
            configure(true, minuteOfDay)
        }
    }

    fun receive(intent: Intent) {
        val due = intent.getLongExtra("due", 0L)
        val scheduledNext = synchronized(lock) {
            if (!enabled) return
            val isAlarm = intent.action == ACTION
            if (isAlarm && (due == 0L || due != prefs.getLong("due", 0L))) return
            // Re-arm even on a rest day, a blocked channel or a transient collection failure.
            configure(true, minuteOfDay)
            if (!isAlarm || !allowed) return
            prefs.getLong("due", 0L)
        }

        val (rollover, studied, dueCount) = todayForReminder()
        synchronized(lock) {
            if (!enabled || !allowed || scheduledNext != prefs.getLong("due", 0L)) return
            val now = ZonedDateTime.now()
            val scheduled = Instant.ofEpochMilli(due).atZone(now.zone)
            if (!ReminderSchedule.shouldNotify(
                    now, scheduled, rollover, prefs.getString("lastNotified", null),
                    studied = studied, hasDue = dueCount > 0
                )) return
            val open = PendingIntent.getActivity(
                app, ID, Intent(app, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notification = Notification.Builder(app, CHANNEL)
                .setSmallIcon(R.drawable.ic_study_reminder)
                .setContentTitle("오늘도 한 장부터 시작해 볼까요?")
                .setContentText("학습할 카드가 ${dueCount}장 있어요. 한 장만 풀어도 연속 학습에 기록돼요.")
                .setContentIntent(open)
                .setAutoCancel(true)
                .setTimeoutAfter(2 * 60 * 60 * 1000L)
                .build()
            notifications.notify(ID, notification)
            prefs.edit().putString("lastNotified", ReminderSchedule.studyDay(now, rollover).toString()).apply()
        }
    }

    private companion object {
        const val ACTION = "com.ggumtak.myamgi.STUDY_REMINDER"
        const val CHANNEL = "daily-study"
        const val ID = 4931
        val lock = Any()
    }
}

class StudyReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as MyAmgiApp
        val pending = goAsync()
        app.appScope.launch {
            try {
                StudyReminder(app).receive(intent)
            } catch (e: Exception) {
                Log.w("StudyReminder", "Could not check today's reviews", e)
            } finally {
                pending.finish()
            }
        }
    }
}
