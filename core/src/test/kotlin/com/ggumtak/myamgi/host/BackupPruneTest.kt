package com.ggumtak.myamgi.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class BackupPruneTest {
    @get:Rule val temp = TemporaryFolder()

    /** The clock was set back after these were made, so a new backup looks like the oldest one. */
    @Test fun aNewBackupStaysWhenTheOthersAreDatedLater() {
        val prefs = Prefs(File(temp.root, "prefs.json")).apply { set(jsonOf("backup.keep" to 3)) }
        val dir = temp.newFolder("backups")
        val service = BackupService(dir, prefs, HostLog(), writer = { it.writeText("new") })
        val later = System.currentTimeMillis() + 86_400_000L
        val old = (1..3).map { n ->
            File(dir, "backup-2027-01-0$n-10.00.00.colpkg").apply { writeText("old"); setLastModified(later + n * 1000) }
        }
        val made = service.create("manual")
        assertTrue(File(dir, made.name).exists())
        assertFalse(old[0].exists())
        assertEquals(3, service.list().size)
        // Both files a restore depends on stay, even when only one is to be kept.
        prefs.set(jsonOf("backup.keep" to 1))
        service.prune(spare = setOf(made.name, old[1].name))
        assertEquals(setOf(made.name, old[1].name), service.list().map { it.name }.toSet())
    }
}
