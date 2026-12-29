# myAmgi architecture (decided 2026-11-25)

myAmgi는 Android 휴대폰·태블릿용 Pro 앱과 개발용 PC 실행기가 같은 Anki 엔진과 화면을 쓰는 개인용 앱이다.
일정 계산, FSRS, 검색, 가져오기·내보내기, 동기화와 통계는 공식 Anki 엔진에 맡긴다.
엔진은 Anki 26.09.4에 오늘 공부용 복습 우선 큐를 더한 빌드이다. 버전과 SHA-256은 `tools/backend/lock.json`에 고정하고, 소스와 패치는 `tools/backend`에 있다.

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
| `app/` | Android shell. One WebView activity pointed at the host server, `Platform` implementation (file chooser, share, TTS, intents, installer), the exported ContentProvider used by the owner's Hanja app, APK/OTA updater. Android 빌드는 `pro`만 사용한다. | `core`, `anki-backend-android` |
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
| `GET /ui/**` | `ui-version.json`에 `version`·`minBuild`·`flavor`·`profileProtocol`을 기록한다. Android는 Pro용이고 저장 규약이 맞으며 내장판보다 최신이며 현재 APK가 지원하는 OTA만 쓴다. `ui-checks.json`으로 파일 목록과 SHA-256을 확인한다. 불완전한 설치본은 내장판으로 대체한다. |
| `GET /_app/**`, `GET /<official route>` | Official Anki SvelteKit pages from the backend artifact (`backend/sveltekit`): `deck-options`, `graphs`, `card-info`, `congrats`, `change-notetype`, `image-occlusion`, `import-anki-package`, `import-csv`, `import-page`. |
| `GET /_anki/**` (static) | Official `backend/js`, `backend/css` (reviewer.js, reviewer.css, MathJax). |
| `POST /_anki/<camelCaseMethod>` | Raw protobuf request → backend method `<method>Raw(byte[])` → raw protobuf response. Errors: status 500, body = UTF-8 message. Frontend-service methods the backend does not implement are answered by the host (see `HostServer`). |
| `GET /media/<file>` | A file from `collection.media`. URL-decoded once. Supports `Range` (audio/video seeking), correct MIME type, `Cache-Control: no-cache` with `Last-Modified`. Path traversal rejected. |
| `GET /media/__amgi_frame.html` | The card frame document from the UI bundle (`card-frame.html`). Cards render inside an iframe with this URL so that relative media references in card HTML resolve to `/media/...`, and deck scripts/styles stay isolated from the app UI. |
| `POST /api/host/<name>` | JSON in, JSON out. Host functions, below. Errors: non-2xx with `{"error": "<Korean message>", "detail": "<stack or code>"}`. |
| `GET /api/host/events` | Server-sent events: `progress` (sync/import/export/backup), `back` (Android back button), `open-file` `{path, name}` (a file opened or shared from another app was copied; repeated to a page that connects before `import.file` took it. The copy itself reports `progress` with `op: "open-file"`), `sync-state`, `anki-page` `{method, close}` (an embedded official page made a frontend-service call; `close: true` means the UI should close that page, e.g. after deck options were saved). |
| `POST /api/host/upload?name=<file>` | Streams the request body to a temp file in `dataDir/tmp`; returns `{path, name, size}` for import calls. The upload is deleted once its import ran (success or failure): after `import.file` with `replace: true` for `.colpkg`, and after the official pages' `importAnkiPackage` / `importCsv` RPC (kept when that was refused with 409). Temp uploads/exports older than 1 h are deleted at start and before every new upload/export. |
| `GET /api/host/download?path=<temp path>&name=<file>` | Streams a host-created export file (only from the host's export temp dir). |

### Host functions (`/api/host/<name>`)

UI state must not rely on `localStorage`: the port (and therefore the origin) changes between launches.

- 인증된 `POST /api/host/health`는 `activeOp`, `activeSinceMs`, `elapsedMs`, `queued`, `waitMs`, `execMs`를 반환한다. 단조 시계를 사용하며 유휴 상태의 진행 정보는 null이다. 마지막으로 끝난 같은 호출의 대기·실행 시간을 함께 게시한다. 원자적으로 읽는 불변 상태라 엔진·컬렉션·설정·업데이트 잠금과 파일 접근이 필요 없다.
- `/_anki/`와 호스트 RPC의 `Server-Timing`은 그 요청에서 엔진 잠금을 기다린 시간과 실행 시간의 합계를 각각 `wait`, `exec`로 보낸다. 중첩 호출은 한 번만 센다. 합계 2초 또는 대기 1초를 넘으면 작업 이름과 시간만 경고한다. 진행률·중단 경로의 잠금 방식은 그대로다.
- `info` → `{appVersion, build, flavor, platform: "android"|"desktop", device, uiVersion, backendVersion, studyReminders?}`
- Android에서 `info.studyReminders`가 참인 경우에만 `reminder.status`, `reminder.set {enabled, minuteOfDay}`, `reminder.settings`를 호출한다. 앞의 두 요청은 `{enabled, minuteOfDay, allowed}`를 반환한다. `enabled`는 사용자의 선택이며 `allowed`는 현재 시스템 권한과 알림 채널의 허용 여부다.
- 알림은 기기별 SharedPreferences와 AlarmManager를 쓴다. 수신 시 다음 알림부터 예약하고 Anki의 `graphs("", 1)`과 최상위 덱별 잔여 수를 확인한다. 두 시간 이상 지연됐거나 Anki 날짜가 바뀐 알림은 생략한다. 재부팅과 시각·시간대 변경, 앱 교체 시 다시 예약한다.
- `prefs.get`은 화면용 설정을 반환한다. `prefs.set`은 일반 설정만 병합하며 값이 `null`인 키를 삭제한다. 손상된 파일을 빈 설정으로 대체하지 않는다.
- `context/prefsQueue.ts`는 호스트가 확인한 마지막 설정에 대기 중인 사용자 편집을 덧씌워 표시한다. 측정 시작일과 홈 요약은 각 쓰기 차례가 왔을 때 확인된 설정을 기준으로 계산한다. 늦은 초기 응답이나 복구 응답으로 이후의 저장 결과를 되돌리지 않는다. 초기 설정 확인에 실패하면 JLPT에서 다시 읽을 수 있다.
- `profile.snapshot`은 설정, 교체 여부와 시계 기준을 함께 반환한다. 채점 근거는 정산 시에만 요청한다. `profile.commit`은 같은 프로필에서 같은 버전을 읽은 요청만 받는다.
- `collection.status` → open/closed, path, size, last error
- `sync.status` → `{loggedIn, user, endpoint, running, phase, needsFullSync, lastSync, lastError}`, `sync.login {user, password, endpoint?}`, `sync.logout`, `sync.run {mode: "normal"|"upload"|"download"}` → `{ok, needsFullSync, serverMessage, lastSync}`, `sync.abort`
  (AnkiWeb protocol via the backend. "Full sync required" returns `needsFullSync: true` so the UI asks the owner for a direction — except that an empty local collection downloads and an empty server uploads automatically. A backup is taken before any download. Media sync follows unless pref `sync.media` is false. Progress over events. Errors: 401 not logged in / login expired, 409 busy or cancelled, 502 network.)
- `backup.create`, `backup.list`, `backup.restore {name}` → `{ok, safetyBackup}` (`backup-YYYY-MM-DD-HH.MM.SS.colpkg` in `dataDir/backups`, without media like Anki's own backups, kept count = pref `backup.keep`, default 20; automatic backup before every full download / colpkg import / restore)
- `info.offlineTransfer`가 있으면 설정의 백업 화면에서만 이전 UI를 읽는다. `transfer.export`는 기존 내보내기 경로와 같은 다운로드 응답을 사용한다. Android는 기존 `CreateDocument`와 `OpenDocument`로 파일을 주고받는다. APK와 계정 정보는 포함하지 않는다.
- `.myamgi` v1은 8바이트 `MYAMGI\r\n`, 4바이트 헤더 길이, UTF-8 JSON(버전·생성 시각·출처·허용 설정, 최대 1MiB), 8바이트 파일 길이, 미디어 포함 최신 `.colpkg`, 앞부분 전체의 SHA-256 32바이트 순이다. 길이는 빅 엔디언이다. `flavor`는 파일을 만든 앱을 표시하는 문자열이다. 알 수 없는 출처도 v1 형식과 설정 검사를 통과하면 가져온다. 해시는 손상을 검사하며 작성자를 인증하지 않는다. Anki 형식이 바뀌면 `TransferArchive`의 ZIP 검사와 버전 호환성을 함께 검토한다.
- `JlptTransferPreferences`는 하루 설정 6개와 `jlpt.bookMinutes.v1`, `jlpt.goalClock.v1`, `jlpt.milestones.v1`, `jlpt.ear1`, `jlpt.attempts.v1`, `jlpt.practice.v1`, `jlpt.mock.v1`만 추가한다. 잘못된 기록이 있으면 내보내기·미리보기를 중단한다. 전체 UTF-8 헤더 한도는 1MiB다. 기기 타이머·캐시·동기화 자격 증명·업데이트 상태는 제외한다.
- 컬렉션 생성 시각과 노트 유형 ID는 십진 문자열로 유지한다. 가져올 때 기기의 이전 기록과 합치지 않고 없는 이전 대상 키도 지워 다른 컬렉션에 재생되지 않게 한다. 목표는 원래 Anki 컬렉션 설정에만 있다. 시계 차이로 관찰 기록을 잃지 않도록 이전 시 양의 안전 정수인 관찰 시각을 보존하고 웹에서 미래 시각을 걸러낸다. 새 키가 들어간 파일은 두 기기 모두 APK 75 다음 첫 Pro 설치본 이상으로 업데이트해야 한다.
- 수동 이전에만 `TransferSpace`를 적용한다. 파일 4GiB, 미디어 5만 개, 확장 상한과 복원 후 파일 합계 각각 8GiB까지 허용한다. 현재 Anki가 만드는 단일 Zstandard 프레임은 길이가 생략될 수 있어 각 블록의 헤더를 순회한다. RAW·RLE는 해제 길이, 압축 블록은 각각 최대 128KiB로 계산한다. ZIP의 나머지 항목도 합산한다.
- 업로드, 내부 패키지 복사, 네이티브 복원, 내보내기·안전 백업과 교체 전에 필요한 공간 외에 64MiB를 더 확인한다. 복원에는 미디어당 8KiB를 추가한다. 실제 파일 합계에는 SQLite 보조 파일도 포함한다. 이는 파일시스템 예약이 아니므로 동시에 공간이 줄면 쓰기가 실패할 수 있다.
- `transfer.preview`는 업로드 경로 `path` 또는 `transfer.list`의 안전 사본 이름 `backup`을 받아 별도 백엔드에서 복원·검사하고 일회용 ID를 반환한다. `transfer.cancel`은 해당 미리보기를 폐기한다. `transfer.apply`는 유효한 ID와 명시적 `replace: true`가 필요하다. 승인한 ID는 검사나 백업에 실패해도 재사용할 수 없다. 동기화 중이거나 미리보기 이후 대상 변경을 감지하면 거부한다.
- 교체는 엔진 잠금 안에서 전체 안전 사본을 `backups/transfers`에 남긴 뒤 실행한다. `.transfer-pending/previous`가 남아 있으면 DB를 열기 전에 기존 디렉터리와 설정을 되돌린다. 새 컬렉션 열기·설정 반영·미디어 동기화 캐시 무효화가 성공한 뒤 저널 디렉터리 이름을 변경해 완료한다. 기존 저널이 있거나 원본 상태를 확인할 수 없으면 새 교체를 중단한다. 저널은 재귀 삭제하지 않는다. 복구에 실패하면 DB를 다시 만들지 않고 재시작을 기다린다. 중단으로 남은 `.transfer-work` 대용량 임시 파일은 다음 수동 이전 때 정리한다.
- `import.file {path, name, replace?}` → `{kind: "apkg"|"colpkg"|"csv", path, route}`; `path` must come from `/api/host/upload`. `route` is the official page to continue with (`/import-anki-package/<encoded path>` or `/import-csv/<encoded path>`). A `.colpkg` replaces the whole collection only with `replace: true` (after an automatic backup); without it the answer is `needsConfirm: true`.
- `import.discard {path}` deletes an upload that will not be imported (from APK 100).
- `export.package {deckId?, withScheduling, withMedia, legacy}` / `export.collection {withMedia}` → `{path, name, size, notes?}` (`name` is the display file name to pass to `/api/host/download?name=`), then the shell saves or shares it
- `platform.share {path, name}`, `platform.openExternal {url}`, `platform.tts {text, lang, rate}`, `platform.ttsStop`, `platform.clipboardWrite {text}`, `platform.exit`
- `hanja.lookup {text, sentence?}` (Android: opens the owner's Hanja app through `hanja://lookup`)
- `update.status`, `update.check`, `update.apply` (APK on Android, OTA UI bundle everywhere). An APK newer than the installed build always wins; otherwise the OTA UI bundle is applied. A remote UI bundle whose `minBuild` is above the installed build is never applied (`uiNeedsApk: true`, `uiMinBuild`, Korean `message`). A second `update.apply` while an APK download runs answers `inProgress: true` with a message. A failed GitHub API call (e.g. the 60/h rate limit) is reported in `error`, not as "up to date".
- `log.get` → recent host log + last errors, for the "오류 로그 복사" button

Anything not listed that needs the engine goes through `/_anki/<method>` directly from the UI.

## Android shell (`app/`)

- `MainActivity` handles `uiMode|screenLayout|smallestScreenSize|density|fontScale` (plus orientation/keyboard) itself: a dark-mode switch or split screen keeps the WebView and its state; the page follows `prefers-color-scheme` and re-sends its bar colours.
- Android는 업데이트 조회·적용·시작 복구·격리 중 한 가지 작업만 허용한다. 프로세스 전체가 잠금 하나를 공유한다. 시작 검사만 IO 스레드에서 잠금을 기다린다. 그 외 요청은 검사 완료 전이나 다른 작업 중에 즉시 거절한다. 중복 요청에는 `inProgress: true`를 보낸다. APK가 우선이다. 활성 버전, 격리 기준, 공지와 압축 내부 버전 및 최소 빌드, Pro·규약 2와 전체 파일 해시를 교체 직전에 확인한다.
- 시작할 때 한 번만 IO 작업에서 `ui-ota`와 `ui-ota-old` 순으로 검사하고 통과한 설치본이 없으면 내장판을 쓴다. 8초가 지나거나 검사에 실패하면 첫 화면은 내장판으로 확정한다. 늦게 끝난 검사는 화면을 바꾸지 못한다. 스테이징과 부분 ZIP은 승격하지 않는다. 설치 식별자는 정렬된 경로와 파일별 SHA-256에 길이를 붙여 계산한다. 같은 설치본은 재시작 시 파일 속성 목록으로 재사용하며 변경 시 재검사한다. 화면과 카드 프레임 캐시는 설치 식별자를 따른다.
- `filesDir`의 `ota.installed.v1`과 `ota.failed.v1`은 이전 대상 밖에서 원자적으로 저장한다. 복구할 때 표시한 식별자를 다시 확인하며 실패 버전을 기록하고 읽어 확인한 뒤에만 내장판으로 전환한다. 동등하거나 낮은 버전은 재시작 후에도 차단한다. 격리 정보를 읽지 못하면 내장판만 사용한다.
- OTA에서 페이지 로드 시작 후 15초 안에 `AndroidShell.uiReady()`가 없거나 이후 2초 간격의 응답 확인이 전경에서 15초 이상 지연되면 실행당 한 번 안내한다. 쓰기·동기화·백업·가져오기·내보내기·이전·미확인 작업 중에는 기다리기만 제공하고 화면이 응답하면 안내하지 않는다. 해당 작업이 없으면 전경에서 15초 이상 진행 중인 읽기도 복구 대상이다. 웹의 단일 SELECT 조회를 구분하고 진단 경고는 별도 스레드에서 처리한다. 일시 정지·탐색·렌더러 종료·화면 종료 시 감시를 취소한다. 렌더러가 종료되면 안전할 때 WebView를 다시 만든다. 새로고침으로 네이티브 작업이 중단되지는 않는다.
- `SyncForegroundService` (type `dataSync`) is never stopped with `stopService()`; it answers every start with `startForeground()` and then stops itself when sync is idle. If Android refuses a foreground service (background start), sync continues without the notification.
- Android backup and device transfer are disabled (`allowBackup="false"`, `data_extraction_rules.xml` excludes everything); the app has its own backups and AnkiWeb sync.

## UI ↔ engine RPC (`web/src/anki`)

- `tools/gen_proto.py` extracts the protobuf descriptors from the PyPI wheel `anki==26.9.4` (same version as the backend)
  and produces the protobufjs static module + `.d.ts` committed under `web/src/anki/generated/`. Re-run when the backend version changes.
- `web/src/anki/rpc.ts`: `call(method, RequestType, ResponseType, request)` → `POST /_anki/<method>`; plus thin typed wrappers
  grouped by area (`decks.ts`, `scheduler.ts`, `notes.ts`, `notetypes.ts`, `search.ts`, `stats.ts`, `config.ts`, ...).
- `web/src/host.ts`: typed client for `/api/host/*` and the events stream.
- Engine errors surface as a typed `AnkiError` with the backend's localized message (backend language list is `ko, en`).

### 학습 중 자동 동기화 (`web/src/context/studySync.ts`)

- 호스트 설정 `sync.deferWhileStudying`은 불리언 `true`일 때만 적용한다. 기존 설정 응답을 사용하며 별도 조회·자동 저장·이전·설정 화면은 없다. 기본 상태에서는 학습 중에도 기존 숨김·복귀 동기화를 그대로 실행한다.
- 켜진 경우에도 파일 선택 억제, 자동 동기화, 로그인, 전체 동기화 필요 여부, 진행 중인 작업과 기존 간격을 먼저 확인한다. 실행할 시점이 된 숨김 요청만 `#/study/<id>`와 `#/jlpt/questions`에서 쿼리와 무관하게 메모리에 한 건 보류한다. 편집 화면을 숨길 때는 실행하지 않는다.
- 화면이 보이고 `isResumeSyncScreen`에 해당할 때 복귀와 경로 변경이 같은 검사와 `runAutoSync`를 사용한다. 보류 요청을 처리할 때는 복귀 상태 조회가 끝나기를 기다린다. 일반 화면의 숨김 결정이 `run`이면 상태 조회 중에도 바로 제출한다. 실제 데이터 이전·취소 중이면 완료까지 보류한다.
- 제출 뒤에는 기존 네트워크 재시도 규칙을 따른다. 마지막 이전·취소가 끝나면 그 작업에 막힌 재시도의 실행 조건을 다시 확인한다. 대기 중인 타이머와 시도 횟수는 유지한다. 계정 변경·로그아웃, 동기화 성공, 전체 동기화 필요, 설정 해제와 컬렉션 교체는 숨김 보류를 해제한다. 일반 편집은 보류를 지우지 않는다.

### 홈과 읽기 순서 (`web/src/home`, `web/src/anki/readScheduler.ts`)

- `useHomeData`는 첫 화면을 그린 뒤 취소 가능한 애니메이션 프레임 두 번을 거쳐 덱 트리와 현재 덱을 요청한다. 현재 덱 선택은 같은 요청의 트리가 성공해야 반영한다. 매번 홈을 열 때 새로 읽으며 새로고침에 실패하면 이전 목록을 유지한다. 접기와 검색, 스크롤 복원은 목록 화면이 맡는다.
- `DeckCounts`는 모든 단계의 새 카드·학습 중·복습 값을 그대로 표시한다. `scheduledTotal`은 가상 루트 바로 아래의 한도 적용 값만 더한다. 별도 SQL이나 덱별 요청은 없다. 한 번의 `graphs('', STREAK_FETCH_DAYS)`로 연속 기록, 목표 진행률, 예상 시간과 목록 아래 답변 횟수·시간을 계산한다. 반복 채점을 포함하며 기록 누락과 0을 구분한다. 2초부터 다시 시도할 수 있고 선택적 읽기 기한은 8초다.
- 개별 읽기는 학습, 화면 표시, 백그라운드 순으로 시작한다. 같은 우선순위에서는 먼저 들어온 순서를 지키며 백그라운드 읽기는 한 번에 하나만 실행한다. 동일한 쿼리·인수·컬렉션·변경 상태일 때만 공유하고 구독마다 따로 취소한다. 큐 맨 앞과 실행 취소 상태는 매번 새로 읽는다. 덱 선택 변경과 채점·실행 취소 등 쓰기는 대기열에 넣지 않는다.
- 호스트 설정 `home.cache.v1`은 오프라인 이전 대상에서 제외한다. 기존 JLPT 조회의 `crt`, `mod/usn`, 현재 변경 세대, 학습일과 생성 시각을 검증한다. 확인할 수 없으면 재사용하지 않는다. 전체 예정 수와 최대 256행의 숫자, 하루 시작 시각과 선택적 답변 기록만 저장한다. 이름·트리·이동 대상은 메모리에만 둔다. 저장된 숫자만으로는 덱을 열거나 학습을 시작할 수 없다. 학습 진입·채점·되돌리기·편집·동기화·교체·학습일 전환 때 무효화하고 늦은 응답과 저장을 버린다.
- 통계나 홈 요약만 바뀌면 기존 덱 행을 재사용한다. 홈 스크롤 영역은 다른 화면과 분리하며 돌아오면 보던 위치를 복원한다. 첫 화면 묶음에는 JLPT 계획과 홈 카드 모듈을 포함하지 않는다.

### 오늘의 JLPT (`web/src/jlpt`)

- 밀린 복습이 `jlpt.reviewCap`(기본 100, 0이면 끔)을 넘으면 `dailyPortion`이 조회한 숫자를 하루 분량으로 줄이고 새 단어와 기본 문법을 쉰다. 새 한자가 있는 덱의 복습부터 채워 새 한자는 이어진다. 카드와 일정에는 쓰지 않는다. `jlpt.reviewMore`는 그날 더 하기로 한 장수이고, 오늘만 모두 하기도 여기에 적는다. 덱 목록과 덱 학습은 이 분량의 영향을 받지 않는다.
- `jlpt.home.summary.v1`은 컬렉션 생성·변경 시각, 동기화 번호, 학습일, 목표와 측정 시작일, 기기별 하루 분량이 맞을 때만 재사용한다. 학습 직후 조회 중에는 같은 학습일·목표·분량의 직전 요약을 잠시 유지한다. 불완전한 조회 결과는 저장하지 않는다. 학습 시작, 동기화, 화면 복귀에 따라 메모리 집계를 갱신한다. 화면을 나가면 진행 중인 선택적 읽기를 취소한다.
- 선택적 읽기 기한은 대기 시간을 포함해 8초다. 검토한 읽기 전송만 본문 수신까지 30초로 제한한다. `graphs`는 호출 화면에서 필요할 때만 기한을 적용한다. 쓰기·채점·실행 취소·동기화에는 적용하지 않는다. 화면에서 취소해도 실행 중인 엔진 작업은 끝날 때까지 잠금을 보유할 수 있다.
- 복습은 노트 유형 이름과 서식으로 나눠 실제 카드가 있는 덱을 연다. 섞이지 않는 하위 덱을 먼저 안내한다. 새 카드 전까지의 예상 장수는 현재 덱 트리와 순서 설정을 사용하며 실제 학습은 기존 엔진 큐만 따른다. 복습 전용 세션은 마지막 초록색 카드, 첫 새 카드 또는 빈 큐에서 끝난다. 빨간 카드만 있는 덱에서는 시작 시점에 돌아온 카드만 받는다. 복습과 계획한 새 카드 세션의 종료 처리에서는 통계·덱 트리·`congratsInfo`를 미리 읽지 않는다. 하위 덱의 학습 수와 혼합 여부는 한 번의 순회로 합산한다.
- 덱 순서 설정은 새 카드와 복습·학습 카드가 함께 나올 수 있는 덱에만 필요하다. 해당 덱이 없으면 설정 조회를 생략한다. 900개까지는 덱 번호를 문자열로 바인딩해 해당 덱만 읽고, 그보다 많으면 기존의 한 번짜리 전체 조회를 사용한다.
- `ReviewEnd`는 어휘·기초 한자·상용 한자·기본 문법 순으로 현재 덱까지 확인한다. 추천을 바로 표시하고 기존 집계의 가장 이른 예정 시각이나 학습일 경계, 화면 복귀 때 한 번 갱신한다. 카드를 기다리거나 자동으로 열지 않는다. 이전 화면의 늦은 응답을 버리며 JLPT 하루 설정과 무관한 저장은 재조회를 일으키지 않는다. 순서 때문에 막힌 장수에는 학습 카드를 포함하지 않는다.
- 복습이 없을 때만 `courses`, `kanjiQuota`, `checklist`로 새 한자·새 단어·기본 문법 순으로 이어갈 분량을 구한다. 일반 말단 덱의 한도 적용 전 새 카드 수와 해당 과정의 새 카드 수가 같아야 한다. 같은 덱은 화면을 유지하고 다른 덱의 새 카드는 `?jlpt=1&loop=1`로 이동한다. URL에는 수량을 싣지 않는다. `SessionProgress`가 첫 채점(다시 포함)과 실행 취소·다시 실행을 추적한다. 오늘 분량을 채우거나 덱에 새 카드가 없으면 즉시 종료한다. 동기화나 학습일 변경으로 한도가 무효가 되면 다음 새 카드 앞에서 멈춘다.

- 홈은 트리와 설정이 준비되면 통계와 독립적으로 자료 유무를 확인한다. 자료가 있을 때만 학습일 경계를 읽고 같은 결과와 목표, 덱 트리를 계획 계산에 전달한다. 세 가지 JLPT MAX덱 노트 유형 중 하나와 등급 태그 또는 덱 경로를 확인한다. 어휘문제는 덱을 옮기거나 태그가 없어도 `JLPT` 필드로 찾는다. 숨긴 홈에서는 탐색하지 않는다. 홈과 `#/jlpt`의 오늘·진도는 동일한 집계와 속도 계산 결과를 공유한다. 목표 등급이나 시험일을 저장하면 새 범위로 다시 집계한다.
- `counts.ts`는 읽기 전용 SQL로 등급별 인식 어휘와 기본 문법, 오늘 복습과 최근 14일 학습 기록을 집계한다. N5 하위 덱은 추가 어휘로 나눈다. 실행 취소 기록을 보존하려면 공통 테이블 식을 쓰더라도 조회문은 SELECT로 시작해야 한다. 전체 과목 집계는 작은 서식 목록의 유형 번호와 순번 쌍을 먼저 구한다. 복습 분류도 서식 설정 열을 피하고 `ntid, ord, name`만 복사한 임시 결과를 사용한다. `sqlShape.test.ts`와 대형 합성 서식 엔진 검사로 회귀를 확인한다.
- `plan.ts`는 시험일에서 복습 주 수를 빼 목표 완료일을 정한다. 단어와 기본 문법의 학습일 시작 시점 미학습 수는 현재 미학습 수와 오늘 처음 본 수를 더해 복원한다. 이를 복습 기간 전까지 남은 일수로 나눠 올림하고 사용자가 정한 최소량과 비교해 큰 쪽을 택한다. 남은 자료보다 많이 잡지 않고 오늘 이미 본 수를 뺀다. 지난날의 미달분은 저장하지 않는다. 복습 기간과 시험일 이후에는 새 단어와 기본 문법 분량이 0이다.
- 목표를 관찰한 뒤 첫 7일은 속도를 측정한다. 이후 목표 설정 시점부터 최근 14일 이내의 첫 학습 수를 해당 기간 일수로 나눠 과목별 속도를 계산한다. 아직 시작 기록이 없는 과목에 남은 분량이 있으면 측정 필요로 표시한다. 두 과목 중 늦은 예상 완료일과 낮은 달성 비율을 쓴다. 필요 속도 대비 100% 이상이면 순조로움, 80% 이상이면 주의, 그 미만이면 지연이다. 어휘 시작률은 시작한 노트 수를 전체로 나눈 값이다.
- 시간 안내는 복습 1장 15초, 한자 1자 2분, 단어 1개 2분, 문법 1개 10분을 가정한다. 한자 자료나 풀 수 있는 덱 문제가 있으면 지금 남은 필수 분량에 덱 문제 15분 중 남은 시간을 더하고, 하루 목표 시간을 넘으면 가정과 함께 표시한다. 선택인 한자와 교재 시간은 제외한다. 둘 다 없으면 하루 목표의 120%를 넘을 때 어휘와 문법 예상 부족분을 표시한다. 이 계산은 학습량·덱 한도·어휘와 문법의 속도 판정을 바꾸지 않는다.
- `myamgi.jlpt.v1`의 목표는 `{ level, examDate, savedAt? }`다. 설정 시트에서 등급이나 날짜를 실제로 바꾼 경우에만 저장 직전 목표를 다시 읽어 편집한 값과 합친다. AnkiWeb은 더 최근에 바뀐 컬렉션의 설정을 따른다. 기기별 분량·복습 주 수·홈 표시는 해당 항목을 고쳤을 때만 저장한다. 미설정 시 하루 210분, 새 한자 주 105자를 사용한다.
- 이전 목표에 `savedAt`이 없으면 호스트 설정 `jlpt.goalClock.v1`과 같은 출처의 이전 관찰 기록을 차례로 확인한다. 둘 다 없으면 처음 관찰한 시각을 쓴다. 기기와 메모리에 최근 목표 조합을 최대 32개 유지한다. 측정 시작일을 컬렉션 목표에 채워 넣지 않는다.
- JLPT에서 여는 기존 학습 화면은 녹음만 재생한다. 첫 추천은 밀린 복습이다. 복습 전용 `?jlpt=review`는 큐 맨 앞이 새 카드면 멈춘다. 새 한자, 새 단어와 기본 문법은 `?jlpt=1`로 기존 큐를 따른다. JLPT가 덱 순서나 한도, 태그, 정지 상태를 자동으로 바꾸지 않는다. 한도 조정은 기존 맞춤 학습 화면에서 사용자가 직접 선택한다.

### 오늘의 한자

- `dailyExtras.ts`는 오늘 필요한 한자와 오늘 배운 글자가 들어간 단어만 조회한다. `kanjiData.ts`는 진도에서 전체 어휘 색인을 만든다. `JLPT 기초한자`의 `Front`와 `Japanese 일본어 상용한자 무작정 따라하기`의 `Expression`으로 글자를 찾는다. `anki/noteFields.ts`는 읽기 전용 `runDbCommand` 쿼리에 값을 바인딩하고 `field_at_index`로 필요한 필드만 가져온다. 어휘 색인은 목표 등급과 컬렉션 버전별로 메모리에서 재사용하고 카드 상태는 학습 집계와 함께 갱신한다. 원문과 색인은 저장하지 않는다.
- `kanji.ts`는 기초 한자와 N5부터 목표 등급까지 인식용 어휘의 `Word`에서 추출한 글자를 합친다. 제한된 파서로 마크업과 후리가나를 제거하고 NFKC 정규화 후 한자를 추출한다. 대응 카드가 없는 글자는 목표 분모에서 빼고 개수를 표시한다. 어느 쪽에서든 카드가 새 상태를 벗어나면 한 번만 시작으로 센다. 기초 덱 자체의 진도는 기초 카드로만 계산한다.
- 미리 보기도 `introduced:1`에 잡히므로 새 상태를 벗어난 카드별 첫 학습 평점(`revlog.type = 0`, `ease > 0`)의 시각을 `studyDayKey`로 변환한다. 범위 밖이나 다른 덱에서 본 글자도 새 카드 한 장의 학습량으로 센다. 학습일 경계 양쪽에서 첫 채점이 30분 이내 간격으로 이어지면 직전 학습일의 연속된 부분까지 이번 분량에 포함한다. 최근 7일 합계는 원래 학습일로만 집계한다. 진도의 최근 14일 속도는 중복을 제거한 목표 글자의 최초 시작만 쓴다.
- 기기별 `jlpt.kanjiWeekly`의 기본값은 105자다. 한 번에 공부할 분량은 이틀 간격을 기준으로 7일 목표를 3.5로 나눠 올림한다. 이번 분량을 채우거나 최근 7일 목표에 도달하면 오늘 할 일로 인정한다. 이틀 간격이면 7일에 3회와 4회가 번갈아 오므로 어제 공부했고 3회분 이상이면 오늘은 선택이다. 첫 주에는 기록이 있는 기간에 맞춘다. 3일간 새 한자가 없으면 한 번에 공부할 분량만 안내한다. 부족분이나 초과분을 별도로 이월하지 않는다.
- 단어·문법 복습 기간에도 한자 분량은 유지한다. 목표 범위의 필요 속도는 진도에만 표시한다. 다음 등급의 인식 어휘를 같은 색인에 더해 누적 범위를 계산하고 현재 범위를 마치면 자동으로 펼치며 다음 범위의 달성 기록도 판정한다. 한자 학습 진입은 목표 범위의 잔여 수와 무관하다.
- 기초 덱의 새 카드를 우선하고, 이어서 상용한자 덱을 연다. 정지·숨김·필터 덱에 있는 카드는 일반 학습 진입 대상에서 제외한다. 전용 필터 덱을 만들지 않는다. 오늘 배운 글자마다 이미 공부한 인식 어휘를 우선해 `Word`와 `Reading` 두 쌍까지 텍스트로 표시한다. 앞으로 배울 단어 수는 해당 글자를 포함한 목표 등급의 학습 가능한 새 어휘 노트 수다.

### JLPT 귀로 익히기와 한자 연결

- `audio/voice.ts`의 `resolveVoice`는 귀로 익히기, 한자 시트, JLPT 학습의 덱 녹음 파일명을 받아 `/media/` 뒤에 `encodeURIComponent`로 한 번만 인코딩한다. 경로·스킴·제어 문자 등 잘못된 입력은 녹음이 없을 때처럼 처리한다. JLPT 학습은 `studyAudio`에서 음성 합성 태그를 제외하고 녹음 순서와 재생 버튼 번호를 맞춘다. 일반 학습의 재생 경로는 그대로다.
- `01:23.wav`처럼 스킴으로 시작하지 않는 이름은 콜론을 유지한다. 스킴 형태의 접두사는 JLPT 녹음 태그에서만 `a:b.mp3`처럼 영문 한 글자, 콜론 하나, 파일명과 `Mime.kt`의 오디오 확장자로 구성된 경우를 허용한다. 호스트는 한 번 디코딩한 뒤 실제 경로 구분자와 상위 디렉터리 이탈을 검사한다.

- `earData.ts`는 이름으로 찾은 어휘 노트 유형의 인식 카드 중 목표 등급까지 시작한 단어를 고른다. 최근 7일 학습·실패와 최근 복습을 우선한다. `anki/noteFields.ts`에서 노트 ID를 십진 문자열로 조회·바인딩하고 후보의 본문만 묶어서 읽는다. `ExamplesRendered`의 같은 audio-scope 안에서 원문·번역·녹음을 짝짓고 `WordAudioFile`에서 단어 녹음을 읽는다. 제한된 렌더러와 로컬 미디어 경로만 사용한다.
- 다시 듣기는 세션 안에서 순서를 바꾼다. `myamgi.jlpt.ear1` 한 키와 컬렉션 생성 시각으로 구분한 기기 설정 `jlpt.ear1`에는 다시 고른 노트 ID를 최대 100개 보관한다. 양쪽의 최신 항목부터 번갈아 중복을 제거하고 다음 연습에 최대 3개를 섞는다. 동시 쓰기에는 마지막 설정이 남고 기기 사본을 다음 읽기에서 합친다.
- `KanjiSheet.tsx`는 오늘 배운 글자와 공개된 듣기·문제 해설에서 연다. 두 한자 노트 유형에서 훈음을 찾고 어휘의 KanjiDetails 또는 Word로 연결한다. 한 글자와 양옆 가나가 Reading에 정확히 대응할 때만 독음으로 묶는다. 카드·덱·태그를 변경하지 않는다.

### JLPT 합격 준비도

- `Readiness.tsx`는 오늘의 속도·복습량·중단 지점을 공유한다. 어휘 인식 카드와 두 한자 노트 유형으로 한정한 graphs의 최근 한 달 trueRetention에서 단기·장기 복습 성공과 실패를 합친다. 50회부터 표시하며 80% 기준은 반올림 전에 적용한다. 지연 조회 결과는 진도 스냅숏 단위로 공유한다. 통계에서는 자료가 있고 읽기에 성공한 경우만 요약을 표시한다.
- 시험 전에는 보관 중인 풀이 기록에서 노트별 첫 답만 남기고 5개 이상인 유형의 정답률을 합산한다. 주간 안내는 핵심 복습 부담·기억률, 30일 안의 점검·마지막 복습 기간의 주간 시험, 약한 영역·유형, 학습 속도, 현재 리듬 순으로 하나만 고른다. 종합 점수와 합격 확률은 계산하지 않는다.

### JLPT 교재와 모의고사

- `Practice.tsx`는 기기 설정 `jlpt.timer.v1`에 시작·종료 시각을 저장한다. 진행 시간은 시각 차이로 구한다. 자동 입력은 90분까지이며 직접 고친 뒤 저장할 수 있다. 완료 시 학습일로 기록하고 기존 `jlpt.bookMinutes.v1`도 합산한다. 교재의 현재 위치는 다음에 공부할 단위다. 목표일 전까지 남은 단위를 남은 날로 나눠 올림한다.
- `companionStorage.ts`는 교재와 연습을 `myamgi.jlpt.practice1.<작성자>`, 모의고사를 `myamgi.jlpt.mock1.<작성자>`에 저장한다. 작성자별 최근 교재 32권, 연습 1,024건, 시험 128건을 보관한다. 교재명과 주소는 사용자가 입력한 그대로 동기화된다. 본문과 음원은 저장하지 않는다. 기기 설정의 원본은 컬렉션 생성 시각으로 구분한다. 로그는 무작위 ID로 합친다.
- 교재, 연습, 모의고사의 같은 `id`는 `at`이 가장 큰 행이 이긴다. 어느 기기든 자기 작성자 기록에 고친 사본을 쓴다. 삭제도 행으로 남긴다. 연습과 모의고사는 `day`, 교재는 `deadline`과 `archived`로 표시하며 `records()`가 화면에 넘기기 전에 뺀다. 수정은 알려진 사본보다 1만 크게, 삭제는 지운 시각으로 `at`을 적는다. 이전 검사(`JlptTransferPreferences.kt`)가 허용하는 v1 필드만 쓴다.
- 연습 저장과 타이머 삭제는 같은 기기 설정 요청에 넣고 컬렉션에는 그 뒤에 쓴다. 동기화가 설정 전체를 덮으면 다시 읽을 때 자기 기록만 복원한다. 복원 기기에서 먼저 재동기화해야 다른 기기도 변경을 받는다. 홈을 떠나 기록이 필요한 화면을 열면 `planJournals.ts`가 계획별로 설정을 한 번 읽어 교재·모의고사·풀이 기록을 나눈다. 공통 읽기 실패 시 재시도 버튼은 한 번만 표시한다. 저장과 복구는 최신 기록을 다시 확인한다.
- `companion.ts`에서 시간 제한이 있는 첫 응시만 준비도에 반영한다. 원점수 평균은 영역별 정답률의 산술평균이다. [공식 점수 구분](https://www.jlpt.jp/sp/e/topics/201101311296451824.html)에 맞춰 N4·N5 언어지식·독해는 120점 만점과 하한 38점을 적용하고, 개인 목표는 80점으로 본다. 다른 영역은 60점 만점이다. 모든 영역의 교재 환산점수가 있어야 총점과 영역별 하한을 함께 판정한다.
- 시험 전 5·3·2·1개월의 말일을 점검일로 삼는다. 첫 점검은 한 등급 아래에서 시작하며 N5 목표면 생략한다. 최근 1년 시험 주기에서 점검일까지 달성한 기록을 본다. 마지막 목표는 각 시험에서 평균 75% 이상, 모든 영역 70% 이상과 독해 시간 준수를 3회 연속 달성하는 것이다. 진도는 최근 3회, 점검과 달성 기록은 해당 기간의 연속 3회를 본다. 기존 mock1 객체에 선택 항목 `readingOnTime`을 추가했다. 표시하지 않았거나 예전 기록이면 미확인이다. 정답률과 합격선은 유지하고 시간 준수가 확인된 경우만 연속 목표에 포함한다. 마지막 복습 기간에는 월요일부터 이번 주 첫 응시 여부를 확인한다.

### JLPT 덱 문제와 달성 기록

- `#/jlpt/questions`는 맞춤 풀이, `?set=daily`와 `?set=retry`는 바로 시작하는 연습이다. `anki/noteFields.ts`에서 이름으로 필드와 서식의 순번·이름만 읽고 누락·중복 순번은 거부한다. 오늘 풀 문제 유무와 기록 키를 한 조회로 확인하며, 유형 번호는 SQL에서 십진 문자열로 이어 붙인다. 노트 ID는 십진 문자열로 받아 안전한 정수만 v1에 쓴다. 색인 필드와 태그를 먼저 읽고 문제 본문은 시작할 때 묶어서 읽는다.
- 어휘 6유형 뒤에 문법 형식·문장 배열·글의 문법을 추가해 v1 유형 번호를 보존한다. 문법은 Kind 대신 Is* 표시 또는 태그와 UnitID를 대조한다. 같은 gr-nX- 접미사의 기본 문법이 하나일 때만 펼쳐서 뒷면을 읽는다. 문장 배열은 정답 순서 중 ★의 조각만 저장·채점한다. 지문은 빈칸 4~5개가 모두 유효할 때만 순서대로 제공하며 제출한 답만 기록한다.
- `questions/selection.ts`는 유형·등급별로 노트 ID 문자열 해시 순으로 약 20%를 남겨 둔다. 지문은 최소 ID로 한 묶음으로 다룬다. 일반 미풀이가 소진되면 예비 문제를 연다. 오늘은 집중 유형 5문제, 다른 유형 3문제, 3일 이상 지난 오답 최대 2문제를 기본으로 잡고 부족하면 다른 새 문제로 채운다. 실전의 다시 풀기는 마지막 답이 틀린 문제를 오래된 순으로 최대 10개 골라 유형별로 묶는다.
- `questions/parser.tsx`는 마크업을 비활성 데이터로 읽고 텍스트와 허용한 루비·강조 요소만 React로 만든다. 앞뒤 보기 ID 집합이 같고 보기가 2개 이상이며 뒷면 정답 ID가 하나여야 한다. 표시 순서는 섞고 채점과 해설은 ID로 연결한다. 확인 중 제외한 수를 표시한다. 연습에서 제출한 뒤에만 덱의 로컬 녹음을 재생한다.
- `questions/storage.ts`는 기기에서 난수로 만든 96비트 작성자 ID와 학습일의 월로 `myamgi.jlpt.q1.<작성자>.<01~12>` 키를 만든다. 같은 달은 새해 첫 기록 때 교체하며 월별 최신 1,024건을 유지한다. 각 행은 제출 시각, 학습일, 노트 ID, 유형, 등급, 보기 ID, 실전·정답·모름 표시, 풀이 시간(ms), 선택한 오답 이유와 실전 마지막 답의 세트 정답률이다. 원문과 파일명은 저장하지 않는다.
- 제출할 때 해당 컬렉션 생성 시각과 노트 유형 ID에 연결한 기기별 `jlpt.attempts.v1`에 먼저 쓰고 자기 월별 키만 갱신한다. `getAllConfig`로 읽은 기록을 작성자와 제출 시각으로 합치고, 오답 이유 변경은 같은 행에 반영한다. AnkiWeb은 컬렉션 설정 전체를 교체할 수 있다. 집계를 다시 읽을 때 이 기기에서 빠진 기록만 복원하고 다음 동기화 대상으로 표시한다. 양쪽에서 오프라인으로 풀었다면 추가 동기화가 필요할 수 있다.
- 오늘은 제출 전 문제 화면이 보인 시간만 15분에 합산한다. 목표 등급까지 같은 학습일·노트의 첫 답만 모아 유형별 최근 20개에서 5개 이상이고 75% 미만이면 최대 두 유형에 집중한다. 카드 진도 판정과 분리한다. 채점은 Anki 복습 이력, 일정, 노트와 게임 상태를 변경하지 않는다.
- `Milestones.tsx`는 인식 어휘와 기본 문법 시작 수, 목표 범위 어휘 시작률, 한자 학습을 포함한 전체 JLPT 복습일·풀이일·교재 학습일의 합집합과 완료한 실전 세트로 달성을 판정한다. 한자는 기초 덱 완주, 목표 등급별 50·75·100% 시작, 전체 고유 한자 100자 단위로 기록한다. 첫 방문 때 과거 기록을 한 번에 보여 준다. 이후에는 새 기록만 소리 없이 알린다. 표시한 기록과 목록은 기기별 `jlpt.milestones.v1`에 둔다. 달성 판정에 필요한 기록이 모두 있을 때만 저장한다. 문제 준비·풀이·준비 실패 중에는 전체 기간 통계를 다시 읽지 않는다.

### 노트 유형 편집

- 필드 또는 서식의 추가·삭제·순서 변경은 저장 전에 전체 동기화 경고를 표시한다. 이름과 서식 본문만 편집하면 바로 저장한다. 저장을 수락한 뒤 읽기에 실패하면 새 순번만 다시 불러온다.
- 보이는 미리보기에만 표본 한 건을 읽는다. 저장 전에는 엔진이 저장된 필드 순번으로 표본을 해석한다. 문서를 바꾸면 이전 미리보기와 검색 타이머를 취소하고, 스타일 편집은 현재 HTML에 적용한다.

## UI rules

- Language: Korean UI text. Code and comments in English.
- Themes: `light`, `dark`, `eink` (pure black on white, no animation or transitions, no shadows, thick borders, large targets, no hover-only affordances).
  기본값은 시스템 설정을 따르는 `auto`이며 흑백은 사용자가 직접 고르는 테마다.
- Layout: phone = single column; width ≥ 900px (tablets, PC) = two panes where it helps (deck list + deck overview, browser list + preview).
- Every screen has explicit loading, empty and error states; errors show a Korean message and "오류 로그 복사".
- Navigation is a hash router; Android back = history back, and on the root screen asks the host to exit.
- Keyboard: Anki desktop shortcuts in the reviewer (Space/Enter, 1–4, U/Ctrl+Z undo, E edit, R replay, `*` mark, `-` bury, `@` suspend, Ctrl+1–7 flags); volume keys and Bluetooth remotes are mapped by the shell to the same actions.
- Updates are found without the owner asking (`useUpdateNotice`): a check at every launch and on return to a running app (at most every 30 min). A screens-only bundle found at launch on a root tab is applied and reloaded at once, with a toast naming the version; anything else (an APK, or a bundle found while studying) waits in a banner above the root tabs with "업데이트" and a close button. A closed banner stays closed for that version (pref `update.dismissed`).
- Pomodoro (`study/pomodoro.ts`, prefs `pomodoro.enabled`, `pomodoro.focusMin`, `pomodoro.breakMin`): focus time counts only while a card is on screen and the app is visible; the break starts at the next question, runs on the wall clock, and ends with a button. The round is module state, so it continues across decks. Shown as one faint "N분" beside the deck name; toggled with the `pomodoro` key action (default P) or the study menu.
- 카드 타이머는 질문 프레임의 `rendered` 이벤트부터 `performance.now()`로 활성 시간을 누적한다. 앱이 숨겨지거나 시트가 열리거나 뽀모도로 휴식에 들어가면 일시 중단한다. `handleShowAnswer`는 오디오 정지와 주관식 답 비교 전에 `freezeOnReveal()`로 시간을 확정한다. 다음 출제에서 `reset()`할 때까지 재개할 수 없다.
- 타이머는 덱 설정과 관계없이 항상 보인다. 가져온 덱 파일이 `showTimer`가 꺼진 설정을 가져올 수 있어서다. `recallDisplay`에서 완전히 지난 초만 표시하고 4초부터 강조한다. 이 기준은 자동 공개와 채점에 관여하지 않는다. `showTimer`와 `stopTimerOnAnswer`는 다른 Anki 앱과 동기화하기 위해 보존한다. Anki 기록과 세션 평균에는 확정한 밀리초 값에 `capAnswerTimeToSecs`를 적용한다. 필터 덱에서는 카드의 원래 덱 설정을 읽는다.
- 홈의 목표·달력·연속 기록·통계는 Anki 기록을 쓴다. `web/src/gameGate.ts`는 설정과 호스트 정보를 확인한 뒤 `flavor`가 `pro`이고 `profileProtocol`이 2일 때만 `web/src/game/ProGame.tsx`를 불러온다. 흑백 테마 선택은 게임 로딩에 영향을 주지 않는다.
- `friends.*`와 `room.*`은 `prefs.set`으로 덮어쓸 수 없다. 게임 기록은 `profile.commit`으로 저장하고 오프라인 이전 시 검증된 항목만 옮긴다.
- `ProGame.tsx`가 홈과 복습에 필요한 기능과 탭 정보를 제공한다. `#/animals`에서만 `world/View.tsx`를 열고, 그림으로 조작할 수 있게 된 뒤에 입체 화면이 필요한 경우에만 `visual/Stage.ts`를 요청한다. 홈의 개봉은 기존 정지 그림과 도감만 사용한다. 검증 페이지와 합성 호스트는 별도 진입점에서만 빌드한다.
- `studyGame.ts`는 정산과 구매 등 한 프로필의 쓰기를 순서대로 처리한다. 호스트의 최신 상태로 경과 시간과 가격을 계산하고 지갑과 소유권을 한 번에 저장한다. 응답을 잃으면 저장된 버전과 거래 식별자를 읽어 성공 여부를 판별한다. 다른 프로필로 바뀌면 기존 대기열을 폐기한다.
- `settlement.ts`는 학습 시작 전 기준을 확보하고 학습을 마치거나 화면을 나가면 `graphs('', 0)`의 `buttons.allTime`을 확인한다. 학습 중 개별 채점에는 게임 처리가 없다. 이전 최고값보다 늘어난 실제 채점만 새 일감으로 받는다. 구버전에서 이미 지급한 기록은 첫 전환 때 최근 학습분만 한 번 일감으로 반영하며 지갑 잔액과 동물 기록을 그대로 옮긴다.
- `work.ts`는 일감이 남아 있는 동안의 수입을 정수로 계산한다. 같은 부팅에서는 절전 시간을 포함하는 경과 시계를 쓰고 재시작과 이전 시에는 저장된 시간 기준을 함께 확인한다. `numbers.ts`의 표시 단위는 수입, 가격과 잔액에 똑같이 적용한다. `counter.ts`가 화면의 금액을 갱신할 때는 저장이나 장면 그리기를 요청하지 않는다.
- `ProfileStore`는 컬렉션 교체 전후에 `room.history`로 채점 기준을 구분한다. 도중에 종료되면 기준부터 복구한다. 오프라인 이전은 컬렉션과 검증된 설정을 함께 교체한다. 이전 파일을 다시 가져와도 최초 전환 혜택을 중복 적용하지 않는다.
- `room.ledger`와 `room.goal`의 형식 표시를 함께 저장하고 같은 쓰기에서 예전 `room.wallet`을 제거한다. `room.owned`, `room.layout`, `room.theme`, 도감과 의상 등 기존 기록을 유지한다. 저장값의 형식과 관계를 확인할 수 없으면 쓰기를 보류한다.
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
- CI에서 Pro APK와 화면 묶음을 검증하고 배포한다.

## Releases

- `latest`에 `myAmgi-Pro-<n>.apk`를 게시한다. 새 파일을 확인한 뒤 이전 Pro 설치 파일과 차분 패치만 정리한다. `apk-history`에는 최신 Pro APK 10개를 남긴다. 다른 이름의 기존 파일은 건드리지 않는다.
- Release `update-files` holds machine files for in-app updates (delta patches, OTA bundle, manifests). `apk-history` keeps older APKs for patch generation.
- `applicationId`, provider authorities and the signing key never change.
- `.github/workflows/build.yml`은 배포에 성공한 `latest` 이후 화면·문서 등 허용된 경로만 바뀌고 현재 APK가 최소 빌드를 충족하면 화면만 배포한다. 이때 APK·태그·패치·배포 이력은 유지한다. 확인 실패나 `force_apk` 지정 시에는 APK도 빌드한다.
- `npm run build`가 `web/dist`를 만들고 Gradle이 `assets/ui`에 넣는다. Vite는 게임의 지연 로딩을 확인한다. `tools/ui_bundles.py`는 검증 전용 코드가 빠졌는지, 파일별 해시와 ZIP 크기(압축 25,000,000바이트, 해제 32,000,000바이트)를 검사한다. APK 배포 시 내장 파일도 바이트 단위로 대조한다.
- `update-files`에 `ui-bundle.zip`을 먼저 올리고 `ui-version.json`을 마지막에 올린다. 공지·압축 내부·기동 시 캐시의 `flavor`를 확인한다. 값이 있으면 `pro`만 허용하며 저장 규약과 최소 빌드도 확인한다.
- `web/min-native-build.json`에서 `minBuild`가 `apk`이면 워크플로가 `UI_NATIVE_BUILD`를 정한다. 화면 버전은 `2.0.<실행 번호>`다. APK 번호는 `gradle.properties`의 `apkBuild`이며 네이티브 배포마다 1씩 올린다. 올리지 않으면 이미 게시된 번호를 덮어쓰지 않고 배포를 멈춘다. 같은 커밋을 다시 실행할 때만 같은 번호로 이어서 게시한다. 화면만 배포할 때는 `latest` 태그의 `apkBuild`(APK 96까지는 성공한 실행 번호)와 Pro APK의 번호가 일치하고 태그의 저장 규약도 같아야 한다. 확인할 수 없으면 전체 빌드를 실행한다. Vite와 배포 도구에서 같은 값을 검사한다.
- Signing: secrets `SIGNING_KEYSTORE_BASE64` etc., else the key in the Actions cache `myamgi-signing-v1`. If neither exists the job fails; a new key is generated only with `workflow_dispatch` input `allow_new_signing_key`. Every APK build prints the certificate SHA-256 fingerprint in the log and job summary. A build whose certificate differs from the published APK stops before publishing.
