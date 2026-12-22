import anki from './generated';
import { callRaw } from './rpc';
import { cardAnswer, type QueuedCards } from './scheduler';

// The host owns the one Today session and ends it as soon as anything else studies.
// See `todayReviewsFirstV1`. Without it none of these methods exist.
export type Session = { token: string; cutoff: number };

function call(method: string, session: Session, message: Uint8Array) {
  const token = new TextEncoder().encode(session.token + '\n');
  const body = new Uint8Array(token.length + message.length);
  body.set(token);
  body.set(message, token.length);
  return callRaw(method, body);
}

export async function begin(): Promise<Session> {
  const text = new TextDecoder().decode(await callRaw('myamgiTodayBegin', new Uint8Array()));
  const [token, day] = text.split(' ');
  if (!token || !Number(day)) throw Error('Missing Today session');
  return { token, cutoff: Number(day) * 1000 };
}

export async function queue(session: Session, fetchLimit: number): Promise<QueuedCards> {
  const request = anki.scheduler.GetQueuedCardsRequest.encode({ fetchLimit }).finish();
  return anki.scheduler.QueuedCards.decode(await call('myamgiTodayQueue', session, request));
}

export async function answer(session: Session, ...card: Parameters<typeof cardAnswer>): Promise<void> {
  await call('myamgiTodayAnswer', session, anki.scheduler.CardAnswer.encode(cardAnswer(...card)).finish());
}
