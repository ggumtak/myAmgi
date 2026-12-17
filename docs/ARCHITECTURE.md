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
| `GET /ui/**` | 루트의 `ui-version.json`에 `version`·`minBuild`·`flavor`를 기록한다. Android는 APK와 에디션이 같고 `index.html`이 있으며 내장판보다 최신이고 현재 빌드가 지원하는 OTA만 쓴다. 누락 파일은 내장판에서 읽는다. 데스크톱은 에디션과 최소 빌드를 검사하지 않는다. |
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
- 홈의 목표·달력·연속 기록·통계는 두 에디션 모두 Anki 기록을 쓴다. `web/src/gameGate.ts`는 설정과 호스트 정보가 확인되고 `info.eink === false`인 일반 기기에서만 게임을 불러온다. Comet 빌드와 Comet 호스트는 항상 제외한다. 흑백 테마는 표시 방식만 바꾼다. 새 게임 화면·효과·스타일은 `web/src/game/ProGame.tsx`에서 연결한다.
- Comet과 전자잉크 호스트에서는 `prefs.get`과 `prefs.set`의 웹 요청·응답에서 `friends.*`, `room.*`, 효과음·진동 설정을 제외한다. 기존 값은 유지하며 오프라인 이전 v1은 원본 설정에서 검증된 항목을 양방향으로 옮긴다.
- `ProGame.tsx`가 홈과 복습에 필요한 기능과 탭 정보를 제공한다. `#/animals`에서만 `world/View.tsx`를 열고, 그림으로 조작할 수 있게 된 뒤에 입체 화면이 필요한 경우에만 `visual/Stage.ts`를 요청한다. 홈의 개봉은 기존 정지 그림과 도감만 사용한다. 검증 페이지와 합성 호스트는 별도 진입점에서만 빌드한다.
- `studyGame.ts`는 게임 기록을 쓰는 유일한 경로다. 정산, 개봉, 옷, 홈 친구, 구매, 꾸미기, 경로와 장면을 한 줄로 처리하고 같은 요청의 중복 실행을 막는다. 처리 직전에는 호스트의 최신 기록을 읽는다. 구매는 가격과 소유 상태를 다시 확인하고 지갑과 물건을 한 번에 저장한다. 응답을 받지 못하면 설정을 다시 읽어 변경 대상 전체가 일치하는지 확인한다. 일반 설정 화면은 게임 키를 쓰지 않으며 늦게 돌아온 응답도 게임 기록을 덮지 않는다.
- `settlement.ts`는 첫 확인에서 `room.start`와 `room.day`를 Anki 학습일로 고정하고 `room.wallet.at`에 전체 채점 수를 기록한다. 구버전 `friends.day`와 `friends.opened`의 일회성 복원은 유지한다. 기존 지갑에서 누적 공부만 있고 수입이 없으면 처음 확인할 때 한 번 반영한다. 이전 기록의 장수와 수입은 새 내역에서 구분한다.
- 확인 시점에 `graphs('', 0)`의 `buttons.allTime`을 읽는다. 평소에는 학습일이나 감소 폭과 무관하게 종전 최고값을 넘은 채점만 인정한다. 기록 감소로 잔액이나 진행을 빼지 않는다. 복습 중에는 채점이 성공하면 `game/progress.ts`에서 알 표시만 갱신한다. 설정이 그대로면 게임 기록을 다시 검사하지 않는다. 채점 과정에서는 게임 때문에 설정이나 통계를 요청하지 않는다. `friendIncome.ts`는 추첨 시드와 누적 순서로 동료의 기여를 재현하며 카드별 정수 계산 결과를 묶어 더한다. 개봉 순서나 화면을 여는 시점이 수입을 바꾸지 않는다.
- `host.ts`에서 컬렉션을 교체하는 작업은 같은 대기열에서 먼저 정산하고 `room.goal`에 표시를 남긴 뒤 실행한다. 교체 뒤에는 채점 기준만 새로 읽고 표시를 해제한다. 중간에 종료되면 동기화가 멈춘 것을 확인한 다음 이어서 처리한다. 설정도 함께 바꾸는 오프라인 이전은 미리보기와 승인 사이에 별도 준비 기록을 쓰지 않는다.
- 저장 형식은 네이티브 빌드 65가 받는 환경 설정을 쓴다. `room.goal`에는 확인 기준과 내역 위치, `room.owned`에는 소유 정보, `room.layout`에는 물건, 자리, 책갈피와 간직한 장면, `room.theme`에는 벽과 바닥이 들어간다. `records.ts`에서 경계, 중복, 소유권과 경로를 확인하며 읽기 실패를 새 프로필로 바꾸지 않는다. `friends.home`, `friends.outfits`와 도감 기록을 함께 사용한다.
- `useVisit.ts`가 입력과 저장을 맡고 `paths.ts`가 같은 장면의 자세와 위치를 계산한다. 두 화면 모두 이 값을 사용한다. 숨김과 화면 종료 시 프레임, 관찰자, 이미지, 그래픽 자원과 효과음을 정리한다. 제작 과정과 측정법은 [책방 문서](../web/art/world/README.md)에 있다.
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

- `latest`에는 `myAmgi-Pro-<n>.apk`와 `myAmgi-Comet-<n>.apk` 두 설치 파일을 둔다.
- Release `update-files` holds machine files for in-app updates (delta patches, OTA bundle, manifests). `apk-history` keeps older APKs for patch generation.
- `applicationId`, provider authorities and the signing key never change.
- `.github/workflows/build.yml`은 배포에 성공한 `latest` 이후 화면·문서 등 허용된 경로만 바뀌고 현재 APK가 최소 빌드를 충족하면 화면만 배포한다. 이때 APK·태그·패치·배포 이력은 유지한다. 확인 실패나 `force_apk` 지정 시에는 APK도 빌드한다.
- `npm run build`가 Pro용 `web/dist`와 Comet용 `web/dist-comet`을 만들며 Gradle이 에디션별로 `assets/ui`에 넣는다. 두 배포 방식 모두 Vite 모듈과 `tools/ui_bundles.py`로 Comet의 게임 코드·자산과 ZIP 크기(압축 50 MiB, 해제 100 MiB)를 검사한다. APK 배포 시 내장 파일도 바이트 단위로 대조한다.
- `update-files`에는 `ui-bundle.zip`(Pro)과 `ui-bundle-comet.zip`을 먼저 올리고 각각 `ui-version.json`과 `ui-version-comet.json`을 올린다. 공지·압축 내부·기동 시 캐시의 `flavor`를 모두 검사한다. 에디션 표시가 없는 구버전은 Pro만 허용한다.
- 빌드 64 이하는 두 에디션이 같은 URL을 쓴다. 분리 전 기기가 더 최신인 공용 화면을 먼저 받지 않도록 `web/min-native-build.json`을 65로 올린다. 두 에디션 모두 먼저 APK를 갱신한다. 최소 빌드를 검사하지 않는 15 이하에서도 호스트 정보가 확인되기 전에는 게임을 표시하지 않는다.
- Signing: secrets `SIGNING_KEYSTORE_BASE64` etc., else the key in the Actions cache `myamgi-signing-v1`. If neither exists the job fails; a new key is generated only with `workflow_dispatch` input `allow_new_signing_key`. Every APK build prints the certificate SHA-256 fingerprint in the log and job summary.
