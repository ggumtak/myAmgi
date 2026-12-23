import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import * as voice from '../../audio/voice';
import { Feedback, Results } from './Feedback';
import { recording, type Question } from './parser';
import type { Attempt } from './types';

const showToast = vi.fn();
vi.mock('../../ui/Toast', () => ({ useToast: () => ({ showToast }) }));

it('keeps practice feedback URLs and the missing-recording behavior through the resolver', async () => {
  const file = recording('<audio src="例 정답 1.mp3"></audio>')!;
  const answer = { mode: 'practice', correct: true } as Attempt;
  const item = { choices: [] as Question['choices'], audio: file } as Question;
  const resolve = vi.spyOn(voice, 'resolveVoice');
  const urls: string[] = [];
  vi.stubGlobal('Audio', class {
    constructor(url: string) { urls.push(url); }
    pause() {}
    async play() { throw new Error('missing'); }
  });
  let play!: () => Promise<void>;
  function Capture() {
    const panel = Feedback({ item, answer });
    const button = panel.props.children.find((child?: { props?: { file?: string } }) => child?.props?.file === file);
    play = button.type(button.props).props.onClick;
    return null;
  }
  try {
    expect(renderToStaticMarkup(<Feedback item={{ ...item, audio: undefined }} answer={answer} />))
      .not.toContain('정답 음성 듣기');
    renderToStaticMarkup(<Capture />);
    await play();
    expect(urls).toEqual(['/media/' + encodeURIComponent(file)]);
    expect(showToast).toHaveBeenCalledExactlyOnceWith('음성을 재생할 수 없어요. 덱 미디어를 확인해 주세요.', 'error');
    expect(resolve).toHaveBeenCalledWith(file);
    resolve.mockReturnValueOnce(null);
    await play();
    expect(urls).toHaveLength(1);
    expect(showToast.mock.calls[1]).toEqual(showToast.mock.calls[0]);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('leads on to the next set until the 15 minutes are met, then to the wrong answers or out', () => {
  const answers = [{ mode: 'practice', correct: false, type: 'usage', ms: 30_000 }, { mode: 'practice', correct: true, type: 'usage', ms: 30_000 }] as Attempt[];
  const items = [1, 2].map(noteId => ({ noteId, type: 'usage', choices: [] })) as unknown as Question[];
  const blue = (ms: number, more: boolean, retryIds = new Set([1])) => {
    const slot = { done: ms >= 900_000, available: true, count: 2, correct: 1, ms, percent: 50 };
    const html = renderToStaticMarkup(<Results items={items} answers={answers} retry={vi.fn()} leave={vi.fn()} retryIds={retryIds}
      slot={slot} more={more ? vi.fn() : undefined} />);
    return { html, main: [...html.matchAll(/amgi-btn-blue"[^>]*>([^<]*)</g)].map(m => m[1]) };
  };
  const open = blue(252_000, true);
  expect(open.main).toEqual(['10문제 더 풀기']);
  expect(open.html).toContain('4:12 / 15:00');
  expect(open.html).toContain('1문제 다시 풀기');
  expect(blue(900_000, true).main).toEqual(['1문제 다시 풀기']);
  expect(blue(900_000, true).html).toContain('10문제 더 풀기');
  expect(blue(900_000, true, new Set()).main).toEqual(['JLPT로 돌아가기']);
  expect(blue(252_000, false).html).not.toContain('10문제 더 풀기');
});
