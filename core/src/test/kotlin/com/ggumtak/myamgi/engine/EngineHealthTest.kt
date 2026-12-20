package com.ggumtak.myamgi.engine

import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import org.junit.Assert.*
import org.junit.Test

class EngineHealthTest {
    @Test fun blockedAndThrowingDiagnosticsCannotStrandWrites() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val now = AtomicLong()
        val monitor = EngineMonitor(Any(), now::get) {
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            error("diagnostic sink failed")
        }
        try {
            val result = CompletableFuture.supplyAsync {
                repeat(64) {
                    monitor.measured("transfer") {
                        monitor.measured("closeForTransfer") { now.addAndGet(3000) }
                    }
                }
                monitor.health()
            }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertEquals(EngineHealth(waitMs = 0, execMs = 3000), result.get(2, TimeUnit.SECONDS))
        } finally {
            release.countDown()
        }
    }

    @Test fun exceptionalTimingAndRollbackRestoreCounters() {
        var reads = 0
        val monitor = EngineMonitor(Any(), { if (++reads % 3 == 1) 0L else error("clock") }) {}
        assertThrows(IllegalArgumentException::class.java) {
            monitor.measured<Unit>("suspendForRecovery") { throw IllegalArgumentException() }
        }
        assertEquals(EngineHealth(waitMs = 0, execMs = 0), monitor.health())
    }

    @Test fun onlySingleSelectQueriesFromTheWebReaderAreSafe() {
        val monitor = EngineMonitor(Any()) {}
        fun busy(sql: String, kind: String = "query"): Boolean {
            val payload = """{"kind":"$kind","sql":"$sql","args":[1],"first_row_only":false}"""
            val body = anki.generic.Json.newBuilder().setJson(com.google.protobuf.ByteString.copyFromUtf8(payload))
                .build().toByteArray()
            val method = measuredMethod("runDbCommand", body)
            assertFalse(method.contains(sql))
            return monitor.measured(method) { monitor.health().busyWrite }
        }
        assertFalse(busy("select * from (with recent as (select ?) select * from recent)"))
        assertTrue(busy("select 1", "execute"))
        assertTrue(busy("select 1; delete from cards"))
        assertTrue(busy("update cards set due=?"))
        assertEquals("runDbCommand", measuredMethod("runDbCommand", byteArrayOf(42)))
    }

    @Test fun profileActivityIsAReadUnlessNestedInAWrite() {
        val monitor = EngineMonitor(Any()) {}
        monitor.measured("profile.activity") { assertFalse(monitor.health().busyWrite) }
        monitor.measured("transfer") {
            monitor.measured("profile.activity") { assertTrue(monitor.health().busyWrite) }
        }
    }

    @Test fun separatesWaitAndExecution() {
        val now = AtomicLong(10)
        val warnings = LinkedBlockingQueue<String>()
        val monitor = EngineMonitor(Any(), now::get) { warnings.add(it) }
        val second = monitor.measured("getCard") {
            now.set(15)
            assertThrows(IllegalStateException::class.java) {
                monitor.measured<Unit>("updateNote") {
                    assertTrue(monitor.health().busyWrite)
                    error("never log input")
                }
            }
            assertEquals("getCard", monitor.health().activeOp)
            assertFalse(monitor.health().busyWrite)
            assertEquals(5L, monitor.health().elapsedMs)
            val waiting = CompletableFuture.supplyAsync {
                monitor.request { timing ->
                    assertThrows(IllegalStateException::class.java) {
                        monitor.measured<Unit>("transfer") {
                            assertEquals(0, monitor.health().queued)
                            assertEquals("transfer", monitor.health().activeOp)
                            assertTrue(monitor.health().busyWrite)
                            now.addAndGet(17)
                            error("never log input")
                        }
                    }
                    timing.header()
                }
            }
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (monitor.health().queued == 0 && System.nanoTime() < deadline) Thread.yield()
            assertEquals(1, monitor.health().queued)
            assertFalse(monitor.health().busyWrite)
            now.addAndGet(1001)
            waiting
        }
        assertEquals("wait;dur=1001, exec;dur=17", second.get(5, TimeUnit.SECONDS))
        assertEquals(EngineHealth(waitMs = 1001, execMs = 17), monitor.health())
        assertEquals("transfer wait=1001ms exec=17ms", warnings.poll(5, TimeUnit.SECONDS))
        monitor.request { timing ->
            monitor.measured("getNote") { monitor.measured("getCard") { now.addAndGet(2001) } }
            assertEquals("wait;dur=0, exec;dur=2001", timing.header())
        }
        assertEquals("getNote wait=0ms exec=2001ms", warnings.poll(5, TimeUnit.SECONDS))
        monitor.request { assertEquals("wait;dur=0, exec;dur=0", it.header()) }
    }
}
