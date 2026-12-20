# myAmgi web review · 2026-12-20

Reviewed the 21 commit entries at the top of [HANDOFF.md](../HANDOFF.md) as of `41c486b` (UI 2.0.87). This includes `e5c3a2f` and all 20 pending entries. I located `971e061` and `cbc37a9` from the two entries that had subjects but no hashes. I used `git show` for every entry, checked the combined behavior, and made a separate pass for response time, engine work and cleanup. I kept eight entries as written. Thirteen led to a fix, a performance improvement or a stronger regression test.

**Local review only.** The web changes end at `55aefc0` on `codex/persistent-review-1220`. The linked checkout's index is outside the allowed worktree. The index lock was denied and approval failed. I recorded the 54 web commits and this documentation commit under `.proof/review-1220.git` in the worktree. The original branch still points at `41c486b`, so ordinary Git shows the edited files as local changes. No Git fetch, merge, push, deployment or APK build was performed.

## Findings by original commit

The handoff gives one representative commit per changed entry. Some changes address several entries. This table identifies all follow-up commits so a reviewer can inspect each change in isolation.

| Original | Area | Result and local commits | What the review found or changed |
| --- | --- | --- | --- |
| `e5c3a2f` | Course and linked-word SQL | Fixed `dbe7f21`, `898b924`, `d574e01`, `8d7ce35` | Classify courses using precomputed type and template-ordinal pairs. Keep the linked-word template lookup independent of each card and preserve exact note and deck IDs. |
| `58e939d` | Rollback integration | OK | The integration tree matches its first parent. Checked the recorded rollback baseline separately. |
| `f9bce01` | SQL regression coverage | Fixed `869d260`, `d574e01` | Expanded SQL guard examples for quoted and comma joins, correlated lookups, flattened projections, wildcards and config reads. Adjacent 64-bit notes now count separately in milestones. |
| `abd5ab4` | Audited reads | Fixed `0f057e9`, `e318a8e` | Settle on caller abort even if a transport ignores it. Clean up on synchronous exceptions, preserve the reason through body failures and cancel outstanding sibling reads on batch failure. |
| `4edc002` | Optional reads and Home | Fixed `5111315`, `ec27aa4`, `c06fc7c`, `44d912d`, `c82e993`, `d8956e2`, `144845d`, `d97c552`, `e50d4ce`, `cd69f73`, `37cea56`, `6696999`, `763faa9`, `b4f6aed`, `2ccabcf`, `d3d0901`, `ac34846`, `55aefc0` | Seed review state from the snapshot, isolate selection and statistics, discard incompatible stale data, clean up timers, and share a single journal read and retry. Refuse unsafe numeric routes. Report statistics errors independently of JLPT. Skip closed dialogs and redundant scroll resets. Restore position on return and cancel long presses on removed rows. |
| `85ae76b` | Loopback origin | OK | The port and browser storage observation is consistent with the implementation. Host-backed clock tests cover a fresh origin. |
| `448d0ca` | Clock, summaries and preferences | Fixed `eba7e2f`, `a24b08d`, `15ea9a3`, `59777fa`, `25aefeb`, `0328ac8` | Serialize against confirmed host responses, preserve queued edits, bound the clock cache, share clock recovery across routes and reject a cached summary for a different target. |
| `de965ec` | Candidate changelog | OK | The changelog describes the earlier candidate. The later entry records the adopted timing. |
| `e74e564` | Rollback procedure | OK | The web tree of `1ee64a8` matches `m1-known-good-2.0.85` at `c9a1f0f`. No rollback was applied. |
| `ae60eed` | Milestone scheduling | Fixed `c82e993`, `3cf8046`, `d8956e2`, `77f65cd` | On the question route, bind milestone reads to the visible setup or results. Avoid a fresh all-history request after set preparation fails. Ignore late batches. |
| `2c096a2` | Startup hydration | Fixed `71c8f99`, `7b504a8`, `d5dc0c0` | Prefer current sync events and route over a late startup or resume status. Coalesce pending deck-settings checks and remove the timer on unmount. |
| `e42c500` | Approved copy | OK | Verified the copy keys and their callers. Preserved the approved labels. |
| `971e061` | Slow Home refresh | Fixed `c06fc7c`, `0f057e9`, `eba7e2f`, `a24b08d` | Preserve same-day statistics after remount and retry just the failed read. Keep plan calculation gated until device targets are known. |
| `5e8f6f5` | Partial Home plan | Fixed `5111315`, `59777fa`, `44d912d`, `8150923` | Keep partial results out of summaries. Require compatible day, goal and quotas. Keep planning modules out of the startup imports. |
| `467760d` | Goal draft | Fixed `99db8f0`, `0328ac8` | Track level and date independently and re-read only for an explicit edit. Save only edited device settings and preserve concurrent changes. |
| `008fef2` | Goal sync help | OK | The goal sync explanation uses `jlpt.goalSyncHelp` and matches the collection-wide sync rule. |
| `0393d02` | Review-only queue end | Fixed `bdda616`, `fa18180`, `2c31a4b`, `8d7ce35`, `1ffceba`, `f87c3f9`, `2018e04` | Bound review-only waits, cancel obsolete recommendations and recheck the real queue head after countdown. Preserve 64-bit order and preset IDs. Aggregate active descendants once. Filter deck metadata to decks where new cards can mix with due cards, and decode hex in a single buffer. |
| `e6efee6` | History guard boundary | OK | `graphs` remains outside the transport timeout. Optional callers own their UI deadlines. The game history guard remains unchanged. |
| `e008479` | Note type lookup and resume | Fixed `66d494e`, `e1826d0`, `d6851f4`, `14a7097` | Reject missing or duplicate ordinals. Coalesce resume events even while a request is active. Reuse a checked study boundary and combine question availability with its journal identity. |
| `cc2268c` | Schema warning and editor | Fixed `fbb50d4`, `6a3b0ca`, `aaa7d10`, `1f7f4ef`, `864ace9`, `29d67d9` | Protect drafts until a write is accepted and retry only the readback if it fails. Load a single preview sample in stored order. Cancel old editor timers and keep CSS edits local. |
| `cbc37a9` | Review changelog | OK | Resolved both unnamed entries from their subjects. The handoff and changelog correctly describe the shipped 8-second UI deadline. |

## Goal and study safeguards

- The sheet tracks a separate baseline for the level, exam date and editable device fields. Only a real change to level or date reaches the goal write. It rechecks the stored goal before writing and carries over the unedited value. The host exposes separate read and write calls, so a concurrent sync between those two operations remains a risk. A retry after a successful write does not reset the timestamp.
- I supplied a synthetic N2 goal for 2027-07-04 with no timestamp and a device override of 210 kanji per week. After two visits, changes to level and date followed by reversion, and one edit to study minutes, there were two goal reads, **zero goal writes**, zero weekly target writes, one write for study minutes and one first-observation write. Today showed 60 kanji per sitting. I did not access the owner's collection or device preferences.
- If preferences are unavailable, the plan waits for recovery with an explicit retry. The default weekly target of 105 and the formula `ceil(2 × weekly / 7)` are unchanged. The default of 210 study minutes applies only if no value is stored. The seven-day measurement and 14-day observation window remain unchanged.
- The engine owns the next card, limits and undo. No recommendation skips a head or changes a preset. The existing numeric deck and note routes reject unsupported IDs above the safe integer range. Exact IDs stay as decimal text or protobuf Longs in the reviewed lookups, aggregation and preview. A deck that cannot be addressed safely is reported or withheld from navigation. Full 64-bit navigation throughout the app would require a wider change.

## Separate optimization and stability pass

### Startup, Home and Today

I compared production web builds with the same version inputs, a disposable desktop engine, 41,950 synthetic cards and a 2 MB template. Chrome ran headless with a 400 × 900 viewport and loopback-only traffic. Each pair alternated which build ran first. The shared-engine run used a fresh browser context for each build and cleared only the two synthetic Home caches between builds. The second navigation reloaded the page with the first observation and summary present. HTTP caching was disabled by browser routing. The timing clock starts at page navigation, after engine seeding. The timing fixture has no saved goal. For an unset key the desktop API returns a specific error with status 500. The client treats only that error as a missing value. The separate N2 fixture checks an existing value.

The table shows medians across 32 pairs. Display times are milliseconds. The list and fresh summary were timed by observing DOM insertion. The summary excludes any cached placeholder. The request peak measures the slowest non-`graphs` fetch through response headers on each navigation. It includes queuing and browser overhead.

| Measure | First visit, base | First visit, reviewed | Reload, base | Reload, reviewed |
| --- | ---: | ---: | ---: | ---: |
| First contentful paint | 100 | 92 | 56 | 58 |
| Usable deck list | 142.3 | 133.8 | 67.6 | 59.8 |
| Fresh JLPT summary | 248.5 | 234 | 186 | 177 |
| Next frame with list | 142.5 | 134 | 68.5 | 62 |
| Next frame with fresh summary | 252.5 | 238.5 | 189 | 179 |
| Non-graphs request peak | 52.8 | 39.7 | 50.3 | 38.1 |
| Home fetches | 14 | 14 | 12 | 12 |

An earlier 10-pair check at `2018e04` on fresh processes had a 4.5 ms slower median first list and a 5 ms slower fresh summary. At `d3d0901`, 16 more fresh pairs still showed a 3.2 ms slower first list, even with the deck request starting 8.4 ms earlier. Profiling showed two costs. Removing closed dialogs moved the first use of localized number formatting to the visible list. Writing zero to the scroll container also forced layout. In a diagnostic sample that assignment alone took 14.8 ms. The final change keeps Korean sorting and number formatting and skips the initial scroll reset. In the 32-pair run the median interval from deck response headers to list insertion fell from 21.8 to 16.6 ms. List insertion was as fast or faster in 30 of 32 first visits and 28 of 32 reloads. The fresh summary was as fast or faster in 30 pairs on both visits.

A second run launched a new engine, browser and Node process for every sample. Over 16 pairs the median first list went from 194.7 to 164.7 ms and the fresh summary from 321.5 to 289 ms. The list improved in all 16 pairs and the summary in 14. On reload the list went from 64.1 to 60.3 ms and the summary from 176 to 164 ms. Home fetch counts matched the first experiment. The median time to the first Today task was 22.3 ms in both versions, with the last observed response at 60.4 versus 53.3 ms.

Paint and fetch timing varied in the fresh-process experiment. The median time to first contentful paint fell from 476 to 414 ms but its maximum rose from 532 to 584 ms. On reload it went from 54 to 60 ms with a median paired difference of zero. The first observed frame with the fresh summary was at 406 versus 404.5 ms. The first-visit `graphs` fetch took 39 versus 50.4 ms while starting earlier. These browser intervals include scheduling delays and do not measure time holding the engine lock directly.

In a separate fault-injection run I delayed only `getCurrentDeck` by 1,800 ms. The first list appeared after 1,976 ms on the base and 162 ms on the reviewed build. The fresh summary appeared after 2,086 and 290 ms, respectively. This checks that a slow selection no longer holds up the list. It does not simulate a blocked native lock.

The static entry script fell from 619,331 to 617,072 bytes. The build checks the transitive static imports, keeping the planning modules out of that entry. The Home tests exercise the same-day fallback after remount, statistics-only retry, a fast selection arriving before a failed tree, and selection after switching from narrow to wide. Counting a non-hero row's number formatting across failed statistics and retry gave five calls before memoization and one afterwards. The first Home render skips ten closed menu and dialog components. Opening and closing the controls restores focus and releases the scroll lock. A press on a row removed during the gesture no longer opens its menu. The settings round trip kept a scroll position of 144 px where the shell previously reset it to zero.

On a Home-to-Today transition the request count fell from seven to three in every pair. A single `getAllConfig` response now feeds the three journals. Question availability and its journal identity share one SQL read. The app reuses a day boundary only when the recent plan agrees with the Home graph and the current time falls inside that study day. Direct entry still checks preferences.

Across the 32 pairs the median time from the click to the first Today task was 20.7 ms before and 20.4 ms after. The time to the last observed response headers fell from 56.3 to 44.3 ms. Some individual calls took longer. The median slowest Today fetch rose from 9.7 to 12.5 ms, and the longest click-to-last-response interval rose from 64.5 to 74.5 ms. The slowest reload inserted the deck list at 81.5 ms versus 80.9 ms on the base. The median time to first contentful paint on reload was 2 ms later, while the median of the paired paint differences was zero. The synthetic runs do not establish a speedup for every device or every frame.

### Engine and reviewer

- All projected SQL reads retain the outer SELECT to preserve undo. The main course scan uses precomputed type and template ordinal pairs. The linked-word query looks up the recognition ordinal independently of each card. A stronger source check rejects direct template joins and reads of template or note type settings. It is a pattern check and cannot prove arbitrary generated SQL safe.
- I alternated the preceding and revised course queries on the same disposable engine with two 2 MB style sheets and a 2 MB template. All 80 pairs matched across four course selections and two card distributions. With both courses, medians fell from 41.7 to 28.9 ms in the normal fixture and 40.4 to 27.1 ms when all new cards were made due. The artificial empty selection took 0.5 versus 0.6 ms on the normal fixture and 0.6 ms on both versions with all new cards made due. The linked-word comparison returned the same 9,009 rows across ten pairs, with medians of 27.5 and 18.8 ms. A separate SQLite query plan check found zero correlated subqueries in that statement after the change, down from one.
- The separate experiment materializing note type names for due buckets did not justify shipping that change. In the all-due case its upper median was 85.6 ms versus 81.3 ms with the existing projection. The due-bucket query already uses a small materialized template projection. It never requests either configuration blob.
- Review recommendations aggregate subtree counts once. They matched the prior implementation on 1,000 randomized synthetic trees. A 20-level fixture went from 210 to 20 accesses of the relevant metric. On the 1,000-deck synthetic tree the median fell from 9.84 to 0.66 ms. On the 3,000-deck tree it fell from 53.09 to 2.77 ms. Filtering order reads reduced the synthetic response from 525,537 to 852 bytes when a 256 KiB description belonged to an unrelated deck. With no eligible decks the call disappeared. Over 900 eligible IDs the implementation preserves one broad query to stay within SQLite parameter limits. In an earlier seven-read sample the long-description case on an eligible deck fell from 27.8 to 4.5 ms after direct hex decoding. With that decoder on both sides in the final comparison, filtering helped when the long description was irrelevant (4.1 versus 0.9 ms) but cost 1 ms when it had to be included (3.8 versus 4.8 ms).
- The review-only end screen waits for the real queue when a countdown expires. A delayed response cannot publish a recommendation for a superseded screen. The JLPT review-only empty queue uses `congratsInfo` and skips both graph calls and the redundant tree. A separate recommendation can still read its own tree. Regular review and ordinary JLPT completion retain their existing reads.

### Other stability work

- I kept the shipped UI 2.0.87 deadlines of eight seconds for optional UI work and 30 seconds for audited read transport. The old plan's two and ten seconds predate `971e061` and `cbc37a9`. Failure of a read cancels its outstanding child reads where possible. The client releases timers and abort listeners, settles even if a body reader ignores abort, and ignores late generations. Native work can still hold the lock after client cancellation.
- `graphs` has no global transport deadline. Optional Home and milestone consumers bound their own waits. The game history guard is awaiting the owner’s decision. I left it and all other game code unchanged. No timeout or automatic retry was added to mutations, grading, undo, import, export or sync.
- Startup and resume prefer current events and route state over a late status. Device patches use the last confirmed host snapshot. Pending user edits remain visible until the host responds. The in-memory and host first-observation caches each hold at most 32 entries. I preserved legacy per-origin observations for fallback and rollback. The summary cache accepts only compatible, complete results. The plan cache holds a single snapshot and its optional reads. Clock failures are shared across routes until explicit retry.
- The note type lookup reads names in ordinal order and rejects gaps or duplicates. No extra schema cache is kept. The editor reads one sample only for a visible preview. Stored ordinals govern previews until the engine accepts a schema change. A failed save keeps the draft, while an accepted save followed by a failed reload retries only that reload. In the synthetic editor test three CSS edits with a 2 MB template needed one initial render request instead of four. Switching documents cancels the preceding editor timer.

## Verification

- Baseline passed 750 tests in 55 files. The reviewed web build passed 819 tests in 67 files, with zero skipped. The 23 cases in `ankiRpc.test.ts` comprise five protobuf tests and 18 live disposable desktop-host tests. The six-fetch ceiling on the 41k-card `loadSnapshot` fixture remains in force. That ceiling applies to the snapshot only.
- From `web` I ran `npm test -- --configLoader native`, `npx tsc -b` and `npm run build -- --configLoader native` after each commit, using JDK 21 and Node 24. The default Vite loader could not read a parent path under the sandbox and escalation failed. The handoff's native config loader worked. The existing large-chunk warning remains.
- All 28 additional checks passed on the final web build. These include `node tests/home.mjs`, `node tests/notetype-editor.mjs` and 26 local checks of timing, query equivalence, cleanup, retries and interrupted flows. For example, paired focus and visibility events across rollover issued one tree and one statistics request. Retrying failed statistics issued one graph request and no tree request. In the review-end fixture the wait made no graph request, and each recommendation attempt used one tree. The second attempt followed an explicit retry.
- All 15 `python -B -m unittest -v tools/test_tools.py` tests passed. A local `tools.ui_bundles.package_ui` check verified the 600 files, checksums, version metadata, exclusion of development assets and ZIP contents. The checked output was 17,904,601 bytes compressed and 19,626,547 expanded. I used the base version inputs of `BUILD_NUMBER=87` and `UI_NATIVE_BUILD=75` for local comparison only.

## Copy IDs

All newly added notices use [remaining.ts](../web/src/copy/remaining.ts). The new IDs are `home.statsFailed`, `deck.largeId`, `jlpt.prefsFailed`, `jlpt.journalsFailed` and `notetype.savedReloadFailed`. Existing wording was centralized under `read.timeout`, `jlpt.pace.warming`, `jlpt.pace.unknown`, `jlpt.pace.onTrack`, `jlpt.pace.behind` and `jlpt.pace.caution`. `read.retry` keeps its label and is now the source for the shared button. The existing `read.stale`, `jlpt.readFailed`, `jlpt.goalSyncHelp` and schema warning wording were preserved.

## Integration and device checks

The local tracking reference changed independently of this work. At the final check `origin/main` was `b6167df`, 17 commits beyond the requested base, including PRs 50–52. A read-only comparison found 18 web paths changed on both sides. Thirteen have overlapping original lines or insertion points. This is a risk estimate from two diffs. I did not attempt a merge.

- The highest-risk overlaps are the study route, review-only queue boundary, countdown and subsequent recommendation. Preserve the newer intraday learning behavior when reconciling `App.tsx`, `StudyView.tsx`, `queueEnd.ts` and `ReviewEnd.tsx`. Review both the `.ts` and `.tsx` ReviewEnd tests.
- Other overlapping locations are in `ankiRpc.test.ts`, `noteFields.ts`, `remaining.ts`, `counts.ts`, `dailyExtras.ts`, `data.test.ts`, `data.ts`, `kanjiData.ts` and `usePlan.ts`. The two versions also edit different locations in `queueEnd.test.ts`, `HomeCard.test.tsx`, `kanji.test.ts`, `plan.ts` and `reviewQueue.ts`. Preserve both sets of documentation when integrating.

The separate historical real-collection gate in the handoff stays pending. The worktree-only instruction precluded the offline private harness, so all results here are synthetic. No phone, production sync or physical storage pass is claimed.

1. On a phone with a large collection, measure cold and warm starts during auto-sync and after returning from the background. Test a stalled read, cancellation, a manual retry and the study-day rollover. Check engine contention after the UI deadline.
2. Verify the existing N2 target and exam date after opening and closing settings, syncing while it is open and changing only study time. Use a synthetic profile for intentional changes. Verify that a higher weekly kanji override is never replaced by a lower displayed target.
3. Exercise the last review, wait countdown, a new card at the head, Back, undo and re-entry. Check the actual queue before accepting a recommendation. Check the newer review flow separately before combining histories.
4. On a disposable profile, cancel and confirm structural edits, interrupt readback, and switch between the stylesheet and a large template. Confirm that one accepted change is submitted only once and that the next full-sync warning is accurate.

## Local artifacts

The portable history is `.proof/review-1220.bundle` and requires `41c486b` as its base. The lab scripts and aggregate evidence are in `.proof/review-1220-lab.zip`. These files are local and ignored by the project. The following read-only commands inspect the worktree-local branch and bundle from this checkout.

```powershell
git --git-dir=.proof/review-1220.git log --oneline --reverse 41c486b..HEAD
git --git-dir=.proof/review-1220.git status --short --branch
git bundle verify .proof/review-1220.bundle
```
