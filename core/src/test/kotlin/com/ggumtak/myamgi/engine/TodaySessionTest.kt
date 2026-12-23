package com.ggumtak.myamgi.engine

import anki.cards.Card
import anki.collection.UndoStatus
import anki.deck_config.DeckConfig
import anki.deck_config.UpdateDeckConfigsRequest
import anki.scheduler.CardAnswer
import anki.scheduler.GetQueuedCardsRequest
import anki.scheduler.QueuedCards
import com.google.protobuf.ByteString
import net.ankiweb.rsdroid.testing.RustBackendLoader
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.LocalTime
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/** The one owner of Today sessions, against the real patched engine. */
class TodaySessionTest {
    @get:Rule
    val tmp = TemporaryFolder()

    @Before
    fun setUp() {
        AnkiEngine.nativeLoader = { RustBackendLoader.ensureSetup() }
        AnkiEngine.closeAll()
        AnkiEngine.setCollectionDir(tmp.newFolder("collection"))
        assumeTrue("needs the patched engine", AnkiEngine.todayReviewsFirstV1)
    }

    @After
    fun tearDown() = AnkiEngine.closeAll()

    // --- helpers ---

    private fun begin() = AnkiEngine.todayBegin().substringBefore(' ')

    private fun today(token: String, limit: Int = 50) = QueuedCards.parseFrom(AnkiEngine.todayQueue(token,
        GetQueuedCardsRequest.newBuilder().setFetchLimit(limit).build().toByteArray()))

    private fun answer(entry: QueuedCards.QueuedCard, rating: CardAnswer.Rating = CardAnswer.Rating.EASY,
                       customData: String? = null): ByteArray {
        val next = when (rating) {
            CardAnswer.Rating.AGAIN -> entry.states.again
            else -> entry.states.easy
        }
        return CardAnswer.newBuilder().setCardId(entry.card.id).setCurrentState(entry.states.current)
            .setNewState(if (customData == null) next else next.toBuilder().setCustomData(customData).build())
            .setRating(rating).setAnsweredAtMillis(System.currentTimeMillis()).build().toByteArray()
    }

    private fun QueuedCards.ids() = cardsList.map { it.card.id }
    private fun card(id: Long): Card = AnkiEngine.withBackend { it.getCard(id) }
    private fun undo(): UndoStatus = AnkiEngine.withBackend { it.getUndoStatus() }

    /** Two sibling cards; with [review] the first is a due review. */
    private fun note(deck: Long, name: String, review: Boolean): List<Long> {
        val notetype = AnkiEngine.withBackend { b ->
            b.getNotetypeNames().map { it.id }.first { b.getNotetype(it).templatesCount == 2 }
        }
        val id = AnkiEngine.addNote(notetype, deck, listOf(name, "$name back"), emptyList())
        return AnkiEngine.withBackend { b ->
            val cards = b.cardsOfNote(id)
            if (review) b.updateCards(listOf(b.getCard(cards[0]).toBuilder()
                .setCtype(2).setQueue(2).setReps(1).setInterval(2).setDue(0).build()), true)
            cards
        }
    }

    private fun config(mix: Int, bury: Boolean = false) {
        AnkiEngine.withBackend { b ->
            val current = b.getDeckConfigsForUpdate(1)
            val config = current.getAllConfig(0).config
            b.updateDeckConfigsRaw(UpdateDeckConfigsRequest.newBuilder().setTargetDeckId(1)
                .addConfigs(config.toBuilder().setConfig(config.config.toBuilder()
                    .setNewMix(DeckConfig.Config.ReviewMix.forNumber(mix)).setBuryNew(bury).setNewPerDay(100)))
                .setLimits(current.currentDeck.limits)
                .build().toByteArray())
        }
    }

    private fun setRollover(hour: Int) {
        val prefs = AnkiEngine.withBackend { it.getPreferences() }
        AnkiEngine.rawCall("setPreferences", prefs.toBuilder()
            .setScheduling(prefs.scheduling.toBuilder().setRollover(hour)).build().toByteArray())
    }

    /** The only clock a test can move is the hour the day starts at, so late evening is skipped. */
    private fun hourBeforeDayStart(): Int {
        val now = LocalTime.now()
        assumeTrue("no later hour today", now.hour < 23)
        assumeTrue("too close to the hour", now.minute < 59)
        setRollover(now.hour + 1)
        return now.hour
    }

    // --- tests ---

    @Test
    fun putsReviewsFirstWhateverThePresetSays() {
        for (mix in 0..2) {
            val deck = AnkiEngine.createDeck("mix $mix")
            val reviews = (1..3).map { note(deck, "r$mix$it", true)[0] }
            repeat(3) { note(deck, "n$mix$it", false) }
            config(mix)
            AnkiEngine.setCurrentDeck(deck)
            val ids = today(begin()).ids()
            assertEquals(12, ids.size)
            assertEquals("mix $mix", reviews.toSet(), ids.take(3).toSet())
        }
    }

    @Test
    fun numbersEverySessionOnceAndStopsAtTheEnd() {
        val first = begin()
        val second = begin()
        assertEquals(first.substringBeforeLast('.'), second.substringBeforeLast('.'))
        assertTrue(second.substringAfterLast('.').toLong() > first.substringAfterLast('.').toLong())

        val next = AnkiEngine::class.java.getDeclaredField("nextSession").apply { isAccessible = true }
        val saved = next.getLong(AnkiEngine)
        try {
            next.setLong(AnkiEngine, Long.MAX_VALUE)
            assertThrows(IllegalStateException::class.java) { AnkiEngine.todayBegin() }
            assertThrows(TodayStale::class.java) { today(second) }
        } finally {
            // The native engine never saw the largest number, so the old count goes on.
            next.setLong(AnkiEngine, saved)
        }
        today(begin())
    }

    /**
     * Cards buried for the day come back, whichever way the next day starts. Moving the day start hour
     * also drops the queue, so only [realHour] shows the engine a queue from yesterday, which is what
     * stops yesterday's answer from being undone.
     */
    private fun newDay(mix: Int, today: Boolean, begin: Boolean, wait: Boolean = false) {
        AnkiEngine.closeAll()
        AnkiEngine.setCollectionDir(tmp.newFolder())
        // Made a month ago, or both sides of the day start would count as the first day.
        AnkiEngine.withBackend { it.runDbCommand(ByteString.copyFromUtf8(
            """{"kind":"query","sql":"update col set crt = crt - 2592000","args":[],"first_row_only":false}""")) }
        AnkiEngine.closeCollection()
        val hour = hourBeforeDayStart()
        // Opening already started the day this moved back from, so let the engine meet it again.
        AnkiEngine.withBackend { it.setConfigJson("lastUnburied", ByteString.copyFromUtf8("0"), false) }
        config(mix, bury = true)
        AnkiEngine.setCurrentDeck(1)
        val (review, sibling) = note(1, "word", true)
        if (today) {
            val token = begin()
            AnkiEngine.todayAnswer(token, answer(today(token).getCards(0)))
        } else {
            val shown = AnkiEngine.getQueuedCards(50).getCards(0)
            assertEquals(review, shown.card.id)
            AnkiEngine.answerCard(review, shown.states, CardAnswer.Rating.EASY, 1000)
        }
        assertEquals(-2, card(sibling).queue)
        assertEquals(2, card(review).reps)
        assertNotEquals("", undo().undo)

        if (wait) {
            val next = AnkiEngine.withBackend { it.schedTimingToday().nextDayAt } * 1000
            Thread.sleep(next + 1500 - System.currentTimeMillis())
        } else {
            setRollover(hour)
        }
        val ids = if (begin) today(begin()).ids() else AnkiEngine.getQueuedCards(50).ids()
        assertTrue("mix $mix: $ids", sibling in ids)
        assertEquals(0, card(sibling).queue)
        if (wait) assertEquals("", undo().undo)
        assertEquals(2, card(review).reps)
    }

    @Test
    fun aNewDayStartsHoweverTheOldOneEnded() {
        for (mix in 0..2) {
            newDay(mix, today = false, begin = true)
            newDay(mix, today = true, begin = true)
            newDay(mix, today = true, begin = false)
        }
    }

    /** `TODAY_HOUR="<mix> <old day in Today> <begin first>"` waits for the next full hour. */
    @Test
    fun realHour() {
        val (mix, today, begin) = System.getenv("TODAY_HOUR")?.split(' ') ?: return assumeTrue("TODAY_HOUR is not set", false)
        newDay(mix.toInt(), today.toBoolean(), begin.toBoolean(), wait = true)
    }

    @Test
    fun oneSessionCoversEveryDeckOfTheDay() {
        val a = AnkiEngine.createDeck("a")
        val b = AnkiEngine.createDeck("b")
        for (deck in listOf(a, b)) {
            note(deck, "new $deck", false)
            note(deck, "review $deck", true)
        }
        config(2)
        AnkiEngine.setCurrentDeck(a)
        val token = begin()
        for (deck in listOf(a, b, a)) {
            AnkiEngine.setCurrentDeck(deck)
            val queue = today(token)
            assertEquals(2, queue.getCards(0).card.queue)
            assertTrue(queue.cardsList.all { it.card.deckId == deck })
        }
    }

    @Test
    fun refusesEveryTokenButTheCurrentOne() {
        note(1, "word", true)
        AnkiEngine.setCurrentDeck(1)
        val old = begin()
        val token = begin()
        val (boot, open, id) = token.split('.')
        val shown = today(token).getCards(0)
        val before = undo()
        for (wrong in listOf(old, "x$boot.$open.$id", "$boot.${open.toLong() + 1}.$id", "$boot.$open.${id.toLong() + 1}", "", token + "0")) {
            assertThrows(wrong, TodayStale::class.java) { AnkiEngine.todayAnswer(wrong, answer(shown)) }
            assertThrows(wrong, TodayStale::class.java) { today(wrong) }
        }
        assertEquals(before, undo())
        assertEquals(1, card(shown.card.id).reps)
        AnkiEngine.todayAnswer(token, answer(shown))
        assertEquals(2, card(shown.card.id).reps)
    }

    @Test
    fun ordinaryStudyEndsTheSession() {
        val deck = AnkiEngine.createDeck("ordinary")
        val review = note(deck, "review", true)[0]
        note(deck, "new", false)
        config(2)
        AnkiEngine.setCurrentDeck(deck)

        var token = begin()
        assertEquals(review, today(token).ids().first())
        // Preset order again: new cards first.
        assertNotEquals(review, AnkiEngine.getQueuedCards(50).ids().first())
        assertThrows(TodayStale::class.java) { today(token) }

        // The screens use the raw path. The card on top is graded, any other is refused as in Anki.
        val other = AnkiEngine.getQueuedCards(50).getCards(0)
        token = begin()
        val shown = today(token).getCards(0)
        assertThrows(Exception::class.java) { AnkiEngine.rawCall("answerCard", answer(other)) }
        assertEquals(0, card(other.card.id).reps)
        assertThrows(TodayStale::class.java) { today(token) }
        token = begin()
        today(token)
        AnkiEngine.rawCall("answerCard", answer(shown))
        assertEquals(2, card(shown.card.id).reps)
        assertThrows(TodayStale::class.java) { today(token) }

        token = begin()
        today(token)
        AnkiEngine.rawCall("getQueuedCards", GetQueuedCardsRequest.newBuilder().setFetchLimit(1).build().toByteArray())
        assertThrows(TodayStale::class.java) { today(token) }
    }

    @Test
    fun aRestoredCardInAnotherDeckIsAnsweredOrRefusedWhole() {
        val a = AnkiEngine.createDeck("x")
        val b = AnkiEngine.createDeck("y")
        val first = note(a, "first", true)[0]
        note(a, "second", true)
        note(b, "third", true)
        AnkiEngine.setCurrentDeck(a)
        val token = begin()
        val shown = today(token).cardsList.first { it.card.id == first }
        val head = today(token).getCards(0)
        AnkiEngine.todayAnswer(token, answer(head))
        AnkiEngine.setCurrentDeck(b)
        today(token)
        // Undo the deck change and the answer.
        assertTrue(AnkiEngine.undo())
        assertTrue(AnkiEngine.undo())
        assertEquals(1, card(head.card.id).reps)
        val states = AnkiEngine.withBackend { it.getSchedulingStates(head.card.id) }
        val again = head.toBuilder().setStates(states).build()
        val accepted = runCatching { AnkiEngine.todayAnswer(token, answer(again)) }.isSuccess
        println("restored card accepted without a fetch: $accepted")
        assertEquals(if (accepted) 2 else 1, card(head.card.id).reps)
        val next = today(token)
        assertTrue(next.cardsCount > 0)
        AnkiEngine.todayAnswer(token, answer(next.getCards(0)))
        assertEquals(shown.card.id, first)
    }

    @Test
    fun reopeningTheCollectionEndsTheSession() {
        note(1, "word", true)
        AnkiEngine.setCurrentDeck(1)
        val token = begin()
        val shown = today(token).getCards(0)
        AnkiEngine.exportColpkg(File(tmp.root, "out.colpkg").path, includeMedia = false)
        assertThrows(TodayStale::class.java) { AnkiEngine.todayAnswer(token, answer(shown)) }
        assertEquals(1, card(shown.card.id).reps)
        val again = begin()
        AnkiEngine.todayAnswer(again, answer(today(again).getCards(0)))
        assertEquals(2, card(shown.card.id).reps)
    }

    @Test
    fun keepsCustomDataAndRefusesWhatTheEngineWould() {
        repeat(3) { note(1, "word $it", true) }
        AnkiEngine.setCurrentDeck(1)
        val token = begin()
        val first = today(token).getCards(0)
        AnkiEngine.todayAnswer(token, answer(first, customData = """{"가나":1,"c":[1,{"d":"e"}]}"""))
        assertEquals("""{"가나":1,"c":[1,{"d":"e"}]}""", card(first.card.id).customData)
        AnkiEngine.undo()
        val before = undo()
        assertNotEquals("", before.redo)
        val shown = today(token).getCards(0)
        for (bad in BAD_CUSTOM_DATA) {
            assertThrows(bad, IllegalArgumentException::class.java) {
                AnkiEngine.todayAnswer(token, answer(shown, customData = bad))
            }
            assertEquals(bad, before, undo())
        }
        AnkiEngine.todayAnswer(token, answer(shown, customData = ""))
    }

    /** The check above must agree with the engine in both directions. */
    @Test
    fun customDataRuleMatchesTheEngine() {
        val id = note(1, "word", true)[0]
        for (text in BAD_CUSTOM_DATA + GOOD_CUSTOM_DATA) {
            val engine = runCatching {
                AnkiEngine.withBackend { b -> b.updateCards(listOf(b.getCard(id).toBuilder().setCustomData(text).build()), true) }
            }.isSuccess
            assertEquals(text, engine, validCustomData(text))
        }
    }

    @Test
    fun aDayStartChangedBehindTheEngineIsReadBeforeGrading() {
        note(1, "word", true)
        AnkiEngine.setCurrentDeck(1)
        AnkiEngine.getQueuedCards(1)
        val before = AnkiEngine.todayBegin()
        val rollover = AnkiEngine.withBackend { it.getPreferences() }.scheduling.rollover
        val other = (rollover + 12) % 24
        AnkiEngine.withBackend { it.setConfigJson("rollover", ByteString.copyFromUtf8("$other"), false) }
        // The engine itself still answers with the old clock.
        assertEquals(before.substringAfter(' ').toLong(), AnkiEngine.withBackend { it.schedTimingToday().nextDayAt })
        val after = AnkiEngine.todayBegin()
        val apart = Math.abs(after.substringAfter(' ').toLong() - before.substringAfter(' ').toLong())
        assertEquals(12 * 3600L, apart)
        assertNotEquals(before.split('.')[1], after.split('.')[1])
        // Not again on the next entry, nor after a change the engine itself made.
        assertEquals(after.split('.')[1], AnkiEngine.todayBegin().split('.')[1])
        setRollover(rollover)
        assertEquals(after.split('.')[1], AnkiEngine.todayBegin().split('.')[1])
    }

    @Test
    fun screensRacingForTheQueueNeverBreakIt() {
        repeat(5) { note(1, "word $it", true) }
        AnkiEngine.setCurrentDeck(1)
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
        val current = java.util.concurrent.atomic.AtomicReference(begin())
        (0 until 8).map { n ->
            CompletableFuture.runAsync({
                while (System.nanoTime() < end) try {
                    when (n % 4) {
                        0 -> current.set(begin())
                        1 -> AnkiEngine.getQueuedCards(5)
                        else -> today(current.get())
                    }
                } catch (_: TodayStale) {
                }
            }, { Thread(it).start() })
        }.forEach { it.get(20, TimeUnit.SECONDS) }
        assertEquals(10, today(begin()).cardsCount)
        assertEquals(0, AnkiEngine.health().queued)
        assertEquals(null, AnkiEngine.health().activeOp)
    }

    private companion object {
        val BAD_CUSTOM_DATA = listOf("[]", "1", "null", "\"x\"", "{", "{\"a\":}", "{a:1}", "{\"a\":b}", "{\"a\":tru}",
            "{\"a\":01}", "{\"a\":1,}", "{'a':1}", "{\"a\":NaN}", "{\"123456789\":1}", "{\"가나다\":1}", " ",
            "{\"a\":\"${"x".repeat(100)}\"}")
        val GOOD_CUSTOM_DATA = listOf("", "{}", "{ }", "{\"a\":null}", "{\"12345678\":1.5e3}", "{\"a\":[true,-0.1,\"\\u00e9\"]}",
            "{\"a\":\"${"x".repeat(92)}\"}")
    }
}
