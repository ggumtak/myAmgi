package com.ggumtak.myamgi.engine

import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import org.junit.Assert.*
import org.junit.Test

class EngineHealthTest {
    @Test fun separatesWaitAndExecution() {
        val now = AtomicLong(10)
        val warnings = mutableListOf<String>()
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
            assertTrue(monitor.health().busyWrite)
            now.addAndGet(1001)
            waiting
        }
        assertEquals("wait;dur=1001, exec;dur=17", second.get(5, TimeUnit.SECONDS))
        assertEquals(EngineHealth(waitMs = 1001, execMs = 17), monitor.health())
        assertEquals(listOf("transfer wait=1001ms exec=17ms"), warnings)
        monitor.request { timing ->
            monitor.measured("getNote") { monitor.measured("getCard") { now.addAndGet(2001) } }
            assertEquals("wait;dur=0, exec;dur=2001", timing.header())
        }
        assertEquals(2, warnings.size)
        monitor.request { assertEquals("wait;dur=0, exec;dur=0", it.header()) }
    }
}
