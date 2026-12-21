# myAmgi 인수인계

## 2026-12-22 · P2h 모드 전환과 순정 대조 기준 (검증용, 미배포)

- **비교 기준 변경**. 이 항목이 P2g의 전환·해제 설명보다 우선한다. `newMix=0·2`에서 오늘 ON 조회로 들어갈 때 순정에만 `update_deck_configs`로 1을 적용하고, 일반 조회로 돌아올 때 원래 값을 적용한다. 이 비교용 작업을 수행하는 동안에만 기존 Undo·Redo 스택을 보관했다가 복원한다. 설정 작업이 사용자 이력을 밀어내거나 Redo를 지우는 부수 효과까지 분리한다. 실제 v1은 프리셋을 쓰지 않는다. 1이면 전환해도 병합 순서가 같아 기존 큐를 유지한다. 해제 자체는 전환으로 세지 않는다.
- **큐와 이력**. 순정의 설정 변경처럼 병합 순서가 달라지면 날짜 검사 전에 이전 큐를 버린다. 해제 직후 일반 조회 없이 `specific(A)`를 채점하면 분리해 둔 큐를 채점 중에만 연결한다. 일반 채점의 선두·당일 학습 카드 조건, 학습 시각, 부하 분산과 큐 이력이 모두 적용된다. 새 세션에서 다시 해제하고 Undo해도 A와 B가 복원된다. 해제한 세션 번호로 오는 답은 계속 거부한다.
- **P3 집계일 계약**. 학습 중 `setConfigJson("rollover", …)` 직접 쓰기를 피한다. 시드 4·5에서 순정도 23시→4시 직접 쓰기 뒤 시각 조회만 하면 캐시 집계일은 29일, 전환으로 새로 만든 큐는 30일이 된다. 부모 한도 1장을 소진하고 29일에 2장으로 기록하거나 30일 기한 카드를 29일에 기록할 수 있다. 이 경로로 채점하면 안 된다. 시작 시각 변경·해당 이력 재생 시 표시·대기 요청을 폐기한다. 집계일이 확실히 갱신되지 않는 직접 쓰기·설정 재생 뒤에는 컬렉션을 닫고 다시 열어 시각과 큐를 새로 조회한 뒤 채점한다. 시드 24·25에서 재개방 후 부모와 자식 모두 30일 1장을 검증한다. 재개방은 메모리 이력을 지운다.
- **P3 날짜 전환 계약**. 전날 표시와 Undo·Redo 요청을 폐기한다. 다음 날에는 모드를 바꾸기 전에 시각과 기존 모드의 큐를 갱신한다. 순정도 먼저 프리셋을 바꾸거나 이력 재생으로 큐를 잃으면 전날 형제 숨김이나 Redo가 남을 수 있다. 만료된 채점 이력을 바로 재생하면 순정에서 패닉이 날 수 있다. 시각 조회만으로 이력을 비웠다고 가정하지 않는다. 미리 학습 수와 선두는 프리셋을 바꾼 순정이 새로 계산한 결과를 따른다.
- **로컬 검증**. Git Bash에서 `bash tools/backend/differential.sh 2000 0`을 실행한다. 한 시드의 전체 상태를 보려면 `bash tools/backend/differential.sh 1 11`처럼 실행한다. `local-engine/diff.*/{stock,v1}-mix*-fsrs*-{mixed,off}.trace`의 단계별 응답·오류, 활성/보관 구분과 큐 내용, 카드 전체, revlog 행, 양쪽 이력의 모든 작업명과 부모·자식의 일자별 집계를 대조한다. 다중 시드는 큰 필드의 BLAKE3 해시를 비교한다. 순수 OFF와 전환 모두 불일치를 허용하지 않는다. 만료된 채점 이력 앞의 안전 조회도 비교한다.
- **자산 비교**. 고정 청크 해시 예외를 제거했다. 시작 모듈의 실제 가져오기와 내보내기를 따라가며 SvelteKit 빌드 토큰과 지역 식별자를 정규화한다. 공개 키, 다른 모듈이 읽는 함수 이름, 정적 블록에서 드러나는 클래스 이름과 코드 변경을 검사한다. 보관된 AAR 8개 각 173개 자산과 Python 22건이 통과했다. CI 50828303820 실패 원본 ZIP의 로컬 대조와 새 SHA의 Linux Fast 및 stock·v1 검증은 남아 있다.
- **검증 결과**. `newMix=0·1·2`, FSRS 켜짐·꺼짐, 모드 전환·순수 OFF의 12개 조합에 각각 시드 0~1999를 적용했다. 총 24,000개 시퀀스 1,184,673단계에서 순정과 일치했다. Fast 기준은 `Passed 37 of 37 myamgi queue tests`다. Windows GNU `bash /c/Users/percy/myamgi-tools/local-engine/run.sh /c/Users/percy/myamgi-tools/wt-apk`에서 기존 12건 포함 49건이 통과했다. 앱 변경·푸시·배포 없음.

## 2026-12-21 · P2g 순정 큐 재사용과 차등 검사 (검증용, 미배포)

- 아래 P2f의 큐 폐기 설명을 대체한다. `setConfigJson("rollover", …, true)`와 Undo/Redo는 순정 `UpdateConfig`처럼 큐를 유지한다. 환경설정 변경은 순정 `UpdatePreferences`의 무효화를 따른다. 설정 취소 직후 큐 생성일과 캐시 집계일이 다르면 채점 전에 생성일을 확인하며 기존 큐를 교체하지 않는다.
- 해제하면 세션은 종료하고 실제 큐 하나를 일반 채점 경로에서 분리한다. 해제 뒤 Undo/Redo도 그 큐의 학습 시각·항목·부하 분산 정보를 순정처럼 갱신한다. 다음 조회에서 순정 날짜 검사를 먼저 실행한다. 덱과 병합 방식이 같으면 기존 큐를 재사용한다. 프리셋이 복습 우선(`newMix=1`)이면 일반 조회나 새 세션도 같은 큐를 쓴다. 별도 날짜 기록은 없다. 직접 채점, 큐를 무효화하는 작업과 실제 재구축은 기존 P3 계약을 따른다.
- Windows Git Bash에서 `bash tools/backend/differential.sh 3000 0`으로 시드 0~2999를 실행한다. 하나만 재현하려면 첫 인자를 1로, 두 번째를 해당 시드로 바꾼다. `local-engine/run.sh`와 동일한 GNU 도구·오프라인 캐시가 필요하다. 시작 시 출력하는 `local-engine/diff.*` 아래 순정·v1 복사본과 `stock.trace`, `on.trace`, `off.trace`에 결과가 남는다. 두 트리를 컴파일하므로 로컬 전용이다.
- 고정한 정오에서 시계만 전진시킨다. 두 덱에 같은 ID·템플릿 순번·기한을 넣는다. 순정은 일반 조회·채점만 하고 해제는 생략한다. 현재 표시가 없으면 채점 직전에 조회한다. 만료된 큐의 채점 이력을 바로 재생하면 순정이 패닉을 일으킬 수 있어 P3 계약대로 먼저 조회하고 그 조회까지 비교한다. 설정 Undo 앞에는 이 처리를 넣지 않는다. 작업 후 관찰은 추가 조회나 시각 갱신 없이 분리된 큐까지 포함한다.
- **판정 기준**은 각 시드의 매 단계에서 응답·거부 종류, 큐 순서와 세 가지 수, 카드별 큐(수동·형제 숨김 포함)·타입·기한·반복 횟수, revlog 길이, Undo/Redo 가능 여부와 작업명, 설정·덱·마지막 해제일의 일치다. OFF는 차이를 허용하지 않는다. ON에서 의도한 차이는 다른 프리셋(0·2)의 신규와 복습 병합 순서뿐이다. 이 검사에서는 양쪽 모두 1이므로 순서 차이도 실패다. 양쪽이 똑같이 거부하거나 이력을 잃는 순정 동작은 패치 회귀로 세지 않는다. 시계·ID·템플릿 등 입력이 다르면 입력부터 고친 뒤 같은 시드를 다시 실행한다.
- 시드 0~2999에서 ON·OFF 각각 145,871단계가 순정과 일치했다. 수정 전 P2f의 시드 0~19는 ON 18개에서 차이를 검출했고 OFF는 모두 일치했다. 로컬 GNU `run.sh` 전체 47건, Fast 기준 `Passed 35 of 35 myamgi queue tests`, Python 19건, 보관 AAR 8개의 자산 일치를 확인했다. 별도 검토 후 새 SHA의 Linux Fast와 stock·v1 비교가 남았다. 앱 변경과 푸시·배포 없음.

## 2026-12-21 · P2f 학습일과 실행 취소 (검증용, 미배포)

- 오늘 세션의 별도 학습일과 숨김 해제 판정을 제거했다. 다음 날 시작 시각 변경·Undo·Redo는 오늘 큐를 버린다. 세션 해제나 새 시각 조회로 큐가 만료되면 카드와 부하 분산 데이터는 즉시 비운다. 순정 큐의 생성 정보만 다음 조회·큐 이력 검사까지 남기며, 숨김·설정 변경 등으로 큐가 무효화되면 함께 버린다. 시각 조회와 카운트 포함 덱 트리는 순정의 마지막 숨김 해제일을 따른다. 일반 큐로 돌아오면 오늘 사용 이력과 관계없이 순정 Undo/Redo 경로를 쓴다.
- **P3 호출 계약**에 따라 시작 시각 설정을 변경하거나 되돌리면 이전 화면의 예약 요청과 응답을 버리고 시각과 큐를 다시 읽는다. 순정에서도 설정 Undo 뒤 캐시의 집계일과 새 큐의 생성일이 다를 수 있다. 이전 화면의 답을 재전송하지 않는다. 전날 일반 큐에서 바로 Undo/Redo를 호출하면 오늘 사용 여부와 무관하게 순정의 이력 소실·panic 위험이 있으므로 먼저 새 큐를 조회한다. 시각 조회만으로는 Undo가 사라지지 않는다. 일반 동기화 전처리는 순정대로 이력을 비운다.
- 로컬 Windows GNU에서 큐 45건(기존 myamgi 28건과 신규 5건 포함), Python 19건, 보관 AAR 8개 자산 대조를 확인했다. Fast 기준은 `Passed 33 of 33 myamgi queue tests`다. 별도 검토 후 새 SHA의 Linux Fast와 stock·v1 비교를 확인한다. 앱 변경·배포 없음.

## 2026-12-21 · P2e 순정 대조와 P3 호출 계약 (검증용, 미배포)

- 순수 OFF는 이번 컬렉션 개방에서 오늘 세션을 연 적이 없고 1002가 계속 0 또는 생략인 경우다. 큐 이력을 재생하는 도중 날짜를 확인하는 순정 경로까지 유지한다. 오늘 세션을 사용했다면 큐 변경이 있는 단계만 꺼내기 전에 날짜를 확인한다. 해제 후 설정 변경 등으로 학습일이 바뀌고 새 작업이 생기면 이전 날짜로 이력을 지우지 않는다. 순정에서 첫 일반 조회는 당일 숨김을 유지한다. 카운트 포함 덱 트리가 먼저면 순정의 마지막 숨김 해제일에 따라 한 번 풀릴 수 있고 Undo는 남는다.
- **P3의 날짜와 이력 관리**는 앞선 단일 소유자 계약에 추가한다. 학습일이나 rollover 설정이 바뀌면 먼저 학습 시각과 큐를 다시 조회하고 표시·이력 상태를 갱신한다. 전날 화면에서 요청한 Undo/Redo는 버린다. 덱 선택에는 큐 변경이 없어 다음 날 첫 Undo가 이전 덱 선택을 되돌릴 수 있다(M3). 순수 OFF에서 전날 큐를 재생하다 날짜가 바뀌면 순정의 이력 소실·panic 위험도 남는다(M4). 오늘 채점은 검사 시점과 준비한 집계일이 다르면 트랜잭션 전에 거부한다. 다시 조회해 새로 표시한다.
- **큐 없는 채점과 입력 검증**도 P3가 맡는다. 순정과 OFF에서 큐 없이 채점하고 새 일반 큐를 만든 뒤 Undo/Redo를 하면 카드와 큐가 어긋날 수 있다. 일반 학습은 큐에서 받은 카드로 채점하고 해당 순서를 피한다. 새 오늘 큐가 살아 있을 때는 그 이력을 재생하면 큐만 버려 다음 조회에서 재구축한다. `new_state.custom_data`는 원본을 보존하고 변경 시 전송 전에 유효성을 검사한다. 순정과 오늘 모두 잘못된 값은 트랜잭션 안에서 거부돼 Undo와 Redo를 모두 잃을 수 있다. 실패 후 이력을 다시 읽고 자동 재전송하지 않는다.
- [50802010541](https://github.com/ggumtak/myAmgi/actions/runs/50802010541)의 웹 빌드는 v1 적용 전에 끝났다. 빌드 시각에 따른 SvelteKit 이름 차이는 검토한 두 청크 전체의 정규화 해시가 맞을 때만 콜백과 빈 `load_css`의 내부 이름을 허용한다. 경로·공개 이름·호출부 등 나머지 대조를 유지한다.
- 로컬 Python 19건, Bash 4개 구문, 고정 원본 패치 검사와 보관본 Central↔stock↔v1 대조를 통과했다. 새 Rust는 CI에서 확인한다. P3 전 Fast 전체 큐 통과와 `Passed 28 of 28 myamgi queue tests`, 두 비교의 PASS·빈 diff를 확인한다. JNI 로그 대신 보고서의 각 `*-transition.txt`에서 모드별 `transition OK`, `v1-session.txt`에서 `session OK 4294967303`을 확인한다. 아래 P2d의 26건과 stderr 기준을 대체한다.

## 2026-12-21 · Backend P2 캐시

- `engine-stock`(pristine)과 `engine-inputs/web/gradle`은 러너 이미지·버전·아키텍처, 실제 Java 버전, `tools/backend/`의 `cache-version`, `pins.json`, `checkout.sh`, `build.sh`로 구분한다. `engine-v1`은 여기에 `apply-v1.sh`와 패치 해시를 더한다. 캐시를 써도 SHA256과 Central↔stock, stock↔v1 대조를 실행한다.
- `queue-target`은 같은 러너 정보와 `cache-version`, `pins.json`, `checkout.sh`, `fast.sh`, `apply-v1.sh`, 패치로 구분한다. 패치만 달라지면 이전 Cargo 결과를 복원하고 큐 검사를 다시 실행한다. `queue-deps`와 `engine-deps`는 아키텍처와 `pins.json`만 쓴다.
- 빌드 옵션 등 키에 없는 입력을 바꾸거나 강제로 다시 빌드하려면 `tools/backend/cache-version`의 숫자를 올린다. Cargo 다운로드 캐시는 유지된다. 로컬 YAML·Bash 구문과 Python 17건 통과. 실제 캐시 적중과 소요 시간은 같은 러너 이미지에서 후속 실행으로 확인한다.

## 2026-12-21 · P2d 오늘 큐 재검토 후속 (검증용, 미배포)

- [P2c Fast 실패](https://github.com/ggumtak/myAmgi/actions/runs/50797883376/job/156764251227)에서 지적한 반환값 4개를 검증한다. 큐 변경이 포함된 Undo/Redo는 단계를 꺼내기 전에 날짜를 검사한다. 전날 이력이 정리되면 카드 변경 없이 `UndoEmpty`를 반환한다. `schedTimingToday`와 일반 동기화가 학습일을 넘기면 보관한 날짜를 지워 이후 첫 일반 조회가 당일 숨김과 이력을 지우지 않게 했다.
- 오늘 채점은 세션·학습일·덱·카드와 원본의 현재 상태 비교를 트랜잭션 전에 처리한다. 신규 Again 직후 같은 요청이 당일 큐에 남아도 이전 신규 상태로 채점할 수 없다. 해제 후에는 일반 채점이 큐 없이도 원본처럼 동작한다. 태그를 뺀 오늘 요청은 일반 요청과 구별할 수 없으므로 P3는 표시 당시 번호를 유지해야 한다.
- **P3 단일 소유자**는 아래 P2c의 직렬화 계약을 계속 적용한다. 세션은 컬렉션을 연 동안 `1..Long.MAX_VALUE`에서 증가시킨다. 최댓값에 도달하면 새 세션을 열지 않는다. 재개방 시 이전 작업을 폐기하고 새 컬렉션 세대에서만 번호를 다시 시작한다. 지연된 신규 번호의 첫 요청, 구형 조회, 같은 세션·카드·상태로 돌아온 이전 화면은 엔진만으로 구분할 수 없다. 표시마다 한 번만 채점하고 재전송하지 않는다.
- **덱 전환 Undo** 후 `specific()`으로 상태만 복원해도 오늘 큐가 없다면 엔진이 현재 덱에서 다시 만든다. 복원한 카드가 메인 선두 또는 당일 학습 큐에 있어야 채점할 수 있다. 무작위 정렬·한도 변경 등으로 이 조건이 깨지면 P3는 이전 응답과 채점을 버리고 현재 덱·세션의 큐를 다시 조회해 새 카드를 표시한다. 이전 등급을 다른 카드에 적용하거나 일반 모드로 재시도하지 않는다. 해당 거부는 진행률·완료·정산에 반영하지 않는다.
- 로컬 Python 17건, Bash 구문, 고정 원본 두 패치 적용 검사와 Windows Central·보관 stock 대조를 확인했다. Rust와 새 v1 실행은 미확인이다. P3 착수 전 새 SHA의 `Backend P2` Fast에서 descriptor 검사·전체 큐 통과와 `Passed 26 of 26 myamgi queue tests`, stock·v1에서 PASS·빈 diff·`transition OK`, `v1-session.stderr.log`에서 `session OK 4294967303`을 확인한다. 동기화 검사는 일반 동기화 시작 시점의 로컬 호출만 재현한다. 실제 계정 왕복과 기기 경합 검증은 별도다.

## 2026-12-21 · P2c 세션 경계와 P3 호출 계약 (검증용, 미배포)

- [Fast 실행 50793621961](https://github.com/ggumtak/myAmgi/actions/runs/50793621961)의 압축 해제 오류를 로컬 ZIP으로 재현하고 수정했다. 실제 Linux `protoc` 실행과 Rust 큐 테스트는 다음 CI에서 확인한다.
- 기존 RPC 번호와 2인자 조회는 유지한다. P3는 JNI 표시와 4인자 조회 `getQueuedCards(Int, Boolean, Int, Long)`, `CardAnswer`의 세션 필드를 함께 확인한다. 초기 v1 JAR도 JNI 표시가 1이다. 누락 시 일반 경로만 사용한다.
- 일반 조회·채점은 세션 0 또는 생략이다. 오늘은 한 소유자가 컬렉션을 연 동안 재사용하지 않는 양의 증가 번호를 발급한다. 조회 1과 해제 2는 `GetQueuedCardsRequest.myamgi_mode_v1`(1001)과 `myamgi_session_v1`(uint64, 1002)을 보낸다. 첫 조회에 더 큰 번호를 쓰면 새 세션이 된다. 채점은 표시 당시 번호를 `CardAnswer.myamgi_session_v1`(1002)에 넣는다. 늦은 요청에 현재 번호를 덧씌우지 않는다.
- 0장·구형 2인자 조회도 일반 큐로 돌아가며 오늘을 종료한다. 이때 늦은 오늘 채점은 트랜잭션 전에 거부된다. 새 번호로 다시 조회하고 이전 채점을 재전송하지 않는다. 종료한 번호로 조회·해제·채점할 수 없다.
- P3는 탭과 백그라운드 작업을 포함해 모든 조회·선조회, 표시 카드 채점, 해제, Undo/Redo, 덱·컬렉션 변경과 동기화를 같은 소유자 아래 직렬화한다. 잠금 안에서 실행 직전과 응답 적용 전에 컬렉션·덱·학습일·세션·표시 카드의 세대를 확인하고, 이탈·재시작·상태 변경 때 대기 요청과 응답을 폐기한다. 엔진은 구형 일반 조회의 의도, 아직 도착하지 않은 새 번호, 같은 세션에서 다시 나타난 같은 카드의 이전 화면, 재개방 전 요청을 구별할 수 없다. 재개방 시 엔진의 번호 기록도 초기화된다.
- P2c 당시 로컬에서 Python 비교기 16건과 Windows Central·stock 대조를 통과했다. JVM 검사는 이전 v1의 해제 후 채점과 일반 큐 교체를 검출했다. 이후 Fast의 Rust 컴파일 실패와 변경된 통과 기준은 위 P2d 항목에 기록했다.

## 2026-12-21 · P2 백엔드 v1 (미배포)

- [P1 재실행](https://github.com/ggumtak/myAmgi/actions/runs/50773725983)에서 남은 웹 자산 차이를 빌드 ID와 모듈 내부 식별자 단위로 대조한다. Windows JDK 21에서 Central과 해당 stock의 합성 학습·API·JNI·자산 차이 0건을 확인했다.
- `Backend P2`의 `stock` → `v1`은 수동 또는 `codex/engine-*` push에서만 실행한다. `tools/backend/patches/26.09.4/v1/`의 두 패치를 원본 descriptor 검사 뒤 적용한다. 실패하면 해당 아티팩트의 `build.log`와 JVM별 로그를 본다.
- 비교기 검증은 Python protobuf, Node의 TypeScript 5.9.3을 준비하고 `python -B -m unittest discover -s tools/backend -v`로 실행한다. Rust와 Linux v1 검증은 CI 대기 중이다. 앱 의존성·배포 경로 변경 없음.

## 2026-12-21 · P1 무패치 백엔드 대조 (미배포)

- `codex/engine-p1`은 Central 0.1.77의 백엔드 `68e9f82d`와 Anki `c06370ff`를 고정했다. `Backend P1`은 수동 실행 또는 `codex/engine-*` push에서만 빌드한다. 앱 의존성은 그대로다.
- `python -B -m unittest discover -s tools/backend -v`와 Windows Central 합성 학습 반복을 확인했다. Ubuntu CI의 세 플랫폼 빌드, Linux 대조 및 `report/result.json`의 PASS를 확인한 뒤 P2로 진행한다. Android 실기기와 소스판 Windows 로딩은 후속 검증이다.

## 2026-12-20 · M6 컬렉션 교체 후 재시도 정리 (로컬, 미배포)

- `codex/dormant-seams`의 `7d72330`에서 수정했다. 학습 중 동기화 보류를 켠 경우 교체 성공 시 `finish()` 전에 `clearAutoSyncRetry()`로 이전 컬렉션의 재시도와 타이머를 지운다. 중첩된 취소가 나중에 끝나도 재시도하지 않는다. 교체 실패·미리보기·내보내기·취소는 기존 간격과 횟수를 유지한다.
- 가상 시계 회귀 21건을 포함해 웹 1,078건, 타입 검사, 빌드 통과. 기본 경로 18건은 `8846e71`과 5,010바이트가 일치했다. 전체 이력은 `.proof/m6-fix4.bundle`, 검증 결과는 `.proof/m6-fix4-report.md`에 있다.

## 2026-12-20 · M6 최종 검토 3건 수정 (로컬, 미배포)

- `codex/dormant-seams`의 `f62ae95`에서 수정했다. 보류를 켜도 덱 목록을 숨길 때 상태 조회가 제출을 막지 않는다. 마지막 데이터 이전·취소가 끝나면 해당 작업에 막힌 재시도만 기존 조건으로 다시 확인한다. 타이머와 시도 횟수는 유지한다.
- JLPT 녹음 태그에도 스킴·제어 문자·공백 검사 적용. `a:b.mp3` 형태의 영문 한 글자 표시는 녹음 태그에서만 허용한다. 일반 학습과 오늘 공부 흐름은 변경하지 않았다.
- JDK 21, `TODAY_CHROME=1`, 웹 80파일 1,057건 통과(데스크톱 RPC 95건 포함, 생략 없음). 기본 경로 18건은 `8846e71`과 호출 기록 5,010바이트가 일치했다. 타입 검사와 native 로더 빌드 통과. 기존 청크 크기 경고가 있다.
- 임시 복제본에서 커밋했다. 전체 이력은 `.proof/m6-fix3.bundle`, 검증 기록은 `.proof/m6-fix3-report.md`에 있다. 실기기 재생·프로세스 종료와 실제 계정 동기화는 미확인이다.

## 2026-12-20 · M6과 화면 2.0.100 통합 (로컬, 미배포)

- `codex/dormant-seams`의 `bc419fba7`에 `origin/main`의 `8846e7107`을 병합했다. 오늘 공부와 덱 목록은 2.0.100을 유지한다. 듣기·한자·문제 해설·JLPT 학습은 덱 녹음만 사용한다. 네이티브 변경은 없고 최소 APK는 96이다.
- `sync.deferWhileStudying`은 불리언 `true`에서만 작동한다. 기본 상태에서는 오늘 공부를 하다가 앱을 숨겨도 기존 조건을 충족하면 즉시 동기화를 요청한다. 보류를 켜면 요청이 메모리에만 남아 숨긴 채 프로세스가 종료될 때 사라진다. 다음 일반 동기화까지 다른 기기에 기록이 반영되지 않을 수 있으므로 활성화하지 않는다.
- JDK 21과 wt-flow 엔진으로 웹 80파일 1,048건 통과(Chrome 포함 RPC 95건, 생략 없음). 기본 동기화 18건은 2.0.100 원본과 병합본 모두 통과했다. 타입 검사 통과. 기본 빌드는 상위 폴더 읽기 오류로 실패했고 --configLoader native로 통과했다. 기존 청크 크기 경고가 있다. 실기기·실제 동기화 미확인.
- 검증과 전달 기록은 `.proof/m6-merge-report.md`, 전체 브랜치는 `.proof/m6-merge.bundle`에 있다.

## 2026-12-20 · M6 학습 동기화와 JLPT 녹음 경로 분리 (개발 메모, 미배포)

- Codex, `codex/dormant-seams`, 기준 `acac143`. 연결된 Git 인덱스 잠금이 차단되어 `.proof/m6.git`에 네 단계로 커밋했다. 전달본은 `.proof/m6.bundle`, 커밋과 단계별 검증은 `.proof/m6-report.md`에 기록한다. 원본 작업 트리에 변경을 유지했다. 푸시·병합·배포 없음.
- `sync.deferWhileStudying`은 명시적인 `true`만 인식한다. 기본 경로는 합성 호스트에서 적용 전후 6가지 설정값의 숨김·복귀 호출 12건과 시점이 일치했다. 녹음 파일명 24개는 기존 두 방식과 URL이 같았다. 설정 UI·자동 저장·이전 규칙·새 타이머는 없다.
- 매 단계 web에서 JDK 21로 `npm test -- --configLoader native`, `npx tsc -b`, `npm run build -- --configLoader native`를 실행한다. 실제 자료 사본은 미지정이다. 실기기에서 기본 숨김·복귀, 무음 모드와 녹음 누락, 화면 이탈 시 정지와 새 조작 항목이 없는지 확인한다.

## 2026-12-20 · JLPT 오늘 공부 진행률 (로컬, 미배포)

- 이번 학습에서 답한 횟수를 분자로, 여기에 남은 장수를 더한 값을 분모로 쓴다. 세 색상별 장수와 출제 순서는 그대로다. 기본 혼합 순서 관련 리뷰 1·2번은 보류했다.
- Chrome에서 복습과 새 카드의 ‘다시’ 직후, 되돌리기와 다시 실행 뒤에 분수·막대·접근성 문구를 확인했다. JDK 21에서 웹 테스트 944건, 타입 검사와 빌드 통과. 기존 청크 크기 경고가 있다.
- 인덱스 쓰기 제한으로 별도 복제본에 커밋했다. 전체 브랜치는 `.proof/flow6b.bundle`, 검증 기록은 `.proof/flow6b-report.md`에 있다.

## 2026-12-20 · JLPT 오늘 공부의 빨간 카드와 공유 덱 (로컬, 미배포)

- 세션 시작 때 있던 빨간 카드와 복습에서 생긴 빨간 카드는 복습에서, 새 카드에서 생긴 빨간 카드는 새 카드 연습에서 마친다. 같은 단계와 덱에서 직전에 채점한 카드보다 다른 카드를 우선한다. 상단은 새 카드·학습·복습을 따로 센다.
- 혼합 덱에서 엔진이 새 카드 뒤에 둔 초록 카드를 먼저 채점하면 오류가 난다. 기존 순서대로 열리면 해당 덱의 복습으로 처리하고 이때 생긴 빨간 카드까지 마친다.
- 새 단어 분량은 계획의 원래 행으로 돌려준다. 같은 덱을 쓰는 등급끼리 재고를 공유해 새로고침 때 이미 채점한 카드를 또 빼지 않는다.
- JDK 21과 기존 데스크톱 설치본으로 웹 테스트 942건을 모두 통과했다. Chrome을 포함한 ankiRpc 95건, 타입 검사와 웹 빌드를 확인했다. 기존 청크 크기 경고가 있다. 실제 기기 동기화와 대용량 자료 성능은 별도 확인이 필요하다.
- 연결된 작업 트리의 인덱스 쓰기가 막혀 별도 로컬 복제본을 사용했다. 전체 브랜치는 `.proof/flow6.bundle`의 `refs/heads/codex/red-count`, 검증 기록은 `.proof/flow6-report.md`에 있다. 푸시·병합·배포 없음.

## 2026-12-20 · JLPT 오늘 공부 5차 재검토 (로컬, 미배포)

- 복습 3장을 마치고 첫 새 단어를 숨겨도 진도는 3/28이다. 덱별 분량은 10개와 15개에서 9개와 16개로 바뀐다. 처음에 배정이 없던 덱도 한도 안에서 사용한다.
- Chrome에서 25번째 단어를 채점한 뒤에만 ‘오늘 끝’과 정산 1회를 확인했다. 오늘 화면에는 남은 과제가 없었다. 재현은 `web/tests/today-study.mjs` 상단 명령을 쓴다.
- JDK 21에서 웹 932건, 타입 검사와 빌드 통과. 인덱스 잠금 제한으로 별도 복제본에 커밋했다. 전체 브랜치는 `.proof/flow-fix5.bundle`, 검증 기록은 `.proof/flow-fix5-report.md`에 있다.

## 2026-12-20 · JLPT 오늘 공부 4차 재검토 (로컬, 미배포)

- 앱이 백그라운드로 갈 때 자동 동기화는 `origin/main`과 같다. 동기화로 실행 취소 이력이 사라지면 현재 카드를 유지하고 되돌리기를 끈다. 혼합 덱에서 채점을 되돌리면 복습 수와 목표도 복원한다.
- 숨기거나 일시 중지한 새 카드는 오늘 공부한 수에서 제외한다. 노트 전체를 숨길 때는 다른 덱에 있는 같은 노트의 새 카드도 제외한다. 다른 기기의 변경과 덱별 남은 수량·한도는 반영한다.
- 새 단어 35개 중 첫 카드를 숨긴 뒤 25개를 채점해야 ‘오늘 끝’이 나왔고, 오늘 화면에 남은 과제는 없었다.
- JDK 21에서 웹 926건(데스크톱 RPC 81건 포함), 타입 검사, 빌드 통과. 기존 청크 크기 경고가 있다. 자동 동기화 요청은 모의 서버로 확인했다. 실제 기기 동기화는 미확인이다.
- 인덱스 잠금 제한으로 별도 복제본에 커밋했다. `codex/one-study-2` 전체 이력은 `.proof/flow-fix4.bundle`, 검증 기록은 `.proof/flow-fix4-report.md`에 있다.

## 2026-12-20 · JLPT 오늘 공부 2차 재검토 (로컬, 미배포)

- `codex/one-study`의 M2 병합 커밋 `a15a2565`를 유지했다. 채점·실행 취소·다시 실행 전의 집계를 폐기하고 다음 단계로 넘어가기 전에 남은 복습을 확인한다. 되돌린 카드를 먼저 제시한다.
- 채점 이력은 엔진의 작업명과 연속된 순번을 확인한다. 깃발·별표 변경과 채점이 겹치지 않게 하고 진입 중 단축키와 숨기기·정지 알림의 되돌리기를 제한했다. 한자 자료가 없으면 빈 분량으로 시작할 수 있다.
- JDK 21과 기존 데스크톱 설치본으로 웹 76개 파일 916건(ankiRpc 71건 포함, 건너뜀 없음), 타입 검사, 웹 빌드를 한 번씩 통과했다. 기존 청크 크기 경고가 있다. Gradle은 실행하지 않았다.
- 최종 검사와 채점 사이의 외부 쓰기 경합(6번), 첫 진입 시 한자 분량 조회 크기(8번), 실기기 동기화·학습일 전환과 실제 자료 성능은 남았다. 연결된 인덱스 잠금 제한으로 별도 복제본을 사용했다. 전체 이력은 `.proof/flow-fix2.bundle`의 `refs/heads/codex/one-study`, 항목별 근거는 `.proof/flow-fix2-report.md`에 있다. 푸시·병합·배포 없음.

## 2026-12-20 · 홈 덱 한 줄 표시 (로컬, 미배포)

- `codex/compact-decks`, 기준 `9f2b3707`. 상위·하위 덱과 검색 결과에 이름과 숫자 세 개를 한 줄로 표시한다. 펼침 버튼은 숫자 앞에 둬서 열을 맞춘다. 접근성 이름에는 전체 경로와 항목별 카드 수를 유지한다. M5 조회·캐시·홈 합계와 JLPT 코드는 그대로다.
- 합성 덱에서 일반 테마 상위 52px, 하위 48px, 전자잉크 모두 56px. 홈은 덱 트리 값이고 JLPT는 학습 중인 카드와 오늘 다시 볼 카드를 복습에 포함하며 새 카드는 목표와 한도를 적용한다. 비교 결과와 화면은 `.proof/decks-report.md`에 정리했다.
- JDK 21과 기존 데스크톱 설치본으로 웹 76파일 920건(ankiRpc 71건 포함, 건너뜀 없음), 타입 검사, 웹 빌드, `node tests/home.mjs` 통과. 기존 청크 크기 경고가 있다. Chrome에서 320·400px, 분할 화면과 글자 175%를 확인했다. 실기기와 TalkBack은 미확인이다.
- `54d5f166` 재검토 후 검색에서만 ‘어휘 › N5’처럼 부모와 덱 이름을 함께 표시한다. 겹치는 경로에만 상위 단계를 추가하고 긴 경로는 앞에서 줄인다. Chrome 320px에서 장수가 같은 두 결과의 이름과 숫자 열 정렬을 검사했다(`.proof/decks-compact-search-320.png`). 일반 목록 화면 4장의 파일 해시는 수정 전과 같다.
- 수정 후 덱 테스트 31건, 전체 웹 920건(76파일), `npx tsc -b`, 웹 빌드와 `node tests/home.mjs` 통과. 원래 인덱스 잠금 제한으로 별도 복제본에 커밋했다. 전체 이력은 `.proof/decks2.bundle`의 `refs/heads/codex/compact-decks`에 있다. Gradle 실행과 푸시·병합·배포 없음.

## 2026-12-20 · JLPT 오늘 공부 재검토 (로컬, 미배포)

- `codex/one-study`의 `ed44b7eb` 이후 13건을 수정했다. 혼합 덱의 실제 소속과 미완료 카드를 보존하고, 동기화 집계와 연관 단어 조회를 분리했다. 자동 덱 선택 이력까지 실행 취소·다시 실행한다.
- JDK 21에서 웹 885건(ankiRpc 56건, 건너뜀 없음), 타입 검사와 웹 빌드 통과. 기존 데스크톱 설치본을 사용했다. 채점 직전 검사와 쓰기 사이의 경합, 실기기 동기화와 학습일 전환, 실제 자료 성능은 별도 확인이 필요하다.
- 연결된 인덱스 쓰기가 막혀 `.proof/flow-fix.git`에 커밋했다. 전체 브랜치는 `.proof/flow-fix.bundle`, 항목별 검증은 `.proof/flow-fix-report.md`에 있다. 푸시·병합·배포 없음.

## 2026-12-20 · JLPT 오늘 공부 (로컬, 미배포)

- `codex/one-study`, 기준 `acac143`. 연결된 Git 인덱스 쓰기가 막혀 `.proof/flow.git`에 커밋하고 `.proof/flow.bundle`로 전달한다. 푸시·병합·배포 없음.
- 오늘의 기본 버튼은 `?jlpt=1&today=1`로 한 학습 화면을 유지한다. 당일 학습은 일반 큐 → 새 카드가 앞이면 학습 전용 큐 → 두 큐에 없으면 확인한 카드의 스케줄 상태 순으로 처리한다. 기존 `ReviewEnd`는 선택·구형 경로에만 남겼다. 새 카드 뒤에 막힌 초록 카드는 덱 순서를 따른다.
- JDK 21에서 web 전체 862건(ankiRpc 36건, 건너뜀 없음), 타입 검사와 빌드, 데스크톱 설치본을 확인했다. 합성 화면·엔진 근거와 제약은 `.proof/flow-report.md`에 있다. 실제 자료 성능과 실기기 동기화·학습일 전환은 별도 확인이 필요하다.

## 2026-12-20 · APK 96 M2 독립 검토 후속 수정 (APK 96, PR #58)

- `codex/native-reliability-2`, 시작 `f35a346`, 원격 main `acac143`. 연결된 작업 트리의 인덱스 잠금 제한으로 `.proof/m2-fix3.git`에 커밋했다. 브랜치 전체는 `.proof/m2-fix3.bundle`의 `refs/heads/codex/native-reliability-2`, 항목별 판정은 `.proof/m2-fix3-report.md`에 있다. 푸시·병합·배포 없음.
- 컬렉션 단독 작업 중에는 새 문서를 열지 않는다. 이전 중 렌더러가 종료되면 작업 종료 후 덱 목록에서 오프라인으로 시작한다. 일반·미디어 동기화는 기다리지 않는다. 기본 화면 복구 거절은 해당 실행과 설치본에만 유지한다.
- 학습 진입 후 완료된 화면 다운로드와 복귀 시 대기 중인 업데이트는 자동으로 새로고침하지 않는다. 설정에서 거절된 요청은 상태만 다시 읽는다. 계정 저장 실패 시 기존 미디어 감시를 유지한다.
- JDK 21과 빌드 번호 96으로 전체 검증 1회. 코어 116건, Android JVM 66건(외부 한자 자료 필요 2건 건너뜀), 웹 866건(데스크톱 RPC 30건 포함), Python 15건 통과. 타입 검사·웹 빌드·Pro 디버그 APK·데스크톱 배포본 생성 성공. 내장 UI 2.0.96의 600파일 일치.
- 서명본으로 APK 75·95 위에서 이전 중 렌더러 종료와 복구, 학습 중 늦은 설치, 같은 프로세스에서 종료 후 재실행을 확인한다. 국제화 교재 주소는 보류했다. 일부 유효한 주소가 안전 백업까지 막을 수 있어 웹·JVM·Android 공통 도메인 판정과 테스트가 필요하다.

## 2026-12-20 · APK 95 후속 M2 재검토 (로컬, 미배포)

- `codex/native-reliability-2`, 기준 `acac143`. 연결된 Git 쓰기 제한으로 `.proof/m2-fix2.bundle`에 커밋을 담았다. Neon 10건의 판정과 근거는 `.proof/m2-fix2-report.md`에 있다. 푸시·병합·배포 없음.
- 렌더러 즉시 재생성, 긴 읽기 감시와 복구 재시도, 문서 전환까지 기존 파일 유지, 늦은 검증 결과 재사용, 카드 프레임·미디어 상태·설정·프로필 저장을 수정했다.
- 검증용 96번 Pro 디버그 APK와 데스크톱 빌드 성공. 코어 113건, Android 64건(외부 한자 자료 필요 2건 제외), 웹 855건, Python 15건 통과. 타입 검사·웹 빌드 통과, APK 내장 파일 600개 일치. 샌드박스용 Gradle 설정은 보고서 참조.
- 서명된 다음 APK는 활성 OTA가 있는 75·95 위에서 각각 검증한다. 동기화 중 렌더러 종료, 편집 중 업데이트, 복구 재시도·재시작과 더 높은 버전 전환은 실기기 확인이 남았다.

## 2026-12-20 · M2 네이티브 안정성과 JLPT 이전 재검토 (로컬, 미배포)

- Codex, `codex/native-reliability`, 기준 `040e3df`, 검토 시작 `9abce30`. 연결된 Git 인덱스 잠금 권한이 없어 `.proof/m2-fix.git`에 커밋했다. 기존 6개 커밋과 후속 수정은 `.proof/m2-fix.bundle`, 영문 결과는 `.proof/m2-fix-report.md`에 있다. 원격 main `73ad6a8`은 통합하지 않았다. 푸시·병합·배포 없음.
- 화면이 응답하면 긴 동기화·쓰기 중 경고하지 않는다. 전경에서 15초 동안 응답이 없을 때 쓰기 중에는 기다리기만 제공한다. 웹의 단일 SELECT 집계 등 긴 읽기는 복구를 제안한다. 진단 기록을 엔진과 분리했고 동기화 상태 저장 실패 시 대기 상태가 남지 않게 했다.
- 첫 로드 전에 OTA 검사 기회를 보장한다. 8초 안에 끝나지 않거나 실패하면 내장판으로 열고 늦은 판정은 버린다. 격리·교체 중 화면 재생성과 복귀, 중복 업데이트, 다운로드 도중 열린 편집 화면을 보호한다. APK 75의 표기 없는 기존 Pro 설치본은 규약·버전·파일 검사를 거친다.
- 이전 대상 13개 키의 빈 값, 구형 풀이 행, 교재 링크, 기기 시차를 확인했다. 관찰 시각은 보존하며 사용 여부는 웹에서 판단한다. UTF-8 헤더 1MiB 한도와 교체 전 검증, 구형 파일 가져오기·안전 사본 복구를 유지한다. 컬렉션 목표·게임·학습 흐름 변경 없음.
- JDK 21로 `:core:test` 105건, `:desktop:installDist` 통과. web의 `npm test -- --configLoader native` 845건(엔진 29건), `npx tsc -b`, `npm run build -- --configLoader native` 통과. 기존 청크 크기 경고가 있다.
- SDK 36과 Build Tools 35.0.0이 없어 표준 `:app:testProDebugUnitTest`와 `:app:assembleProDebug`를 실행하지 못했다. 설정 변경 없이 캐시된 JVM 테스트 의존성과 기존 생성 클래스, Git의 LF 한자 스크립트로 Android Kotlin을 따로 컴파일하고 JUnit 56건 통과, 외부 한자 저장소·APK 필요 2건 건너뜀. 합성 600파일 약 30MiB 첫 검사 1,906ms. 이전 실행의 디버그 APK에는 이번 수정이 없다.
- 배포 전 표준 빌드와 서명·내장 UI·update-files 확인, README의 실제 수신 최소 빌드 번호 확인 필요. 실기기에서는 활성 OTA가 있는 APK 75 위에 서명된 Pro 업데이트, 빠른 두 번 적용, 손상 OTA → 기본 화면 복구 → 재시작 → 더 높은 OTA, 회전·백그라운드·렌더러 종료 중 복구, 긴 읽기와 동기화 시 응답 유무별 경고, 폐기 가능한 프로필에서 구형·신형 파일과 안전 사본 복원을 확인한다. 실제 자료 성능 검증은 보류했다.

## 2026-12-20 · M5 홈 예정 수와 읽기 순서 (로컬, 미배포)

- Codex, `codex/home-counts`, 기준 `origin/main`의 `040e3df`(PR #54). 연결된 Git 인덱스에 쓰지 못해 `.proof/m5.git`의 같은 이름 브랜치에 다섯 단계로 커밋했다. 전달본은 `.proof/m5.bundle`, 영문 결과는 `.proof/m5-report.md`다. 원래 작업 트리는 기준 커밋 위에 같은 파일 변경을 유지한다. 푸시·병합·배포 없음.
- 덱 트리의 한도 적용 값으로 모든 단계의 세 열과 최상위 합계를 표시한다. 단일 통계 응답으로 목록 아래에 반복을 포함한 답변 횟수·시간을 표시한다. 통계와 현재 덱이 늦어도 목록을 사용할 수 있다. JLPT 자료가 있을 때만 기존 학습일 조회를 공유한다. 홈 표시용 요약은 호스트 설정에 최대 256행만 유지한다.
- 학습 읽기를 우선하며 선택 변경·채점·실행 취소는 기존 경로를 유지한다. JLPT 마지막 초록색 카드 뒤 즉시 완료, 새 카드 한도, 빨간 카드의 예정 시각과 목표·한자 분량은 그대로다.
- JDK 21, web에서 매 단계 `npm test -- --configLoader native`, `npx tsc -b`, `npm run build -- --configLoader native`로 확인했다. 최종 72파일 851건(ankiRpc 30건 포함), 건너뜀 0건. 4만 장 검사와 SQL 형태 검사 유지. 합성 JLPT 홈의 엔진 요청은 전후 9건이며 트리·통계·학습일 각 1건이다. 기존 청크 크기 경고가 있다.
- `node tests/home.mjs`, 합성 데스크톱 호스트의 통계 지연·실패와 재시도, 400×900 및 320×900 글자 175%에서 밝은·어두운·흑백 화면을 점검했다. 실제 자료 성능 게이트는 오프라인 사본 미지정으로 미확인이다.
- 기기에서는 큰 덱의 한도와 합계, 좁은 화면·태블릿, 글자 175%, 세 테마와 TalkBack, 새로고침 중 학습 시작, 실행 취소·다시 실행·동기화·학습일 변경 뒤 숫자, JLPT 마지막 복습과 새 카드 종료를 확인한다.

## 2026-12-20 · UI 2.0.91과 웹 재검토 통합 (작업 트리)

- `codex/review-on-main-1220`에서 `79d5d4c`와 `origin/main` `f149974`의 충돌을 정리했다. 스테이징·커밋·푸시·배포는 하지 않았다.
- `fd82475`의 종료 기준과 문구를 유지한다. 마지막 복습이나 새 카드 한도 뒤에는 대기 없이 끝낸다. 추천 조회는 화면을 떠나거나 컬렉션이 바뀌면 취소한다. 홈과 오늘은 집계와 학습일 경계를 공유하고, 덱 번호가 안전한 정수 범위를 벗어나면 열지 않는다.
- JDK 21로 web에서 `npm test -- --configLoader native` 68파일 842건(ankiRpc 29건 포함, 실패·건너뜀 0건), `npx tsc -b`, `npm run build -- --configLoader native` 통과. 기본 Vite 로더는 상위 폴더 접근이 막혔다. 기존 청크 크기 경고가 있다. 동일한 만료 시각으로 재조회가 반복되지 않는지와 오늘·완료 화면의 복습 재진입을 합성 자료로 검증했다. 실제 자료 성능과 실기기는 미확인이다.
- 아래 재검토 기록과 앞선 이어가기 버전의 대기 동작은 당시 기준이다. 현재 기기 확인 대상은 마지막 카드 뒤 즉시 완료, 되돌리기, 예정 시각 이후 오늘·완료 화면에서 복습 재진입, 동기화와 학습일 전환이다.

## 2026-12-20 · Codex persistent 웹 재검토

- `41c486b`(UI 2.0.87)의 아래 목록 중 21건을 각각 `git show`로 검토했다. 13건을 수정·보강하고 8건은 유지했다. 제목만 있던 두 항목은 `971e061`, `cbc37a9`로 확인했다. 아래 각 검토 완료 항목의 결과에는 대표 수정 커밋 하나만 적었다. 전체 대응표와 성능 측정, 문구 ID, 실기기 점검은 [영문 검토 보고서](docs/PERSISTENT_REVIEW_1220.md)에 있다.
- 정확성 검토와 별도로 시작·홈·오늘·복습 종료·설정·노트 유형 편집의 대기 시간, 전송량, 읽기 중복과 정리를 점검했다. 사용자 설정을 불러오지 못하면 한자 목표를 임의로 낮춰 표시하지 않는다. 합성 N2·2027-07-04로 재방문, 수정 후 원복, 공부 시간만 변경하는 동안 목표 쓰기 0건을 확인했다.
- `codex/persistent-review-1220`에서 웹 변경 54건의 마지막은 `55aefc0`이다. 연결된 Git 인덱스가 작업 폴더 밖에 있어 잠금을 만들 수 없었다. 이 작업 폴더의 `.proof/review-1220.git`에 같은 브랜치 이름으로 커밋했다. 원래 체크아웃은 `41c486b`이며 파일 변경은 그대로 남겼다. 전달용 `.proof/review-1220.bundle`의 기준은 `41c486b`다. 원격 추적 브랜치의 후속 변경은 통합하지 않았다. 푸시·병합·배포 없음.
- JDK 21과 web 폴더의 `npm test -- --configLoader native`, `npx tsc -b`, `npm run build -- --configLoader native`로 매 커밋을 검증했다. 55파일 750건에서 67파일 819건으로 늘었다. 엔진 연동 파일 23건 포함, 건너뜀 0건. 빌드 뒤 Chrome에서 `node tests/home.mjs`, `node tests/notetype-editor.mjs`로 확인했다. 기존 청크 크기 경고는 남아 있다.
- 합성 검사 28건과 `python -B -m unittest -v tools/test_tools.py` 15건을 통과했다. 카드 41,950장과 2 MB 서식으로 새 엔진 16쌍을 비교했다. 첫 덱 목록 표시 중앙값은 194.7→164.7ms, 새 홈 요약은 321.5→289ms였다. 홈에서 ‘오늘’로 이동할 때 요청이 7건에서 3건으로 줄었다. 재현용 스크립트와 집계 기록은 `.proof/review-1220-lab.zip`에 있다.
- 실제 컬렉션이나 기기는 열지 않았다. 아래 실제 자료 게이트 재실행 대기는 유지한다. 기기에서 긴 동기화와 학습일 변경, 복습 대기 종료와 실제 큐 맨 앞, 높은 한자 설정 유지, 구조 변경 저장 전 취소·저장 후 재조회 실패를 확인해야 한다.

## 2026-12-20 · JLPT 복습과 새 카드 학습 종료

- Codex, `codex/red-noloop`, 기준 `origin/main`의 `b6167df`(UI 2.0.90). 화면 전용, 푸시·병합·배포 안 함. 외부 Git 인덱스 잠금 권한이 없어 커밋은 `.proof/red-noloop.bundle`에 담았다.
- 2.0.89의 빨간 카드 대기와 2.0.90의 미리 학습을 제거했다. `jlpt-review`에서는 초록색 복습이 남아 있을 때만 예정 시각이 된 당일 학습 카드를 Anki 순서로 받는다. 마지막 초록색 카드 뒤에는 이미 시간이 된 빨간 카드가 있어도 ‘복습 완료’로 넘어간다. 빨간 카드만 있는 덱에서 복습을 새로 시작하면 시작 시각까지 돌아온 카드만 받는다.
- 오늘 화면과 완료 화면에서 시작한 새 카드 학습은 계획한 분량을 채우거나 엔진의 새 카드 수가 0이 되면 끝난다. 채점·미리 읽기 모두 예정 시각 전의 학습 카드를 거른다. 한도 뒤 학습 전용 조회, 대기 화면, 잔여 카드 집계와 한도 0장 이어가기를 없앴다. 오늘의 새 카드 완료 표시는 첫 채점 수와 기존 한자 진도를 따른다.
- `ReviewEnd`는 남은 시간과 ‘오늘의 JLPT로’를 유지한다. 같은 버튼에서 지금 할 복습을 먼저, 그다음 새 한자·단어·기본 문법을 안내한다. 남은 빨간 카드는 기존 `readBuckets`와 `reviewRows`가 시간이 되면 다시 복습에 포함한다. 같은 덱 복습을 눌렀는데 엔진 큐가 비었거나 첫 카드를 받을 수 없으면 그 조회에서만 해당 덱을 미룬다. 덱 재선택이나 큐 초기화는 하지 않는다.
- 일반 학습, 목표 저장, 한자 속도, 게임, 덱과 스케줄러 설정은 그대로다. 시작·홈 조회를 추가하지 않았고 카드마다 SQL을 실행하지 않는다.
- JDK 21로 web에서 `npm.cmd test -- --configLoader native`(56파일 768건, ankiRpc 29건), `npx.cmd tsc -b`, `npm.cmd run build -- --configLoader native` 통과. 기본 로더는 상위 폴더에 접근할 수 없어 native를 썼다. 합성 덱에서 마지막 복습 도중 시간이 된 카드, 마지막 새 카드와 한도, 연속 ‘다시’, 실행 취소·다시 실행, 채점 기록을 확인했다. 600초 단계는 길이를 검증한 뒤 대기를 단축했다.
- 실기기에서는 작은 화면의 다음 버튼 위치, 마지막 카드 되돌리기, 앱 복귀·동기화·학습일 변경과 예정 시각 뒤 복습 재진입을 확인한다. 미리 학습 0초 설정에서는 예정 시각 뒤에도 엔진 큐가 비어 있을 수 있다. 실제 자료 성능 게이트는 이번에 실행하지 않았다.

## 2026-12-20 · JLPT 복습 이어가기 v1

- Codex, `codex/red-loop`, 기준 `41c486b`. 앱 코드와 덱 설정, 저장한 목표, 게임 정산은 그대로다. 화면만 변경했고 배포하지 않았다.
- 첫 새 카드나 빈 큐에서 핵심 복습을 다시 읽고, 복습이 없을 때만 한자·단어·문법 분량을 구한다. 같은 덱이면 학습 화면과 실행 취소 기록을 유지한다. 다른 덱의 복습은 다음 완료 화면에서 확인한다. 학습 도중 다른 덱으로 돌아가는 알림은 이번 범위에 없다.
- 합성 자료에서 Anki가 새 카드를 채점한 뒤 시간이 된 학습 카드를 먼저 주는 것과 실행 취소·다시 실행을 확인했다. 반면 새 카드 앞에서 기다리기만 하면 시간이 지나도 엔진이 같은 새 카드를 줄 수 있다. 그때 복습 버튼을 누르면 해당 조회에서만 그 덱을 미루고 다른 선택지를 찾는다. 기록을 지우는 큐 초기화는 하지 않는다.
- 단계마다 JDK 21로 web에서 `npm.cmd test -- --configLoader native`, `npx.cmd tsc -b`, `npm.cmd run build -- --configLoader native` 실행. 기기에서 마지막 새 카드의 다시·되돌리기, 대기 중 화면 복귀, 동기화와 학습일 변경, 작은 화면의 버튼 위치를 확인한다. 실제 자료 복사본 게이트 5쌍 전체 흐름 PASS(첫 화면 최대 452ms, 400ms 넘는 호출 0, 목표 그대로).

## Claude가 직접 쓴 코드 (Codex persistent 재검토 대상)

Codex 한도가 다 떨어졌을 때 Claude가 직접 쓴 변경을 여기에 쌓는다. 한도가 풀리면 gpt-6.3-astra persistent로 검토·개선하고, 최적화·안정성 점검을 따로 한 번 더 한다.

- M2 문구·합치기 (Claude Opus 5.5, "화면 복구와 JLPT 이전 문구 다듬기 (네온)"): 네온 문구 `ota_stalled`, `ota_quarantined`, `transfer_jlpt_version`, `transfer_jlpt_invalid`(strings.xml과 remaining.ts). 앞서 main(M5, 2.0.94)을 M2 브랜치에 합치며 CHANGELOG·HANDOFF 맨 위 항목 충돌을 양쪽 유지로 해결하고 이미 배포된 항목의 '미배포' 표시를 고침. 위험: 문구만. 확인: 아래 검사. 상태: Codex persistent 재검토 대기.
- M5 CI 수정 (Claude Opus 5.5, "엔진 없는 CI에서 홈 엔진 테스트 건너뛰기"): `ankiRpc.test.ts`의 `home reuses the engine tree and one graph`가 데스크톱 엔진이 없을 때 실패하던 것을 다른 엔진 테스트처럼 `ctx.skip()`. 위험: 없음(테스트만). 확인: 엔진 있음 851건, 엔진 없음 ankiRpc 15 통과·15 건너뜀. 상태: Codex persistent 재검토 대기.
- M5 문구 커밋 (Claude Opus 5.5, "홈 숫자 문구 다듬기 (네온)"): 네온 문구 `home.scheduled` "예정된 카드 {count}장", `home.answers` "오늘 {count}번 답했어요 · {duration}", `DeckCounts.tsx`의 `answerDuration`(18초 / 12분 5초 / 1시간 15분). 위험: 문구·표시만. 확인: web 72파일 851건, tsc, 빌드. 상태: Codex persistent 재검토 대기.
- `d8ae121` (Claude Opus 5.5): `web/src/jlpt/ReviewEnd.tsx`가 prefs 전체 대신 JLPT 하루 설정 값이 바뀔 때만 다음 학습을 다시 읽게 함(게임 저장마다 courses/kanjiQuota 재조회 방지). 확인: ReviewEnd 테스트, tsc. 상태: Codex persistent 재검토 대기.
- `aea1c51` (Claude Opus 5.5): 복습 끝 문구 다듬기(네온): `loop.reviewDone`, `loop.orderHelp`(실제 설정 경로와 선택지 이름). 상태: Codex persistent 재검토 대기.

- `e5c3a2f` (Claude Fable): `web/src/jlpt/counts.ts`, `dailyExtras.ts`의 templates 행별 조인 제거, `sqlShape.test.ts` 추가. 2.0.84 무한 로딩 원인(실제 자료에서 78초). 실제 자료 복사본으로 홈 81.7초 → 2.0초 확인. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 dbe7f21).
- `58e939d` (Claude Opus 5.5, M1-1 통합): `origin/main` `c9a1f0f`(2.0.84를 되돌린 `7fbdd53`뿐)을 `-s ours`로 합침. 트리 변화 0(`git diff HEAD~1 HEAD` 빈 결과). 롤백 기준 `m1-known-good-2.0.85` = `c9a1f0f`(로컬 ref). 위험: main에 새 커밋이 생기면 다시 합쳐야 함. 확인: `git diff 7fbdd53 origin/main`·`git diff b8caa77 origin/main` 빈 결과, web 53파일 732건 통과. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 문제 없음).
- `f9bce01` (Claude Opus 5.5, M1-2): `sqlShape.test.ts`에 따옴표·별칭·공백 정규화 검사와 거부/허용 예시, `ankiRpc.test.ts`에 `preserves linked results and undo on projected reads`(2MB 템플릿 설정, 세부 정보 없는 단어, 두 훈음 출처, revlog 우선순위, 다른 등급 달성 수, 읽기 후 실행 취소 유지), `Milestones.tsx`의 `otherLevels` export만 추가. 실제 자료 복사본에서 네 조회 모두 RPC 최대 139ms라 쿼리는 바꾸지 않음(수치는 비공개 `m1-notes.md`). 위험: 정규식 검사는 SQL 파서가 아니라 새 우회 형태를 놓칠 수 있음. 확인: web 53파일 734건(엔진 23건 실행), `tsc -b`. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 869d260).
- `abd5ab4` (Claude Opus 5.5, M1-3): 새 `web/src/anki/readDeadline.ts`의 `withReadTimeout`(10초, 본문까지, 호출자 취소 전달, 타이머·리스너 정리). `rpc.ts`는 명시 목록(시간·덱 트리/현재 덱·통계·환경설정·설정 읽기·검색·메타데이터)과 `rows()`의 SELECT 표시만, `host.ts`는 `info`·`prefs.get`만 적용. 그 밖의 호출은 기존과 같음. 위험: 10초 뒤 실패로 바뀐 읽기를 호출하는 화면의 오류 처리(엔진 작업 자체는 계속됨). 확인: `readDeadline.test.ts`, web 54파일 735건, `tsc -b`. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 0f057e9).
- `4edc002` (Claude Opus 5.5, M1-4): `optionalRead.ts`에 `optionalDeadline`(2초, 로더가 신호를 무시해도 정리, 부모 취소 전달)과 세대 번호, 실패 사유(`timeout`/`error`/`empty`), 같은 읽기의 이전 값 유지(stale) 추가. `usePlan`의 identity/load, Milestones 기록, `JlptView` 학습일 경계, `QuickSet`, 홈 덱 목록(트리·현재 덱 신호, 현재 덱 2초 별도, 통계는 트리 뒤 2초)에 적용. 실패 시 `InlineRetry`(홈 JLPT 카드, 통계 실패로 카드가 숨을 때, 진도 달성 기록, JLPT 화면 stale 안내). 새 `web/src/copy/remaining.ts`에 M1 문구 초안 ID. 실제 자료 복사본에서 해당 읽기 모두 260ms 이하. 위험: 엔진이 바쁜 순간에는 2초 실패가 보일 수 있음(재시도 버튼만, 자동 재시도 없음), `Readiness`·`QuestionRunner`는 `optionalRead`를 통해서만 적용. 확인: `optionalRead.test.ts`·`HomeCard.test.tsx` 추가 사례, web 54파일 737건, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 5111315).
- `85ae76b` (Claude Opus 5.5, M1-5, 코드 변경 없음): 데스크톱 호스트를 `--seed` 합성 자료 폴더 하나로 두 포트에서 차례로 띄워 확인. 다른 포트의 화면은 첫 포트에서 쓴 localStorage를 못 읽음(출처가 다름), 호스트 prefs는 그대로 남음, 첫 포트로 돌아오면 그 포트의 localStorage는 남아 있음. 즉 포트가 바뀌면 localStorage에만 있던 측정 시작일과 홈 요약은 잃는다. 이것이 M1-6의 이유. 위험: 없음(기록만). 확인: 임시 합성 폴더는 끝나고 삭제, 띄운 프로세스 모두 종료. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 문제 없음).
- `448d0ca` (Claude Opus 5.5, M1-6): 새 `web/src/jlpt/homePrefs.ts`(`readClock`/`clockPatch`/`readSummary`/`summaryPatch`, 검증·32개 한도·필드 고정). `AppContext`에 `prefsHydrated`와 `patchPrefsFromLatest`(기존 쓰기 대기열 안에서 최신 설정으로 패치 계산, 같으면 안 씀, 토스트·자동 재시도 없음). `goalClock` 우선순위: 컬렉션 savedAt → 호스트 `jlpt.goalClock.v1` → 같은 출처 옛 localStorage → 첫 관찰. 호스트에 없던 관찰은 한 번만 저장, 실패 시 메모리 값 유지 + JLPT 화면 `jlpt.clockSaveFailed` 재시도. `usePlan`은 설정 로드(성공/실패)를 기다린 뒤 identity 실행. 홈 요약은 호스트 `jlpt.home.summary.v1`(식별자 = 기존 identity + 하루 목표 5개), 완전한 새 결과만 쓰고 localStorage 요약은 더 쓰지 않음(롤백용으로 남김, 같은 identity일 때만 읽음). Milestones 판정을 `historyUpdate`로 분리. 저장 목표·한자 속도 계산은 그대로. 위험: identity가 시작 시 `info`/`prefs.get`/`sync.status` 묶음을 기다림(홈 카드는 원래 `info`를 기다렸음), 옛 요약은 하루 목표가 바뀐 뒤에도 같은 identity면 첫 새 결과 전까지 보일 수 있음(표시 전용). 확인: `settings.test.ts` "keeps first observation across ports without saving a goal", `HomeCard.test.tsx` "shows matching host summary and retries without overwriting good data", `milestones.test.tsx` "partial history cannot award or persist", web 54파일 740건, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 eba7e2f).
- `de965ec` (Claude Opus 5.5, M1): CHANGELOG에 2.0.86 후보 항목. 위험: 문구는 네온 다듬기 전 초안. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 문제 없음).
- `e74e564` M1-7 롤백 준비 (Claude Opus 5.5, M1-7, 아래 M1 게이트 수정 뒤 다시 만듦): 로컬 브랜치 `m1-rollback` = `1ee64a803141daf8bc42b115a74223df3c88e6b1`(부모 `ae60eed` = 최종 후보에서 이 기록 커밋만 뺀 것, 푸시 안 함. 처음 만든 `2e16fa0`은 게이트 수정 전 후보 기준이라 지우고 다시 만듦). 절차: 후보에서 `git switch -c m1-rollback` → `git restore --source=m1-known-good-2.0.85 --staged --worktree -- web` → 확인 → 커밋. `git diff m1-known-good-2.0.85 m1-rollback -- web`는 비어 있음(883개 파일 동일), web 밖은 후보 문서 그대로(main에 따로 바뀐 것 없음). 준비부터 커밋까지 24초(타입 검사, web 49파일 709건, 빌드 포함. 첫 준비는 32초). 후보가 기기에서 멈추면 이 커밋을 그대로 내보내고, 스쿼시 병합 뒤라면 같은 restore를 배포된 기준에서 다시 한다. 홈 덱 목록과 오늘의 JLPT 지연 배치는 확인함: 홈(`tree` 있음)은 복습 수와 요약만 읽고 한자·문제·교재·모의고사는 JLPT 화면에서만 읽음, `prepareToday`는 100ms 뒤. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 문제 없음).
- `ae60eed` (Claude Opus 5.5, M1): 첫 실제 자료 게이트(5쌍)가 한 번 실패. warm 4번째 쌍의 `questions-daily` 단계에서 `searchNotes` 하나가 402ms(기준 400ms, 다른 쌍 최대 286ms). 엔진이 읽기를 차례로 처리해서 문제 세트 준비, 계획 읽기, 달성 기록(전체 기간 `graphs` + 상위 등급 `searchNotes`)이 한꺼번에 줄을 선 것으로 봄(추정. 경합 하네스에서 단일 호출 시간 대부분이 대기 시간이었음). 축하는 설정 화면과 결과 화면에서만 보이므로 `QuestionRunner`가 `onIdle`로 그 화면일 때만 알리고, `JlptView`는 문제 화면에서 그때만 `useMilestones`를 켠다. 진도 화면은 그대로. 위험: 결과 화면에 들어설 때마다 달성 기록을 다시 읽음(풀이 중이 아니라 한가할 때), 빠른 세트 준비가 실패하거나 비어 있으면 그 화면에서는 달성 기록을 읽지 않음(축하도 보이지 않음). 확인: web 54파일 740건, 빌드, 실제 자료 게이트 재실행 PASS(400ms 초과 없음, 그 외 RPC 최대 314ms). 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 c82e993).

- `2c096a2` (Claude Opus 5.5, M1 검토): `AppContext` 시작 시 info·prefs 반영을 sync.status와 분리. 위험: 자동 동기화 판단 순서. 확인: 테스트 740, 실제 자료 게이트 5쌍 통과. Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 71c8f99).
- `e42c500` (Claude Opus 5.5, M1 문구): 네온 문구 3개 반영. Codex persistent 재검토 완료 (2026-12-20, 결과: 문제 없음).
- `971e061` M1 검토 반영 커밋 (Claude Opus 5.5, "느린 새로고침에도 같은 날 홈 통계 유지"): `DeckListView` graphs 실패 시 같은 학습일 값 유지, `OPTIONAL_DEADLINE_MS` 8000, `READ_TIMEOUT_MS` 30000, 시간 초과 한국어 메시지, 설정 복구 실패 시 `prefsReady=false`. 위험: 폰 실측 없음(기한 완화 근거는 검토 의견), 홈 유지 로직 단위 테스트 없음. 확인: 테스트 740, 빌드. Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 c06fc7c).
- `5e8f6f5` (Claude Opus 5.5, 검토 수정 1220-1, "홈 JLPT 카드가 실패한 읽기를 0으로 보이지 않게"): 새 `homeView`(`homePrefs.ts`)가 홈 카드 표시를 정함. 교재 읽기 실패(`failedCourses`)나 핵심 복습 읽기 미완료면 새 요약을 만들지 않고, 같은 identity 캐시 요약을 stale(`data-stale`)로 보이거나 없으면 `InlineRetry`만(교재는 `retryCourses`, 복습은 해당 행 retry). 학습 뒤 새로고침 중(plan id의 mod/usn만 바뀜)에는 같은 컬렉션·학습일·목표의 직전 요약을 `aria-busy`로 유지해 카드가 사라지지 않음. 위험: 새로고침 중 표시는 이전 수치(문구 표시 없이 속성만), 새로고침이 실패하면 직전 요약 대신 재시도만 보임(정확한 캐시가 있으면 그것). 확인: `HomeCard.test.tsx` "never paints zeros from a failed course or core review read"(수정 전 실패), "keeps the previous summary visible as stale while a reload after study is in flight", web 54파일 742건(엔진 23건), `tsc -b`, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 5111315).
- `467760d` (Claude Opus 5.5, 검토 수정 1220-2, "JLPT 설정 시트가 동기화된 목표를 옛 목표로 덮지 않게"): 설정 시트의 등급·시험일을 `GoalDraft`(`opened` + 사용자가 고른 값)로 관리. 시트가 열린 동안 목표 prop이 동기화로 바뀌면 사용자가 손대지 않은 등급·시험일은 새 목표로 갱신(`syncGoalDraft`), 손댄 값은 유지. `saveSettings`는 열 때 값(`opened`)과 다를 때만 `saveGoal`을 부름(그 뒤 `saveGoal`이 현재 목표와 같으면 또 건너뜀). 시험일 입력은 제어 컴포넌트로 바뀜. 위험: 렌더 중 setState로 동기화(같은 컴포넌트, 루프 없음), 사용자가 고친 값은 동기화된 목표보다 우선(의도된 변경). 확인: `settings.test.ts` "never writes back the opened goal over one synced in while the sheet is open"(수정 전 실패), web 54파일 743건(엔진 23건), `tsc -b`, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 99db8f0).
- `008fef2` (Claude Opus 5.5, 검토 수정 1220-3, "목표 동기화 안내 문구를 실제 동작에 맞게"): 설정 시트의 "나중에 저장한 설정이 남아요"를 새 초안 ID `jlpt.goalSyncHelp`(`copy/remaining.ts`)로 교체. Anki 동기화는 더 최근에 바뀐 컬렉션의 설정을 따르므로 한 기기에서 저장한 목표가 다른 기기 컬렉션으로 바뀔 수 있음. `settings.ts` 주석도 같은 내용으로 고침. 위험: 문구는 네온 다듬기 전 초안. 확인: `HomeCard.test.tsx` "explains that goal sync follows the more recently changed collection", web 테스트, `tsc -b`, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 문제 없음).
- `0393d02` (Claude Opus 5.5, 검토 수정 1220-4, "JLPT 복습 전용 세션 끝에서 전체 통계 읽기 생략"): 큐가 빈 순간의 읽기를 새 `components/study/queueEnd.ts`의 `queueEndReads`로 분리. `jlpt-review`(복습 전용, 끝 화면이 `ReviewEnd`)는 `congratsInfo`(학습 카드 대기 시간)만 읽고 덱 `graphs`, 전체 기간 `graphs('', 366)`, `deckTree`를 건너뜀. 일반 학습과 `jlpt` 모드(끝 화면이 일반 축하 화면이라 오늘 장수·빈 덱 판단에 그 읽기를 씀)는 그대로. 연속 학습은 답할 때마다 `addDailyReview`로 갱신되므로 끝에서 다시 읽지 않아도 됨. 게임 정산 호출은 손대지 않음. 위험: 복습 전용 세션 뒤 `homeStreak`는 끝에서 다시 읽지 않음(실행 취소 뒤에는 기존처럼 다시 읽음). 확인: `queueEnd.test.ts` 3건, web 55파일 747건(엔진 23건), `tsc -b`, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 bdda616).
- `e6efee6` (Claude Opus 5.5, 검토 수정 1220-8, "graphs를 읽기 전송 시간 제한 목록에서 뺌"): `rpc.ts` `AUDITED_READS`에서 `graphs` 제거. 게임 기록 보호(`studyGame.ts` checkpoint → `graphs('', 0)`, 전체 기간)가 학습 화면 밖 동기화 전에 돌고, 실패하면 동기화가 막힘. 느린 폰에서 전체 기간 graphs가 30초를 넘으면 M1의 시간 제한이 동기화를 막을 수 있었음. 게임 코드는 손대지 않음. 홈 통계와 달성 기록은 이미 `optionalDeadline`으로 화면 기한이 있음. 위험: 다른 `graphs` 호출(통계 화면 등)은 다시 시간 제한 없이 기다림(M1 이전과 같음). 확인: `readDeadline.test.ts`에서 graphs가 시간 초과되지 않음(수정 전 실패), web 테스트, `tsc -b`, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 문제 없음).
- `e008479` (Claude Opus 5.5, 검토 수정 1220-5, "노트 유형 이름 조회를 가벼운 SQL로, 앱 복귀 새로고침은 한 번만"): `notetypeByName`(`anki/noteFields.ts`)이 `getNotetypeNames` + `getNotetype`(모든 템플릿·CSS) 대신 `fields`/`templates` 표의 `ord, name`만 이름으로 한 번 읽음(SELECT, 바인딩, 노트 유형 id는 SQL 밖으로 안 나옴 → 2^53 넘는 id 그대로). 캐시는 두지 않음: `collectionVersion`은 anki 층에서 안 보이고 동기화·네이티브 변경을 다 덮는다는 보장이 없어서, 매번 새로 읽는 작은 조회가 오래된 순서를 쓸 위험이 없음. 오늘 화면 한 번에 전체 노트 유형 RPC 약 8건 → 0건(작은 SQL 4건). `usePlan`의 `focus`·`visibilitychange`는 새 `returnRefresh`(`optionalRead.ts`)로 한 번만 새로고침하고, 마지막 성공 로드가 30초 안이면 건너뜀(실패 뒤에는 바로 새로고침). 위험: 템플릿 표는 행 앞쪽 열(`ord`, `name`)만 읽지만 실제 큰 덱의 시간은 실제 자료 게이트로 확인, 앱 복귀 30초 안에는 학습일 경계·대기 카드 외의 바깥 변화가 늦게 보임(컬렉션 변경은 `collectionVersion` 키로 따로 새로고침). 확인: `noteFields.test.ts` 갱신(전체 RPC 호출 0), 엔진 테스트에서 모든 노트 유형의 필드·템플릿 이름이 `getNotetype`과 같고 필드 이름 변경이 바로 보임, `optionalRead.test.ts` "runs one refresh when focus and visibility both fire, and none right after a load", web 55파일 748건(엔진 23건), `tsc -b`, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 66d494e).
- `cc2268c` (Claude Opus 5.5, 검토 수정 1220-6, "노트 유형 구조 변경 저장 전 전체 동기화 경고"): `NoteTypeEditorView` 저장 버튼이 `requestSave`를 거침. 새 `changesSchema`(`notetypeItems.ts`)가 필드·템플릿의 추가·삭제·순서 변경(길이 차이, 새 항목의 빈 ord, 위치별 ord 불일치)을 찾으면 같은 파일의 `SheetOrDialog` 확인 창을 먼저 띄움(취소 / 저장하기). 이름 변경과 템플릿 글 편집은 바로 저장. 새 초안 ID `notetype.schemaWarnTitle`/`schemaWarnBody`/`schemaWarnConfirm`. 위험: ord가 비어 있는 기존 항목이 있으면 경고가 더 자주 뜸(안전한 쪽), 정렬 필드 변경 등 다른 스키마 변경은 다루지 않음, 문구는 초안. 확인: `bugfixLogic.test.ts` "notetype editor full-sync warning" 2건, 엔진 테스트에서 필드 이름 변경 뒤 `col.scm` 그대로, web 테스트, `tsc -b`, 빌드. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 수정 fbb50d4).
- `cbc37a9` 검토 수정 7 커밋 (Claude Opus 5.5, 검토 수정 1220-7, "검토 수정 묶음 변경 이력과 인수인계"): CHANGELOG 2.0.86 항목의 다시 시도 표시 시점을 코드(`OPTIONAL_DEADLINE_MS` 8000)에 맞게 2초 → 8초로 고치고, 이번 묶음 항목을 새로 씀. 위의 1220-1~6·8 항목을 해시로 바꿈. 브랜치 `claude/review-fixes-1220`(기준 main `588b0ad`), 푸시·PR·배포 안 함. 실제 자료 게이트는 결과를 아래 줄에 적음. 위험: 문서만. 상태: Codex persistent 재검토 완료 (2026-12-20, 결과: 문제 없음).
- 검토 수정 묶음 실제 자료 게이트 (Claude Opus 5.5, 1220): `real-check.mjs --pairs 5 --flows all`을 `cc2268c`(dist 다시 빌드)로 실행했으나 시작 단계에서 멈춤. PC Anki가 열려 있어 원본에 WAL만 있고 shm이 없어 하네스가 안전 복사를 거부함(`wal-without-shm`, 쌍 0개, 측정 없음, 복사본 정리 확인). 기준을 바꾸지 않았고 Anki를 닫지 않음. PC Anki를 닫은 뒤(또는 `MYAMGI_OFFLINE_SOURCE` 스냅숏으로) 같은 명령을 다시 돌려 PASS를 확인해야 함. 상태: 게이트 재실행 대기.

## 2026-12-20 · 2.0.84와 귀로 익히기·합격 준비도 통합

- `codex/jlpt-ear`의 `72861e2`에 `origin/main`의 `120ec5a`를 파일 단위로 통합했다. 새 파일도 포함해야 한다. 홈 요약 경로를 유지하며 듣기·한자 시트·기억 유지 조회는 해당 화면에서만 시작한다.
- 기존 목표는 컬렉션·등급·시험일별 최초 확인 시각을 기기에만 보관한다. 목표 변경 시에만 `myamgi.jlpt.v1.savedAt`을 밀리초로 기록한다. 7일 측정 뒤 최대 14일의 새 학습만 반영한다. 210분은 미설정 기본값이다. 목표와 기존 기기 설정을 덮어쓰지 않는다.
- 문제 저장과 복구는 같은 쓰기 큐에서 기기 기록을 다시 읽는다. 맞춤 연습은 미응시 예비 문제를 제외한다. 실전은 사용 가능하고 오늘 세트는 기존처럼 해당 유형·등급의 일반 문제가 소진된 뒤 사용한다. 교재 진도 수정·보관은 최근 수정 우선이다.
- 검증은 web에서 `npm test -- --configLoader native` 52개 파일 731개 통과(합성 데스크톱 엔진 22개 포함), `npm run build -- --configLoader native` 성공(청크 크기 경고). 합성 N2의 오늘·진도·설정은 `.proof/n2-*.png`, 문구는 `.proof/n2-copy.json`이다. 실기기와 실제 AnkiWeb 왕복은 미확인이다.
- 노트 유형 번호는 RPC에 Long, 경로·설정에는 10진수 문자열로 전달한다. 다음 APK에서 실패한 화면 버전 재적용 방지, 적용 잠금, 기기 이전 시 JLPT 설정 포함을 검토한다.

## 2026-12-19 · JLPT 5·6차 귀로 익히기·한자 연결·합격 준비도 (통합 전 기록)

- `codex/jlpt-ear`는 `b8caa77` 기준이다. web과 문서만 수정했다. 커밋·배포 전이다. 듣기와 한자 시트는 일정·진도·시간 집계를 변경하지 않는다. 모의고사에 독해 시간 준수 확인을 추가했다. 예전 기록은 미확인으로 남는다.
- web에서 `npm test -- --configLoader native` 719개 중 717개 통과, HomeCard 테스트 두 건은 모의 모듈의 useOptional 누락으로 실패했다. 모의 모듈을 수정한 뒤 해당 파일 6개 모두 통과했다. 실제 엔진 RPC 21개 통과. `npm run build -- --configLoader native` 통과(청크 크기 경고), 테스트 수정 뒤 TypeScript 재확인 통과.
- 합성 자료와 무음 WAV로 재생 요청·자동 이동·종료, 320px/175%, 흑백, 통계 연결을 확인했다. 실제 소유자 녹음·기기·AnkiWeb 동기화는 미확인이다. 문구 검토는 `.proof/ear-copy.json`, 화면은 `.proof/ear-*.png`에 있다.

## 2026-12-20 · JLPT 복습과 화면 속도 (검토 대기)

- `codex/jlpt-fast` · 화면 전용. `counts.ts`의 읽기 쿼리는 실행 취소 보존을 위해 바깥쪽 SELECT를 유지한다. `reviewQueue.ts`가 학습일·덱 한도·새 카드 순서를 반영하고 `ReviewEnd.tsx`가 종료 시 다시 읽는다. 목표는 설정에서 저장할 때만 쓴다.
- JDK 21과 설치된 데스크톱 호스트로 web에서 `node proof/fast.mjs after` 실행. 합성 카드 약 4.2만 장에서 홈 179→122ms, JLPT 카드 746→305ms, 오늘 323→17ms, 홈 복귀 29→22ms. JLPT 호출은 홈·오늘·복귀 순으로 89/12/2→6/7/0건. `.proof/fast-*.json`과 화면 4장, 문구는 `docs/JLPT_FAST_COPY.md` 참고.
- `npm test -- --configLoader native` 710/711 통과(엔진 21건 포함). 취소 신호를 받는 설정 테스트의 인자 기대값을 수정하고 해당 파일 4/4 통과. `npm run build -- --configLoader native` 통과, 청크 크기 경고. 실제 N5 덱 구성, Android WebView 속도·전력, 기기 간 목표 동기화는 미확인이다. 커밋·배포 전이다.

## 2026-12-19 · JLPT 약점 집중 (검토 대기)

- `codex/jlpt-weak`는 `da30507`에서 시작했다. 오늘은 자동 연습, 실전은 맞춤 풀이와 오답 재도전, 진도는 9유형별 최근 첫 답을 보여 준다. 학습량·복습 순서와 v1 저장 형식은 그대로다. 지문은 예비 문제 선정과 다시 풀기에서도 나누지 않는다.
- web에서 `npm test -- --configLoader native` 49개 파일 709개 테스트 통과(실제 엔진 RPC 20개, 2⁵³ 초과 문법 노트 유형 포함). `npm run build -- --configLoader native` 통과, 청크 크기 경고가 있다. 합성 자료로 확인했으며 사용자 컬렉션과 실제 기기 동기화는 미확인이다. 커밋·배포 전이다.

## 2026-12-19 · JLPT 복습 순서와 4차 교재 연습 통합 (검토 대기)

- `codex/jlpt-mock`의 `014723a`와 `origin/main`의 `27f8b37`을 작업 파일에서 통합했다. Git 인덱스와 커밋 이력은 그대로다. 새로 보이는 `web/src/jlpt/data.test.ts`는 원격 main에 이미 있는 테스트다.
- 복습 단계, 다음 행동 버튼, 중단 지점과 행별 재시도는 2.0.81 기준이다. 시험 전 복습 기간에도 교재 연습은 새 한자·단어·기본 문법 뒤에서 덱 문제보다 앞으로만 이동한다. 예상 시간에는 핵심과 기본 문법 복습을 한 번씩만 넣고 선택 복습과 교재 시간은 별도로 둔다.
- Neon 수정안은 교재·모의고사 18건과 복습 6건을 반영했다. 기한을 놓쳤다는 뜻을 유지하기 위해 `jlpt.MockCard.checkpoint.missed`는 그대로 뒀다.
- 전체 실행에서 47개 파일 693건이 통과했다. JSX 따옴표 누락을 고친 뒤 로드되지 않았던 `HomeCard.test.tsx` 6건을 별도로 통과했다. TypeScript와 전체 빌드 통과. 320px 합성 화면은 `.proof/mock-combined-*.png` 3장이다.

## 2026-12-19 · JLPT 복습 순서 (2.0.81)

- `codex/jlpt-review-order` 화면 전용 변경. `loadReview`는 등급별 인식 어휘 → 기초·상용 한자 → 기본 문법 → 선택 4종을 행별로 읽는다. 체크는 핵심만, 예상 시간은 기본 문법 복습까지 포함한다. 하루 목표에서 한자·단어 시간을 먼저 빼고 복습 1장에 15초를 잡는다.
- 일반 덱 학습은 하위 덱까지 포함한다. 다른 종류가 섞이면 표시하고 기존 `jlpt-review`로 연다. 새 카드가 앞에 오거나 덱 한도에 걸리면 집계와 실제 출제량이 다를 수 있다. 학습일 경계 직후의 학습 카드도 `prop:due=0`에 잡혀 실제 예정 시각을 대조한다.
- JDK 21에서 `npm test -- --configLoader native` 46개 파일 688건과 `npm run build -- --configLoader native` 통과. 합성 데스크톱 덱에서 2⁵³+1 유형 ID, 하위·형제 덱과 학습일 경계를 확인했다. `.proof/jlpt-review-*.png` 15장과 재시도·복귀 경로 확인. 실기기와 개인 덱은 미확인, 커밋·배포는 소유자가 진행한다.

## 2026-12-19 · JLPT 4차 교재·모의고사 (검토 대기)

- `codex/jlpt-mock`에서 `5179972`를 기준으로 웹과 문서만 변경했다. 오늘의 독해·청해, 실전의 모의고사 입력과 준비도, 달성 기록을 연결했다. 타이머는 기기에 남고 저장한 기록만 동기화한다.
- 합성 컬렉션 두 개와 로컬 Anki 동기화 서버에서 같은 교재의 동시 편집을 검증했다. 설정이 교체된 기기에서 두 기록을 복원한 뒤 그 기기부터 한 번 더 동기화해 양쪽 모두 연습 2건·시험 2건과 최신 제목·가장 앞선 위치를 확인했다. 번갈아 동기화만 하면 복원본이 다시 덮일 수 있어 순서를 안내한다.
- 웹 테스트 47개 파일 691건과 브라우저 새로고침 후 이어서 기록, 교재 이동, N3·N4 입력, 320px·175%, 흑백, 태블릿을 확인했다. `.proof/jlpt-copy.json`과 `.proof/jlpt-copy-new-ids.txt`로 문구를 검토한다. 기존 ID `jlpt.Today.next.book`도 바뀌었다. 실제 휴대전화·AnkiWeb과 배포는 확인하지 않았다.

## 2026-12-19 · JLPT 문구와 부분 오류 처리 (검토 대기)

- `codex/jlpt-copy`에서 Neon 수정안 45건을 반영했다. 319개 기존 문구의 변수 연결과 예상 시간 문장 두 가지를 확인했다. 한자와 어휘 문제는 기본 계획과 별도로 읽고, 실패한 항목만 해당 위치에서 다시 불러온다. 읽을 수 없는 항목은 체크리스트 합계에서 제외한다.
- 노트 유형 ID는 원본 Long으로 전달하고 SQL에서는 이름으로 찾는다. 합성 자료로 인접한 19자리 ID를 구별하고, 데스크톱 엔진에서 없는 ID로 조회가 실패한 뒤 한자만 다시 읽는 과정을 확인했다.
- 웹 테스트 45개 파일 680건, TypeScript와 전체 빌드, 화면 2.0.80·최소 앱 75 기준 로컬 OTA 포장 통과. 320px에서 한자·문제 기록·문제 준비 오류를 재현하고 재시도와 화면 너비를 확인했다. 실제 휴대전화 확인과 커밋·배포는 검토자가 맡는다.

## 2026-12-19 · JLPT 2b 오늘의 한자 (검토 대기)

- `codex/jlpt-kanji`에서 `origin/main`의 `074c57a`를 기준으로 웹과 문서만 변경했다. Pro 앱 75용 화면 OTA 대상이다. 커밋·병합·배포는 검토자가 맡는다.
- 홈을 먼저 표시하고 한자 수를 붙인다. 오늘은 한자 복습을 밀린 복습에 합치고 새 단어보다 먼저 새 한자를 안내한다. 기초 덱부터 기존 학습 화면으로 연결하며 한도는 사용자가 맞춤 학습에서 직접 조정한다. 기기별 7일 목표는 기본 105자다. 목표를 3.5로 나눠 올림한 30자가 한 번에 공부할 분량이다. 한자 1자당 2분과 남은 덱 문제 시간을 반영하며, 시험 전 복습 기간에도 한자는 계속한다.
- 기초 한자와 목표 등급까지의 인식 어휘를 합쳐 두 한자 노트 유형에서 한 번이라도 시작한 글자를 센다. 대응 카드가 없는 글자는 분모에서 뺀다. 학습량은 범위 밖과 중복 글자를 포함한 카드별 첫 채점으로 센다. 한 번에 공부할 분량을 채우거나 주간 속도에 맞으면 선택으로 표시하되 시작 버튼은 남긴다. 목표 범위를 마쳐도 상용한자 새 카드가 있으면 계속 안내하고 다음 등급의 진도를 펼친다. 진도에 별도 속도를 표시하고 기초 완주·목표 50/75/100%·고유 한자 100자마다 달성 기록을 남긴다. 오늘 배운 글자별로 관련 단어와 읽는 법을 두 쌍까지 표시한다.
- **후속 제안은 추천 표시까지만** 진행한다. 전용 필터 덱은 이번 화면에 넣지 않았다. 임시 컬렉션에서 원래 덱의 새 카드 한도가 1장이어도 필터에 5장이 들어갔고, 카드 ID를 나열한 순서와 출제 순서가 달랐다. 두 기기가 같은 빈 필터에 오프라인으로 5장씩 담으니 동기화 후 두 기기 모두 8장이 됐다. 정지 카드만 남아도 맞춤 학습은 이어 풀기를 안내했다. 일반 덱은 기존 하위 덱을 선택할 수 있지만 한 덱 안의 특정 카드 순서를 보장하지 않는다.
- `web`에서 `npm test -- --configLoader native` 43개 파일 676건(데스크톱 호스트 통합 14건 포함), `npm run build -- --configLoader native`의 TypeScript와 Pro 빌드, 가상 화면 2.0.77·최소 앱 75의 OTA 압축·체크섬·용량 검사를 통과했다. 합성 자료로 미리 보기와 실제 학습 구별, 한도, 편집·실행 취소, 한자만 공부한 7일 연속 기록, 학습일 경계 전 17장과 이후 13장의 합산, 일반 학습의 양방향 로컬 동기화와 필터 학습의 FSRS 복귀를 확인했다.
- Chrome에서 휴대폰·태블릿, 320px와 글자 175%, 밝은·어두운·흑백 테마를 확인했다. 화면 증거는 `.proof/kanji-*.png`에 있다. 별도 문구 검토용 `.proof/jlpt-copy.json`과 합성 실험 파일은 Git에서 제외한다. 날짜 전환은 닫힌 테스트 컬렉션의 날짜를 조정해 재현했다. 개인 프로필을 열지 않았으며 전체 개인 자료의 수치, 실제 AnkiWeb과 Android WebView는 확인하지 않았다.

## 2026-12-19 · JLPT 2차 어휘 문제 풀이와 축하 (병합)

- `codex/jlpt-questions`에서 `origin/main`의 `f51263d`를 기준으로 웹과 문서만 변경했다. Pro 앱 75의 화면 OTA 대상이다. 커밋과 배포는 검토자가 맡는다.
- 오늘의 **덱 문제 15분**과 실전의 **어휘 문제 풀기**가 `#/jlpt/questions`로 연결된다. 연습은 문항별로 채점하고 실전은 마지막에 정답과 해설을 보여 준다. 보기 ID로 채점하며 처음 보는 문제 다음에 아직 맞히지 못한 오답을 고른다. 문법 문제와 오답 노트는 이번 범위에 없다.
- 풀이 기록은 기기별·월별 컬렉션 설정에 저장하고 기기마다 자기 기록을 별도로 보관한다. 월별 1,024건, 기기당 12칸으로 제한했다. AnkiWeb에서 설정 전체가 교체되면 집계를 다시 읽을 때 실제 저장된 자기 기록만 복원한다. 두 기기가 동시에 오프라인으로 공부했다면 한 번 더 동기화해야 할 수 있다. 자세한 키와 저장 순서는 [아키텍처 문서](docs/ARCHITECTURE.md)를 참조한다.
- 진도에서 목표 등급의 최근 14일간 유형별 정답률을 5회부터 표시한다. 달성 기록과 확인 여부는 기기별로 저장한다. 처음에는 이미 달성한 항목을 모아 보여 주며 풀이 중에는 축하를 띄우지 않는다.
- JDK 21과 로컬 Gradle 캐시로 `:desktop:installDist`를 다시 빌드했다. `web`에서 `npm test -- --configLoader native` 42개 파일 660건(실제 엔진 RPC 18건 포함), `npm run build -- --configLoader native`의 TypeScript와 Pro 빌드를 통과했다. 가상 화면 번호 2.0.76, 최소 앱 75로 OTA 압축·체크섬·용량 검사를 통과했다.
- 임시 합성 컬렉션에서 덱 이동과 태그 없는 문제, 잘못된 정답 제외, 두 기기 기록 합치기와 설정 덮어쓰기 복구, 중간 이탈과 저장 실패 후 재시도, 카드·노트 불변을 확인했다. Chrome에서 휴대폰·태블릿, 320px와 글자 175%, 밝은·어두운·흑백 테마, 키보드와 녹음 재생을 확인했다. 화면 증거는 `.proof/jlpt2-*.png`에 있다. 개인 프로필을 열지 않았고 실기기 WebView와 실제 AnkiWeb 동기화는 미확인이다.

## 2026-12-19 · Android 앱을 Pro로 통합 (앱 75, 화면 2.0.75로 배포)

- 휴대폰·태블릿용 Pro만 빌드한다. 앱 ID, 제공자 주소, 서명 방식과 저장 경로는 그대로다. 흑백은 사용자가 고르는 테마다. 동물키우기는 Pro에서 설정을 읽고 저장 규약 2를 확인한 뒤에 불러온다. 데스크톱은 학습용으로 유지한다.
- 병합 후 첫 배포는 전체 빌드다. `update-files`에 Pro 패치와 화면 묶음(`ui-bundle.zip` → `ui-version.json`)을 올린 뒤 `latest`의 새 Pro APK를 확인하고 이전 Pro 파일만 정리한다. `apk-history`에는 최근 Pro 10개를 남긴다. 다른 앱의 기존 파일은 건드리지 않는다. 화면만 배포할 때는 검증된 APK 번호를 `minBuild`로 쓰고 화면 파일 2개만 올린다.
- 웹 601건, 코어 90건, 도구 15건 통과. 이전 코드로 만든 `.myamgi` v1 합성 자료에서 학습 기록, 미디어, 설정과 동물키우기를 가져와 재시작한 뒤 안전 백업 복원까지 확인했다. Pro 디버그·릴리스 APK와 OTA 묶음의 화면 파일 591개가 `web/dist`와 바이트 단위로 같았다. 이전 디버그 APK에 델타 패치를 적용해 새 APK를 그대로 복원했다.
- 로컬 SDK에 API 36이 없어 API 37과 디버그 키로 별도 검증했다. Android 단위 테스트는 각 41건 통과, 외부 한자 앱 원본·APK 대조 2건 생략. 캐시에 없는 릴리스 린트, API 36 정식 빌드와 기존 기기 덮어쓰기는 CI와 실기기에서 확인한다.

## 2026-12-19 · 오늘의 JLPT 1차 (화면 2.0.74로 배포)

- `codex/jlpt-home`에서 `7ec2c04`를 기준으로 웹 화면과 문서만 변경했다. 화면 OTA 대상이다. 커밋, 푸시, PR, 병합과 배포 확인은 검토자가 맡는다.
- 학습 홈과 `#/jlpt`의 오늘 화면에 남은 복습·새 단어·문법 수, 목표 등급까지의 어휘 시작률, 최근 14일 기준 속도를 표시한다. 첫 버튼은 밀린 복습을 우선한다. 복습 전용 학습에서 새 카드가 먼저 나오면 안내하고 멈추며 한도나 순서를 바꾸지 않는다. JLPT 경로는 녹음만 재생한다.
- 기본값은 N3, 2027년 7월 4일, 하루 120분이다. 어휘 16개와 기본 문법 2개는 하루 최소량이다. 남은 분량을 매일 다시 나누며 쉬었던 날의 미달분을 따로 쌓지 않는다. 시험 전 4주가 시작되는 6월 6일부터는 새 학습을 멈춘다. 남은 분량이 하루 목표 시간보다 20% 넘게 많으면 예상 부족분과 계산에 쓴 시간을 표시한다. 자세한 계산은 [아키텍처 문서](docs/ARCHITECTURE.md)를 참조한다.
- 등급과 시험일만 `myamgi.jlpt.v1`에 함께 쓴다. 두 기기에서 동시에 바꾸면 마지막 설정이 남는다. 하루 분량과 복습 주 수, 홈 표시 여부, 날짜별 교재 학습 시간은 기기별로 저장한다. 문제 기록은 2차에서 별도 키로 추가했다.
- JDK 21과 로컬 Gradle 8.13 캐시로 `:desktop:installDist`를 빌드했다. 임시 합성 컬렉션에서 설정 키가 없는 경우와 저장 후 재조회, 인식 카드와 기본 문법 구분, 덱 이름 변경, 하위 덱 한도, 도입·복습 집계를 확인했다. N5 하위 덱 4개의 인식 카드를 실제 검색해 N5 추가로 분류했다. `web`에서 `npm test -- --configLoader native` 38개 파일 650건 통과. `npm run build -- --configLoader native`와 `npm run build`의 TypeScript 및 두 번들 검사를 통과했다. 이 환경에서는 상위 폴더 읽기가 제한돼 두 하위 Vite 명령에 모두 `--configLoader native`를 전달했다. 가상 빌드 번호로 기존 OTA 패키징과 체크섬 검사도 통과했다.
- 합성 기록으로 N3 → N2 → N1 전환과 목표일만 변경한 경우를 확인했다. 새로고침 없이 홈과 오늘의 제목·분량·시작률·속도가 갱신된다. 순조로움과 지연 모두 상단 버튼이 실제 복습을 열었다. 시간 부족 안내가 떠도 오늘 분량은 그대로였다.
- 데스크톱 엔진과 Chrome에서 320px·글자 175%, 휴대전화와 태블릿 너비, 밝고 어두운 테마, 키보드, 홈 숨김·복원, 학습·실행 취소, 날짜 전환, 접수 안내 연결 요청을 확인했다. 실제 기기의 WebView와 기기 간 AnkiWeb 동기화는 미확인이다. 개인 프로필은 열지 않았다.

## 2026-12-17 · Pro 동물키우기와 기록 이전 (로컬, 미배포)

- `codex/animal-idle`에서 2.0.71의 홈과 학습 흐름을 유지했다. Pro 동물키우기에서 지갑, 초당 수입, 목표와 구매 효과를 함께 보여 준다. 한 번·다섯 번 구매와 묶음 검토를 지원한다. 꾸미기와 책 보내기는 책방 메뉴에서 연다.
- 실제 채점은 일할 분량을 늘린다. 앱을 닫은 동안의 수입도 같은 계산을 쓴다. 금액을 표시할 때만 콩과 가격을 함께 1만 배로 바꾼다. 저장값과 구매 검사는 반올림하지 않는다. 숫자 갱신에 장면 그리기, 통계 요청, 설정 쓰기가 필요 없다. 문제 풀이 중에는 게임을 갱신하지 않는다.
- 새 APK가 먼저 필요하다. `web/min-native-build.json`의 `apk`는 전체 빌드에서 GitHub Actions 실행 번호와 같은 Android 버전 코드로 정해진다. 이후 화면만 배포할 때는 워크플로가 성공한 빌드, Pro 설치 파일의 번호와 해당 태그의 저장 규약을 확인해 `UI_NATIVE_BUILD`에 넣는다. 확인할 수 없으면 전체 빌드를 선택한다. Vite와 `tools/ui_bundles.py`의 검사값이 일치해야 한다.
- 구형 화면에서 보호된 설정을 덮어쓸 수 없다. 새 화면 설치 전에 목록과 파일별 해시를 검사한다. 손상된 기록은 초기화하지 않고 원본을 남긴다.
- 웹 테스트 618건, 코어 90건, 배포 도구 16건을 통과했다. Pro 디버그·릴리스 APK를 로컬에서 빌드했다. 각 조합에서 단위 테스트 45건이 통과했고 한자 앱 원본·APK 대조 2건은 생략했다. 합성 기록 401건을 코어 이전 코드로 왕복 확인했다.
- Chrome에서 320·360·390·840·1024px 화면을 확인했다. 재생 중 프레임 간격 p95가 한 표본에서 42ms로 기준을 넘었고 해당 표본만 다시 측정했을 때 36.9ms였다. 로컬 캐시에 필요한 라이브러리가 없어 Android 린트를 완료하지 못했다. 실기기 WebView의 메모리·전력·발열과 저장 지연은 미확인이다.

## 2026-12-17 · Pro 책방과 입체 모형 보정

- `codex/animal-game`의 `d8e9601`에서 수정했다. 기존 학습 기록을 불러온 뒤에는 가게 표시와 구매, 책 보내기와 간직한 장면에 `readWorld`의 같은 기준을 적용한다. 정산, 지갑, 설정 형식은 바뀌지 않았다.
- `web/art/world/`에서 원본 곡면을 이어 얼굴의 이음매와 꼬리 무늬를 정리하고 움직이는 관절의 조명을 분리했다. [제작 및 검증 절차](web/art/world/README.md)에 따라 두 색상을 비교한다. `cast.mjs --plates --inspect`에서 원본 대비 얼굴 경계 통과 수는 49/60에서 60/60으로, 손발 음영은 254/300에서 300/300으로 바뀌었다. `.proof/faces.png`와 `.proof/angles/`도 확대해 확인한다.
- Windows에서 `ankiRpc.test.ts`를 제외한 웹 테스트 602건, 타입 검사, Pro 빌드와 배포 도구 테스트 14건, ZIP·로컬 디버그 APK 내용 검사를 통과했다. glTF 원본과 압축본 각 34개에 오류나 경고가 없었다. Pro 화면은 압축을 풀었을 때 `30f39ed`보다 6,993,956바이트 커져 한도까지 6,044바이트가 남았다.
- 합성 기록으로 Chrome 검사 34건과 코어 이전 검사 109건을 통과했다. 첫 화면 표시 p95는 기본 366.8 ms, CPU 4배 감속 536.6 ms다. 놀이를 멈추고 150초 동안 화면 갱신은 0회였다. 감속 수치는 PC에서 측정한 근사치다. Android WebView에서의 저장 지연과 메모리·전력·발열은 실기기 확인이 필요하다.

## 2026-12-16 · Pro 동물키우기와 창가 책방

- `codex/animal-game`에서 작업했다. 화면 버전은 비교용으로 2.0.68을 썼다. 실제 배포에는 새 UI 버전을 쓴다. 빌드 65부터 지원하는 설정과 이전 형식만 사용해 APK를 바꿀 필요가 없다.
- Pro에서만 동물키우기 탭을 연다. 홈에서는 가벼운 원본 그림을 쓰고 탭에서 친구의 움직임과 옷을 보여 준다. 창가 책방의 가게·꾸미기·책 보내기·장면 간직하기와 새김콩 내역을 구현했다. 그림과 입체 화면은 같은 상태를 사용한다. 검증 페이지와 측정 코드는 배포 파일에 포함하지 않는다.
- `settlement.ts`에서 전체 채점 수가 종전 최고값을 넘은 만큼만 정산한다. 구버전의 일회성 복원을 유지했다. 교체가 필요할 때는 먼저 정산하고 표시를 저장한 뒤 컬렉션을 바꾸고 기준을 다시 잡는다. 중간에 종료돼도 가져온 기록에 콩을 지급하지 않는다. 게임 설정은 `studyGame.ts`가 최신 저장값을 읽고 순서대로 쓴다. 구매는 소유 정보와 지갑을 한 번에 저장한다.
- Windows에서 `ankiRpc.test.ts`를 제외한 웹 테스트 597건, 타입 검사, Pro 웹 빌드, 배포 도구 테스트 14건, OTA ZIP과 로컬 디버그 APK 내용 검사를 통과했다. Vite와 Vitest는 `--configLoader native`로 실행했다. 큰 청크 경고가 있다.
- Chrome의 실제 Pro 화면에서 합성 자료로 33개 항목을 확인했다. 처음 사용할 수 있을 때까지 p95는 기본 365 ms, CPU 4배 감속 539 ms다. 채점 때 앱 전체를 다시 그리던 부분을 분리한 뒤 기준판 대비 복습 p95 차이는 각각 +0.2 ms와 +0.7 ms였다. 실제 코어의 설정 이전 필터로 합성 기록 104건을 왕복했다. 압축을 푼 Pro 화면은 증가 한도까지 약 41 kB가 남았다.
- [제작 및 검증 절차](web/art/world/README.md)를 따른다. 실제 앱이나 개인 자료를 연결하지 않는다. `.proof/`의 비교 그림과 측정 기록은 로컬 검토용이다. `measure.mjs`와 `--soak`은 같은 빌드에서 한 번에 하나씩 돌린다. PC에서 CPU를 감속한 결과는 근사치다. Android WebView에서 메모리, 소비 전력과 발열, 실제 저장·통계 조회 시간, 학습 전환과 조작감을 확인해야 한다.

## 2026-12-16 · 창가 책방 기술 검증 (작업 트리, 미배포)

- `codex/animal-game`에서 개발 전용 `web/proof.html`과 `web/src/game/world/`를 작업했다. 저장소 루트에서 `node web/proof/preview.mjs`를 실행해 표시된 주소를 연다. 앱의 진입점, 학습 처리와 실제 환경 설정은 건드리지 않는다.
- [제작 및 검증 절차](web/art/world/README.md)에 Blender 도구 경로, 빌드와 묶음 검사, 설치된 Chrome으로 실행하는 명령을 정리했다. `node web/proof/measure.mjs`와 `node web/proof/measure.mjs --soak`은 한 번에 하나씩 실행한다. `.proof/`의 원본 비교, 자세, 화면과 수치는 로컬 검토용이다.
- Windows에서 `ankiRpc.test.ts`를 제외한 웹 테스트 457건과 타입 검사, Pro 빌드, 도구 테스트 13건과 OTA 묶음을 검증했다. 기존 대형 청크 경고가 있다. 변경 전후 빌드의 모든 파일이 일치했다.
- 개발용 증분 ZIP은 1,061,003바이트다. 아기용 GLB는 146,360바이트, 방과 소품은 그림을 포함해 337,228바이트다. `node web/proof/report.mjs`로 검증 결과와 크기별 화면을 모아 `.proof/report.html`에서 비교할 수 있다.
- 설치된 Chrome에서 최초 표시·재진입·첫 입체 프레임의 95백분위는 일반 설정에서 118.9·27.3·219.0 ms, CPU 4배 감속과 저사양 설정에서 308.4·57.2·581.1 ms였다. 일반, 감속, 그림 화면에서 각각 30회 닫은 뒤 그래픽 객체 잔류와 DOM 노드·리스너 증가가 없었다. 10분 실험의 마지막 150초 동안 추가로 그린 프레임은 0개였다.
- 검증용 호스트는 실제 학습 화면에 합성 카드를 제공한다. 앱 시작 때 읽는 기존 Pro 모듈과 일반 채점 중 요청을 구분한다. 감속 수치는 PC 근사치다. 실제 Android WebView에서 반응 속도, GPU와 프로세스 메모리, 전력, 발열 및 학습 전환을 확인하고 확대 그림과 움직임의 최종 승인을 받아야 한다.

## 2026-12-16 · Pro 친구 30종 (UI 2.0.68 배포)

- `minBuild 65` 위에 적용하는 화면 전용 변경이다. 빌드 64 이하는 먼저 APK를 업데이트한다. `gameGate.ts`가 Pro를 확인한 뒤 `game/ProGame.tsx`를 불러온다.
- 이미 연 알과 누적 장수는 그대로 둔다. 기존 `room.wallet`은 `work`와 `at`만 갱신하며 `coins`와 `earned`는 바꾸지 않는다. 도감은 가까운 그림부터, 개봉은 다음 친구의 정지 그림만 미리 불러온다.
- Windows에서 `ankiRpc.test.ts` 제외 웹 28개 파일 479건, TypeScript, Pro 빌드, 배포 도구 11건과 OTA 묶음 검사를 통과했다. Vitest와 Vite에 `--configLoader native`를 썼다. 500 kB 초과 청크 경고가 있다.
- 로컬 Chrome에서 모의 호스트 7가지 조합으로 홈 요청을 확인했다. 320px 도감에서 처음에 그림 60장 중 12장을 불러왔고, 등장 시 옷 그림이 늦어져도 알이 남았다. Gradle, 실기기 업데이트와 실제 Anki 연동은 이번에 확인하지 않았다.

## 2026-12-16 · 책 한 권과 누적 알 (1단계 기록)

- 하루 10~20장씩 공부해도 매번 다음 알에 가까워지도록 날짜가 바뀌어도 진행도를 유지한다.
- 100장마다 책 한 권과 황금알로 큰 성취를 보여 주고 다음 권은 다시 10장에서 첫 알을 받는다.
- 오프라인 이전 v1에 누적 게임 기록과 방 설정의 검증을 추가하고 Android 진동 권한을 선언했다. 당시 최소 빌드는 63이었다.
- Windows에서 `ankiRpc.test.ts`를 제외한 Vitest 25개 파일 240건과 `tsc -b`, Vite 빌드가 통과했다. 빌드에는 500 kB 초과 청크 경고가 있다. 로컬 Chrome에서 합성 응답으로 320px·글자 175%, 동기화·가져오기, 연타·저장 실패 등 25건을 확인했다.
- Kotlin·Android 검증, 커밋·푸시·배포는 감독자가 진행한다. `TransferPreferencesTest`와 실기기 이전, 진동 강도, 실제 Anki의 재학습·필터 덱 채점 집계를 확인한다.

## 2026-12-16 · 오늘의 친구 Blender 아트 30종 (로컬, 미배포)

- `codex/game-friends-art`의 `cf0160c` 기준이다. [친구 목록](web/art/friends/friends.json)에 기존 6종과 추가 24종의 파일명·한글 이름, 새 친구의 등급과 옷 종류가 있다. 실제 기기의 작은 도감과 확대 화면을 확인한다.
- 기본 정지 `NAME.webp` 위에 `NAME-wear-{ribbon,scarf,hat,cape,wings}.webp`를 한 장만 같은 위치와 크기로 올린다. 두 파일 모두 투명 여백을 포함해 512×512다. 망토와 날개도 이미 가림 처리가 되어 있다. 왕관을 쓰면 옷을 벗고, 옷을 입으면 본체와 옷을 함께 움직인다. 옷을 입지 않은 친구의 인사는 224px 정사각형 20칸을 왼쪽 위부터 5열 4행으로 읽는다.
- 원본 33장 2,766,416바이트는 SHA-256이 같다. 추가 동물 96장은 6,208,978바이트(종당 평균 258,707바이트), 옷 150장은 1,257,298바이트(최대 14,556바이트)다. 전체 279장 10,232,692바이트가 웹 빌드 결과와 일치한다.
- [제작·검수 안내](web/art/friends/README.md)를 따른다. Blender 4.3.2와 RTX 4060 Ti의 Cycles OptiX로 최종 렌더하고 Blender 내장 Python으로 아틀라스와 WebP를 만들었다. `proof.py`로 인사 1,200프레임의 여백·연속 동작·첫 장과 끝 장, 옷의 가림을 확인하고 `.render/contact-*.png`로 합성을 검토했다. 중간 파일은 로컬에만 둔다.
- 이 작업 트리의 Node 24 환경에서는 `web`에서 `npm.cmd --offline test -- --configLoader native`로 25개 파일 406개 테스트를 통과했고 `npm.cmd --offline run build -- --configLoader native`로 빌드했다. 기본 설정 로더는 상위 폴더 읽기 제한을 만났다. 데스크톱 호스트 실행 파일이 없어 실제 호스트와의 RPC 통합 검사는 생략됐다.

## 2026-12-12 · 빌드 58 이후 오프라인 이전 검토

- #30 안전 검토에서 백엔드 0.1.77-anki26.09.4의 가져오기 인수는 경로 네 개뿐이었다. 합성 101MiB WAV가 그대로 복원돼 SDK의 100MiB 미디어 상수에 의존할 수 없다. `7cf0379`와 후보에서 정상 합성 자료 21개, 이전 파일 134,969,770바이트로 재시작과 안전 사본 복원까지 비교했다. 프레임 23개 모두 길이가 생략됐다. Zstandard 해제 상한 140,127,849바이트, 실제 해제 137,035,150바이트, 복원 폴더 137,058,825바이트였다.
- `./gradlew :core:test --tests '*TransferSpaceTest' --tests '*TransferRecoveryTest'`로 실제 엔진의 합성 내보내기, 모의 저공간 거절·정리, 일회용 승인과 교체 중 실패 복구를 확인한다. ARM 설치와 실제 저장 장치의 공간 부족은 별도 확인이 필요하다.
- 기준은 main `b99dd0bc7de5e649436dcbd0171b41b6b3b81433`이다. 새 네이티브 호스트가 `info.offlineTransfer`를 제공할 때만 메뉴가 나온다. 이전 API에는 새 APK가 필요하다. 이 PR에서 병합·게시하지 않는다.
- 기존 합성 컬렉션의 미디어 5개 중 일반 백업은 0개, 일정·미디어 포함 `export.package`는 4개, 전체 `export.collection`은 5개를 복원했다. 세 방식 모두 앱 설정과 도감은 복원하지 못했다. 전체 컬렉션이 원래 덱 ID와 FSRS 활성·목표 기억률을 유지했기 때문에 이 경로를 사용했다.
- `./gradlew :core:test :desktop:installDist :app:testProDebugUnitTest :app:assembleProDebug`와 `cd web && npm test && npm run build`로 검증한다. 별도 한자 앱 원본·APK가 없으면 해당 대조 2건이 생략된다.
- 합성 프로필 두 세트로 외부 요청을 차단한 모바일 Chromium과 데스크톱 Anki 엔진에서 원본 기기 모사 → 빈 기기 모사 → 호스트와 브라우저 재시작 → 학습·도감 → 재가져오기 → 안전 백업 복원을 확인했다. 반대 방향은 실제 엔진과 가상 플랫폼 인수로 테스트했다. 데스크톱 호스트를 디렉터리 교체 중 강제 종료해도 다음 시작에 기존 카드 62장과 기록·미디어·설정이 돌아왔다.
- 실기기 검토는 비행기 모드로 합성 파일을 시스템 선택기와 허용된 USB에서 저장·열기, 저장 취소·공간 부족·강제 종료 후 재진입, 교체 직후 재시작과 일반 백업을 확인한다. 실제 사용자 덱·계정은 사용하지 않는다.

## 2026-12-12 · 한자 획순 재생 확인

- 학습 화면에서 인라인 SVG 또는 획순 객체 후보가 있을 때만 reviewer의 DOM 교체가 끝난 뒤 해당 렌더 번호를 확인한다. 기존 타이머 시작·정지 신호와 평가 경로는 그대로다. 속도는 원본 덱별 로컬 설정 `study.strokeSpeed.<deckId>`로 저장하고 1×를 고르면 지운다. 같은 카드의 ‘직접 입력’에서 0.25~10배(소수점 둘째 자리)를 적용한다. 소수점이 담긴 오프라인 파일은 내보내기와 가져오기 기기 모두 새 빌드를 사용한다.
- 인라인은 하나의 한자 SVG 안에서 경로의 `stroke-dashoffset`을 바꾸는 CSS 애니메이션 또는 고정 시간 SMIL만 지원한다. SMIL에서 같은 부모의 ‘획순 리플레이’ 또는 ‘획순 재생’ 버튼이 모든 획의 시작 이벤트로 지정된 경우 그 버튼을 사용한다. 클릭 이력이 있으면 시간을 되감지 않고, 고정 시간만 있으면 이전 획의 잔상을 지우기 위해 0으로 되감는다.
- `cd web && npm test && npm run build` 후 합성 덱에서 첫 공개, 재생 도중과 완주 후 반복, 다른 덱과 재진입, 일반 카드, 동작 줄이기와 전자잉크를 확인한다. 세 획이 각각 0.30·1.05·1.80초에 시작해 0.60초씩 걸리면 마지막 획은 1×·2×·3×에서 각각 2.40·1.20·0.80초에 끝나야 한다.
- 별도 스크립트가 있는 카드도 `.stroke-container > object.stroke-svg`와 기존 `button.replay-btn` 조합만 예외로 검사한다. 이미 읽힌 같은 출처의 `/media/kanji_<십진수>.svg`와 `svg.acjk#z<십진수>`가 일치하고 각 클립 경로에 zk 획 애니메이션이 하나씩 있어야 한다. 버튼이 바로 뒤에 있거나 같은 부모 아래 `hr`, `div.meaning` 다음에 오는지 확인한다. 원래 버튼이 `?cache=<숫자>`를 누적해도 매번 새 문서의 전체 URL을 대조한다. 세 번 연속 재생과 카드 전환을 확인한다. 원본 자료 없이 합성 APKG로 검증했다.

## 2026-12-12 · PR #28 첫 홈과 대화면 검증

- 홈에서 통계가 준비된 뒤 유휴 시간에 복습 코드를 받는다. 통계를 못 받거나 복습으로 바로 진입할 때는 필요 시 불러오는 경로를 유지한다. 홈 인사만 450ms 대기하므로 바로 학습을 시작하면 동작 파일 요청이 취소된다. 완료 화면 인사는 기다리지 않는다.
- 금 간 알은 열 수 있는 창에서만 미리 해독한다. 첫 터치 직후 창을 닫거나 동작을 끄면 대기 중인 껍질 요청을 취소한다. 1024px 이상에서는 껍질 파일을 준비하거나 재생하지 않는다. 전자잉크·동작 줄이기는 모든 폭에서 동작 파일 요청이 없어야 한다.
- 검증 시 첫 콘텐츠와 실제 복습량 표시, 첫 터치의 Event Timing과 금 간 이미지의 Element Timing, 대화면 창 열기와 부화 구간을 분리한다. 공개 피드와 브랜치 빌드의 상태는 PR #28에서 확인한다.

## 2026-12-12 · 모바일 UI 두 패스 검토

- 화면 2.0.46 기준 두 패스와 복습 진입·알 터치 성능 조정을 분리된 작업 트리에서 준비했다. 복습은 홈에서 들어가는 경로와 바로 여는 경로를 모두 확인한다. 1024px 미만에서는 알을 처음 누른 후 껍질 동작 파일을 preload로 준비한다. 저장이 성공한 경우에만 이미지 요소를 만들어, 금만 내고 도감으로 이동할 때마다 큰 이미지를 디코딩하는 일을 피한다.
- 업데이트 검토 시 설치본 44와 화면 2.0.46을 구분한다. 기존 설정 메뉴는 `latest`에서 APK를, `update-files`에서 화면과 차분 파일을 확인한다. UI만 변경하면 기존 CI는 기본적으로 화면을 갱신한다. APK도 필요한 경우 병합·배포 담당자가 검토 후 기존 빌드의 `force_apk` 옵션과 서명 연속성을 확인한다.
- 브랜치용 빌드는 공개 피드를 바꾸지 않는다. 로컬 모의 응답과 데스크톱 브라우저 결과만으로 Android 인플레이스 설치나 기기 성능 검증을 완료 처리하지 않는다.

## 2026-12-12 · 부화와 수집 전시 (로컬, 미배포)

- `work`의 `709ba4c`에서 기존 모바일 UI 패스의 미커밋 파일 11개를 보존했다. 이번 변경은 `HatchFriends.tsx`, `hatching.css`, `web/art/friends`, `web/public/friends`와 이력 문서에 한정했다. 외부 연결·커밋·배포는 하지 않았다.
- 기존 Blender 스크립트의 무대만 새로 렌더하고 동물과 알의 원본 정지 이미지, 20개 동작 포즈를 재사용했다. 재현은 `web/art/friends/README.md`를 따른다. 친구 WebP 총량 3,661,678 → 2,766,416바이트. 일반 빌드에 Blender가 필요 없다.
- 껍질은 첫 터치 후 준비하고 저장 성공 시 재생한다. CSS `amgi-hatch-pop`이 끝날 때 인사 동작을 요청하므로 이 애니메이션의 이름을 바꿀 때 컴포넌트도 함께 확인한다. 정적 모드나 동작 파일이 늦는 경우에도 도감·다음 알·홈 선택은 즉시 사용 가능하다.
- 웹 빌드 및 195개 테스트 통과. 공식 데스크톱 엔진과 가상 샘플의 루트 화면에서 모바일 Chromium으로 학습부터 도감까지 320·390px, 카드 글씨 175%, 어두운 테마·동작 줄이기·전자잉크, 2·4버튼, 왕관과 저장·재진입을 확인했다. 정적 모드에서 동작 파일 요청은 0건이었다.
- 390×844 Chromium DPR 1 환경에서 709ba4c / 첫 UI 패스 / 채택한 후보 순으로 각 12회 측정했다. 둘째 터치부터 친구 표시까지 중앙값은 413.4 / 396.1 / 227.8ms, 부화 중 50ms 초과 프레임 간격은 14 / 14 / 0회였다. 진입 추가 검증을 포함한 18회 기준 첫 UI 패스보다 콜드 홈은 14.0ms 빨랐고 첫 문제는 11.8ms 늦었다. 반복 반짝임을 제거하고 디코딩을 조정한 대안은 12회 재검증에서 콜드 홈 지연과 긴 프레임이 관찰되어 채택하지 않았다. 실제 Android WebView, 기기별 터치·잔상과 소비 전력은 미검증이다.

## 2026-12-12 · 로컬 UI 수정

- 기준은 `work`의 `709ba4c` (화면 2.0.46)이다. 시작 시 로컬의 `origin/main`과 같았고 미커밋 변경은 없었다. 이 작업은 외부 연결이나 커밋·배포 없이 작업 트리에 남겼다.
- 모바일 홈의 장수는 모든 덱의 현재 대기 합계이고 시작 버튼은 `pickHeroDeck`의 대상 덱만 연다. 주간 기록을 시작 버튼 아래로 옮겼다. 복습의 알 버튼은 홈과 같은 크기지만 닫으면 학습으로 돌아온다. 완료 화면은 세션과 당일 통계를 먼저 표시한다.
- `web`에서 빌드 성공, 테스트 194개 통과. 임시 샘플과 데스크톱 엔진으로 실제 앱 진입점부터 Chromium 터치 화면 320·390px, 카드 글씨 175%, 어두움·전자잉크·동작 줄이기, 여러 덱, 긴 카드, 2·4버튼을 검증했다. 공개·평가 전환 후 버튼과 카드 영역이 움직이지 않고, 도감에서 타이머가 멈추며, 수집과 홈 선택이 새로고침 후 유지됐다. Android 실기기는 미확인이다.

## 직전 2.0.46 작업

2026-12-12에 `work` 브랜치에서 알 깨기와 도감을 개선했다. 작업 전 로컬 변경은 없었다. 기준 커밋 [d456a130aba8](https://github.com/ggumtak/myAmgi/commit/d456a130aba88c2299740cb646acae4fa1d8fa75)는 GitHub `main`과 일치했다. 알림·맞춤 학습은 [빌드 44](https://github.com/ggumtak/myAmgi/releases/tag/latest), 타이머는 화면 버전 2.0.45에 들어 있다. 이번 변경은 웹과 문서에 한정하며 [빌드 기록](https://github.com/ggumtak/myAmgi/actions/workflows/build.yml)과 [자동 업데이트 파일](https://github.com/ggumtak/myAmgi/releases/tag/update-files)에서 배포 결과를 확인한다.

## 유지할 동작

- Pro에서 ‘다시’를 포함한 실제 채점을 센다. FSRS에는 관여하지 않는다. 첫 정산에서 `room.start`를 고정한다. 통계를 읽지 못하면 정산을 보류한다.
- 기존 기기에서 처음 전환할 때 최근 24시간의 채점이나 가장 최근 학습일의 기록을 일할 분량으로 한 번 반영한다. 이미 지급한 콩을 다시 지급하거나 같은 채점을 두 번 세지 않는다. 보관 파일을 가져오거나 컬렉션을 교체할 때 이 전환 혜택을 반복하지 않는다.
- `profile.snapshot`과 `profile.commit` 사이에 저장 버전과 컬렉션 교체 여부를 검사한다. `room.wallet`은 전환이 끝난 뒤 같은 쓰기에서 제거한다. `room.ledger`를 직접 편집하거나 예전 화면으로 되돌려 복구하지 않는다. 수입과 구매는 `studyGame.ts`의 대기열을 거친다.
- 일반 알은 3톡, 황금알은 7톡, 여러 개는 ‘모두 열기’로 연다. 정산과 개봉은 한 경로로 직렬화한다. `friends.hatched`, `friends.draws`, 개봉 학습일 기준의 `friends.album`, 표시용 `friends.today`를 함께 저장한다. `friends.home`을 유지하고 예전 `friends.day`와 `friends.opened`는 복구용으로 읽기만 한다.
- [Blender 제작 안내](web/art/friends/README.md)에 원본과 WebP 재생성 명령이 있다. 친구 이미지는 `web/public/friends/`에 있다. 옷을 입으면 본체와 옷을 한 요소로 움직인다.
- 하루는 Anki의 `rolloverHour`를 기준으로 나뉜다. `dailyReviews.ts`는 채점 직후 표시를 갱신한다. 동기화, 되돌리기, 학습 종료 후에는 Anki의 통계를 다시 불러온다. 연속 일수와 배지는 최근 1년 기록을 사용한다.
- `cardTimer.ts`에서 질문 표시 후 활성 시간만 누적한다. `handleShowAnswer` 진입 즉시 `freezeOnReveal()`을 호출한다. 정답 비교, 정답 읽기, 채점 대기를 포함하지 않는다. 새 문제가 나와야 `reset()`으로 해제된다. `stopTimerOnAnswer`는 다른 Anki 앱과의 동기화에만 쓰고 `showTimer`는 표시만 제어한다. 통계와 세션 평균에만 최대 기록 시간을 적용한다. 필터 덱은 `originalDeckId`에서 설정을 읽는다.
- 사용자는 4초 이상이면 직접 ‘다시’를 누른다. 카드와 완료 화면 모두 초 미만은 버린다. 3,999.99ms에서 3초, 4,000ms부터 4초로 표시한다. 4초 강조는 자동 공개나 채점과 분리한다. 사용자가 별도로 켠 답변 시간 알림과 자동 공개는 유지한다.
- 세 진입점이 `CustomStudySheet.tsx`를 함께 사용한다. 추가 한도는 현재 대기 카드와 하위 덱을 고려한다. 일정 그대로 다시 풀기는 Anki의 `CRAM_KIND_ALL`을 사용한다. 원래 덱이 비어 있거나 덱 트리에서 사라졌을 때 `deck:filtered`로 진행 중인 세션을 찾는다.
- 기기 알림은 Android 전용이다. 기본적으로 꺼져 있고 처음 켜면 기기 시각 20시로 설정된다. 발송 직전에 이 기기의 Anki 기록과 대기 수를 읽는다. 네트워크 요청은 없다. 두 시간 이상 늦어진 알림은 건너뛴다. 기존 APK와 데스크톱은 `info.studyReminders`로 새 설정을 숨긴다. 알림을 제공하려면 새 APK가 필요하다.

## 재검증

```sh
export UI_NATIVE_BUILD="${UI_NATIVE_BUILD:-${BUILD_NUMBER:?BUILD_NUMBER 필요}}"
./gradlew :desktop:installDist :core:test
(cd web && npm ci && npm run build && npm test)
./gradlew :app:testProDebugUnitTest :app:assembleProDebug
python3 -m unittest -v tools/test_tools.py
```

전체 빌드에서는 `BUILD_NUMBER`에 새 APK 번호를 지정한다. 화면만 검증할 때는 `UI_NATIVE_BUILD`에 저장 규약이 일치하는 배포 APK의 번호를 별도로 지정한다. 웹 통합 테스트에는 데스크톱 배포본이 필요하다. Windows에서 상위 폴더 읽기가 제한되면 `npm test -- --configLoader native`와 `npm run build -- --configLoader native`를 쓴다. Pro APK는 `web/dist`를 사용한다. `python3 tools/ui_bundles.py "$BUILD_NUMBER" ota`로 ZIP과 메타데이터를 확인한다.

| 항목 | 결과 |
| --- | --- |
| 웹 | 화면 빌드 성공. 22개 파일, 194개 통과. 실제 엔진을 사용하는 통합 테스트 15개를 포함한다. |
| 친구 도감 | Blender에서 19개 장면을 다시 열고 15개 애니메이션의 키프레임을 확인했다. Chromium·데스크톱 엔진에서 기본 6종과 왕관 6종, 인사, 홈 설정과 해제, 재실행, 빠른 두 번 탭, 동작 줄이기를 확인했다. |
| 타이머 (2.0.45) | Chromium과 샘플 컬렉션에서 밝음·어두움·전자잉크, 버튼·카드 탭·스페이스바, 2버튼·4버튼, 표시 끔, 자동 공개, 설정·도감·앱 숨김 시 일시 정지를 확인했다. 3,999.99ms와 4,000ms의 기록은 각각 3,999ms와 4,000ms였고 주관식 답 비교를 지연시켜도 3,983ms 기록과 완료 화면의 3초 표시는 유지됐다. |
| 코어 | 54개 통과 |
| Android | Pro 44개 통과, 2개 건너뜀. Android 코드가 그대로여서 Gradle이 기존 테스트 결과를 재사용했다. 별도 한자 앱 소스와 APK를 비교하는 기존 두 테스트가 해당한다. |
| 배포 도구 | 8개 통과 |
| APK | Pro 디버그 APK 빌드 성공. 33개의 친구 이미지를 포함한 내장 웹 파일 64개가 웹 빌드와 바이트 단위로 일치했다. |
| 브라우저 | 샘플 컬렉션에서 첫 노트 작성, 채점과 되돌리기, 중단한 맞춤 학습 재개, 친구 여섯 마리 수집, 타이머 중단·재개를 확인했다. 알림 권한 응답은 모의했다. |

## 실제 기기에서 남은 확인

- Android 13 이상에서 처음 알림을 허용하거나 거절한 후 설정으로 돌아와 변경 사항이 반영되는지 확인한다. 절전, 재부팅, 시각 변경 후 발송과 알림 탭 동작도 확인한다. 기기 제조사의 절전 정책에 따라 발송이 늦어질 수 있다.
- Android에서 첫 애니메이션의 부드러움과 메모리 사용량, 흑백 테마에서의 가독성을 확인한다.
- 별도 한자 앱이 있는 환경에서는 `HANJA_REPO`를 지정해 두 비교 테스트를 돌릴 수 있다. 빌드 중 Vite의 큰 번들 안내와 Gradle 버전 경고가 있었다. 현재 작업 환경에는 Android Platform-Tools와 실기기가 없다.
