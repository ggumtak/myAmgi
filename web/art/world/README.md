# 창가 책방 제작과 검증

일반 기기의 Pro에서 **동물키우기**를 열면 책방으로 들어간다. 앱은 `web/src/game/world/`를 사용한다. `web/proof/`는 별도로 빌드한 검증 페이지, 합성 학습 기록과 측정 코드다. 검증 결과는 모두 저장소 루트의 `.proof/`에 남긴다. 개인 자료나 설치된 앱을 연결하지 않는다.

## 모형과 그림 만들기

Blender 4.3.2, gltfpack 1.3과 Khronos glTF Validator의 실행 파일을 각각 `BLENDER`, `GLTFPACK`, `GLTF_VALIDATOR`에 지정한다. 저장소 루트에서 실행한다. 내보내기에는 `--pack`, `--validator`로 직접 경로를 넘겨도 된다.

```powershell
New-Item -ItemType Directory -Force .proof | Out-Null
$env:OPTIX_CACHE_PATH = (Resolve-Path .proof).Path
$env:CYCLES_DEVICE = 'optix'
foreach ($job in @('figure','kit','poses','room','furnish','buttons','registration')) {
  $samples = @{figure=224; kit=128; poses=128; room=128; furnish=128; buttons=96; registration=96}[$job]
  & $env:BLENDER -b --factory-startup --python-exit-code 1 -P web/art/world/export.py -- --device $env:CYCLES_DEVICE --samples $samples $job
  if ($LASTEXITCODE -ne 0) { throw $job }
}
```

- OptiX를 쓰지 않으면 `cpu`를 지정한다. 같은 샘플 수로 한 번에 만들 때는 작업 이름으로 `all`을 쓴다. `--cast`로 개별 모형을 지정할 수 있다. 중간 파일과 검증 결과는 `.proof/studio`, 앱에서 쓰는 파일은 `web/src/game/world/assets`에 생긴다. 경로는 `--work`, `--out`으로 바꾼다. `--reuse`는 원본 자세와 그림이 바뀌지 않았을 때만 쓴다.
- `rig.py`에서 [원본 조형](../friends/README.md)의 관절을 연결한다. `motion.py`는 호흡과 손길에 대한 반응, 책을 나르는 걸음과 재주를 만든다. `mesh.py`는 실루엣과 곡률에 따라 발, 날개, 장식의 면 수를 배분하고 같은 관절에 완전히 가려지는 면을 뺀다.
- `parts.py`에서 같은 관절 위의 조각을 고르고 `surfaces.py`에서 원본 치수로 겹친 볼과 무늬를 하나로 잇는다. 색이 바뀌는 부분은 경계에 놓인 정점과 법선을 공유한다. 손발과 귀는 따로 조명을 굽는다. 몸통과 어깨는 주변 부위를 보이게 한 번, 숨기고 한 번 구워 부드러운 그늘만 남긴다. UV를 나눈 곳은 양쪽의 조명값을 맞춘다.
- `figure.py`에서 색상별로 Cycles 조명과 접촉 음영을 굽고 색 보정값을 정점에 담는다. `kit.py`는 옷의 부착 위치와 크기를 원본 조형에서 재서 하나의 모형 묶음과 맞춤 표를 만든다. `poses.py`는 같은 관절로 사선과 동작을 그린다. 가려지는 곳은 비우고 옷을 따로 그린다. 정면은 기존 그림을 재사용한다. 배율과 순서를 바꾸면 `visual/portraits.ts`도 확인한다.
- 각도나 자세를 수정하면 `registration`도 다시 실행한다. `registration.py`에서 눈과 발 위치를 투영해 비교용 기준점과 `centers.json`을 만든다. 그림 화면은 이 위치를 맞춰 가며 사선으로 돌린다.
- `nook.py`, `props.py`에서 만든 공간과 소품을 `room.py`, `furnish.py`에서 내보낸다. 카메라가 고정된 부분은 그림과 투영용 배경을 공유한다. 그림 화면에서도 따로 놓는 물건과 책은 각도와 모양을 바꿀 수 있다.
- `export.py`는 원본과 압축된 glTF를 모두 검사한다. 공식 검사기가 압축 스트림을 전부 풀지 못하므로 `assets.test.js`에서 실제 정점, 관절, 옷과 동작을 확인하고 Chrome에서도 모형을 그린다. 여우 꼬리는 색이 다른 두 부분의 경계에서 위치와 법선까지 일치하는지 보고 닫힌 곡면이 하나인지 검사한다.

## 로컬 확인

저장소에 설치한 웹 의존성과 로컬 Chrome을 사용한다. 빌드 번호는 비교하려는 버전과 맞춘다. 아래 예시는 APK와 화면을 함께 빌드하는 경우다. 화면만 빌드할 때는 `UI_NATIVE_BUILD`에 저장 규약이 같은 배포 APK의 번호를 지정한다. 기준판은 로컬에 있는 Git 객체를 읽어 임시 폴더에서 빌드한다. 다른 작업 트리나 인덱스에는 쓰지 않는다.

```powershell
$env:BUILD_NUMBER = Read-Host '검증할 UI 빌드 번호'
$env:UI_NATIVE_BUILD = $env:BUILD_NUMBER
python web/proof/baseline.py origin/main
Push-Location web
node node_modules/typescript/bin/tsc -b --force
npm.cmd --offline run build:pro -- --configLoader native
npm.cmd --offline run build:comet -- --configLoader native
Pop-Location
python tools/ui_bundles.py $env:BUILD_NUMBER ota
python -m unittest tools.test_tools
node web/proof/measure.mjs --pictures
node web/proof/preview.mjs mid
```

미리보기는 터미널에 표시된 로컬 주소에서 연다. 인수를 빼면 새 기록으로 시작한다. Ctrl+C로 닫으면 바꾼 내용은 사라진다. `--pictures`는 실제 Pro 빌드를 돌려 합성 기록과 화면을 만든다. 크기와 테마별 결과는 `rooms/`, 휴대폰 묶음은 `tab.png`, 넓은 화면은 `wide.png`다.

## 측정

다른 측정과 동시에 돌리지 않는다. 기본 검사는 두 웹 빌드와 ZIP, 기준판이 필요하다. 기준판 APK는 `.proof/main/Pro.apk`, `.proof/main/Comet.apk`에, 비교할 같은 조건의 두 APK는 `dist`에 둔다. APK가 있으면 `python tools/ui_bundles.py $env:BUILD_NUMBER apk`로 전체 파일과 내장 UI를 확인한다. 앱에 포함된 UI가 측정한 웹 파일과 다르거나 APK가 없으면 크기 비교에서 제외한다.

```powershell
node web/proof/cast.mjs --plates --inspect
node web/proof/measure.mjs
node web/proof/transfer.mjs
node web/proof/measure.mjs --soak
node web/proof/report.mjs
```

- `cast.mjs`가 원본 Cycles, 입체 모형과 그림의 윤곽, 눈·코·입, 반짝임, 색 차이와 접지를 검사한다. 옷이 움직이는 관절을 따라가는지도 확인한다. 중간 원본이 없으면 앞서 지정한 Blender 경로가 필요하다. `cast.png`, `motions30.png`, `wardrobe.png`, `illustrated.png`와 착용 동작 비교용 `dressed.png`, `paper.png`를 확대해 눈으로도 확인한다.
- 얼굴 안의 가는 선은 512픽셀 정면에서 따로 검사한다. 원본의 눈과 볼 위치를 기준으로 네 방향의 밝기와 색 변화를 살핀다. 주변 4픽셀 안에 원래 있던 경계를 제외하고 색 변화가 8단계 이상 더 큰 화소를 센다. 한 덩어리가 20픽셀 이상이거나 한 얼굴의 합이 32픽셀 이상이면 실패한다. 매끈한 부분에 새로 생긴 투명한 구멍은 한 화소라도 허용하지 않는다. 위치와 크기는 `colors.json`에 남는다.
- `--inspect`로 만든 `faces.png`와 나눠 담은 `faces-1.png` 등의 얼굴을 두 색상 모두 확인한다. `angles/`에서 정면, 양쪽 사선, 뒷모습과 동작 중 손발까지 살핀다. 각 장면에서 512픽셀 기준으로 본체와 떨어진 덩어리가 16픽셀 이상이어도 실패한다.
- 손발은 같은 자세에서 조명을 넣은 모습과 표면을 구분한 그림을 따로 그린다. 무늬가 다르거나 서로 떨어진 부분은 비교하지 않는다. 같은 표면 안에서 약 5픽셀 떨어진 여덟 이웃보다 모두 14단계 이상 어두운 점이 있으면 실패한다. 손발을 확인할 수 없는 장면도 통과시키지 않는다.
- 이전 파일과 비교하려면 압축한 모형 묶음을 `.proof/` 아래에 두고 `--models` 뒤에 그 폴더 경로를 준다. 결과는 `.proof/control/`에 따로 저장된다.
- `measure.mjs`는 설치된 Chrome의 새 컨텍스트에서 실제 학습 화면을 연다. 합성 카드 학습, 방문, 저장, 재시도, 책 배달과 복습 복귀를 확인한다. 프레임 요청, 그리기 호출, 삼각형 수, 올린 텍스처의 크기와 해제를 브라우저 API에서 관찰한다. 기준판과 같은 카드로 채점부터 다음 문제까지 시간을 번갈아 잰다. 결과는 `metrics.json`에 쓴다.
- `transfer.mjs`는 그때 저장한 합성 기록을 실제 코어의 오프라인 이전 필터와 교체 규칙에 왕복시킨다. JDK 21과 로컬 Gradle 캐시의 Kotlin 컴파일러 및 직렬화 라이브러리를 사용한다.
- `--soak`은 정지 그림, 놀이, 유휴 구간을 이어서 측정한다. `report.mjs`가 같은 빌드의 결과를 `metrics.md`로 요약한다. CPU 4배 감속은 데스크톱 근사치다. 실제 Android WebView에서 프로세스 메모리, 저장 지연, 전력과 발열을 따로 확인해야 한다.
