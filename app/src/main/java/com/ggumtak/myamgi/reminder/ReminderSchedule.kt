package com.ggumtak.myamgi.reminder

import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZonedDateTime

internal object ReminderSchedule {
    /** Rebuild from local time each day so a clock change never shifts tomorrow's reminder. */
    fun next(now: ZonedDateTime, minuteOfDay: Int): ZonedDateTime {
        val time = LocalTime.of(minuteOfDay / 60, minuteOfDay % 60)
        val today = now.toLocalDate().atTime(time).atZone(now.zone)
        return if (today.isAfter(now)) today else now.toLocalDate().plusDays(1).atTime(time).atZone(now.zone)
    }

    fun studyDay(now: ZonedDateTime, rolloverHour: Int): LocalDate =
        if (now.hour < rolloverHour) now.toLocalDate().minusDays(1) else now.toLocalDate()

    /** Never replay a missed alarm in another study day or hours after the selected time. */
    fun shouldNotify(
        now: ZonedDateTime,
        scheduled: ZonedDateTime,
        rolloverHour: Int,
        lastNotified: String?,
        studied: Boolean,
        hasDue: Boolean,
    ): Boolean {
        val day = studyDay(now, rolloverHour)
        return !studied && hasDue && day.toString() != lastNotified &&
            studyDay(scheduled, rolloverHour) == day &&
            !now.isBefore(scheduled) && Duration.between(scheduled, now) < Duration.ofHours(2)
    }
}
