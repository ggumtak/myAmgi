# 창가 책방 개발용 장면

저장소 루트에서 다음 명령을 실행하고 터미널에 표시되는 로컬 주소를 연다. 소스나 그림을 수정했으면 Ctrl+C로 닫고 다시 실행한다.

```powershell
node web/proof/preview.mjs
```

- 아기용을 누르면 웃고, 좌우로 쓸면 몸을 돌린다. 조명을 두 자리 사이로 끌거나 눌러 옮긴다. 책을 누르면 반대쪽으로 가져간다. 무대 아래 버튼으로 같은 동작을 할 수 있다.
- `?flat`은 그림 화면, `?low`는 저사양 설정, `?theme=dark`는 어두운 테마로 연다. 기기에서 동작 줄이기를 켜면 이동 결과를 즉시 보여 준다.
- 화면을 닫으면 상태를 버린다. 계정, 저장소, 학습 기록, 보상, 환경 설정과 연결하지 않는다. 앱의 탭이나 배포용 진입점에서는 불러오지 않는다.

## 그림과 모형 만들기

Blender 4.3.2, gltfpack 1.3과 Khronos glTF Validator의 실행 파일을 각각 `BLENDER`, `GLTFPACK`, `GLTF_VALIDATOR`에 지정한다. 내보내기 도구에 `--pack`, `--validator`로 직접 경로를 넘겨도 된다. 원본은 `web/art/friends`에서 읽기만 한다.

```powershell
New-Item -ItemType Directory -Force .proof | Out-Null
$env:OPTIX_CACHE_PATH = (Resolve-Path .proof).Path
$env:CYCLES_DEVICE = 'optix'
foreach ($job in @('figure', 'room', 'poses', 'buttons')) {
  $samples = @{ figure=256; room=160; poses=128; buttons=96 }[$job]
  & $env:BLENDER -b --factory-startup --python-exit-code 1 -P web/art/world/export.py -- --device $env:CYCLES_DEVICE --samples $samples $job
  if ($LASTEXITCODE -ne 0) { throw $job }
}
```

OptiX를 쓰지 않는 환경에서는 `cpu`를 선택한다. 같은 샘플 수로 한 번에 만들려면 작업 이름으로 `all`을 쓴다. 중간 파일과 검증 결과는 `.proof/art`, 앱에서 사용할 파일은 `web/src/game/world/assets`에 생긴다. 경로를 바꾸려면 `--work`, `--out`을 지정한다.

- `rig.py`에서 원래 조형과 옷 맞춤 정보를 불러와 관절, 눈꺼풀과 장식 위치를 정한다. 아기용의 날개와 덧날개는 서로 다른 관절에 붙인다.
- `mesh.py`는 실루엣에 따라 꼭짓점을 줄인다. 날개 뼈대와 입꼬리는 둥근 마개까지 한 곡면으로 만든다. 같은 관절 안에 완전히 가려지는 면을 걸러 내고 곡면을 펼친 뒤 UV 섬 사이에 여백을 둔다.
- `figure.py`에서 두 색상표를 정점에 저장한다. Cycles의 직접광, 간접광, 접촉부 가림을 나눠 굽고 가장자리를 채운 뒤 하나의 sRGB 텍스처로 합친다. 반사광과 눈의 반짝임은 입체 화면에서 보완한다.
- `nook.py`와 `props.py`로 만든 공간과 소품을 `room.py`에서 내보낸다. 고정 카메라용 배경은 그림 화면과 입체 공간의 투영 텍스처가 공유한다. 조명과 책은 별도 모형이다. 책은 기울기에 따라 표지 그림과 정점 조명을 섞는다.
- `poses.py`는 같은 관절로 돌려 본 모습과 동작을 렌더링한다. 옷 아래 가려지는 부분은 홀드아웃으로 비운다. 정면은 기존 그림을 재사용한다. 회전 그림은 두 칸, 반응과 운반 그림은 각각 3열 2행이며 필요한 동작만 읽는다. 그림의 배율과 순서를 바꾸면 `visual/FlatView.ts`와 `paths.ts`의 배치도 맞춘다.
- 모든 동작은 0초부터 시작한다. `export.py`에서 기본 자세와 모든 프레임이 일치하는 트랙을 압축 전에 제외한다. 책을 잡는 앞발처럼 기본 자세와 다른 고정 동작은 보존한다.
- glTF 원본과 압축본을 모두 검사한다. 기본 검사기가 압축 스트림 전체를 읽지 못하므로 `assets.test.js`에서 실제 메시와 관절 데이터를 풀어 확인하고 Chrome에서 GLB를 그린다.

## 실행 구조

`web/src/game/world/View.tsx`에서 상태를 소유한다. `commands.ts`가 한 번만 목적지를 확정하고 `paths.ts`는 시점별 자세를 계산한다. 두 화면 모두 같은 위치와 명령을 사용한다. 회전 중 입체 화면은 연속 각도를 쓰고 그림 화면은 정면과 양쪽 사선 중에서 고른다.

`visual/lifecycle.ts`는 먼저 그림을 표시하고 WebGL 2를 확인한 뒤 입체 화면을 가져온다. 표시가 끝나면 다음 프레임을 예약하지 않는다. 컨텍스트를 잃으면 같은 상태로 그림을 이어 그리고 사용자가 재시도할 때만 입체 화면을 복구한다. 백그라운드 전환과 종료 시 디코딩, 포인터, 프레임, 모형과 그래픽 자원을 정리한다.

## 검증

저장소 루트에서 실행한다. 배포용 두 빌드와 검사용 묶음을 먼저 만든다. Windows에서는 `ankiRpc.test.ts`를 제외한다. 아래는 기본 빌드 번호를 쓰는 예다.

```powershell
Push-Location web
node node_modules/typescript/bin/tsc -b
npm.cmd --offline test -- --configLoader native --exclude '**/ankiRpc.test.ts'
npm.cmd --offline run build:pro -- --configLoader native
npm.cmd --offline run build:comet -- --configLoader native
Pop-Location
python -m unittest -v tools/test_tools.py
python tools/ui_bundles.py 1 ota
node web/proof/measure.mjs
```

- 설치된 Chrome을 Playwright의 `channel: 'chrome'`으로 실행한다. 검사용 빌드, 로컬 HTTP 서버, 합성 카드와 응답은 배포 파일에 들어가지 않는다. 검사가 끝나면 서버와 브라우저를 닫는다.
- `.proof/baseline`과 `.proof/baseline-comet`에 변경 전의 두 빌드가 있으면 파일별로 대조한다. 기준본이 없으면 동일 배포본에서 방을 열지 않은 세션을 대조군으로 쓴다. 증분 ZIP은 기존 배포 경로에 바이트가 같은 파일만 제외하고 개발용 진입점과 React까지 포함한다.
- `.proof/metrics.json`에 새 브라우저 컨텍스트와 재진입 각 24회, 화면 전환 30회, 자원 해제, 요청, 프레임과 파일 크기를 기록한다. 그릴 준비가 된 시점과 버튼 활성화 후 첫 화면 갱신 기회를 구분한다. GPU 텍스처 추정에는 밉맵과 관절 텍스처를 포함한다. 드라이버나 프레임 버퍼 할당량은 포함하지 않는다.
- 날개를 달고 밤으로 바꾼 뒤 책을 나르는 도중에 화면을 닫는 검사를 30회 반복한다. 종료 전후에 Chrome의 가비지 컬렉션을 실행한다. 문서에서 분리된 캔버스, 이미지 비트맵, WebGL 컨텍스트·텍스처·버퍼·프로그램을 세고 약한 참조로 three.js의 장면, 렌더러, 애니메이션 믹서, 스킨 메시와 골격의 해제를 확인한다.
- 종료할 때마다 프레임과 그래픽 자원을 확인한다. 5회마다 종료 직후와 화면이 정지한 뒤의 두 값을 모두 기록한다. Chrome이 마지막 버튼 묶음을 잠시 보관할 수 있어 190 ms 후부터 100 ms 동안 렌더링이 없는지 확인한 뒤 다시 수집한다. 이때 문서, DOM 노드 또는 이벤트 리스너 수가 준비 단계의 값보다 한 번이라도 많으면 실패한다.
- 실제 빌드의 학습 화면과 카드 프레임을 연다. Anki와 호스트는 메모리에서 응답하며 카드 프레임은 내장 HTML 표시 경로를 쓴다. 준비 채점 후 두 세션의 순서를 번갈아 바꾸며 각 400장씩 채점한다. 채점 버튼에서 다음 문제의 DOM 변경까지 재고 블록 단위로 재표집한다. 앱 진입 요청과 채점 중 요청을 분리한다.
- 중앙값이 1 ms 이상 또는 95백분위가 2 ms 이상 증가하면 첫 결과를 유지한 채 새 Chrome에서 준비 순서를 바꿔 세 번 더 측정한다. 방을 열지 않는 대조 실험도 한 번 진행한다. 최초 측정이나 합산 측정에서 신뢰구간이 지연을 뒷받침하거나 합산 결과가 조사 기준에 이르면 실패로 처리한다.
- `node web/proof/measure.mjs --pictures`로 비교용 그림을 다시 만들 수 있다. `.proof/source`에 원본이 없으면 `BLENDER`로 렌더링한다. `.proof/compare.png`는 같은 구도의 정면, `motions.png`는 같은 시점의 자세, `rooms.png`와 `rooms/`는 크기별 실제 화면이다. 원본 조형이 바뀌면 기존 기준 PNG도 다시 렌더링한다.
- 정면 256px에서 알파 128 이상인 마스크의 교집합과 합집합 비율, 눈과 얼굴 특징의 중심 거리, 고정 영역별 CIEDE2000 중앙값을 비교한다. 수치와 별도로 눈빛, 접지, 옷의 들뜸과 이음새를 확대해 확인한다.
- `contact.ts`는 세 방향에서 시작해 양쪽으로 책을 옮기는 동안 실제 관절에 연결된 발바닥의 최하점을 방의 카메라로 투영한다. 354 px 화면에서 지지하는 발과 그림자 중심의 수직 간격이 2 px를 넘거나 발이 그림자의 가로 범위를 벗어나면 실패한다.
- `node web/proof/measure.mjs --soak`은 정지 이미지 150초, 상호작용 300초, 방을 그대로 둔 상태 150초를 비교해 `.proof/soak.json`에 기록한다. CPU 값은 Chrome 렌더러와 GPU 프로세스의 누적 CPU 시간을 코어 하나 기준으로 환산한다.
- 전체 검사 후 `node web/proof/report.mjs`를 실행하면 `.proof/report.html`에서 화면 너비와 배경을 바꿔 가며 두 화면을 대조하고 측정값을 볼 수 있다. 개발용 빌드의 SHA-256과 Chrome 버전이 같은 10분 측정 파일이 있으면 그 결과도 표시한다.
- CPU 4배 감속은 데스크톱 근사치다. Android WebView의 실제 프레임, PSS, GPU 메모리, 전력과 발열은 기기에서 별도로 확인해야 한다.
