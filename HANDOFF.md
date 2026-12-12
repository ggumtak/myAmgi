# myAmgi 인수인계

2026-12-12에 `work` 브랜치에서 알 깨기와 도감을 개선했다. 작업 전 로컬 변경은 없었다. 기준 커밋 [d456a130aba8](https://github.com/ggumtak/myAmgi/commit/d456a130aba88c2299740cb646acae4fa1d8fa75)는 GitHub `main`과 일치했다. 알림·맞춤 학습은 [빌드 44](https://github.com/ggumtak/myAmgi/releases/tag/latest), 타이머는 화면 버전 2.0.45에 들어 있다. 이번 변경은 웹과 문서에 한정하며 [빌드 기록](https://github.com/ggumtak/myAmgi/actions/workflows/build.yml)과 [자동 업데이트 파일](https://github.com/ggumtak/myAmgi/releases/tag/update-files)에서 배포 결과를 확인한다.

## 유지할 동작

- 카드 채점은 Anki에 먼저 저장한다. ‘다시’를 포함한 모든 채점에 동일하게 알을 지급한다. 보상과 배지는 FSRS의 복습 간격에 영향을 주지 않는다. 알은 하루 여섯 개까지 주며, 같은 날 같은 순서로 열려서 다시 불러오기로 동물을 바꿀 수 없다.
- `friends.album`에는 친구마다 서로 다른 학습일을 세 개까지, `friends.home`에는 홈에서 볼 친구와 왕관 여부를 저장한다. 날짜는 Anki의 하루 기준을 따른다. 예전 앱이 마지막으로 저장한 `friends.day`와 `friends.opened`를 함께 읽는다. 더 오래된 기록은 복원할 데이터가 없다. 도감은 기기에만 남는다.
- [Blender 제작 안내](web/art/friends/README.md)에 원본과 WebP 재생성 명령이 있다. 앱 빌드에서는 `web/public/friends/`의 33개 파일을 그대로 배포한다. `figures.css`의 프레임 좌표와 `pack.sh`의 5열 4행 배치를 함께 유지한다.
- 하루는 Anki의 `rolloverHour`를 기준으로 나뉜다. `dailyReviews.ts`는 채점 직후 표시를 갱신한다. 동기화, 되돌리기, 학습 종료 후에는 Anki의 통계를 다시 불러온다. 연속 일수와 배지는 최근 1년 기록을 사용한다.
- `cardTimer.ts`에서 질문 표시 후 활성 시간만 누적한다. `handleShowAnswer` 진입 즉시 `freezeOnReveal()`을 호출한다. 정답 비교, 정답 읽기, 채점 대기를 포함하지 않는다. 새 문제가 나와야 `reset()`으로 해제된다. `stopTimerOnAnswer`는 다른 Anki 앱과의 동기화에만 쓰고 `showTimer`는 표시만 제어한다. 통계와 세션 평균에만 최대 기록 시간을 적용한다. 필터 덱은 `originalDeckId`에서 설정을 읽는다.
- 사용자는 4초 이상이면 직접 ‘다시’를 누른다. 카드와 완료 화면 모두 초 미만은 버린다. 3,999.99ms에서 3초, 4,000ms부터 4초로 표시한다. 4초 강조는 자동 공개나 채점과 분리한다. 사용자가 별도로 켠 답변 시간 알림과 자동 공개는 유지한다.
- 세 진입점이 `CustomStudySheet.tsx`를 함께 사용한다. 추가 한도는 현재 대기 카드와 하위 덱을 고려한다. 일정 그대로 다시 풀기는 Anki의 `CRAM_KIND_ALL`을 사용한다. 원래 덱이 비어 있거나 덱 트리에서 사라졌을 때 `deck:filtered`로 진행 중인 세션을 찾는다.
- 기기 알림은 Android 전용이다. 기본적으로 꺼져 있고 처음 켜면 기기 시각 20시로 설정된다. 발송 직전에 이 기기의 Anki 기록과 대기 수를 읽는다. 네트워크 요청은 없다. 두 시간 이상 늦어진 알림은 건너뛴다. 기존 APK와 데스크톱은 `info.studyReminders`로 새 설정을 숨긴다. 알림을 제공하려면 새 APK가 필요하다.

## 재검증

```sh
./gradlew :desktop:installDist :core:test
(cd web && npm ci && npm run build && npm test)
./gradlew :app:testProDebugUnitTest :app:testCometDebugUnitTest :app:assembleProDebug :app:assembleCometDebug
python3 -m unittest -v tools/test_tools.py
```

웹 통합 테스트에서 공식 엔진을 실행하려면 먼저 데스크톱 배포본을 준비한다. APK는 기존 `web/dist`를 가져오므로 화면을 먼저 빌드한다.

| 항목 | 결과 |
| --- | --- |
| 웹 | 화면 빌드 성공. 22개 파일, 194개 통과. 실제 엔진을 사용하는 통합 테스트 15개를 포함한다. |
| 친구 도감 | Blender에서 19개 장면을 다시 열고 15개 애니메이션의 키프레임을 확인했다. Chromium·데스크톱 엔진에서 기본 6종과 왕관 6종, 인사, 홈 설정과 해제, 재실행, 빠른 두 번 탭, 동작 줄이기를 확인했다. |
| 타이머 (2.0.45) | Chromium과 샘플 컬렉션에서 밝음·어두움·전자잉크, 버튼·카드 탭·스페이스바, 2버튼·4버튼, 표시 끔, 자동 공개, 설정·도감·앱 숨김 시 일시 정지를 확인했다. 3,999.99ms와 4,000ms의 기록은 각각 3,999ms와 4,000ms였고 주관식 답 비교를 지연시켜도 3,983ms 기록과 완료 화면의 3초 표시는 유지됐다. |
| 코어 | 54개 통과 |
| Android | Pro·Comet 각각 44개 통과, 2개 건너뜀. Android 코드가 그대로여서 Gradle이 기존 테스트 결과를 재사용했다. 별도 한자 앱 소스와 APK를 비교하는 기존 두 테스트가 해당한다. |
| 배포 도구 | 8개 통과 |
| APK | Pro·Comet 디버그 APK 빌드 성공. 33개의 친구 이미지를 포함한 내장 웹 파일 64개가 각각 웹 빌드와 바이트 단위로 일치했다. |
| 브라우저 | 샘플 컬렉션에서 첫 노트 작성, 채점과 되돌리기, 중단한 맞춤 학습 재개, 친구 여섯 마리 수집, 타이머 중단·재개를 확인했다. 알림 권한 응답은 모의했다. |

## 실제 기기에서 남은 확인

- Android 13 이상에서 처음 알림을 허용하거나 거절한 후 설정으로 돌아와 변경 사항이 반영되는지 확인한다. 절전, 재부팅, 시각 변경 후 발송과 알림 탭 동작도 확인한다. 기기 제조사의 절전 정책에 따라 발송이 늦어질 수 있다.
- 일반 Android에서는 첫 애니메이션의 부드러움과 메모리 사용량을 확인하고, Comet에서는 실제 화면의 잔상과 버튼 조작을 확인한다. 테스트에서는 전자잉크 테마로 레이아웃을 확인했다.
- 별도 한자 앱이 있는 환경에서는 `HANJA_REPO`를 지정해 두 비교 테스트를 돌릴 수 있다. 빌드 중 Vite의 큰 번들 안내와 Gradle 버전 경고가 있었다. 현재 작업 환경에는 Android Platform-Tools와 실기기가 없다.
