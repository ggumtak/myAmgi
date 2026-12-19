// Generated tokens only. No imported deck text or media.
export function grammarFixture(kind: 'form' | 'arrangement' | 'passage', blank = 1, size = 5) {
  const indices = [0, 1, 2, 3];
  const suffix = 'gr-n3-test' + blank;
  const list = (back: boolean) => '<ol data-grammar-shuffle="choices">' + indices.map(i =>
    `<li class="${kind === 'passage' ? '_jav' : '_jc7'}${back && i === 1 ? ' is-correct' : ''}" data-choice-id="choice-${i}">` +
    `<span class="_jca">${i + 1}</span><div>TEST ${i + 1}</div>` +
    (back ? `<div class="_j1d">설명 예시 ${i + 1}</div>` : '') + '</li>').join('') + '</ol>';
  const order = 'segment-2,segment-0,segment-3,segment-1';
  const slots = indices.map(i => `<span class="_je">${i === 2 ? '<span class="_jd7">★</span>' : ''}</span>`).join('');
  const pieces = indices.map(i => `<div data-choice-id="segment-${i}"><span class="_jb8">${i + 1}</span><span>TEST ${i + 1}</span></div>`).join('');
  const text = Array.from({ length: size }, (_, i) =>
    `TEST ${i + 1} <span class="_jat${blank === i + 1 ? ' is-active' : ''}">(${i + 1})</span> ABC. `).join('<br>');
  const stem = kind === 'passage' ? 'passage-blank-passage-n3-restored-test' : kind;
  return {
    UnitID: stem + '-' + suffix, Level: 'N3', Kind: '\u2063', IsBasic: '',
    IsGrammarForm: kind === 'form' ? '1' : '', IsSentenceArrangement: kind === 'arrangement' ? '1' : '',
    IsPassageBlank: kind === 'passage' ? '1' : '',
    FrontHTML: '<section>' + (kind === 'arrangement'
      ? `<div class="_jc5">★ 표시를 확인하세요.</div><div>A ${slots} B</div><div data-grammar-shuffle="arrangement">${pieces}</div>`
      : (kind === 'passage' ? '<h1>TEST</h1><div>' + text + '</div>' : '<div>A<span class="_jc2">＿</span>B</div>') + list(false))
      + '</section>',
    BackHTML: '<section><div><ruby><rb>A</rb><rt>R</rt></ruby><mark>TEST</mark> B</div><div>해설 예시</div>' +
      (kind === 'arrangement' ? `<div data-correct-choice-ids="${order}">TEST</div>` : list(true)) + '</section>',
  };
}
