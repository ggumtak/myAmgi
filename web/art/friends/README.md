# 오늘의 친구 · Blender 아트

Blender 4.3.2에서 모델, 조명, 카메라와 키프레임을 만든다. Cycles와 Blender 내장 Python의 `bpy`, `numpy`만 쓴다. 웹과 앱 빌드는 [배포용 WebP](../../public/friends)를 그대로 복사한다.

[목록](friends.json)의 키가 영문 파일명이다. 원본 6종과 등급별 추가 24종의 한글 이름, 옷 5종이 들어 있다. 아트 제작과 검사에는 앱의 친구 목록을 가져오지 않는다.

원래 여섯 친구는 토끼 모찌(`bunny`), 곰 호두(`bear`), 고양이 보리(`cat`), 개구리 콩이(`frog`), 여우 단풍(`fox`), 펭귄 포포(`penguin`)다. 왕관을 쓴 모습은 기본 모습과 털색도 다르다.

| 용도 | 파일명 | 크기 | 수 |
| --- | --- | --- | ---: |
| 기본과 왕관 | `NAME.webp`, `NAME-star.webp` | 512×512 | 60 |
| 두 모습의 인사 | `NAME-wave.webp`, `NAME-star-wave.webp` | 1120×896 | 60 |
| 기본 모습에 맞춘 옷 | `NAME-wear-{ribbon,scarf,hat,cape,wings}.webp` | 512×512 | 150 |
| 새싹 친구 | `reader`, `cheer`와 각각의 `-wave` | 정지 512×512, 동작 960×768 | 4 |
| 알과 껍질 | `egg`, `cracked`, `split-wave` | 정지 480×480, 동작 1440×1152 | 3 |
| 무대 | `garden`, `night` | 1100×440 | 2 |

옷은 **기본 정지 이미지 위에 같은 크기와 좌표로 한 장** 겹친다. 투명 여백을 자르면 위치가 어긋난다. 옷에는 인사와 왕관용 프레임이 없으므로 두 모습에는 기본 옷 레이어를 쓰지 않는다. 인사는 왼쪽 위부터 오른쪽으로 5칸씩 4행, 총 20프레임이다. 동물은 한 칸이 224×224이고 첫 장과 마지막 장은 정지 자세다. 흑백 테마와 동작 줄이기에서는 정지만 쓴다.

`FriendArt.tsx`는 정지를 먼저 보여 주고 아틀라스를 불러오면 `figures.css`의 `amgi-pose`로 1초간 한 번 재생한다. `HatchFriends.tsx`는 동작이 켜진 작은 화면에서 첫 터치 후 껍질을 준비한다. 저장에 성공하면 480ms에 걸쳐 열고 착지한 뒤 인사를 보여 준다. 흑백 테마에서는 무대도 요청하지 않는다.

## 다시 만들기

저장소 루트에서 아래 PowerShell 함수를 한 번 정의한다. 다른 환경에서는 같은 인자를 `blender -b --factory-startup --python-exit-code 1 -P web/art/friends/model.py --` 뒤에 붙인다. `--device`의 기본값은 `cpu`다. NVIDIA OptiX 장치가 없으면 예시의 `optix`를 `cpu`로 바꾼다. OptiX를 명시했는데 장치가 없으면 오류를 출력한다.

```powershell
$Blender = 'C:\Users\percy\blender\blender-4.3.2-windows-x64\blender.exe'
function Invoke-FriendStudio {
    param([string]$ScriptName)
    & $Blender -b --factory-startup --python-exit-code 1 -P "web/art/friends/$ScriptName.py" -- @args
    if ($LASTEXITCODE -ne 0) { throw "Blender failed ($ScriptName)" }
}
```

### 1. 작은 시안 확인

기본 실행은 추가 24종의 기본·왕관 48장을 만든다. `--motion`은 같은 48가지 모습의 인사를, `--wear`는 기존 6종을 포함한 30종의 옷을 만든다. 중간 PNG와 선택적으로 저장한 `.blend`는 모두 `.render/`에 둔다. 제작 도구가 이 폴더 안에 로컬 Git 제외 파일을 만든다.

```powershell
Invoke-FriendStudio model --out .render/proof/hi --size 256 --samples 12
Invoke-FriendStudio model --out .render/proof/motion --motion --size 152 --samples 4
Invoke-FriendStudio model --out .render/proof/wear --wear --size 256 --samples 12
Invoke-FriendStudio proof --preview .render/proof --out .render/proof
```

`.render/proof/contact-*.png`에서 128px 실루엣, 이목구비, 인사와 착용 위치를 본다. 한 종을 수정할 때는 렌더 명령 끝에 `puppy puppy-star`처럼 필요한 이름만 붙인다. 옷은 `--wear puppy`로 5장을 한꺼번에, `puppy-wear-hat`으로 한 장을 만든다.

### 2. 최종 렌더와 WebP 압축

```powershell
Invoke-FriendStudio model --device optix --out .render/final/hi --size 512 --samples 96 --denoise
Invoke-FriendStudio model --device optix --out .render/final/motion --motion --size 336 --samples 32 --denoise
Invoke-FriendStudio model --device optix --out .render/final/wear --wear --size 512 --samples 80 --denoise
Invoke-FriendStudio model --device optix --out .render/final/shadow --shadow --size 512 --samples 64 --denoise
Invoke-FriendStudio pack --work .render/final --out web/public/friends
Invoke-FriendStudio proof --source web/public/friends --out .render
```

- [모델](model.py)은 기존 몸체, 재질, 조명, 눈과 발을 [studio.py](studio.py)에서 공유한다. 추가 동물의 조형은 [animals.py](animals.py), 곡면 무늬와 꼬리 등 공용 부품은 [sculpt.py](sculpt.py)에 있다. `--save`를 동물 렌더에 붙이면 키프레임이 들어 있는 편집용 Blender 파일을 함께 저장한다.
- [옷](wardrobe.py)은 1프레임의 본체를 Cycles 홀드아웃으로 설정한다. 귀나 털에 고정하는 핀과 목 높이는 `FIT`에서 조정한다. 망토와 날개의 가림은 동일한 카메라에서 실제 꼬리·몸체·머리로 계산한다.
- `--shadow`는 맨몸 한 장과 리본·목도리·모자의 그림자가 드리운 본체 세 장을 종마다 따로 렌더한다. 옷은 카메라에 보이지 않게 한다. 두 장의 밝기 차이로 옷 근처의 접촉 그림자만 추출해 옷 밑에 합성한다. 망토와 날개에는 그림자 레이어를 더하지 않는다. 한 종을 수정한 뒤에는 `--wear`와 `--shadow` 양쪽에 같은 이름을 지정한다.
- [pack.py](pack.py)는 신규 정지 48장, 인사 아틀라스 48장, 옷 150장만 쓴다. `--only hi motion` 또는 `--only wear`로 범위를 제한하고 `--names puppy otter`처럼 종을 고를 수 있다. [images.py](images.py)는 RGB에 알파를 먼저 곱한 뒤 픽셀 면적에 따라 축소한다. 애니메이션 경계의 알파만 52단계(0부터 255까지 5씩)로 양자화한다. Blender의 WebP 품질은 정지와 옷 91, 동작 81이다.
- [proof.py](proof.py)는 WebP를 다시 열어 128px 실루엣이 거의 같은 쌍과 왕관만 바뀐 모습을 찾는다. 가장자리와 첫·끝 자세를 확인하고 연속 프레임의 실루엣을 비교한다. 망토와 날개가 불투명한 본체를 덮는지, 양옆에 충분히 보이는지도 검사한다. `contact-base.png`, `contact-star.png`, `contact-128.png`, `contact-silhouette.png`, `contact-wave-*.png`, `contact-wear.png`와 옷별 모음을 직접 검토한다.

`--save`로 저장한 장면은 Blender에서 숫자 키패드 0으로 카메라를 보고 스페이스바로 동작을 확인한다. 다시 렌더할 때 수정이 유지되도록 생성 스크립트에도 반영한다.

같은 PNG로 `pack.py`를 두 번 실행해 신규 WebP 246장의 바이트가 일치하는 것을 확인했다. 장면부터 다시 렌더하면 GPU 계산에 따라 일부 색상 값이 달라질 수 있다. 같은 RTX 4060 Ti에서 10장을 재검사했을 때 알파는 같았고 RGB 차이는 최대 1/255였다.

### 3. 앱용 파일 검사

```powershell
Push-Location web
npm test -- assets.test.js hatching.test.ts
npm run build
Pop-Location
```

Windows 샌드박스에서 Vite가 상위 폴더를 읽지 못하면 Node 24에서 `npm.cmd --offline test -- --configLoader native assets.test.js hatching.test.ts`와 `npm.cmd --offline run build -- --configLoader native`를 쓸 수 있다.

[assets.test.js](assets.test.js)는 279개 파일의 이름과 WebP 헤더, 투명도, 해상도, 원본 33개의 SHA-256, 용량을 검사한다. 기존 33개 합계는 2,900,000바이트 미만, 무대 두 장과 알·껍질·한 모습의 정지 및 인사는 450,000바이트 미만이다. 추가 동물 네 파일의 종당 평균은 260,000바이트 이하, 옷 한 장은 25,000바이트 미만, 전체는 12,000,000바이트 이하다.

## 원본 비교용 재렌더

원래 33개 WebP는 저장소에 있는 파일을 보존한다. 예전 장면을 확인할 때만 별도 경로에서 다음을 실행한다. 압축기가 바뀌었으므로 재출력한 바이트는 달라질 수 있다. `--legacy`는 배포 폴더에 쓰지 못한다.

```powershell
$originals = 'bunny','bear','cat','frog','fox','penguin','reader','cheer',
             'bunny-star','bear-star','cat-star','frog-star','fox-star','penguin-star'
Invoke-FriendStudio model --out .render/archive/hi --size 512 --samples 96 @originals
Invoke-FriendStudio model --out .render/archive/hi --size 480 --samples 64 egg cracked split
Invoke-FriendStudio model --out .render/archive/hi --size 1100 --samples 80 garden night
Invoke-FriendStudio model --out .render/archive/motion --motion --size 288 --samples 22 @originals
Invoke-FriendStudio model --out .render/archive/motion --motion --size 352 --samples 16 split
Invoke-FriendStudio pack --legacy --work .render/archive --out .render/archive/webp
```

껍질이 벌어지는 `split`은 정지 장면보다 1.75배 넓은 카메라를 쓴다. 새싹 친구의 동작 한 칸은 192px, 껍질은 288px이다. 무대는 높이를 기준으로 중앙에 맞추고 양옆 여백을 잘라 쓴다.
