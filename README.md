# myAmgi

개인용 Anki 플래시카드 앱입니다. 안에서 공식 Anki 엔진(26.09.4)이 돌아가므로 일정 계산(FSRS 포함), 검색, 가져오기/내보내기, 통계가 Anki와 똑같이 동작합니다.
휴대폰·태블릿(`Pro`)과 이노스페이스원 코멧 전자잉크(`Comet`)용 APK가 있고, 기기 간 동기화는 **AnkiWeb**으로 합니다.

## 내려받기

- GitHub 릴리스 **`latest`(다운로드 페이지)** 에 설치 파일만 있습니다.
  - 휴대폰·태블릿 → `myAmgi-Pro-<빌드번호>.apk`
  - 코멧(전자잉크) → `myAmgi-Comet-<빌드번호>.apk`
- 한 번 설치하면 그다음부터는 앱이 스스로 업데이트합니다.
  - 앱을 켤 때마다, 그리고 켜 둔 앱으로 돌아올 때(30분에 한 번) 새 버전을 확인합니다.
  - 화면만 바뀐 업데이트는 앱을 켤 때 자동으로 받아 바로 적용합니다(APK 재설치 없음). 학습 중이면 끼어들지 않고, 덱 목록 위 배너의 '업데이트'로 적용합니다.
  - 앱 본체가 바뀐 업데이트는 화면 위에 배너가 뜨고, '업데이트'를 한 번 누르면 내려받아 설치 화면을 엽니다. 닫은 배너는 설정 › 업데이트 확인에서 다시 볼 수 있습니다.
- `update-files`(자동 업데이트용 파일)와 `apk-history`(델타 패치용 이전 빌드)는 직접 받을 필요가 없습니다.

## 에디션

| 구분 | `myAmgi-Pro` | `myAmgi-Comet` |
| --- | --- | --- |
| 대상 기기 | 일반 Android 휴대폰·태블릿 | 이노스페이스원 코멧 등 전자잉크 |
| 기본 테마 | 시스템 따라 밝음/어둠 | 흑백(전자잉크) |
| 기본 채점 버튼 | 4버튼(다시·어려움·알맞음·쉬움) | 2버튼(모름·암기 완료) |

둘 다 `arm64-v8a` 전용이며, 설정에서 테마와 2버튼/4버튼을 바꿀 수 있습니다.

## 주요 기능

- Anki 그대로의 덱 목록·덱 정보·학습 화면, 카드 찾아보기, 노트 편집, 노트 유형·템플릿 편집, 덱 옵션, 통계
- 볼륨 키·블루투스 리모컨·키보드 단축키(Space/Enter, 1–4, Ctrl+Z 등)로 채점
- 뽀모도로: 설정 › 학습에서 집중·쉬는 시간을 정하고, 학습 화면에서 P 키나 메뉴로 켜고 끕니다. 덱 이름 옆에 남은 분만 흐리게 보이고, 집중 시간이 끝나면 다음 질문에서 쉬는 시간 화면이 뜹니다
- 카드 속 한자를 누르면 한자 앱으로 뜻·음 조회
- `.apkg`·`.colpkg`·CSV 가져오기와 내보내기, 자동 백업과 복원
- AnkiWeb 동기화(자동 동기화를 켜면 앱을 열 때와 닫을 때 자동, 미디어 포함)

## 구조

```text
myAmgi/
├── core/      # 공식 Anki 엔진을 감싼 로컬 서버(순수 Kotlin/JVM)
├── app/       # Android 셸: WebView 하나 + 업데이트·공유·한자 연동
├── desktop/   # PC용 실행기 겸 개발·테스트용 서버
├── web/       # 화면(React + Vite). APK에 들어가고 OTA로도 배포
├── docs/      # ARCHITECTURE.md(구조), UI_SPEC.md(디자인 규격)
└── tools/     # 델타 패치·OTA 매니페스트 도구
```

자세한 구조와 배포 규칙은 [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md), 화면 디자인 규격은 [`docs/UI_SPEC.md`](./docs/UI_SPEC.md)에 있습니다.

## 개발과 검증

```bash
# 화면
cd web && npm ci && npm test && npm run build
# 엔진 서버
./gradlew :core:test
# 개발용 서버(샘플 컬렉션) → http://127.0.0.1:40001/?t=devtoken
./gradlew :desktop:installDist
desktop/build/install/desktop/bin/desktop --port 40001 --dir /tmp/amgi --ui-dir web/dist --token devtoken --seed --no-open
# 업데이트 도구
python3 -m unittest -v tools/test_tools.py
```

`main`에 올라가면 CI가 판단합니다. 화면 파일만 바뀌었으면 화면 묶음만 OTA로 올리고, 그 밖의 파일이 바뀌었으면 APK를 새로 빌드해 배포합니다.

`supabase/` 폴더는 예전 동기화 방식의 흔적으로, 지금 앱은 쓰지 않습니다.
