/** A sentence the way the deck writes it: [字|じ] has a reading, {に} is a particle that is read alone. */
export function sentenceHtml(text: string, meaning = '뜻', sound = 's.mp3') {
  const pieces = [...text.matchAll(/\[([^|\]]+)\|([^\]]+)\]|\{(.)\}|([^[{]+)/g)];
  const plain = pieces.map(([, base, ruby, alone, rest]) => base ? `<ruby><rb>${base}</rb><rt>${ruby}</rt></ruby>` : alone ?? rest).join('');
  const pitch = pieces.map(([, base, ruby, alone, rest]) =>
    `<span class="_jbh" j0="[&quot;${ruby ?? alone ?? 'x'}&quot;]" j1="x">${base ? `<ruby>${base}<rt>${ruby}</rt></ruby>` : alone ?? rest}</span>`).join('');
  return `<section class="audio-scope"><div class="_j4g">${plain}</div><div class="_jba">${pitch}</div><div class="_j4h">${meaning}</div><audio src="${sound}"></audio></section>`;
}
