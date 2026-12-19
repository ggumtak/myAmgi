# Remaining implementation plan

## Global rules

Claude Opus 5.5 implements M0–M6 in order. Codex `gpt-6.3-astra` in persistent mode owns M7. The merged architecture decisions control where the background reports disagree. Anchors refer to **`codex/jlpt-ear@b459299`**. Resolve moved lines by symbol and diff against that revision after integration. A path beginning with `W/` means `web/src/`, `J/` means `web/src/jlpt/`, `S/` means `web/src/components/study/`, `D/` means `web/src/components/decks/`, `C/` means `core/src/main/kotlin/com/ggumtak/myamgi/`, and `A/` means `app/src/main/java/com/ggumtak/myamgi/`. For Kotlin tests replace `src/main` with `src/test` in that module (`CT/`, `AT/`). Paths marked **new** have no current lines. Test names below are literal names to add.

- Stability and responsiveness come first. Paint the usable shell before optional work. Keep heavy views lazy. Measure the real collection on **every** candidate. Never raise a threshold to pass. Keep the 41k fixture and the ≤6 fetches for `loadSnapshot(undefined, undefined, DEFAULT_GOAL)` at `W/__tests__/ankiRpc.test.ts:1011–1021`. This is a snapshot budget. Measure full startup separately. Preserve the SQL guard at `J/sqlShape.test.ts:8–18`.
- No private content in Git, logs, CI, prompts or reports. No live collection access by the harness. Keep copies, media, tokens, traces and diagnostic plans outside the checkout, offline, with no sync or telemetry. Report only aggregate timings, method names, booleans and synthetic examples. No real-data screenshots. Use synthetic data for screenshots, destructive tests, sync simulation and fault injection.
- Leave the game tab, its assets, profile ledger, rewards and lazy loading alone. No in-app AI, device speech synthesis or network audio in JLPT. Keep unrelated regular-review behavior intact. Deck recordings only. No new service, model or settings UI for future speech.
- Anki owns scheduling, limits, undo and the queue head. Never skip a head, create filtered decks, change presets, increase limits, reschedule, unbury or suspend to make a recommendation work. Keep `getQueuedCards(limit, false)` (`W/anki/scheduler.ts:22–30`). No automatic navigation. No SQL per answer. Parameterize read queries and begin with `SELECT`, wrapping CTEs as in `J/counts.ts:16–31`. Preserve protobuf Longs and decimal text IDs throughout, especially above 2^53.
- Preserve the stored goal **byte-for-byte** in every flow. Only a deliberate changed goal in Settings may invoke `saveGoal` (`J/settings.ts:20–43,64–78`). Collection key `myamgi.jlpt.v1` is `{level:'N1'|'N2'|'N3'|'N4'|'N5', examDate:YYYY-MM-DD, savedAt?:positiveEpochMs}`. No backfill or reset. Keep the owner's N2, user overrides, seven-day measurement and up to 14 days since goal observation. Defaults only for missing values (`J/settings.ts:23–26`, including 210 minutes). Preserve 2.0.84 counting, N5 extra split, pause rules for words/grammar and both manual and recommended study. **Never reduce kanji**. Keep weekly 105 by default, sitting `ceil(2*weekly/7)`, basic then book, carryover, unique progress vs separate introductions, optional extra study and exam-period study (`J/plan.ts:97–123`, `J/kanji.ts:60–79`).
- Optional reads have a **2,000 ms UI deadline** from submission including queue time. Keep matching cached output visibly stale, expose inline retry and ignore late generations. Only proven read fetches have a **10,000 ms transport timeout**, through body consumption. Never impose these on writes, answers, history operations, sync, import, export or recovery. Never retry a mutation automatically. Client cancellation does not release the native lock.
- All Korean strings below are **drafts for Neon copy polish**. Use the listed stable ID in a named entry in new `W/copy/remaining.ts` or a native string resource in **new** `app/src/main/res/values/strings.xml`. Reuse existing text through its indicated symbol where possible. Keep placeholders typed, include accessibility/error states, route additional copy to Neon with an ID first. Never invent final copy inline. No new text means no new ID.

### Working and release protocol

1. Start each milestone with `git status --short --branch`, `git fetch origin main`, `git rev-list --left-right --count origin/main...HEAD`, `git log --oneline --left-right origin/main...HEAD` and `git diff --stat origin/main...HEAD`. Read the relevant README, architecture, changelog and handoff. Preserve unrelated edits. At planning time the clean local branch was four commits ahead of tracking tip `120ec5a`. GitHub main `c9a1f0f` was **two commits further**, including the rollback. Refresh before acting.
2. Each numbered implementation step includes its tests in the same change. Run **Step** below after each, plus affected Kotlin tests for native steps. Leave a buildable, passing checkpoint. Keep private M0 out of Git. For repository changes update `CHANGELOG.md:1–3`, `HANDOFF.md:3–16,211–238`, and affected `README.md:6–38,54–74` / `docs/ARCHITECTURE.md:94–145,184–193`. Correct stale documentation from code, including the README's old 120-minute default, without changing stored values.
3. Append **every Claude-written commit** to `HANDOFF.md` under **Claude가 직접 쓴 코드 (Codex persistent 재검토 대상)**, retaining `e5c3a2f`. Record author, milestone, hash, scope, risks, checks and review state. Use a unique subject/trailer as the self-reference in the current commit, resolve it to its hash in the next entry. Include integration, fixes, rollback branches and documentation commits. Map rewritten hashes to originals, preserve pre-squash refs for M7. Never chase a self-referential hash. M0 has no repository commit.
4. Run **Release** and **Real** on the final candidate. Commit verified changes, push and integrate into GitHub `main` per AGENTS.md. Use the repository PR/check process if protected. If remote main moves, integrate first and rerun verification. One shipment per M1–M6, no intermediate releases. Monitor `.github/workflows/build.yml:38–63,245–252,376–385,479–522` through completion for the merged SHA. Diagnose failures, repair, revalidate and verify deployment. No forced push, signing-key rotation or manual replacement of published assets.
5. Version numbers come from `github.run_number` (`web/vite.config.ts:25–34`, `app/build.gradle.kts:8–18`). M1 targets **2.0.86** after 2.0.85. **“APK 76” means the next native release after APK 75.** A full build following run 86 normally has code 87 or higher. Use the actual next monotonic run and certificate, never hard-code 76 or reuse a number. If a number is consumed, record the mapping. Keep `web/min-native-build.json:1` at `apk`, profile protocol 2. Confirm OTA eligibility against the latest successful native tag before merge. Investigate unexpected full-build selection.
6. Verify [update-files](https://github.com/ggumtak/myAmgi/releases/tag/update-files) ZIP and [UI manifest](https://github.com/ggumtak/myAmgi/releases/download/update-files/ui-version.json) agree on version, minBuild, Pro and protocol. OTA leaves [latest](https://github.com/ggumtak/myAmgi/releases/tag/latest) unchanged. For APK verify `myAmgi-Pro-<actual>.apk` downloads, matches signing SHA-256 and embedded UI, and verify update-files too. Report in Korean with changes, branch, commit/merge SHA, tests/skips, timings, push/workflow outcome, direct download links and phone checks performed or still pending. Never claim a phone pass from desktop results.
7. **Forward rollback** means restore the last verified content on top of current main, preserve unrelated changes and durable data, rerun Release + Real and publish at a higher version through the same workflow. Recheck assets and the failing scenario. Hold a failed candidate. A phone regression triggers rollback evaluation immediately. Do not erase the collection, prefs or journals to recover.

### Commands and evidence used by each milestone

Run from the repository root in PowerShell with Java 21, Node 22 and Python 3. Set `$run` to the candidate workflow number and `$native` to the verified installed release floor for OTA, or `$run` for APK. For example M1 expects 86 and 75. Stop on every nonzero exit code. Install once per checkout or lockfile change.

```powershell
$env:BUILD_NUMBER = "$run"
$env:UI_NATIVE_BUILD = "$native"
.\gradlew.bat :desktop:installDist :core:test
npm.cmd --prefix web ci
```

**Step** runs the web suite, including the installed desktop engine, and production build. Confirm the integration cases executed (`W/__tests__/ankiRpc.test.ts:385–418,1012` can skip). For Kotlin steps also run `.\gradlew.bat :core:test :app:testProDebugUnitTest` and rebuild `:desktop:installDist` before engine tests.

```powershell
npm.cmd --prefix web test -- --configLoader native
npm.cmd --prefix web run build -- --configLoader native
```

**Release** repeats setup and Step, then runs the following. Run the Gradle Android line for native changes and M7's full verification. The tools workflow checks the signed APK separately. Keep ZIP ≤25,000,000 bytes and expanded UI ≤32,000,000 bytes, no proof assets (`tools/ui_bundles.py:10–34,55–99`).

```powershell
python -m unittest -v tools/test_tools.py
python tools/ui_bundles.py $env:BUILD_NUMBER ota
.\gradlew.bat :app:testProDebugUnitTest :app:assembleProDebug
```

**Real** uses the new private M0 CLI. `MYAMGI_OFFLINE_SOURCE` points only to an owner-provided, closed, consistent **offline snapshot** in desktop data-dir layout outside the repository. Never print its value. No access means gate unverified and shipment held.

```powershell
$perf = 'C:\Users\percy\myamgi-tools\private\perf'
node --test "$perf\gate.test.mjs"
node "$perf\real-check.mjs" --repo "$PWD" --pairs 5 --flows all
```

Every one of **5 cold + 5 warm** trials must pass on the private copy. Home first paint **<1,000 ms**, settled **<2,500 ms**, **zero RPCs >400 ms** across startup and flows except the first Home `graphs` of each measured trial **<800 ms**, **zero pageerrors**, no unaccounted failures, missing assertions, pending work, changed goal or leftover run copy. Report individual values and maxima. Averages cannot hide a miss. Repeat for each new merge candidate. These are desktop gates. Phone checks below are separate owner reports.

## M0 — Private real-data gate

**Goal** — Claude alone builds a repeatable, offline performance and behavior gate before product work.  
**Why** — The synthetic fixture missed a per-card template lookup that held the engine for 78 seconds (`HANDOFF.md:7`).

### Implementation order and contracts

All files here are **new under the private perf directory**. Leave `.proof/real-check.mjs:1–32` unchanged. No new app prefs or production hooks. Use checked JSDoc equivalents of these TypeScript shapes in the private scripts.

```ts
type RpcSample = { op:string, ms:number, waitMs?:number, execMs?:number, failed:boolean }
type Trial = { pair:number, mode:'cold'|'warm', paintMs:number, settledMs:number,
  rpc:RpcSample[], pageErrors:number, goalUnchanged:boolean, flows:Record<string,boolean>, cleaned:boolean }
function assess(trial:Trial): string[]
function runPair(repo:string, pair:number): Promise<Trial[]>
```

1. In `gate.mjs` implement `assess`, `measureHome(page)` and `trackRpc(page)` with a fake clock and `gate.test.mjs`. Start at navigation start, observe the first rendered usable Home shell with a visible deck/start affordance or genuine empty state, excluding skeleton-only frames. Record browser FCP separately. Settle after fresh tree, stats and expected JLPT summary have committed and tracked requests have finished. Confirm with 1.5 s quiet, timestamp the last relevant paint/completion **before** that confirmation interval. Include delayed lazy work, redirects and failures, exclude only the persistent events stream from RPC accounting. Use a finite 15 s step watchdog. Keep only allow-listed method names, no URLs, errors, SQL or DOM text. Collect M2 Server-Timing when present, otherwise leave splits absent.
2. In `real-check.mjs` implement `runPair`, `withCopy` and `main`. Resolve Playwright from the checkout's web dependencies. Replace the fixed token, screenshot and raw exception paths at `.proof/real-check.mjs:4–20`. Verify canonical source/destination, reject live, overlapping, linked or repo paths. Create unique private scratch dirs, copy the snapshot's collection/media and only required sanitized prefs, disable auto-sync and remove credentials **on copies**. Enforce loopback-only network for browser and host. Start `java -cp <repo>/desktop/build/install/desktop/lib/* com.ggumtak.myamgi.desktop.MainKt --port <free> --token <random> --dir <copy> --ui-dir <repo>/web/dist --no-open` (`desktop/src/main/kotlin/com/ggumtak/myamgi/desktop/Main.kt:38–62`). Fresh JVM, browser and context per cold run. Reload same origin/context for warm before mutating. Use 400×900. Check the raw goal before and after via read-only config access outside the measured interval, comparing absence distinctly. In nested `finally` close browser, terminate and await Java, delete only verified run-owned scratch paths, verify absence even on setup failure or interruption.
3. In `flows.mjs` implement `runFlows(page)` after each warm run, tracking all RPCs. Assert actual targets and state transitions. Run `jlpt-review` → Again → Good → Undo → restored head → ReviewEnd (`S/StudyView.tsx:1494–1521,1566–1580,2671–2675`). Use separate eligible cards if necessary. Run daily and exam questions, wrong/retry, reload and verify durable attempts (`J/questions/QuestionRunner.tsx:108–155,229–245`). Exercise Ear playback, 다시 and missing media (`J/Ear.tsx:53–82,94–110`), open/close glyph links (`J/KanjiSheet.tsx:39–65`), check readiness and milestone history on Progress (`J/Readiness.tsx:55–82`, `J/Milestones.tsx:99–116`). Check persistence on restart. Use an isolated missing-media simulation. No real sync. Add M3–M6 scenarios as those features land.
4. In `real-check.mjs` aggregate results and exit nonzero on missing/invalid samples, host loss, a skipped required flow or cleanup failure. On a historical build explicitly label unavailable features as baseline gaps. Establish a baseline and list blocking M1 findings. A failing product baseline informs M1 but cannot authorize release. On this branch run M0 against the complete integrated candidate before shipping. Evaluate each required flow at least once per pair, including restart, and fail the pair if either trial or its flows fail.

**Tests** — `gate.test.mjs` · `threshold boundaries` checks equality and the single graphs exception. `late request moves settle` excludes quiet padding and includes delayed work. `redacts private failures` injects a token, text and URL. `cleanup after failed launch and flow` proves source unchanged and child/copy gone. `rejects incomplete runs` covers missing goal comparison, flow, warm pair and pageerror.

**Verify** — Run the private test command after each step, then setup, Step and Real with the common thresholds. Phone report records baseline launch, responsiveness and any prior hang, or pending. **Rollback** by retiring only the private harness revision and restoring its last working private copy. No deployment.

**Do not** commit the harness, run it on the original, seed an empty substitute, log screenshots, include startup of Java in Home timing, count a generic `body` as success, or involve Codex in M0 implementation. **Korean IDs · Neon polish** — none, developer-only.

## M1 — Harden and ship the merged JLPT branch in one OTA

**Goal** — Release the integrated review, N2 pacing, listening, kanji links and readiness changes together as UI 2.0.86.  
**Why** — The merged paths share data and fixes. The owner needs the freeze fixed without losing the rollback or resetting measurement.

### Implementation order and contracts

1. Fetch and inspect the actual 2.0.85 rollback tree. Merge current main into `codex/jlpt-ear` on an integration branch, preserving unrelated remote work. Compare both parents, `f55d5ec`, `e5c3a2f` and the full added-file list against `b459299`. Resolve the reverted fast-path files deliberately, including tests, lazy imports and Long handling. Validate the integrated tree before tuning. Keep an immutable ref to the known-good UI.
2. Extend `J/sqlShape.test.ts:8–18`. Normalize whitespace, quoting and aliases, reject direct per-row `JOIN templates`, wildcard/blob projections from `templates` or `notetypes` including alias `.*` and `.config`. Allow the projected materialized `tpl(ntid,ord,name)` and indexed metadata lookups. Preserve `J/counts.ts:20–54,65–87` and `J/dailyExtras.ts:13–19`. Time **each** path below on M0, save sanitized before/after plans privately. Fix each >400 ms individually and compare IDs, order and counts before proceeding.
   - `W/anki/noteFields.ts:22–64 wordRows` recent mode has two correlated revlog maxima. If slow, group the matching rated history once by cid using conditional maxima, join narrow candidate IDs and keep the same type/ease predicates, nulls and tie ordering. Fetch rendered fields only for selected IDs in `J/earData.ts:63–83 prepareEar`.
   - `J/earData.ts:99–127 groupWords/linkedWords/gloss` and `W/anki/noteFields.ts:41–61` glyph mode. Restrict type, ordinal and level first, bind glyphs, project just required fields, preserve missing-details fallback, known-first order and single-glyph validation. Replace broad `questionIndex` gloss loads with narrow candidate reads for Front/Expression and the matching back fields. No truncation that changes matches.
   - `J/Milestones.tsx:17–67 otherLevels/loadReviews/useMilestones`. For a slow search sequence batch by level/course using the same scope, suspension and completion rules, returning counts/existence only. Keep partial data from awarding achievements (`J/milestoneLogic.ts:117–132`). No extra Home queries.
3. Add `W/anki/readDeadline.ts` **new**, `withReadTimeout<T>(signal:AbortSignal|undefined, read:(s:AbortSignal)=>Promise<T>):Promise<T>`. In `W/anki/rpc.ts:51–107 callRaw/rpc` and `W/host.ts:256–312,411–415 postHost/sendHost` opt in audited reads only. Use an explicit read allow-list plus an explicit read flag from SELECT-only `rows` (`W/anki/noteFields.ts:13–17`), never classify all `runDbCommand` as reads. Include timing, deck tree/current, graphs, preferences, config reads, searches and metadata reads. Unclassified operations keep existing semantics. Compose caller abort with a 10 s timeout, remove listeners and timers in finally. Preserve unset-key handling at `W/anki/config.ts:11–18`.
4. Add `optionalDeadline<T>(work:(s:AbortSignal)=>Promise<T>, parent:AbortSignal):Promise<T>` to `J/optionalRead.ts:7–62`. Race an explicit 2 s rejection even if the loader ignores abort. Preserve a previous value for the exact same scope. Distinguish failed, empty, cancelled and superseded states. Guard every publish by generation, including retry, unmount and late success. Apply to `J/usePlan.ts:21–53,61–77,113–175 identity/load/useOptional/usePlan`, `J/JlptView.tsx:30–45`, `J/HomeCard.tsx:32–50`, `J/Milestones.tsx:46–81`, `J/Readiness.tsx:19–29` and visible loaders in `J/questions/QuestionRunner.tsx:44–60,108–155`. Use `J/InlineRetry.tsx:1–10` on failure. In `D/DeckListView.tsx:314–350,391–427` pass signals to tree, current deck and graphs, add the optional signal in `W/anki/decks.ts:111–113 getCurrentDeck`, defer optional loads until after paint and expose a retry even when graphs fails and the streak guard hides HomeCard. Bound tree/current display waits separately from optional statistics. M5 replaces this orchestration. Keep practice drafts, selected answers, durable repair/write queues and working panels. Avoid immediate retry loops or starting expensive fallback reads after timeout.
5. Verify port behavior before migration. `A/MyAmgiApp.kt:51–87` prefers 47123 and falls back to port 0. `C/host/HostServer.kt:95–98` embeds the bound port in the origin and desktop `Main.kt:101` defaults to 0. Run the same synthetic profile on two ports and confirm a different localStorage namespace while host prefs survive. This is loss of access to the old origin. No code can read another origin's storage.
6. Add **new** `J/homePrefs.ts` with `readClock(prefs:HostPrefs, stamp:string, goal:Goal, now:number):number|undefined`, `clockPatch(prefs:HostPrefs, stamp:string, goal:Goal, at:number):HostPrefs`, `readSummary(prefs:HostPrefs,id:string):Summary|undefined` and `summaryPatch(id:string,summary:Summary):HostPrefs`. Use the following host JSON via the existing serialized `setPrefs` in `W/context/AppContext.tsx:361–405`. Reuse loaded prefs, wait for successful prefs hydration, merge against the latest state inside the write queue and skip equal patches. No new per-render prefs RPC. Extract `type Summary = ReturnType<typeof summary>` from the existing projection. Add `W/context/AppContext.tsx` hydration status and a serialized `patchPrefsFromLatest(make:(prefs:HostPrefs)=>HostPrefs):Promise<boolean>` alongside `writePrefs` for read-modify-write patches. Do not enqueue a write from inside the same queue and await it.
   - `jlpt.goalClock.v1 = {entries:Array<{stamp:string,level:Level,examDate:string,at:number}>}` with up to 32 unique (decimal col.crt, level, valid date) triples, newest observations retained, positive safe epoch ms ≤ now. For `J/settings.ts:46–62 goalClock` prefer valid collection savedAt, then matching host entry, then same-origin valid legacy `jlpt.goalClock/<stamp>/<level>/<examDate>`, then first observation. Persist a missing observation once. Keep an in-memory fallback on write failure and retry explicitly. Never evict the active triple, reset an existing clock or create a goal. M2 transfers this key.
   - `jlpt.home.summary.v1 = {id:string,summary:{level:Level,date:string,countdown:string,status:string,due:number,words:number,grammar:number,started:number,count:number,next:string}}` per `J/HomeCard.tsx:9–40 summary/lastSummary`. Exact identity from `J/usePlan.ts:21–31` uses crt/day/effective savedAt/level/examDate/mod/usn. Include daily quota settings in the new cache identity, reject incompatible legacy summaries and recompute. Validate finite nonnegative integers, started ≤ count and bounded display labels. No note text. Read legacy same-origin cache only for a proven match. Write only complete fresh results, retain old local keys for rollback, no ongoing localStorage writes. Display only, never authorize study from a cache.
7. Validate lazy placement on `J/usePlan.ts:175–205` and `J/HomeCard.tsx:41–47`. Defer heavy reads until the relevant screen, keep the Home path summary-only. Prepare an **actual tested rollback commit** on a separate local branch from the final candidate restoring the known 2.0.85 runtime UI content and retaining unrelated main changes. Compare restored paths to that ref. Record the rollback SHA, procedure and measured preparation time. Return to the candidate, rerun gates, ship once. After a squash use the prepared diff on the deployed base.

**Fail closed and edge cases** — Unknown origin, corrupt/future observations, unavailable prefs, stale identity, partial course failure, date rollover, rapid tab switch, repeated retry, slow response body, unavailable media and large IDs. Cache mismatch is a miss. A failed source cannot imply zero work, completed milestones or safe navigation.

**Tests** — Add these cases alongside current tests.

- `J/sqlShape.test.ts` · `rejects blob reads and accepts narrow materialized metadata` uses positive and negative SQL snippets. `W/__tests__/ankiRpc.test.ts:983–1021` · `preserves linked results and undo on projected reads` exercises synthetic large config, missing details, both gloss sources, milestone counts, revlog priority and unchanged undo.
- **New** `W/anki/readDeadline.test.ts` · `times out only opted-in reads` checks 10 s, body hangs, external abort, unknown methods and one call each for write/sync/import/export. `J/optionalRead.test.ts` · `settles at two seconds and ignores a late generation` covers cancel, retry, failed cached refresh and no spinner.
- `J/settings.test.ts` · `keeps first observation across ports without saving a goal` covers legacy import, corruption, savedAt precedence, unrelated prefs and write failure. `J/HomeCard.test.tsx` · `shows matching host summary and retries without overwriting good data` checks hidden Home, changed day/goal/settings, no write loop and stale rejection. `J/milestones.test.tsx` · `partial history cannot award or persist` checks retry.

**Verify** — Step per slice, Release + Real including the four query timings, port change and rollback rehearsal. Confirm UI 2.0.86 or recorded successor in update-files on APK 75. Phone report covers cold start, no frozen Home, N2/date/minutes/kanji unchanged, progress after restart, Again/Good/Undo, daily/exam persistence, listening and offline missing media. **Rollback** — use the prepared forward commit immediately for a hang. APK 75 can reapply a bad OTA after built-in recovery, so verify the higher manifest.

**Do not** split the integrated release, add native dependencies, call a timeout proof of speed, change settings to fix performance, or serialize journals into summaries.

**Korean IDs · Neon polish** — `read.retry` “다시 시도” (reuse `retryLabel`), `read.stale` “최근에 확인한 기록이에요.”, `jlpt.readFailed` “JLPT 학습 기록을 불러오지 못했어요.”, `jlpt.clockSaveFailed` “측정 시작일을 저장하지 못했어요.”, `jlpt.historyRetry` “달성 기록을 다시 확인해 주세요.”

## M2 — Native reliability and transfer (“APK 76”)

**Goal** — Ship the next signed Pro APK immediately after M1 with serialized OTA recovery, observable engine stalls and typed JLPT transfer.  
**Why** — Recovery must survive a restart, remain available while the engine is busy and preserve portable study records.

### Implementation order and contracts

1. Add **new** `A/update/UiUpdateCoordinator.kt` and `A/update/FailedUiStore.kt`. One process-wide nonblocking admission lock covers check, cache refresh, download, stage, validation, swap, startup repair and recovery. Use private locked helpers to avoid recursive acquisition. No lock on the UI thread. Use durable app-private storage outside all OTA directories and transfer prefs. Write atomically and verify before removing anything.

```kotlin
data class UiIdentity(val version:String, val sha256:String, val flavor:String, val minBuild:Int)
data class FailedUi(val schema:Int, val bundle:UiIdentity, val failedAtMs:Long)
fun isBlocked(candidate:String, failed:FailedUi?):Boolean
fun recover(expected:UiIdentity):Boolean
fun <T:Any> tryExclusive(work:()->T):T?  // null means busy
```

   Private keys `ota.failed.v1` = JSON FailedUi with schema 1, `ota.installed.v1` = JSON UiIdentity. Derive a stable SHA-256 over the validated installed relative-path/file content manifest, sorted and length-framed. Compute off the main thread once per installation, including an existing APK 75 OTA during reconciliation. Never hash per asset request. Preserve the highest failed version across restarts. Use `UiBundle.compareVersions` including equal semantic versions. Changed bytes at the same version remain blocked. Invalid state disables OTA activation until safely reconciled. Built-in UI remains available.
2. In `A/update/OtaUiUpdater.kt:57–74,82–127,135–179 parseNewerVersion/check/apply` check the failure floor against the advertised and extracted versions and re-check the current active version, exact expected version, flavor, protocol, minBuild and integrity immediately before install. In `A/host/AndroidHost.kt:379–420,474–521,572 updateCheck/updateApply/buildUpdatePayload` guard cached and uncached paths, return `{started:false,applied:false,inProgress:true}` on overlap, retain APK precedence and existing permission flows. Clear stale candidates on recovery and always release in finally. Verify `W/useUpdateNotice.ts:113–140` does not reload on busy or re-offer the quarantined version.
3. In `A/MyAmgiApp.kt:48–70` reconcile `ui-ota`, `ui-ota-old`, staging and partial ZIP under the same lock before serving. Keep a complete compatible allowed target, else restore a complete allowed backup or built-in. Never promote unverified staging. In `C/host/UiBundle.kt:33–94,106–138 resolveOta/install` and `C/host/HostServer.kt:62–63` inject the current failure floor and invalidate cached selection on swap/recovery, including a matching file timestamp. `A/ui/MainActivity.kt:459–491 restoreBuiltInUi` captures the displayed identity, rechecks under lock, persists quarantine **before** cache invalidation and deletion, then reloads built-in once. Stale dialog must never delete a newer OTA. Persistence failure leaves files intact and reports retry. Avoid repeated recovery of the same version after partial deletion.
4. Add **new** `C/engine/EngineHealth.kt` and instrument `C/engine/AnkiEngine.kt:56–57,155–210,443,490,542,617–636 withBackend/rawCall` and explicit synchronized bulk paths. Use monotonic timestamps on entry, acquisition and completion. Publish one immutable snapshot through an atomic reference, restore nested context in finally. Preserve lock-free progress and abort routes. No payloads or SQL in logs.

```kotlin
data class EngineHealth(val activeOp:String?, val activeSinceMs:Long?, val queued:Int,
                        val waitMs:Long?, val execMs:Long?)
fun health():EngineHealth
fun <T> measured(op:String, block:()->T):T
```

   `activeSinceMs` uses monotonic process time. Return elapsed duration too. Idle has null active fields. Completed wait and execution belong to the same operation. Log total >2,000 ms or lock wait >1,000 ms via `C/host/HostLog.kt:20–22 warn`. In `C/host/HostApi.kt:47–50,111–145 handlers/call/ankiCall` expose authenticated POST `/api/host/health` without collectionAccess, backend, prefs, UI update lock or file IO. Pass request-local timings to `C/host/HostServer.kt:250–254,468–492,524–545 ankiRpc/hostFunction` for `Server-Timing: wait;dur=…, exec;dur=…`. Never infer a request's split from another request's last sample. Update M0 parsing privately.
5. Add **new** `A/ui/UiWatchdog.kt` with `fun decideWatchdog(activeOta:Boolean, foreground:Boolean, stalledMs:Long, busyWrite:Boolean):WatchdogAction` returning `NONE`, `WAIT` or `OFFER_RECOVERY`. Extend `A/ui/MainActivity.kt:392–415,431–491,538–551,1012–1029` with a lifecycle-bound runtime check after `uiReady()`. Keep the 15 s boot check. While foreground OTA is active, sample native health independently every 2 s and allow one outstanding trivial WebView responsiveness probe. At ≥15 s of unanswered probe or continuously stalled foreground read offer wait or built-in recovery once per affected launch. Recheck lifecycle, identity and busy state on tap. During writes, unknown operations, sync, backup, import/export or transfer offer waiting only, defer reload until safe. Cancel callbacks on pause, navigation, renderer loss and destroy. A hung native operation can outlive a UI reload. No claim that reload terminates it.
6. Add **new** `C/host/JlptTransferPreferences.kt`, `fun rule(key:String):((JsonElement)->Boolean)?`, delegated explicitly from `C/host/TransferPreferences.kt:15–45,52–104 portable/validate/changes/rule`. Use the schema below. Keep existing profile checks. Reject malformed incoming or unsupported keys before replacing anything. Never silently export a partial recognized journal. Preserve unrelated nonportable keys. Exercise replacement, safety backup, interrupted restore and old archives with absent JLPT keys. Follow existing replace semantics for portable keys, prevent cross-collection journal replay. At `W/components/settings/OfflineTransfer.tsx:102–109` and `README.md:54–74` warn that APK-76-generation archives containing JLPT fields require APK 76 or later on the receiving device. Use the actual shipped code in user documentation and update both devices first. Older archives still import. Keep the **1 MiB total encoded header** at `C/host/TransferArchive.kt:27–42,66–74,101–134`. Fail explicitly on overflow, no truncation.

### Exact durable JLPT allow-list

Only these host keys. Reject extra object fields, wrong JSON types, fractions, unsafe integers, invalid dates and out-of-bounds arrays. Day means round-tripping ISO calendar date. Stamp is decimal col.crt text, writer and record IDs are 24 lowercase hex digits, timestamps are positive safe epoch ms. Omitted optional fields differ from null. Preserve row order and IDs.

| Key | JSON and validation source |
|---|---|
| `jlpt.showHome`, `jlpt.kanjiWeekly`, `jlpt.words`, `jlpt.grammar`, `jlpt.minutes`, `jlpt.weeks` | Boolean, 1–9999, 0–9999, 0–9999, 1–1440, 0–52 respectively (`J/settings.ts:80–105`). |
| `jlpt.bookMinutes.v1` | Object keyed by day, minutes 1–1440. Zero is absence. Bound by header size (`J/settings.ts:108–126`). |
| `jlpt.goalClock.v1` | M1 entries schema, 32 max, no duplicate triple. No collection goal. |
| `jlpt.milestones.v1` | Array of unique `{id:string,title:string}`, preserve empty array. Bound to 1,024 entries, ID 1–64 safe letters/digits/dots, title 1–256 plain characters. Match generated IDs at `J/milestoneLogic.ts:47–55,76–114,124–132`. |
| `jlpt.ear1` | `{stamp,ids:string[]}`, ≤100 unique positive decimal strings of 1–19 digits, no leading zero (`J/earData.ts:10–24,63–67`, `J/Ear.tsx:82`). |
| `jlpt.attempts.v1` | `{collection:"<crt>/<decimal ntid>",writer,months:Record<"01"…"12",Row[]>}`, ≤1,024 rows/slot, month matches day (`W/anki/noteFields.ts:71–74`, `J/questions/storage.ts:6–62`). |
| `jlpt.practice.v1`, `jlpt.mock.v1` | `{stamp,writer,records:{books:Book[],sessions:Session[],mocks:Mock[]}}`. Practice ≤32 books, ≤1,024 sessions, empty mocks. Mock ≤128 mocks, other arrays empty (`J/companionStorage.ts:8–40,55–72`). |

- `Row = [at,YYYYMMDD,noteId,typeIndex,levelNumber,choice,flags,ms,reason?,finished?]` length 8–10. Positive safe note ID, type 0–8, level 1–5, ms ≥0, flags 0–5 encode exam/ correct/ unknown bits 1/2/4. Unknown requires null choice, else `^[a-zA-Z0-9_-]{1,48}$`. Reason −1 or 0–4 on incorrect answers only, finished 0–100 only for exams. Freeze index order from `J/questions/types.ts:4–20`.
- All records have `{id,at}`. Skill is reading/listening. Book adds `{skill,title,unit,current,total,deadline,link,archived?:boolean}`, nonblank title ≤100, unit 0–2, total 1–9999, current 1…total+1, valid day, empty or credential-free HTTP(S) link ≤1024. Session adds `{day,skill,minutes,book?:id,correct?,total?,reasons:number[]}`, minutes 1–1440, paired scores or neither, ≤2 reasons 0–4. Mock adds `{day,level,timed:boolean,retake:boolean,readingOnTime?:boolean,sections:{correct,total,score?}[]}`. Pairs require 1–999 total and 0…total correct. N4/N5 have two sections, others three. Scores 0–60 except first of two 0–120 (`J/companion.ts:7–21,38–59`).
- Exclude `jlpt.timer.v1`, `jlpt.home.summary.v1`, `home.cache.v1`, OTA state, sync secrets, unknown keys and all collection configuration from this allow-list.

**Tests** — Add these literal cases.

- **New** `AT/update/UiUpdateCoordinatorTest.kt` · `overlapReturnsBusy`, `failedVersionSurvivesRestart`, `interruptedSwapUsesOnlyCompleteAllowedBundle`, `staleRecoveryCannotDeleteNewerUi`. Race two callers with a latch, test equality with different bytes, lower/newer versions, persistence failure and crashes at each rename.
- **New** `CT/engine/EngineHealthTest.kt` · `separatesWaitAndExecution` uses fake monotonic time and contention, nested and throwing operations. `CT/host/HostServerTest.kt` · `healthAvailableDuringExclusiveTransfer` proves auth, no backend lock, sanitized response and independent timings. **New** `AT/ui/UiWatchdogTest.kt` · `offersRecoveryOnlyForStalledForegroundOta` tests the extracted decision function, cancellation, busy writes and duplicate suppression.
- `CT/host/TransferPreferencesTest.kt` · `jlptDurableRoundTrip`, `invalidJlptRejectedBeforeReplacement` use web-shaped fixtures for every key, oversized and wrong-domain rows, month mismatch, large ntid, nulls and exclusions. `CT/host/TransferArchiveTest.kt` · `legacyAndHeaderLimit` checks old archive and overflow. `CT/host/TransferRecoveryTest.kt` · `interruptedJlptReplacementRestoresOriginal` compares all original durable values.

**Verify** — Native Step, Release + Real with timing splits and the same thresholds. Verify latest signed Pro and update-files. Phone report covers upgrade over APK 75, two rapid apply taps, synthetic broken OTA → recovery → restart → newer OTA, paused/resumed watchdog, busy sync safety and old/new transfer on disposable profiles. **Rollback** — recover UI locally where appropriate. For a native defect ship a higher signed corrective APK retaining quarantine and new archive readability. Do not downgrade over migrated data.

**Do not** force unlock, call `abortAll()`, implement a global abort, kill the process, retry writes, weaken token checks, export a namespace, auto-install a blocked version or silently change archive limits.

**Korean IDs · Neon polish** — `ota_stalled` “화면이 오래 응답하지 않아요.”, `ota_wait` “더 기다리기”, `ota_restore` “기본 화면으로 돌아가기”, `ota_quarantined` “새 화면 업데이트가 나오면 다시 확인할게요.”, `ota_recovery_failed` “기본 화면으로 돌아가지 못했어요. 다시 시도해 주세요.”, `transfer_jlpt_version` “두 기기 모두 앱을 업데이트한 뒤 기록을 옮겨 주세요.”, `transfer_jlpt_invalid` “JLPT 기록 형식을 확인할 수 없어요.” Use the version warning on export before transfer, since older receivers cannot display new copy.

## M3 — Review continuation, part 1 (OTA)

**Goal** — Offer useful work while learning cards wait and show order advice only for a proven obstruction.  
**Why** — Excluding the stopped deck currently inflates blocked counts and the wait branch prevents the next decision.

### Implementation order and contracts

1. In `J/plan.ts:43–66` add `ReviewStep.orderBlocked?:boolean` and `readyAt?:number` alongside numeric `blocked`. Preserve `ReviewRow.readyAt` in epoch ms. In `J/reviewQueue.ts:52–60,79–126 beforeNew/reviewRows` compute the following **before** excluding the stopped deck, using existing limit-adjusted `available`, `all` and due intraday `learn`. SQL `Bucket[8]` is seconds (`J/counts.ts:44–52`), convert once. Preserve each finite earliest deadline even on excluded steps.

```ts
// all and available here are the blockable review portions after the day-learning split.
const prefix = beforeNew(all, node.newCount, mix ?? 0)
const accessible = Math.min(available, prefix)
const blocked = mix === 1 || !node.newCount ? 0 : Math.max(0, available - accessible)
const orderBlocked = (mix === 0 || mix === 2) && blocked > 0
const ownReady = did === stopped ? 0 : accessible + learn + allowedDayLearning
```

   Require known valid mix when new and available reviews coexist, otherwise mark the row failed. Exclude learning from blocked, including day-learning in SQL state 1. Split queue 3 out of the blockable queue 2 total in `readBuckets` by appending a day-learning count to `Bucket` and carrying it through the existing cap once. Allocate the allowed day-learning portion first, subtract it from both review inputs to the formula and add it once to actionable counts. Keep mixed button totals, checklist totals, buried/limited/tomorrow and leaf-first ranking distinct. Stopping suppresses selection only. Never recalculate blocked from the stopped zero.
2. Add **new** `J/continuation.ts`. Keep all I/O in `J/data.ts:26–49 readReviews/nextReview/loadSnapshot`. Export the pure function and a separate loader. No new prefs.

```ts
type CourseKey = 'kanji'|'words'|'grammar'
type Candidate = {course:CourseKey, deckId:number, label:string, cap:number}
type Action = {kind:'review', deckId:number, label:string, due:number, mixed:boolean}
  | ({kind:'new'} & Candidate) | {kind:'optional'|'wait'|'done'|'unknown'}
type Continuation = {action:Action, readyAt?:number, orderBlocked:boolean}
type Stop = {deckId:number, atNew:boolean, hasReviews:boolean}
type Inputs = {stop:Stop, rows:Today['reviews'], candidates?:Candidate[], failed:boolean, now:number}
function nextAction(input:Inputs):Continuation
function loadNextAction(stop:Stop,prefs:HostPrefs,signal:AbortSignal):Promise<Continuation>
```

   Read goal, tree and engine timing once, then buckets/order. Compute the minimum finite future readyAt across **all** in-scope kinds before exclusions. Preserve the stopped deck's deadline. Use `undefined` for no finite deadline. The loader calls the pure decision with candidates omitted for the first pass. Return a review if possible, otherwise `unknown` until the second pass supplies candidates, including an explicitly empty array. On an actual read failure stop at `unknown`. Order advice needs that deck's `orderBlocked`, actual new head and positive queued review count. Missing required data yields unknown with retry, never inferred completion. Reuse `reviewPlan` (`J/plan.ts:135–147`) in words → basic → book → grammar order, preserving pure children first and disclosing mixed review. Only if no actionable required review remains, reuse `courses`, `dailyKanji`, `readDaily` and `checklist` (`J/counts.ts:61–118`, `J/dailyExtras.ts:13–40`, `J/plan.ts:78–123,173–194`) with the same root/clock and study day. Factor the quota-only part of dailyKanji before related-word reads. Avoid the existing dailyExtras → data import cycle by moving `findDeck/availableNew/deckTarget` at `J/data.ts:8–24` into **new** `J/deckTarget.ts` and re-exporting it.

   Choose positive eligible kanji → words → grammar. Use `min(remaining,available,target.newCount)` for kanji and existing `recommended` for the others. Missing target, zero stock or zero limit cannot start. Next offer optional work via Today when optional kinds have due work, else wait for a real deadline, else done for **currently actionable** work. Keep deferred/blocked facts visible. Do not infer question or book completion from missing detail. Preserve the old `nextReview` adapter for existing callers/tests until migrated.
3. Change `J/ReviewEnd.tsx:7–49` and `S/StudyView.tsx:946–958,1259–1272,2671–2675`. Pass real head and count separately. Remove both waiting short-circuits. Render wait text **alongside** the action, inline retry and exit. Use a stable effect keyed by stop, collection revision and request, never by formatted countdown. Use one cancellable deadline recheck on maturity/focus, bounded timeout, no timer loop on stale past values. Refresh the actual queue for the current deck at maturity, including a previously stopped deck. Only a user tap may change routes. Next review uses `studyPath(id,'jlpt-review')`. During M3 show planned new amount and open the matching task on Today, with no direct uncapped study link. Add optional `task` parsing at `W/App.tsx:116,142,913` and pass through `J/JlptView.tsx:26–45` to `J/Today.tsx:106–121,159–165` for focus only. Keep direct manual choices intact. M4 enables verified in-place continuation.
4. Add optional `section?:'order'` to `W/App.tsx:124,187–189,927–928` for `#/deck-options/<id>?section=order`. In `W/components/options/DeckOptionsView.tsx:83,141,1108–1113,1260–1277` open advanced `Disclosure` using its existing `defaultOpen` (`Disclosure.tsx:6–15,25–40`), scroll/focus `#opt-new-mix` once after async load. Ignore unknown sections. Never mark dirty, change or save the setting on arrival.

**Fail closed and edge cases** — Missing preset with relevant new work, unknown mix, failed buckets/course, no target after sync, mixed parent or sibling, buried and exhausted limits, repeated Again, 600 s or longer waits, a newly due card during lookup, time-zone change, deck deletion and double tap. Suppress stale actions. Learning alone, mix 1, empty queue or no positive queued reviews never produces an order hint.

**Tests**

- **New** `J/reviewQueue.test.ts` · `stopping does not create blocked reviews` checks mixes 0/1/2, queue 1/3, no new, capped, unknown, buried, mixed and stopped cases. `J/data.test.ts:40–63` · `keeps earliest deadline across stopped and mixed rows` checks seconds → ms and no double counting.
- **New** `J/continuation.test.ts` · `chooses reviews before reading quotas`, `orders remaining work and waits safely` cover every action, incomplete data and unchanged kanji pace. **New** `J/ReviewEnd.test.tsx` · `wait and next action coexist` checks one reload on maturity, retry, exit, no auto-navigation, correct deck options link. **New** `W/components/options/DeckOptionsView.test.tsx` · `order link expands without saving`.
- `W/__tests__/ankiRpc.test.ts:1011–1043` · `real new-first and review-first ends preserve undo` checks actual heads, blocked, next label/count and history before/after reads, with original ≤6 budget intact.

**Verify** — Step, Release + Real at the common thresholds. Extend private flows with a wait plus another eligible deck, exhausted limits and a genuine order obstruction. Phone report covers Again near the end, one-tap next review during wait, time recheck, no hint for mix 1, advanced setting focus and Back. **Rollback** — forward restore the M2 built-in web content, no migration.

**Do not** treat every skipped card as blocked, surface optional work first, run quota reads when reviews exist, preload Progress, start uncapped new study from ReviewEnd, change a preset or auto-switch.

**Korean IDs · Neon polish** — `loop.finishedNow` “지금 할 복습을 마쳤어요.”, `loop.wait` “{time} 뒤에 다시 볼 카드가 있어요.”, `loop.review` “다음 복습 · {label} {count}장”, `loop.plan` “{course} {count}{unit} 확인하기” (자 for kanji, 개 for words/grammar), `loop.optional` “선택 학습 보기”, `loop.leave` “오늘의 JLPT로”, `loop.order` “새 카드 뒤에 복습이 남았어요.”, `loop.orderHelp` “고급 설정에서 새 카드와 복습 순서를 확인해 주세요.”, `loop.options` “덱 설정”, `loop.checking` “다음 학습을 확인하고 있어요.”, `loop.unknown` “다음 학습을 확인하지 못했어요.”, `read.retry` as above.

## M4 — Review continuation, part 2 (OTA)

**Goal** — Continue new work in the same proven leaf within quota and offer a quiet return when reviews become due.  
**Why** — Anki may return more new cards than requested. A voluntary return protects the current question and immediate Undo.

### Implementation order and contracts

1. Add **new** `J/newQuota.ts`. Implement independent proof of eligibility and quota calculation. Use M3 candidate identity plus fresh engine facts, never a URL count, cached summary or `ReviewStep.mixed`. No persisted cap or timer.

```ts
type Scope = {stamp:string, day:string, revision:number, deckId:number, course:CourseKey,
  goalKey:string, targetKey:string}
type Proof = {scope:Scope, cap:number, eligibleIds:ReadonlySet<string>, cutoffMs:number}
type Charge = {cid:string, step:number, scope:Scope}
type Gate = 'allow'|'stop'|'recheck'
function proveNewScope(candidate:Candidate, prefs:HostPrefs, signal:AbortSignal):Promise<Proof|null>
// S/reviewQueueState.ts imports Proof as a type only.
function gateHead(head:{cid:string, did:number, queue:number}|undefined,
  proof:Proof|null, remaining:number, valid:boolean):Gate
```

   Reuse M3 quota calculation, `J/counts.ts:28–54,65–79,93–116` and `J/dailyExtras.ts:13–39`. Require selected normal deck = target = stopped deck, zero children and a fresh tree with positive newCount. Query **all queue=0 cards in that leaf** once, constrained by did with a narrow projected join. Include non-target rows in the comparison. Require type 0, odid 0, unambiguous source, matching template, level and N5 split or exact kanji source/single glyph. Exclude previously introduced or reset cards using positive-ease learning history. Reject any foreign, unknown or unclassifiable sibling, filtered deck, inconsistent cardinality or partial query. Require safe positive integer cap bounded by both recommendation and eligible stock. Use decimal IDs, no field blobs in the retained set.
2. Add a pure introduction ledger in **new** `S/introductionLedger.ts` with `recordIntroduction(charge:Charge):void`, `undoIntroduction(step:number,inverseStep:number):void`, `redoIntroduction(step:number,inverseStep:number):void` and `remaining():number` on a per-proof `IntroductionLedger`. Remaining equals `max(0, proof.cap - uniqueActiveCharges)` within the current baseline. In `S/sessionProgress.ts:3–8,43–48,75–116` carry optional `introduction?:Charge` through recorded answer, inverse step and redo. Keep the existing undo return value. Charge once after **successful** `answerCard` for a proven first introduction, any rating including Again. Compare the pre-answer queue head **and underlying card state**. A learning/relearning repeat, failed request, edit, flag, bury, suspend or deletion never consumes a slot. Bind to returned `status.lastStep`, refund only the matching undo counter, recharge only its matching inverse redo. An unrelated operation never changes remaining. New grading clears redo. Missing/ambiguous status or an uncertain mutation result freezes new activation until SQL reconciliation. Never resend an answer. Reconcile from current first introductions and remaining quota on remount, sync, edits affecting scope, import, rollover and history gaps. Reset the local delta at each new baseline, never subtract it twice.
3. Extend `S/reviewQueueState.ts:1–8` with `gateHead` and `canPrepare`. Add **new** `S/useJlptContinuation.ts` to own proof, generation, in-place mode, earliest deadline and return state. In `J/ReviewEnd.tsx:7–49` add optional `onContinueNew(candidate:Candidate):void` and keep it unwired until step 4. The following behavior applies only once every gate is active and proof succeeds. Revalidate on tap. Keep the selected deck, switch in memory from review-only to capped study with the same component and history. Stay review-only on failed proof or refresh and offer Today. For another deck use the M3 Today handoff. A refresh of a continuation must never fall through to unrestricted `?jlpt=1`. Route explicit planned starts in `J/Today.tsx:28–44,106–121` through the same proof when resuming a continuation. Preserve separate manual optional study.
4. In `S/StudyView.tsx:228–254,279–281,858–960,1023–1068,1104–1159,1494–1534,1566–1612,2365,2470,2671–2675` put a **single** gate before publishing a queue, preparing/rendering a card, preloading either loop, exposing activeCard and sending an answer. Cover initial selection, normal/quiet refresh, recovery of undone card, answer prefetch, restore, sync, timer and remount. No speculative new-card preparation beyond remaining capacity. Capture pre-answer state, update ledger before consuming prefetched results, invalidate stale prepared cards and audio. Use the same check for `recoverUndoneCardInQueue` at lines 242–266. A restored card that fails proof must not be promoted. Wire the step 3 callback only after all paths use the gate. At cap zero stop at the next new head, keep due non-new heads available and route back to ReviewEnd. Never search past a rejected head. Recheck generation and head ID after awaits and immediately before grading. Keep regular study untouched.
5. Carry the earliest finite `readyAt` in memory across explicit JLPT handoffs, keyed by stamp/day/goal, via **new** `J/returnReminder.ts` with `remember(scopeKey:string,at:number):void`, `clear(scopeKey:string):void` and `isDue(now:number):boolean`. Rebuild from review buckets on entry after lost state. In `S/useJlptContinuation.ts` schedule one timer and check visibility/focus. Mark pending at maturity, show once at the next **question boundary** with active prepared card, `!showAnswer && !answering`, no modal, break, hidden frame or in-flight history action. No interruption, focus stealing or replacing a typed answer. On tap re-read review availability including the originally stopped deck with **no exclusion**, guard against stale scope/double tap, refresh in place for the current deck or use explicit review navigation for another. Clear/re-arm if gone or rescheduled. A failed read keeps current card and retry. No selection during probing (`W/anki/decks.ts:190–201` can clear redo).

**Fail closed and edge cases** — A parent with pure due cards and mixed unseen cards, reset history, large IDs, unknown quota, stale prefetch after final Again, retries, duplicate events, undo across remount, rollover during a revealed answer, deleted target, foreground after multiple maturities and timer expiry during grading. Block new display and grading until proven. Preserve the ability to exit, retry and undo.

**Tests**

- **New** `J/newQuota.test.ts` · `proves every new sibling in a normal leaf` covers mixed templates, foreign queue 0, filtered/parent decks, zero limits, N5 extra, kanji carryover and changed scope. `S/sessionProgress.test.ts` · `charges first Again once and follows inverse steps` covers every rating, repeated learning, unrelated undo, redo and unknown status.
- `S/reviewQueueState.test.ts` · `blocks exhausted head on every entry path` checks fetch, both prefetch loops, history restore, timer, sync and stale renders. **New** `S/useJlptContinuation.test.tsx` · `offers return only at a safe question boundary` checks hidden/revealed/answering, revalidated tap, no automatic selection, stale disappearance and same-deck history.
- `W/__tests__/ankiRpc.test.ts:906–946,1011–1043` · `real cap survives Again undo redo and remount` uses cap 1 with at least two new cards, checks queue head, revlog and SQL-derived remaining after each operation. `mixed new sibling vetoes an otherwise pure review leaf` checks independent eligibility. `due reminder reads preserve current deck and undo` checks no selection until a deliberate switch. Simulate sync version changes and day boundary on disposable fixtures.

**Verify** — Step, Release + Real under the common thresholds. Add capped Again/Undo/Redo, no overrun, re-entry and due return to M0. Phone report covers two- and four-button input, last new card, immediate Undo, quiet prompt after answer, ignored prompt, tap after a stale deadline, suspend/resume and day change. **Rollback** — forward restore M3, discard only transient cap/reminder state. Already recorded answers remain with Anki.

**Do not** add per-card SQL, count passes as introductions, spend on learning repeats, trust client URL quotas, preselect a deck, expose an over-cap answer through keyboard/gesture, use `intradayLearningOnly=true` or auto-navigate.

**Korean IDs · Neon polish** — `loop.newKanji` “새 한자 {count}자 이어하기”, `loop.newWords` “새 단어 {count}개 이어하기”, `loop.newGrammar` “기본 문법 {count}개 이어하기”, `loop.capReached` “오늘 계획한 분량을 마쳤어요.”, `loop.scopeUnknown` “남은 분량을 다시 확인해 주세요.”, `loop.returnReady` “다시 볼 카드가 준비됐어요”, `loop.returnAction` “복습하기” (together “다시 볼 카드가 준비됐어요 · 복습하기”), `loop.returnGone` “지금은 다시 볼 카드가 없어요.”

## M5 — Home counts and read scheduling (OTA)

**Goal** — Show accurate blue, red and green counts at every deck level, with responsive startup and one answers/time footer.  
**Why** — Parent counts already include children and actual answers can repeat. Waiting on graphs delays an otherwise usable Home.

### Implementation order and contracts

1. Add **new** `W/anki/readScheduler.ts` and unit-test independently. Reuse M1 deadlines. Schedule each individual engine read, including those submitted together by `Promise.all`. Never hold a slot around a composite loader awaiting work in its own queue.

```ts
type Priority = 'study'|'visible'|'background'
type ReadJob<T> = {key:string, priority:Priority, generation:number,
  signal:AbortSignal, read:(signal:AbortSignal)=>Promise<T>}
function scheduleRead<T>(job:ReadJob<T>):Promise<T>
function cancelGeneration(generation:number):void
function pendingReads():number
```

   Priority study > visible > background, FIFO within class. Admit at most one background engine read, yield to pending study/visible work between operations. No forced preemption of a running engine call. Keep mutations out of this queue. Dedupe only identical method, arguments, identity and revision. Promote queued work when a higher-priority subscriber joins. Abort one subscriber independently, cancel shared work only when none remain. Drop cancelled, hidden, navigated or superseded generations. Always clean timers and release slots on failure. Apply optional deadlines from enqueue, never turn a timeout into automatic replay.
2. Add **new** `W/home/snapshot.ts` with `readHome(prefs:HostPrefs, scope:HomeScope):HomeSnapshot|undefined`, `homePatch(value:HomeSnapshot):HostPrefs` and `invalidateHome():void`. Host-only `home.cache.v1` is excluded from transfer. Keep full tree, names and navigation targets only in the current in-memory `D/DeckListView.tsx:118–126 deckListCache`.

```ts
type HomeScope = {collectionId:string, studyDay:string, revision:string}
type Counts = {newCount:number, learnCount:number, reviewCount:number}
type HomeSnapshot = HomeScope & {schema:1, generatedAt:number,
  data:{scheduled:number, rows:Record<string,Counts>, rolloverHour:number,
        today?:{answerCount:number,answerMillis:number}}}
```

   Use decimal deck IDs, safe nonnegative integers, hour 0–23, valid study day and generatedAt in epoch ms within that study day. Bound to 256 row summaries, omit rows beyond the limit, retain exact header total. Never sum cached partial rows. Validate scope from existing `J/usePlan.ts:21–31 identity` crt and mod/usn where available, plus the current collection and plan invalidation generations. Keep JLPT goal/settings fingerprint in its M1 cache. Never substitute a path or transient version counter alone for collection identity. If identity is unavailable, paint the shell, use only proven current in-memory data and skip persistent reuse. No SQL solely for cache validation, including JLPT-hidden or absent collections. Cache is display-only. Coalesce changed-only writes after fresh results. Invalidate on study entry, answer, undo/redo, edit, deck/options or goal changes, import, restore, sync, collection replacement and rollover. Refresh learning deadlines separately. Guard delayed writes against old generations. A new mount must still refresh because answers need not bump collectionVersion.
3. Add **new** `W/home/useHomeData.ts` with `useHomeData(collectionVersion:number, prefs:HostPrefs)` returning `{tree,currentDeckId,day,streak,today,pending,error,reload,cancel}`. Move orchestration from `D/DeckListView.tsx:183–198,294–427 loadDecks` while preserving collapse, scroll restoration, pull-to-refresh and focus handling. Bind generation invalidation to `W/context/AppContext.tsx:176,280–294`, `J/availability.ts:28–32 invalidatePlan` and `S/StudyView.tsx:1494–1521,1573–1612`. Use this order.
   1. Commit shell and validated cache immediately. After a paint boundary (two cancellable animation frames), dispatch visible `deckTree(undefined, signal)` and `getCurrentDeck(signal)` (`W/anki/decks.ts:19–23,111–113`, reuse the M1 signal support). Publish tree independently of current deck. Preserve the previous display on refresh error. Do not gate tree paint on statistics, material detection, prefs writes or a slow current-deck read.
   2. Queue a single `graphs('', STREAK_FETCH_DAYS, signal)` (`W/anki/stats.ts:9`) after paint. Reuse for existing streak, pace, DailyGoal and footer. Publish optional sections independently. Derive day from a verified rollover or the existing scheduler timing cutoff (`J/reviewQueue.ts:12–25`, `D/deckListLogic.ts:31–35`), reusing the same timing promise in `J/data.ts:41–49 loadSnapshot`. Do not wait for graphs just to know the day. No additional day RPC in the snapshot budget.
   3. Remove `!!streak` and the render-time streak guard at `D/DeckListView.tsx:486–487,1093–1095`. Mount `JlptCard` after paint as soon as tree, day and enabled prefs are available. Keep hidden/empty guards. Queue existing identity, order, buckets and course reads individually through the scheduler at `J/usePlan.ts:21–53,113–137`, `J/data.ts:26–49`, `J/counts.ts:28,61`, `J/reviewQueue.ts:12,33` using explicit per-read wrappers. Pass the tree and known goal. No graph-result dependency. Keep detailed kanji, Ear, milestone, retention and question queries off Home. Bind study reads at `S/StudyView.tsx:895–910,1511–1514` to study priority without sharing queue snapshots across mutations. Keep 2 s fallback, visible retry and generation checks even when graphs never resolves.
4. Add **new** `D/DeckCounts.tsx` with `DeckCounts({counts}:{counts:Counts})` and `scheduledTotal(root:DeckTreeNode):number` in `D/deckListLogic.ts:133–140`. Use `flattenDeckTree` fields (`D/deckTree.ts:4–13,25–50`). Replace conditional root chips, subdeck/search due badge and checkmark in `D/DeckListView.tsx:451–487,767–888`. Always show three aligned tabular columns including zeros, new blue, learn red, review green. Use `D/decks.css:353–388,431–452,484–499` existing count colors plus text labels and one accessible row name. Preserve tap, long-press, disclosure, hierarchy and filtered markers. No color-only meaning.
5. Compute scheduled once from `root.children.reduce((n,d) => n + (d.newCount ?? 0) + (d.learnCount ?? 0) + (d.reviewCount ?? 0), 0)` using capped engine counts independently of filter, search, collapse, selection and visible descendants. Bind the header in `D/DailyGoal.tsx:18–30` and `D/DeckListView.tsx:677,940–947` without changing goal math. Append the footer after the deck list near `D/DeckListView.tsx:1093–1104` using `graphs.today.answerCount` and `answerMillis` as in `W/components/stats/StatsView.tsx:1229–1232`. Convert protobuf values safely, format minutes and seconds, include repeat answers, distinguish actual zero from missing statistics.

**Fail closed and edge cases** — Missing identity, wrong day or revision, stale same-day snapshot after sync, failed graph, huge hierarchy, empty/default deck, collapsed parent with its own cards, root-only count, hidden JLPT, repeated focus, navigation during startup, saturated queue, 320 px/175% text, light/dark/e-ink. Never authorize an action from cache or replace missing data with a fabricated zero.

**Tests**

- **New** `W/anki/readScheduler.test.ts` · `prioritizes study and permits one background read`, `dedupes and cancels subscribers independently`, `expires queued work and discards late results`. Check release after reject and absence of queued work after navigation.
- **New** `W/home/snapshot.test.ts` · `rejects stale and cross-collection summaries` includes rollover, invalid rows and late writes. **New** `W/home/useHomeData.test.tsx` · `paints before requests and renders tree and JLPT without graphs` checks one tree, one graph, hidden JLPT, deadlines and generation invalidation.
- **New** `D/DeckCounts.test.tsx` · `counts top levels once and labels all zeros` covers nested, collapsed, filtered, search and parent-own-card totals. `answers include repetitions and unknown stays unknown` checks footer time/labels. `W/__tests__/ankiRpc.test.ts:1011–1021` · `home reuses the engine tree and one graph` compares real engine parent counts and repeated ratings to footer, records method counts, keeps the existing ≤6 assertion.

**Verify** — Step, Release + Real with common thresholds, timed cold and warm chart failure/retry separately on synthetic fixtures. Phone report covers large deck counts versus engine, narrow/wide layouts, 175% text, three themes, screen reader labels, immediate study tap during refresh and counts after Undo or midnight rollover. **Rollback** — forward restore M4 and ignore the optional snapshot key. Leave goal and transferred records intact.

**Do not** add any SQL for Home counts, issue per-deck requests, sum parent and descendant totals together, request `studiedToday` or a second graph for the footer, persist full trees or label answers as distinct cards.

**Korean IDs · Neon polish** — `home.scheduled` “{count} 카드 예정”, `home.new` “새 카드”, `home.learning` “학습 중”, `home.review` “복습”, `home.deckCounts` “{deck}, 새 카드 {new}장, 학습 중 {learn}장, 복습 {review}장”, `home.answers` “오늘 답한 횟수 {count}회 · {duration}”, `home.statsFailed` “오늘 기록을 불러오지 못했어요.”, `read.stale` and `read.retry` as above.

## M6 — Dormant sync and audio seams (OTA)

**Goal** — Isolate a default-off hide-sync preference and a deck-only audio resolver with zero default behavior change.  
**Why** — Future owner choices should not require rewriting study, playback or synchronization.

### Implementation order and contracts

1. Add **new** `W/context/studySync.ts`. Host pref `sync.deferWhileStudying:boolean`, missing, malformed or false means off. Only literal true opts in. No automatic write, UI, transfer rule or default change. Keep a single memory-only pending flag for the current collection. Implement the pure decisions first, then integrate and test the AppProvider listeners as a separate green checkpoint.

```ts
type HideDecision = 'ignore'|'defer'|'run'
function decideHidden(eligible:boolean, hash:string, defer:boolean):HideDecision
function shouldFlush(pending:boolean, visible:boolean, safeScreen:boolean, eligible:boolean):boolean
```

   In `W/context/AppContext.tsx:108–117,268–273,724–755,786–805,832–846,940–960` keep suppression, auto-sync, login, full-sync, interval, local-activity and in-flight checks **before** deciding. Only an otherwise due hide on `#/study/<id>` including JLPT query variants or `#/jlpt/questions` may defer. Coalesce repeats. Flush once on a visible, eligible `isResumeSyncScreen` after leaving study, through the existing `runAutoSync` path and retry policy. Share the resume guard to prevent double runs. Clear pending on successful equivalent sync, logout, collection replacement, preference disable or full-sync requirement. Never sync from a hidden editor or interrupt an answer.
2. Add **new** `W/audio/voice.ts` with `type DeckVoice={kind:'deck',url:string}` and `resolveVoice(file:string|undefined):DeckVoice|null`. Accept only local deck filenames, reject empty, unsafe path, control characters, scheme and external URL. Encode exactly once as `/media/` plus `encodeURIComponent(file)`. Preserve non-ASCII names, spaces and valid punctuation. Return null when unavailable. This resolver is the future AivisSpeech integration point. Implement **only** the deck branch.
3. Replace URL construction in `J/Ear.tsx:21–30,53–72`, `J/KanjiSheet.tsx:45–52` and `S/StudyView.tsx:518–593,708–709` for JLPT recorded playback. Retain `S/studyHelpers.ts:22–38 studyAudio` filtering, pause/stop, interruption, rate, reveal timing and skip-on-error. Null or 404 uses existing missing-recording behavior. Keep regular reviewer and unrelated native platform code unchanged.

**Fail closed and edge cases** — Repeated hide/show, file picker suppression, pending login change, minimum interval, hidden question runner, full-sync and active transfer, stale pending work, missing or malformed filename, playback rejection, rapid skip and unmount. No synthetic audio fallback or extra sync.

**Tests** — **New** `W/context/studySync.test.ts` · `off preserves current hide behavior` and `coalesces and flushes once on a safe screen` assert all guards and cleanup. **New** `W/audio/voice.test.ts` · `resolves only encoded deck media` checks Korean/Japanese names, paths and schemes. `J/ear.test.ts` · `missing recording skips without speech` checks playback failure and no platform call. **New** `S/jlptAudio.test.ts` · `JLPT strips TTS and keeps recording order` covers mixed AV tags and both reviewer modes.

**Verify** — Step, Release + Real with common thresholds. Compare default network traces with M5. Test true only with synthetic status and fake sync. Phone report covers unmodified default hide/resume, playback, missing audio, silent mode, stop on leaving and no new controls. **Rollback** — forward restore M5, ignore the dormant key.

**Do not** expose a switch, opt in the owner, sync the real-data copy, alter retry cadence, invoke device TTS, add AivisSpeech packages, make network requests or add AI. **Korean IDs · Neon polish** — none. Reuse existing unavailable-recording and retry copy. Future opt-in wording needs new IDs and owner approval.

## M7 — Persistent Codex review, then a separate stability pass

**Goal** — Independently review every Claude-written change and then evaluate the complete shipped system under load.  
**Why** — Commit-level correctness and cross-milestone performance failures require separate evidence.

### Implementation order and contracts

1. Claude hands off the full `HANDOFF.md:3–8` list, retained refs, actual release SHAs, private gate summaries and outstanding phone checks. **Codex gpt-6.3-astra persistent** resolves every entry starting with `e5c3a2f` (`J/counts.ts:16–31`, `J/dailyExtras.ts:13–19`, `J/sqlShape.test.ts:8–18`). Reconcile the ledger against branch history, including fixes, merge resolutions and squashed commits. Do not silently skip an unresolved ref.
2. Pass 1, one commit at a time. Read the parent diff and its current equivalent, trace storage, concurrency, scheduling and error paths against M1–M6 invariants. Inspect rollback content too. Record results in the same handoff section using `type ReviewEntry={sha:string,mergedAs?:string,scope:string,findings:string[],test:string,status:'open'|'fixed'|'verified',fixSha?:string}` as a Markdown row or bullet. No product prefs, runtime schemas or speculative refactor. Reproduce a finding in the owning milestone test file, fix the smallest implicated function at the mapped anchor and rerun Step before marking verified. Record file, line, severity, repro and proof. Never close a finding from inspection alone if behavior needs a test.
3. Pass 2 starts after Pass 1 inventory is complete. On an isolated private copy run **EXPLAIN QUERY PLAN** for `J/counts.ts:28–79`, `J/dailyExtras.ts:13–69`, `W/anki/noteFields.ts:22–64`, `J/earData.ts:112–127`, `J/Milestones.tsx:17–45` and M4 leaf proof. Use a separate offline analysis connection with required SQLite functions if needed. Never send non-SELECT analysis through the live reviewer RPC. Compare plans and timings to M0/M1. Check materialization, temporary sorts, revlog indexes, full scans, lock wait vs execution, slow and cancelled reads against study, mutex failures, transfer recovery, cache invalidation, stale closures and listener/timer disposal.
4. Compare release ZIP, expanded size and lazy chunks against M1 and the common limits. In private **new** `stress.mjs`, implement `runStress(repo:string,cycles:number):Promise<{pending:number,lateWrites:number,leakedListeners:number}>`. Repeat Home → Today → study → Back → Progress → Ear → close 30 times on disposable data. Sample retained heap after identical idle/GC points, investigate continued growth, require zero abandoned requests, late writes, orphan audio/timer/listener growth and pageerrors. Run hangs, fault injection and contention on synthetic profiles separately from timed Real. Make optimizations in independent measured commits with before/after evidence. Recheck all corrected paths, update `HANDOFF.md` and `CHANGELOG.md` for shipped fixes.

**Fail closed and edge cases** — Unresolved Claude hashes, missing desktop run, noisy or incomplete timings, reproducible retention growth, unavailable required persistent mode, unverified data preservation, untriaged correctness or release failures. Mark the exact gap open. Never substitute a self-review or report a pending check as green.

**Tests** — Private `gate.test.mjs` · `rejects incomplete stress cleanup` checks nonzero retained counters. `W/__tests__/ankiRpc.test.ts:1011–1043` · `repeated snapshot and continuation reads keep history and budget` checks repeated mounts. `CT/engine/EngineHealthTest.kt` · `queued read cannot cancel a concurrent write` uses latches and verifies completion and idle cleanup. Add each reproduced regression by name in its owning M1–M6 file with the offending SHA in the handoff.

**Verify** — For each ledger entry run the first three commands, then full native Release, the private stress command and Real with the original thresholds. Confirm prior deployed assets or verify the appropriate OTA/APK workflow for fixes.

```powershell
git show --stat --oneline $sha
git diff "$sha^1" $sha
git log --all --oneline --decorate --grep="$subject"
node "$perf\stress.mjs" --repo "$PWD" --cycles 30
```

Phone report consolidates cold launch, recovery, N2, full study loop, count parity, playback, transfer, battery/background behavior and remaining device gaps. Close each ledger item with evidence. **Rollback** — revert individual regression-causing optimizations through the forward release process and repeat both affected passes. Review alone requires no product release. If adding core test files changes the workflow classification, include them in a verified native build and report the resulting APK version. Never claim an OTA-only shipment for that diff.

**Do not** combine the passes, sample only the latest diff, benchmark a live collection, ship speculative tuning, relax thresholds, change the game or quietly reclassify an open issue. **Korean IDs · Neon polish** — none for review. Any user-facing fix needs a named ID and Neon polish under its owning milestone.

## Appendix — Open questions for the owner

These decisions do not block the default M0–M7 path.

- Should hiding the app during a review or daily question set eventually defer automatic sync until a safe screen? It stays off. Deferral may delay transfer of recent work to another device.
- Should an explicitly optional AivisSpeech source ever be evaluated, and under what offline and privacy constraints? Until then playback uses deck recordings only.
- Is a separate learn-ahead experiment worth pursuing after the due-return flow has been used? Keep it disabled. A future decision needs retention evidence and an isolated engine experiment with a new head, 600-second lapse, 1,200-second window, answer/refetch/revlog/undo checks, outside-window and disabled controls. Encoding a flag alone proves no scheduling behavior.
- After M2 timing reports, is there a recurring read stall that warrants research into request-scoped engine cancellation? Monitoring and user-controlled recovery remain the limit of this plan.
