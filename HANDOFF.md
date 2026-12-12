# myAmgi 인수인계

2026-12-12에 `work` 브랜치에서 작업했다. 작업 전 로컬 변경은 없었다. 기준 커밋은 [519bf712a4087683b8a62cf15b2ff70fe8313fcd](https://github.com/ggumtak/myAmgi/commit/519bf712a4087683b8a62cf15b2ff70fe8313fcd)이며 작업 시작 시점의 GitHub `main`과 일치했다. 이 변경은 Android 알림을 포함하므로 APK 배포 대상이다. [빌드 기록](https://github.com/ggumtak/myAmgi/actions/workflows/build.yml)과 [설치 파일](https://github.com/ggumtak/myAmgi/releases/tag/latest)에서 배포 결과를 확인할 수 있다.

## 유지할 동작

- 카드 채점은 Anki에 먼저 저장한다. ‘다시’를 포함한 모든 채점에 동일하게 알을 지급한다. 보상과 배지는 FSRS의 복습 간격에 영향을 주지 않는다. 알은 하루 여섯 개까지 주며, 열린 알의 수만 기기 환경설정에 저장한다. 같은 날 같은 순서로 열려서 다시 불러오기로 동물을 바꿀 수 없다.
- 하루는 Anki의 `rolloverHour`를 기준으로 나뉜다. `dailyReviews.ts`는 채점 직후 표시를 갱신한다. 동기화, 되돌리기, 학습 종료 후에는 Anki의 통계를 다시 불러온다. 연속 일수와 배지는 최근 1년 기록을 사용한다.
- `cardTimer.ts`에서 단조 시계로 활성 시간을 누적한다. `stopTimerOnAnswer`가 켜진 덱에서는 정답을 펼칠 때 멈춘다. 꺼진 덱에서는 채점 시점에 멈춘다. 통계와 세션 평균에만 최대 기록 시간을 적용한다. 카드가 필터 덱 안에 있으면 `originalDeckId`에서 설정을 읽는다.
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
| 웹 | 21개 파일, 163개 통과. 실제 엔진으로 맞춤 복습 전후 예정일과 간격, 미완료 세션, 한도 추가를 확인했다. |
| 코어 | 54개 통과 |
| Android | Pro·Comet 각각 44개 통과, 2개 건너뜀. 별도 한자 앱 소스와 APK를 비교하는 기존 두 테스트가 해당한다. |
| 배포 도구 | 8개 통과 |
| 빌드 | 두 디버그 APK 모두 성공. 내장 웹 파일 31개가 각각 최종 빌드와 일치했다. |
| 브라우저 | 샘플 컬렉션에서 첫 노트 작성, 채점과 되돌리기, 중단한 맞춤 학습 재개, 친구 여섯 마리 수집, 타이머 중단·재개를 확인했다. 알림 권한 응답은 모의했다. |

## 실제 기기에서 남은 확인

- Android 13 이상에서 처음 알림을 허용하거나 거절한 후 설정으로 돌아와 변경 사항이 반영되는지 확인한다. 절전, 재부팅, 시각 변경 후 발송과 알림 탭 동작도 확인한다. 기기 제조사의 절전 정책에 따라 발송이 늦어질 수 있다.
- Comet에서는 실제 화면의 잔상과 버튼 조작을 확인한다. 테스트에서는 전자잉크 테마로 레이아웃을 확인했다.
- 별도 한자 앱이 있는 환경에서는 `HANJA_REPO`를 지정해 두 비교 테스트를 돌릴 수 있다. 빌드 중 Vite의 큰 번들 안내와 Gradle 버전 경고가 있었다. 현재 작업 환경에는 Android Platform-Tools와 실기기가 없다.
