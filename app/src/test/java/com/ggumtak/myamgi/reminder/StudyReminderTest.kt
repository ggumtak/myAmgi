package com.ggumtak.myamgi.reminder

import anki.scheduler.CardAnswer
import com.ggumtak.myamgi.engine.AnkiEngine
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class StudyReminderTest {
    @get:Rule val tempFolder = TemporaryFolder()

    @Before fun setUp() {
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        AnkiEngine.closeAll()
        AnkiEngine.setCollectionDir(tempFolder.newFolder("col"))
    }

    @After fun tearDown() {
        AnkiEngine.closeAll()
    }

    @Test fun actualCollectionCountsChildrenOnceAndRespondsToUndo() {
        val empty = todayForReminder()
        assertEquals(0, empty.dueCount)
        assertFalse(empty.studied)
        val deck = AnkiEngine.createDeck("언어::영어")
        val other = AnkiEngine.createDeck("일본어")
        val model = AnkiEngine.getNotetypeNames().first().id
        AnkiEngine.addNote(model, deck, listOf("바다", "sea"), emptyList())
        AnkiEngine.addNote(model, other, listOf("책", "本"), emptyList())
        AnkiEngine.setCurrentDeck(deck)
        assertEquals(2, todayForReminder().dueCount)
        val first = AnkiEngine.getQueuedCards(1).getCards(0)
        AnkiEngine.answerCard(first.card.id, first.states, CardAnswer.Rating.AGAIN, 1245)
        val reviewed = todayForReminder()
        assertTrue(reviewed.studied)
        assertEquals(0, reviewed.dueCount)
        assertTrue(AnkiEngine.undo())
        assertEquals(empty.copy(dueCount = 2), todayForReminder())
    }
}
