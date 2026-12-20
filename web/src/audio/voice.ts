export type DeckVoice = { kind: 'deck'; url: string };

/** Input is a deck filename, never a URL. Preserve the exact spelling on disk. */
export function resolveVoice(file: string | undefined): DeckVoice | null {
  if (typeof file !== 'string' || !file.trim()) return null;
  // Reject path components, URI schemes, controls and lone UTF-16 surrogates
  // (encodeURIComponent throws on those). A literal percent remains part of the name.
  if (/[/\\\p{Cc}\p{Cs}]/u.test(file) || /^[a-z][a-z\d+.-]*:/i.test(file.trimStart())) return null;
  if (/^(?:\.|%2e){1,2}$/i.test(file.trim()) || /%(?:2f|5c)/i.test(file)) return null;
  return { kind: 'deck', url: '/media/' + encodeURIComponent(file) };
}
