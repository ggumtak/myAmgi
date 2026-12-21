pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // Our engine build, checked against tools/backend/lock.json. Written by tools/backend/fetch.py.
        exclusiveContent {
            forRepository { maven(rootDir.resolve("tools/backend/repo")) { name = "engine" } }
            filter { includeGroup("com.ggumtak.myamgi.engine") }
        }
    }
}

rootProject.name = "myAmgi"
include(":app")
include(":core")
include(":desktop")
