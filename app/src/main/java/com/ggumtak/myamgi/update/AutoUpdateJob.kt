package com.ggumtak.myamgi.update

import android.app.job.JobParameters
import android.app.job.JobService
import com.ggumtak.myamgi.MyAmgiApp
import kotlin.concurrent.thread

/** About once a day while the phone lies unused on an unmetered network. See [AutoUpdate]. */
class AutoUpdateJob : JobService() {
    @Volatile private var stopped = false

    override fun onStartJob(params: JobParameters): Boolean {
        stopped = false
        thread(name = "auto-update") {
            runCatching { AutoUpdate.run(application as MyAmgiApp) { stopped } }
            if (!stopped) jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        stopped = true
        return false
    }
}
