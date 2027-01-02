// Idle work, the tap and React.lazy can all arrive before the same chunk.
// A failed prefetch must leave the normal route loader free to try again.
export function loadOnce<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => pending ??= load().catch(error => {
    pending = undefined;
    throw error;
  });
}

export let prefetchedStudy: typeof import('./components/study/StudyView').StudyView | undefined;
export const loadStudyView = loadOnce(async () => {
  const { StudyView } = await import('./components/study/StudyView');
  prefetchedStudy = StudyView;
  return { default: StudyView };
});

export function prepareStudy() {
  if (!prefetchedStudy) void loadStudyView().catch(() => {});
}
