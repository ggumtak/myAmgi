package com.ggumtak.myamgi.reminder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZonedDateTime

class ReminderScheduleTest {
    private val evening = ZonedDateTime.parse("2026-12-11T20:00+09:00[Asia/Seoul]")

    @Test fun nextAlarmIsStrictlyInTheFuture() {
        assertEquals(evening, ReminderSchedule.next(evening.minusSeconds(1), 1200))
        assertEquals(evening.plusDays(1), ReminderSchedule.next(evening, 1200))
        assertEquals(evening.plusHours(4), ReminderSchedule.next(evening, 0))
    }

    @Test fun localTimeSurvivesDaylightSavingTransitions() {
        val beforeJump = ZonedDateTime.parse("2026-03-07T20:00-05:00[America/New_York]")
        val gap = ReminderSchedule.next(beforeJump, 150)
        assertEquals(3, gap.hour)
        assertEquals(2, ReminderSchedule.next(gap, 150).hour)
        val first = ZonedDateTime.parse("2026-11-01T01:30-04:00[America/New_York]")
        assertEquals(2, ReminderSchedule.next(first, 90).dayOfMonth)
    }

    @Test fun onlyOnceWhenUnstudiedAndDue() {
        fun send(studied: Boolean = false, hasDue: Boolean = true, last: String? = null) =
            ReminderSchedule.shouldNotify(evening.plusMinutes(15), evening, 4, last, studied, hasDue)
        assertTrue(send())
        assertTrue(send(last = "2026-12-10"))
        assertFalse(send(last = "2026-12-11"))
        assertFalse(send(studied = true))
        assertFalse(send(hasDue = false))
    }

    @Test fun lateAlarmCannotCrossAnkiRollover() {
        val early = evening.plusHours(7)
        assertEquals("2026-12-11", ReminderSchedule.studyDay(early, 4).toString())
        assertEquals("2026-12-12", ReminderSchedule.studyDay(early.plusHours(1), 4).toString())
        assertFalse(ReminderSchedule.shouldNotify(early, early, 4, "2026-12-11", false, true))
        assertFalse(ReminderSchedule.shouldNotify(early.plusHours(1), early, 4, null, false, true))
        assertFalse(ReminderSchedule.shouldNotify(evening.plusHours(2), evening, 4, null, false, true))
    }
}
