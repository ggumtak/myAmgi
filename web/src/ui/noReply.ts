import { copy } from '../copy/edits';

/** The browser's own English words for a request whose reply never came, alone or after a colon. */
const lost = /(?:Failed to fetch|NetworkError when attempting to fetch resource\.|Load failed)$/;

export const readable = (message: string, alone: string = copy['engine.noReply']) =>
  message.replace(lost, (_, at: number) => at ? copy['engine.noReplyShort'] : alone);
