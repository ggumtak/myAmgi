/** Tags below `parent`. The engine removes them together with it, ignoring letter case. */
export function childTags(tags: readonly string[], parent: string) {
  const prefix = parent.normalize('NFC').toLowerCase() + '::';
  return tags.filter(tag => tag.normalize('NFC').toLowerCase().startsWith(prefix));
}
