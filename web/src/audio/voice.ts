export type DeckVoice = { kind: 'deck'; url: string };

/** Input is a deck filename, never a URL. Preserve the exact spelling on disk. */
export function resolveVoice(file: string | undefined, source?: 'avTag'): DeckVoice | null {
  // HostServer decodes once. Only actual path components, not literal %xx, are paths.
  if (typeof file !== 'string' || !file || file === '.' || file === '..' || /[/\\\0\p{Cs}]/u.test(file)) return null;
  // Anki AV tags already name local media. Even colons and whitespace can be
  // part of those filenames and remain inside the encoded /media/ segment.
  if (source !== 'avTag') {
    const name = file.trim();
    if (!name || name === '.' || name === '..' || /\p{Cc}/u.test(file) || /^[a-z][a-z\d+.-]*:/i.test(name)) return null;
  }
  return { kind: 'deck', url: '/media/' + encodeURIComponent(file) };
}
