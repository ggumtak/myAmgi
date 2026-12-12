# 오늘의 친구 · Blender 원본과 앱용 이미지

`model.py`는 Blender 4.3.2에서 모델, 재질, 조명, 카메라와 키프레임을 생성한다. 외부 텍스처나 추가 애드온은 필요 없다. Cycles CPU 렌더를 사용한다. 완성한 WebP가 `web/public/friends`에 있으므로 일반 웹·앱 빌드에서는 Blender를 실행하지 않는다.

## 다시 렌더하기

Blender 4.3.2와 WebP를 지원하는 ImageMagick 7이 있는 환경에서 저장소 루트에서 다음 Bash 명령을 실행한다. 결과는 임시 경로에 보관하고 앱용 파일만 복사한다.

```bash
out="$(mktemp -d)"
studio() {
  blender -b --factory-startup -t 4 --python-exit-code 1 \
    -P web/art/friends/model.py -- "$@"
}
toys=(bunny bear cat frog fox penguin reader cheer
      bunny-star bear-star cat-star frog-star fox-star penguin-star)
studio --save --size 512 --samples 96 --out "$out/hi" "${toys[@]}"
studio --save --size 480 --samples 64 --out "$out/hi" egg cracked split
studio --save --size 1100 --samples 80 --out "$out/hi" garden night
studio --motion --size 288 --samples 22 --out "$out/motion" "${toys[@]}"
studio --motion --size 352 --samples 16 --out "$out/motion" split
web/art/friends/pack.sh "$out"
(cd web && npm test -- assets.test.js hatching.test.ts)
```

`$out/hi`에 생성한 각 `.blend`를 열어 편집할 수 있다. 동물과 새싹 친구, 알이 갈라지는 장면은 1~20프레임이다. 카메라 뷰는 숫자 키패드 0번이며 스페이스바로 동작을 확인한다. 수정한 내용을 다음 렌더에서도 유지하려면 생성 스크립트를 함께 갱신한다.

| 파일 이름 | 장면 |
| --- | --- |
| `bunny`, `bear`, `cat` | 토끼 모찌, 곰 호두, 고양이 보리 |
| `frog`, `fox`, `penguin` | 개구리 콩이, 여우 단풍, 펭귄 포포 |
| 각 동물의 `-star` 버전 | 털색이 다르고 보석 왕관을 쓴 모습 |
| `reader`, `cheer` | 책을 읽거나 별을 안은 새싹 친구 |
| `egg`, `cracked`, `split` | 알, 금이 간 알, 위아래 껍질이 분리되는 동작 |
| `garden`, `night` | 황동 고리와 별이 달린 받침대가 있는 낮과 밤 무대 |

## 앱에서 재생하기

- `pack.sh`는 20장을 가로 5칸, 세로 4칸의 투명 WebP 한 장으로 묶는다. `figures.css`의 `amgi-pose`가 왼쪽 위부터 한 칸씩 보여 준다. `split`은 껍질의 이동 공간까지 담기 위해 정지 장면보다 1.75배 넓은 카메라를 사용한다.
- 무대는 1100×440으로 렌더한다. 짧은 도감에도 고리의 비율을 유지하도록 높이를 기준으로 중앙에 맞추고 양옆의 여백을 잘라낸다. `pack.sh`는 동물 동작을 프레임당 224px, 작은 새싹 친구를 192px, 껍질을 288px로 줄인다. 알과 동물의 정지 이미지는 원본 해상도를 유지한다.
- `HatchFriends.tsx`는 첫 터치에서 껍질을 준비하고 저장 성공 후 480ms에 걸쳐 연다. 착지 후 인사 동작을 불러온다. 전자잉크 테마는 배경도 요청하지 않는다.
- `FriendArt.tsx`는 정지 이미지를 먼저 보여주고 동작 파일을 불러오면 한 차례 재생한 뒤 제거한다. 동작 줄이기와 전자잉크 테마에서는 정지 이미지만 쓴다.
- `assets.test.js`는 기본·왕관 모습의 이름, WebP 크기, 프레임 배치와 파일 누락을 검사한다. 해상도나 프레임 수를 바꾸면 테스트와 CSS도 함께 조정한다.
