import { useCallback, useEffect, useRef } from 'react';
import * as anki from '../../anki';
import { resolveVoice } from '../../audio/voice';
import {
  concatTemplateNodes,
  HAS_AV_TAG,
  replacePlayTags,
  studyAudio,
} from '../study/studyHelpers';

export type PreviewFace = 'question' | 'answer' | 'both';

export interface PreviewSide {
  html: string;
  sounds: anki.ExtractAvTagsResponse['avTags'];
}

/** One rendered card side with its sound tags turned into play buttons. Deck recordings only. */
export async function previewSide(
  nodes: anki.RenderCardResponse['questionNodes'] | undefined,
  question: boolean
): Promise<PreviewSide> {
  const raw = concatTemplateNodes(nodes);
  if (!HAS_AV_TAG.test(raw)) return { html: raw, sounds: [] };
  const av = studyAudio(await anki.extractAvTags(raw, question), true);
  return { html: replacePlayTags(av.text ?? '', false), sounds: av.avTags ?? [] };
}

/** Whether this back template already prints the front. */
export function backShowsFront(answerTemplate: string | null | undefined): boolean {
  return /\{\{\s*FrontSide\s*\}\}/i.test(answerTemplate ?? '');
}

/** Front and back on one page. Anki drops the front's sounds from `{{FrontSide}}`, so keep them. */
export function bothSidesHtml(front: PreviewSide, back: PreviewSide, frontInBack: boolean): string {
  if (!frontInBack) return `${front.html}<hr id="answer">${back.html}`;
  const heard = new Set(back.sounds.map((s) => s.soundOrVideo));
  const buttons = front.sounds
    .map((s, i) => (heard.has(s.soundOrVideo) ? '' : replacePlayTags(`[anki:play:q:${i}]`, false)))
    .join('');
  return `${buttons}${back.html}`;
}

/** The recording behind a button the card frame reported (`q:0`, `a:1`). */
export function previewSoundUrl(tag: string, front: PreviewSide, back: PreviewSide): string | null {
  const match = /^(q|a):(\d+)$/.exec(tag);
  if (!match) return null;
  const sound = (match[1] === 'q' ? front : back).sounds[Number(match[2])];
  return resolveVoice(sound?.soundOrVideo ?? undefined, 'avTag')?.url ?? null;
}

/** Plays one preview sound at a time and stops with the screen. */
export function usePreviewSound(rate: number) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stop = useCallback(() => {
    audioRef.current?.pause();
    audioRef.current = null;
  }, []);
  const play = useCallback(
    (url: string | null) => {
      stop();
      if (!url) return;
      const audio = new Audio(url);
      audio.playbackRate = rate;
      audioRef.current = audio;
      void audio.play().catch(() => undefined);
    },
    [rate, stop]
  );
  useEffect(() => stop, [stop]);
  return { play, stop };
}
