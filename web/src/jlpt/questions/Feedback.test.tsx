import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import * as voice from '../../audio/voice';
import { Feedback } from './Feedback';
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
