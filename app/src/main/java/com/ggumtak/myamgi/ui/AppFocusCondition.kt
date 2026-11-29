package com.ggumtak.myamgi.ui

import android.app.AutomaticZenRule
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.service.notification.Condition
import android.service.notification.ConditionProviderService

/** Android combines this one rule with the user's other Do Not Disturb rules. */
@Suppress("DEPRECATION")
class AppFocusCondition : ConditionProviderService() {
    private var subscribed = false

    override fun onConnected() {
        provider = this
    }

    override fun onSubscribe(conditionId: Uri) {
        if (conditionId != id(this)) return
        provider = this
        subscribed = true
        publish()
    }

    override fun onUnsubscribe(conditionId: Uri) {
        if (conditionId == id(this)) subscribed = false
    }

    override fun onDestroy() {
        if (provider === this) provider = null
        super.onDestroy()
    }

    private fun publish() {
        if (!subscribed) return
        val state = if (foreground) Condition.STATE_TRUE else Condition.STATE_FALSE
        notifyCondition(Condition(id(this), "myAmgi 사용 중", state))
    }

    companion object {
        // The activity and system-bound provider deliver their callbacks on the main thread.
        private var provider: AppFocusCondition? = null
        private var foreground = false

        private fun id(context: Context): Uri =
            Condition.newId(context).appendPath("app-in-use").build()

        fun foregroundChanged(active: Boolean) {
            if (foreground == active) return
            foreground = active
            provider?.publish()
        }

        private fun findRule(context: Context, manager: NotificationManager) =
            manager.automaticZenRules.entries.firstOrNull {
                it.value.owner == ComponentName(context, AppFocusCondition::class.java) &&
                    it.value.conditionId == id(context)
            }

        fun isEnabled(context: Context, manager: NotificationManager): Boolean =
            manager.isNotificationPolicyAccessGranted && findRule(context, manager)?.value?.isEnabled == true

        fun setEnabled(context: Context, manager: NotificationManager, enabled: Boolean): Boolean {
            val rule = findRule(context, manager)
            return when {
                !enabled -> rule == null || manager.removeAutomaticZenRule(rule.key)
                rule == null -> manager.addAutomaticZenRule(
                    AutomaticZenRule("myAmgi 사용 중", ComponentName(context, AppFocusCondition::class.java),
                        id(context), NotificationManager.INTERRUPTION_FILTER_PRIORITY, true)
                ) != null
                rule.value.isEnabled -> true
                else -> manager.updateAutomaticZenRule(rule.key, rule.value.apply { isEnabled = true })
            }
        }
    }
}
