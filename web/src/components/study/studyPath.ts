export type ReviewerMode = 'regular' | 'jlpt' | 'jlpt-review';

export function reviewerMode(params: URLSearchParams): ReviewerMode {
  const value = params.get('jlpt');
  return value === 'review' ? 'jlpt-review' : value === '1' ? 'jlpt' : 'regular';
}

export function studyPath(deckId: number, mode: ReviewerMode = 'regular'): string {
  const suffix = mode === 'jlpt-review' ? '?jlpt=review' : mode === 'jlpt' ? '?jlpt=1' : '';
  return `#/study/${deckId}${suffix}`;
}
