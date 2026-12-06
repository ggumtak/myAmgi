import React from 'react';
import { useApp, type PrefTheme } from '../../context/AppContext';
import { SheetOrDialog, Switch } from '../../ui';
import {
  AUDIO_RATE_CHOICES,
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  FONT_SCALE_STEP,
  LINE_HEIGHT_PRESETS,
  SPEED_FOCUS_CHOICES,
  resolveAudioRate,
  resolveFontScale,
  resolveHaptics,
  resolveKeepScreenOn,
  resolveLineHeight,
  resolveSoundEffects,
  resolveSpeedFocusAutoReveal,
  resolveSpeedFocusSecs,
  resolveSwipeGrading,
  resolveTapToFlip,
  resolveTwoButtonMode,
} from '../../studyPrefs';

export interface StudyQuickSettingsSheetProps {
  open: boolean;
  onClose: () => void;
}

const THEME_OPTIONS: ReadonlyArray<{ value: PrefTheme; label: string }> = [
  { value: 'auto', label: '자동' },
  { value: 'light', label: '밝음' },
  { value: 'dark', label: '어둠' },
  { value: 'eink', label: '흑백' },
];

function stepFontScale(current: number, delta: number): number {
  const next = Math.round((current + delta) * 100) / 100;
  return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, next));
}

function closestLineHeight(current: number): number {
  let best: number = LINE_HEIGHT_PRESETS[1].value;
  let bestDiff = Infinity;
  for (const preset of LINE_HEIGHT_PRESETS) {
    const diff = Math.abs(current - preset.value);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = preset.value;
    }
  }
  return best;
}

export const StudyQuickSettingsSheet: React.FC<StudyQuickSettingsSheetProps> = ({
  open,
  onClose,
}) => {
  const { info, prefs, prefTheme, resolvedTheme, setPref } = useApp();

  if (!open) return null;

  const fontScale = resolveFontScale(prefs);
  const fontPct = Math.round(fontScale * 100);
  const lineHeight = resolveLineHeight(prefs);
  const activeLineHeight = closestLineHeight(lineHeight);
  const twoButtonMode = resolveTwoButtonMode(prefs, info);
  const leftHanded = prefs['study.leftHanded'] === true;
  const tapToFlip = resolveTapToFlip(prefs);
  const swipeToGrade = resolveSwipeGrading(prefs, info);
  const soundEffects = resolveSoundEffects(prefs, info);
  const haptics = resolveHaptics(prefs, info);
  const keepScreenOn = resolveKeepScreenOn(prefs, info);
  const autoPlayAudio = prefs['study.autoPlayAudio'] !== false;
  const audioRate = resolveAudioRate(prefs);
  const speedFocusSecs = resolveSpeedFocusSecs(prefs);
  const speedFocusAutoReveal = resolveSpeedFocusAutoReveal(prefs);
  const isEink = resolvedTheme === 'eink';

  return (
    <SheetOrDialog
      open={open}
      onClose={onClose}
      title="화면 및 학습 설정"
      subtitle="카드를 보면서 바로 바꿀 수 있어요"
    >
      <div className="amgi-qs-body">
        {/* Display & Typography */}
        <div className="amgi-section-label">글자 및 화면</div>
        <div className="amgi-card amgi-qs-card">
          <div className="amgi-qs-block">
            <div className="amgi-qs-block-head">
              <span className="amgi-qs-label">글자 크기</span>
              {fontPct !== 100 && (
                <button
                  type="button"
                  className="amgi-qs-reset-btn compact"
                  data-compact="true"
                  onClick={() => void setPref('study.fontScale', 1.0)}
                >
                  기본값
                </button>
              )}
            </div>
            <div className="amgi-qs-stepper" role="group" aria-label="카드 글자 크기 조절">
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-qs-step-btn"
                aria-label="글자 작게"
                disabled={fontScale <= FONT_SCALE_MIN + 0.001}
                onClick={() =>
                  void setPref('study.fontScale', stepFontScale(fontScale, -FONT_SCALE_STEP))
                }
              >
                −
              </button>
              <button
                type="button"
                className="amgi-qs-step-value tabular"
                aria-label={`현재 글자 크기 ${fontPct}%, 누르면 100%로 초기화`}
                onClick={() => void setPref('study.fontScale', 1.0)}
              >
                {fontPct}%
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-qs-step-btn"
                aria-label="글자 크게"
                disabled={fontScale >= FONT_SCALE_MAX - 0.001}
                onClick={() =>
                  void setPref('study.fontScale', stepFontScale(fontScale, FONT_SCALE_STEP))
                }
              >
                +
              </button>
            </div>
          </div>

          <div className="amgi-qs-block">
            <span className="amgi-qs-label">줄 간격</span>
            <div className="amgi-seg amgi-seg-block amgi-qs-seg" role="group" aria-label="카드 줄 간격">
              {LINE_HEIGHT_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={activeLineHeight === preset.value}
                  onClick={() => void setPref('study.lineHeight', preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="amgi-qs-block">
            <span className="amgi-qs-label">테마</span>
            <div className="amgi-seg amgi-seg-block amgi-qs-seg" role="group" aria-label="화면 테마">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={prefTheme === opt.value}
                  onClick={() => void setPref('theme', opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Buttons & Gestures */}
        <div className="amgi-section-label">버튼 및 조작</div>
        <div className="amgi-card amgi-qs-card">
          <div className="amgi-qs-switch-row">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">2버튼 모드</span>
              <span className="amgi-qs-desc">모름 · 암기 완료 두 버튼만 표시해요</span>
            </div>
            <Switch
              checked={twoButtonMode}
              onChange={(checked) => void setPref('study.twoButton', checked)}
              aria-label="2버튼 모드"
            />
          </div>

          <div className="amgi-qs-switch-row">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">왼손잡이 배치</span>
              <span className="amgi-qs-desc">2버튼 모드에서 모름과 암기 완료 위치를 바꿔요</span>
            </div>
            <Switch
              checked={leftHanded}
              disabled={!twoButtonMode}
              onChange={(checked) => void setPref('study.leftHanded', checked)}
              aria-label="왼손잡이 배치"
            />
          </div>

          <div className="amgi-qs-switch-row">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">카드 탭으로 정답 보기</span>
              <span className="amgi-qs-desc">앞면 카드를 가볍게 눌러 정답을 열어요</span>
            </div>
            <Switch
              checked={tapToFlip}
              onChange={(checked) => void setPref('study.tapToFlip', checked)}
              aria-label="카드 탭으로 정답 보기"
            />
          </div>

          <div className="amgi-qs-switch-row">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">좌우 밀어서 채점</span>
              <span className="amgi-qs-desc">
                {isEink
                  ? '흑백(전자책) 테마에서는 잔상을 막기 위해 꺼져 있어요'
                  : '정답 화면에서 왼쪽은 다시, 오른쪽은 알맞음'}
              </span>
            </div>
            <Switch
              checked={!isEink && swipeToGrade}
              disabled={isEink}
              onChange={(checked) => void setPref('study.swipeToGrade', checked)}
              aria-label="좌우 밀어서 채점"
            />
          </div>
        </div>

        {/* Audio, Feedback & Focus */}
        <div className="amgi-section-label">소리 및 집중</div>
        <div className="amgi-card amgi-qs-card">
          <div className="amgi-qs-switch-row">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">오디오 자동 재생</span>
              <span className="amgi-qs-desc">카드가 열릴 때 녹음·발음을 자동으로 들려줘요</span>
            </div>
            <Switch
              checked={autoPlayAudio}
              onChange={(checked) => void setPref('study.autoPlayAudio', checked)}
              aria-label="오디오 자동 재생"
            />
          </div>

          <div className="amgi-qs-block">
            <span className="amgi-qs-label">오디오 속도</span>
            <div className="amgi-seg amgi-seg-block amgi-qs-seg" role="group" aria-label="오디오 재생 속도">
              {AUDIO_RATE_CHOICES.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  className="tabular"
                  aria-pressed={Math.abs(audioRate - rate) < 0.05}
                  onClick={() => void setPref('study.audioRate', rate)}
                >
                  {rate === 1 ? '1.0x' : `${rate}x`}
                </button>
              ))}
            </div>
          </div>

          <div className="amgi-qs-block">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">답변 시간 알림</span>
              <span className="amgi-qs-desc">정해진 시간이 지나면 정답 확인을 부드럽게 알려줘요</span>
            </div>
            <div className="amgi-seg amgi-seg-block amgi-qs-seg" role="group" aria-label="답변 시간 알림">
              {SPEED_FOCUS_CHOICES.map((secs) => (
                <button
                  key={secs}
                  type="button"
                  className="tabular"
                  aria-pressed={speedFocusSecs === secs}
                  onClick={() => void setPref('study.speedFocusSecs', secs)}
                >
                  {secs === 0 ? '끔' : `${secs}초`}
                </button>
              ))}
            </div>
          </div>

          {speedFocusSecs > 0 && (
            <div className="amgi-qs-switch-row">
              <div className="amgi-qs-row-text">
                <span className="amgi-qs-label">시간이 지나면 정답 자동 표시</span>
                <span className="amgi-qs-desc">{speedFocusSecs}초가 지나면 정답을 자동으로 열어요</span>
              </div>
              <Switch
                checked={speedFocusAutoReveal}
                onChange={(checked) => void setPref('study.speedFocusAutoReveal', checked)}
                aria-label="시간이 지나면 정답 자동 표시"
              />
            </div>
          )}

          <div className="amgi-qs-switch-row">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">효과음</span>
              <span className="amgi-qs-desc">
                {isEink
                  ? '흑백(전자책) 테마에서는 자동으로 꺼져 있어요'
                  : '정답 · 연속 기록 · 완료 시 부드러운 소리'}
              </span>
            </div>
            <Switch
              checked={!isEink && soundEffects}
              disabled={isEink}
              onChange={(checked) => void setPref('study.soundEffects', checked)}
              aria-label="효과음"
            />
          </div>

          <div className="amgi-qs-switch-row">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">진동 피드백</span>
              <span className="amgi-qs-desc">
                {isEink
                  ? '흑백(전자책) 테마에서는 자동으로 꺼져 있어요'
                  : '정답 확인과 채점 시 짧은 진동'}
              </span>
            </div>
            <Switch
              checked={!isEink && haptics}
              disabled={isEink}
              onChange={(checked) => void setPref('study.haptics', checked)}
              aria-label="진동 피드백"
            />
          </div>

          <div className="amgi-qs-switch-row">
            <div className="amgi-qs-row-text">
              <span className="amgi-qs-label">화면 켜짐 유지</span>
              <span className="amgi-qs-desc">학습 중 화면이 자동으로 꺼지지 않게 해요</span>
            </div>
            <Switch
              checked={keepScreenOn}
              onChange={(checked) => void setPref('study.keepScreenOn', checked)}
              aria-label="화면 켜짐 유지"
            />
          </div>
        </div>
      </div>
    </SheetOrDialog>
  );
};

export default StudyQuickSettingsSheet;
