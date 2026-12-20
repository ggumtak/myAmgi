export type DeckVoice = { kind: 'deck'; url: string };

/** Input is a deck filename, never a URL. Preserve the exact spelling on disk. */
export function resolveVoice(file: string | undefined, source?: 'avTag'): DeckVoice | null {
  // HostServer decodes once. Only actual path components, not literal %xx, are paths.
  if (typeof file !== 'string' || /[/\\\p{Cc}\p{Cs}]/u.test(file)) return null;
  const name = file.trim();
  if (!name || name === '.' || name === '..') return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(name)) {
    // Anki recordings can have one-letter labels (a:b.mp3). Limit this
    // exception to a single colon and the audio extensions in host/Mime.kt.
    if (source !== 'avTag' || !/^[a-z]:[^:]+\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|spx)$/i.test(name)) return null;
  }
  return { kind: 'deck', url: '/media/' + encodeURIComponent(file) };
}
