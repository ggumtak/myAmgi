# myAmgi architecture (decided 2026-11-25)

myAmgi is a personal, single-user Anki client for the owner's devices: Android phone/tablet (`pro`),
Innospace Comet e-ink reader (`comet`), and a PC. It must behave exactly like Anki, because it *is* Anki
underneath: scheduling, FSRS, search, import/export, sync and statistics all come from the official Anki
Rust backend (`io.github.david-allison:anki-backend-*:0.1.77-anki26.09.4`). We never re-implement engine logic.

## Why this shape

- The earlier hand-written native Kotlin UI could not be run or tested outside a physical device, so defects
  only showed up on the owner's tablet. A web UI served by a local host can be driven end-to-end by Playwright
  against the real engine on a development machine.
- One UI for Android and PC, with the same engine on both.
- UI changes ship as an OTA bundle; a new APK is only needed for native changes.

## Modules

| Path | What | Depends on |
| --- | --- | --- |
| `core/` | Pure Kotlin/JVM (no Android APIs). Engine wrapper (`AnkiEngine`), loopback `HostServer`, routing, media serving, sync/import orchestration, `Platform` interface for things only the shell can do. | `anki-backend-core` |
| `app/` | Android shell. One WebView activity pointed at the host server, `Platform` implementation (file chooser, share, TTS, intents, installer), the exported ContentProvider used by the owner's Hanja app, APK/OTA updater. Flavors `pro` and `comet`. | `core`, `anki-backend-android` |
| `desktop/` | JVM launcher for PC and the **development/test host**. Starts `HostServer` with the desktop native library from `anki-android-backend-testing`, then opens the browser. | `core`, `anki-android-backend-testing` |
| `web/` | The UI: Vite + React + TypeScript. Talks only to the host server. Built output is bundled into the APK assets and the desktop jar, and published as the OTA bundle. | — |

The old native screens in `app/` stay until their web replacement ships, then are deleted.
The old browser-only engine in `web/src/engine`, `web/src/db`, `web/src/importers`, `web/src/sync` is retired:
it was a separate scheduler and could not match Anki.

## Host server contract (`core`)

Binds `127.0.0.1` on a random free port (a fixed port can be requested for development).

Security: the shell opens `http://127.0.0.1:<port>/?t=<token>`; the server answers with a `Set-Cookie: amgi_t=<token>;
HttpOnly; SameSite=Strict` redirect to `/ui/`. Every other request must carry that cookie (or header `X-Amgi-Token`),
and a `Host` header of `127.0.0.1:<port>` or `localhost:<port>`; otherwise `403`. No CORS headers.

| Route | Behaviour |
| --- | --- |
| `GET /ui/**` | myAmgi UI bundle. Each bundle carries `ui-version.json` = `{"version": "<dotted numbers>", "minBuild": <n>}` at its root (the web build writes it; `minBuild` comes from `web/min-native-build.json`, missing = 0). The OTA directory is used only if it has an `index.html`, a valid version newer than the built-in one, and a `minBuild` not above the running native build (APK `versionCode`; the desktop host does not check); files missing there fall back to the built-in bundle. `/ui/` serves `index.html`. |
| `GET /_app/**`, `GET /<official route>` | Official Anki SvelteKit pages from the backend artifact (`backend/sveltekit`): `deck-options`, `graphs`, `card-info`, `congrats`, `change-notetype`, `image-occlusion`, `import-anki-package`, `import-csv`, `import-page`. |
| `GET /_anki/**` (static) | Official `backend/js`, `backend/css` (reviewer.js, reviewer.css, MathJax). |
| `POST /_anki/<camelCaseMethod>` | Raw protobuf request → backend method `<method>Raw(byte[])` → raw protobuf response. Errors: status 500, body = UTF-8 message. Frontend-service methods the backend does not implement are answered by the host (see `HostServer`). |
| `GET /media/<file>` | A file from `collection.media`. URL-decoded once. Supports `Range` (audio/video seeking), correct MIME type, `Cache-Control: no-cache` with `Last-Modified`. Path traversal rejected. |
| `GET /media/__amgi_frame.html` | The card frame document from the UI bundle (`card-frame.html`). Cards render inside an iframe with this URL so that relative media references in card HTML resolve to `/media/...`, and deck scripts/styles stay isolated from the app UI. |
| `POST /api/host/<name>` | JSON in, JSON out. Host functions, below. Errors: non-2xx with `{"error": "<Korean message>", "detail": "<stack or code>"}`. |
| `GET /api/host/events` | Server-sent events: `progress` (sync/import/export/backup), `back` (Android back button), `open-file` (a file was opened with the app), `sync-state`, `anki-page` `{method, close}` (an embedded official page made a frontend-service call; `close: true` means the UI should close that page, e.g. after deck options were saved). |
| `POST /api/host/upload?name=<file>` | Streams the request body to a temp file in `dataDir/tmp`; returns `{path, name, size}` for import calls. The upload is deleted once its import ran (success or failure): after `import.file` with `replace: true` for `.colpkg`, and after the official pages' `importAnkiPackage` / `importCsv` RPC. Temp uploads/exports older than 1 h are deleted at start and before every new upload/export. |
| `GET /api/host/download?path=<temp path>&name=<file>` | Streams a host-created export file (only from the host's export temp dir). |

### Host functions (`/api/host/<name>`)

UI state must not rely on `localStorage`: the port (and therefore the origin) changes between launches.

- `info` → `{appVersion, build, flavor, platform: "android"|"desktop", eink, device, uiVersion, backendVersion, studyReminders?}`
- Android에서 `info.studyReminders`가 참인 경우에만 `reminder.status`, `reminder.set {enabled, minuteOfDay}`, `reminder.settings`를 호출한다. 앞의 두 요청은 `{enabled, minuteOfDay, allowed}`를 반환한다. `enabled`는 사용자의 선택이며 `allowed`는 현재 시스템 권한과 알림 채널의 허용 여부다.
- 알림은 기기별 SharedPreferences와 AlarmManager를 쓴다. 수신 시 다음 알림부터 예약하고 Anki의 `graphs("", 1)`과 최상위 덱별 잔여 수를 확인한다. 두 시간 이상 지연됐거나 Anki 날짜가 바뀐 알림은 생략한다. 재부팅과 시각·시간대 변경, 앱 교체 시 다시 예약한다.
- `prefs.get` `{}` → all UI preferences as one JSON object; `prefs.set` `{key: value, ...}` (merged, persisted by the host; a `null` value deletes the key)
- `collection.status` → open/closed, path, size, last error
- `sync.status` → `{loggedIn, user, endpoint, running, phase, needsFullSync, lastSync, lastError}`, `sync.login {user, password, endpoint?}`, `sync.logout`, `sync.run {mode: "normal"|"upload"|"download"}` → `{ok, needsFullSync, serverMessage, lastSync}`, `sync.abort`
  (AnkiWeb protocol via the backend. "Full sync required" returns `needsFullSync: true` so the UI asks the owner for a direction — except that an empty local collection downloads and an empty server uploads automatically. A backup is taken before any download. Media sync follows unless pref `sync.media` is false. Progress over events. Errors: 401 not logged in / login expired, 409 busy or cancelled, 502 network.)
- `backup.create`, `backup.list`, `backup.restore {name}` → `{ok, safetyBackup}` (`backup-YYYY-MM-DD-HH.MM.SS.colpkg` in `dataDir/backups`, without media like Anki's own backups, kept count = pref `backup.keep`, default 20; automatic backup before every full download / colpkg import / restore)
- `info.offlineTransfer`가 있으면 설정의 백업 화면에서만 이전 UI를 읽는다. `transfer.export`는 기존 내보내기 경로와 같은 다운로드 응답을 사용한다. Android는 기존 `CreateDocument`와 `OpenDocument`로 파일을 주고받는다. APK와 계정 정보는 포함하지 않는다.
- `.myamgi` v1은 8바이트 `MYAMGI\r\n`, 4바이트 헤더 길이, UTF-8 JSON(버전·생성 시각·에디션·허용 설정, 최대 1MiB), 8바이트 파일 길이, 미디어 포함 최신 `.colpkg`, 앞부분 전체의 SHA-256 32바이트 순이다. 길이는 빅 엔디언이다. 해시는 손상을 검사하며 작성자를 인증하지 않는다. Anki 형식이 바뀌면 `TransferArchive`의 ZIP 검사와 버전 호환성을 함께 검토한다.
- 수동 이전에만 `TransferSpace`를 적용한다. 파일 4GiB, 미디어 5만 개, 확장 상한과 복원 후 파일 합계 각각 8GiB까지 허용한다. 현재 Anki가 만드는 단일 Zstandard 프레임은 길이가 생략될 수 있어 각 블록의 헤더를 순회한다. RAW·RLE는 해제 길이, 압축 블록은 각각 최대 128KiB로 계산한다. ZIP의 나머지 항목도 합산한다.
- 업로드, 내부 패키지 복사, 네이티브 복원, 내보내기·안전 백업과 교체 전에 필요한 공간 외에 64MiB를 더 확인한다. 복원에는 미디어당 8KiB를 추가한다. 실제 파일 합계에는 SQLite 보조 파일도 포함한다. 이는 파일시스템 예약이 아니므로 동시에 공간이 줄면 쓰기가 실패할 수 있다.
- `transfer.preview`는 업로드 경로 `path` 또는 `transfer.list`의 안전 사본 이름 `backup`을 받아 별도 백엔드에서 복원·검사하고 일회용 ID를 반환한다. `transfer.cancel`은 해당 미리보기를 폐기한다. `transfer.apply`는 유효한 ID와 명시적 `replace: true`가 필요하다. 승인한 ID는 검사나 백업에 실패해도 재사용할 수 없다. 동기화 중이거나 미리보기 이후 대상 변경을 감지하면 거부한다.
- 교체는 엔진 잠금 안에서 전체 안전 사본을 `backups/transfers`에 남긴 뒤 실행한다. `.transfer-pending/previous`가 남아 있으면 DB를 열기 전에 기존 디렉터리와 설정을 되돌린다. 새 컬렉션 열기·설정 반영·미디어 동기화 캐시 무효화가 성공한 뒤 저널 디렉터리 이름을 변경해 완료한다. 기존 저널이 있거나 원본 상태를 확인할 수 없으면 새 교체를 중단한다. 저널은 재귀 삭제하지 않는다. 복구에 실패하면 DB를 다시 만들지 않고 재시작을 기다린다. 중단으로 남은 `.transfer-work` 대용량 임시 파일은 다음 수동 이전 때 정리한다.
- `import.file {path, name, replace?}` → `{kind: "apkg"|"colpkg"|"csv", path, route}`; `path` must come from `/api/host/upload`. `route` is the official page to continue with (`/import-anki-package/<encoded path>` or `/import-csv/<encoded path>`). A `.colpkg` replaces the whole collection only with `replace: true` (after an automatic backup); without it the answer is `needsConfirm: true`.
- `export.package {deckId?, withScheduling, withMedia, legacy}` / `export.collection {withMedia}` → `{path, name, size, notes?}` (`name` is the display file name to pass to `/api/host/download?name=`), then the shell saves or shares it
- `platform.share {path, name}`, `platform.openExternal {url}`, `platform.tts {text, lang, rate}`, `platform.ttsStop`, `platform.clipboardWrite {text}`, `platform.exit`
- `hanja.lookup {text, sentence?}` (Android: opens the owner's Hanja app through `hanja://lookup`)
- `update.status`, `update.check`, `update.apply` (APK on Android, OTA UI bundle everywhere). An APK newer than the installed build always wins; otherwise the OTA UI bundle is applied. A remote UI bundle whose `minBuild` is above the installed build is never applied (`uiNeedsApk: true`, `uiMinBuild`, Korean `message`). A second `update.apply` while an APK download runs answers `inProgress: true` with a message. A failed GitHub API call (e.g. the 60/h rate limit) is reported in `error`, not as "up to date".
- `log.get` → recent host log + last errors, for the "오류 로그 복사" button

Anything not listed that needs the engine goes through `/_anki/<method>` directly from the UI.

## Android shell (`app/`)

- `MainActivity` handles `uiMode|screenLayout|smallestScreenSize|density|fontScale` (plus orientation/keyboard) itself: a dark-mode switch or split screen keeps the WebView and its state; the page follows `prefers-color-scheme` and re-sends its bar colours.
- A WebView renderer crash (`onRenderProcessGone`) recreates the WebView and reloads the start URL; the host server and a running sync keep going.
- OTA boot watchdog: only while an OTA UI bundle is active, the shell expects `AndroidShell.uiReady()` within 15 s of the UI page's `onPageFinished`; otherwise it asks once per launch "화면을 불러오지 못했습니다" with "기본 화면으로 복구" (deletes the OTA directory and reloads) or "계속 기다리기".
- `SyncForegroundService` (type `dataSync`) is never stopped with `stopService()`; it answers every start with `startForeground()` and then stops itself when sync is idle. If Android refuses a foreground service (background start), sync continues without the notification.
- Android backup and device transfer are disabled (`allowBackup="false"`, `data_extraction_rules.xml` excludes everything); the app has its own backups and AnkiWeb sync.

## UI ↔ engine RPC (`web/src/anki`)

- `tools/gen_proto.py` extracts the protobuf descriptors from the PyPI wheel `anki==26.9.4` (same version as the backend)
  and produces the protobufjs static module + `.d.ts` committed under `web/src/anki/generated/`. Re-run when the backend version changes.
- `web/src/anki/rpc.ts`: `call(method, RequestType, ResponseType, request)` → `POST /_anki/<method>`; plus thin typed wrappers
  grouped by area (`decks.ts`, `scheduler.ts`, `notes.ts`, `notetypes.ts`, `search.ts`, `stats.ts`, `config.ts`, ...).
- `web/src/host.ts`: typed client for `/api/host/*` and the events stream.
- Engine errors surface as a typed `AnkiError` with the backend's localized message (backend language list is `ko, en`).

## UI rules

- Language: Korean UI text. Code and comments in English.
- Themes: `light`, `dark`, `eink` (pure black on white, no animation or transitions, no shadows, thick borders, large targets, no hover-only affordances).
  `eink` is the default on the `comet` flavor.
- Layout: phone = single column; width ≥ 900px (tablets, PC) = two panes where it helps (deck list + deck overview, browser list + preview).
- Every screen has explicit loading, empty and error states; errors show a Korean message and "오류 로그 복사".
- Navigation is a hash router; Android back = history back, and on the root screen asks the host to exit.
- Keyboard: Anki desktop shortcuts in the reviewer (Space/Enter, 1–4, U/Ctrl+Z undo, E edit, R replay, `*` mark, `-` bury, `@` suspend, Ctrl+1–7 flags); volume keys and Bluetooth remotes are mapped by the shell to the same actions.
- Updates are found without the owner asking (`useUpdateNotice`): a check at every launch and on return to a running app (at most every 30 min). A screens-only bundle found at launch on a root tab is applied and reloaded at once, with a toast naming the version; anything else (an APK, or a bundle found while studying) waits in a banner above the root tabs with "업데이트" and a close button. A closed banner stays closed for that version (pref `update.dismissed`).
- Pomodoro (`study/pomodoro.ts`, prefs `pomodoro.enabled`, `pomodoro.focusMin`, `pomodoro.breakMin`): focus time counts only while a card is on screen and the app is visible; the break starts at the next question, runs on the wall clock, and ends with a button. The round is module state, so it continues across decks. Shown as one faint "N분" beside the deck name; toggled with the `pomodoro` key action (default P) or the study menu.
- 카드 타이머는 질문 프레임의 `rendered` 이벤트부터 `performance.now()`로 활성 시간을 누적한다. 앱이 숨겨지거나 시트가 열리거나 뽀모도로 휴식에 들어가면 일시 중단한다. `handleShowAnswer`는 오디오 정지와 주관식 답 비교 전에 `freezeOnReveal()`로 시간을 확정한다. 다음 출제에서 `reset()`할 때까지 재개할 수 없다.
- `showTimer`는 화면 표시만 제어한다. `recallDisplay`에서 완전히 지난 초만 표시하고 4초부터 강조한다. 이 기준은 자동 공개와 채점에 관여하지 않는다. `stopTimerOnAnswer`는 다른 Anki 앱과 동기화하기 위해 보존한다. Anki 기록과 세션 평균에는 확정한 밀리초 값에 `capAnswerTimeToSecs`를 적용한다. 필터 덱에서는 카드의 원래 덱 설정을 읽는다.
- 홈의 학습량과 연속 기록은 Anki 일별 통계를 따른다. 게임은 설정을 읽은 뒤 첫 정산에서 `room.start`와 `room.day`에 Anki 학습일을, `room.wallet.at`에 전체 채점 수를 기록한다. `coins`, `earned`, 누적 장수 `work`와 `friends.hatched`는 0에서 시작한다. 기존 `friends.day`가 오늘이면 구버전에서 오늘 얻은 알을 고정된 여섯 친구 순서로 복구한다. `friends.day`와 `friends.opened`는 읽기만 한다.
- `studyGame.ts`가 홈 진입, 복습 종료, 동기화·되돌리기 후, 개봉 직전에 `graphs('', 0)`을 조회한다. `buttons.allTime`의 learning·young·mature 세 배열에 있는 버튼별 채점 수를 합한다. 응답이나 저장 형식이 잘못되면 정산을 보류한다. 복습 중에는 저장에 성공한 채점만 임시로 더해 표시한다.
- 전체 채점 수가 최고값 `at`보다 늘면 같은 응답에서 `room.day`부터 오늘까지의 일별 합계만큼만 증가분을 인정하고 `at`은 새 전체 수로 올린다. 줄어든 경우 200장까지는 최고값을 유지하고 200장 초과는 컬렉션 교체로 간주해 기준만 다시 맞춘다. 날짜가 역행해도 마지막 정산일은 유지한다. `work`와 개봉 수는 차감하지 않는다.
- `work` 100장마다 한 권을 완성한다. 권마다 10·25·45·70·100장에서 얻은 알의 누적 개수에서 `friends.hatched`를 뺀 만큼 열 수 있다. `friends.ts`의 한글 키와 후보 순서를 고정한다. `roll(room.start, k, lane, n)`의 lane 0은 등급(흔함·드묾·특별·전설 60/28/10/2%), 1은 친구를 정한다. 첫 알은 흔함, 2·3번째는 뽑힌 등급의 최소 만남, 5의 배수는 전설 제외 최소 만남, 10의 배수는 특별 최소 만남, 30의 배수는 전설 최소 만남이다. 겹치면 큰 배수가 우선한다.
- 정산 시 `friends.draws`를 읽고 누락된 횟수는 도감의 날짜 수로 복구한다. 이미 연 알은 재계산하지 않고 `hatched + 1`부터 기존 `work`까지의 미개봉 알만 임시로 뽑는다. 새 장수는 다음 알을 받는 카드까지 한 구간으로 계산한 뒤 만남 수를 올린다. 실제 개봉은 능력이나 지급액을 다시 더하지 않는다.
- `friendIncome.ts`는 20장 주기를 약수 조합 여섯 가지로 묶어 `floor(기본 × 협동 × 강화 × 방 × 추가지급 × 전설 / 1,000,000)`을 카드마다 적용한 합계를 구한다. 곱과 합은 BigInt, 강화·방은 각각 기본 100이다. 1단계에서 `earned === 0 && work > 0`이면 첫 정산에 기존 장수 × 10콩을 한 번만 지급한다. `coins`와 `earned` 중 먼저 9,000,000,000,000,000에 닿는 쪽까지 같은 금액을 더하고 JSON에는 정수로 저장한다. 완료 요약에는 저장에 성공한 이번 학습분만 누적한다.
- 정산과 개봉을 직렬화하고 처리 직전에 저장된 설정을 다시 읽는다. 일반 3회·황금 7회의 마지막 탭이나 ‘모두 열기’에서 정산과 개봉, `friends.draws`, `friends.album`, `friends.today`를 한 번에 저장한다. 별은 친구마다 서로 다른 개봉 학습일 세 개까지 모은다. 오늘 목록은 왕관을 얻은 뒤에도 실제로 만난 친구를 보여준다.
- `friends.home`에는 동물과 왕관 여부만 저장한다. `friends.outfits`는 한글 이름별 기본 모습(`basic`) 또는 옷 ID(`ribbon/scarf/hat/cape/wings`, 2·3·4·6·8회)다. 왕관을 고르면 해당 키를 지운다. 홈 친구의 모습은 한 패치로 바꾼다. `StudyBuddy`도 잠금을 확인하고 옷을 입은 경우 기본 정지 이미지와 옷을 겹친 요소 전체에 CSS 인사를 적용한다. 옷·왕관·홈 선택은 수입과 무관하다.
- [Blender 제작 도구](../web/art/friends/README.md)에서 만든 투명 WebP를 UI에 포함한다. `FriendArt`는 정지 이미지를 먼저 표시하고 동작을 요청한 경우만 20프레임을 담은 이미지를 불러와 한 번 재생한다. 전자잉크와 동작 줄이기 모드에서는 동작 파일을 요청하지 않는다.
- 맞춤 학습은 `CustomStudySheet`를 공유한다. 한도 추가 가능 수는 하위 덱을 포함한 가용 수에서 이미 대기 중인 수를 뺀다. 연습은 Anki의 `CRAM_KIND_ALL` 미리 보기를 이용하며, 시작 전에 실제로 풀 수 있는 카드가 반환되는지 확인한다.
- Card rendering uses the official `reviewer.js`/`reviewer.css` from the backend so templates, MathJax, cloze, type-in-answer and audio behave as in Anki.
- The reviewer never replaces the card on screen because of a background refresh (a sync finished, an official page was saved). It re-reads that one card (`getCard`) and its scheduling states (`getSchedulingStates`) and leaves the study queue alone; only a card that was itself rescheduled, buried, suspended, moved or deleted elsewhere is given up for the queue's top card (`StudyView.refreshShownCard`, `study/shownCard.ts`). Reason (2026-11-29): the Hanja lookup card pauses the WebView, the page turns hidden, the hide-time auto-sync runs, and the backend rebuilds its queue after a sync; following the rebuilt queue showed another card every time a lookup was closed, and a card that is not the rebuilt queue's top cannot be answered ("not at top of queue").

## Feature parity target (what "everything Anki does" means here)

Engine-backed, reached through official pages: deck options incl. FSRS and all limits, statistics graphs, card info, CSV import, package import options, change note type, image occlusion.
Engine-backed, own UI: deck list with counts, deck create/rename/delete/move/collapse, filtered decks, study overview, custom study, reviewer (4 buttons with intervals, 2-button mode, undo/redo, bury/suspend/flag/mark/forget/set due date, edit during review, audio/TTS, type answer, timer), card browser (search syntax, columns, sort, multi-select actions, preview), note editor (fields, tags, cloze, media attach, change deck/type, duplicate check), note type and template management (large templates supported), tag management, find and replace, check database, check media, empty cards, backups, import/export `.apkg`/`.colpkg`, AnkiWeb sync, preferences.

## Verification

- `./gradlew :core:test` — engine and host server tests on the JVM with the real backend.
- `./gradlew :desktop:run --args="--port 40001 --dir <tmp>"` — development host.
- `web`: `npm run test` (unit) and `npm run e2e` (Playwright against the development host with a seeded collection). Screenshots of each screen in `light`, `dark`, `eink`, phone and tablet sizes are reviewed before shipping.
- CI builds both APK flavors, runs all of the above, and publishes.

## Releases

- Release `latest` (the download page) holds exactly three files: `myAmgi-Pro-<n>.apk` (phone/tablet), `myAmgi-Comet-<n>.apk` (Comet), and the PC package once `desktop/` ships.
- Release `update-files` holds machine files for in-app updates (delta patches, OTA bundle, manifests). `apk-history` keeps older APKs for patch generation.
- `applicationId`, provider authorities and the signing key never change.
- Build mode (`.github/workflows/build.yml`, step "Decide build mode"): a push to `main` is **OTA-only** when tag `latest` (the commit of the published APKs) exists, the run that published it succeeded, every file changed since then matches `web/**`, `docs/**`, `**/*.md`, `tools/visual_qa.py`, `.github/workflows/deploy-web.yml`, and `web/min-native-build.json` is not above the published APK build. OTA-only runs web tests/build and `:core:test`, then uploads only `ui-bundle.zip` and `ui-version.json` to `update-files` (no APK, no tag move, no prune). Anything else, any error, or `workflow_dispatch` input `force_apk` builds and publishes APKs as before.
- `web/min-native-build.json` = `{"minBuild": N}`: raise N to the run number of the main build that ships a native capability the UI starts to rely on (see the comment in `web/vite.config.ts`). APKs built before `minBuild` existed (≤ 15) do not check it.
- Signing: secrets `SIGNING_KEYSTORE_BASE64` etc., else the key in the Actions cache `myamgi-signing-v1`. If neither exists the job fails; a new key is generated only with `workflow_dispatch` input `allow_new_signing_key`. Every APK build prints the certificate SHA-256 fingerprint in the log and job summary.
