// Only the display sleeps. The owner supplies its existing clock on return.
export function displayTicks(tick: () => void, ms: number) {
  let id: number | undefined;
  function visibility() {
    if (document.hidden) {
      clearInterval(id);
      id = undefined;
    } else if (id === undefined) {
      tick();
      id = window.setInterval(tick, ms);
    }
  }
  if (!document.hidden) id = window.setInterval(tick, ms);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', visibility);
  };
}
