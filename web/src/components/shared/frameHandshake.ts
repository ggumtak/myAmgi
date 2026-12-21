type Side = 'question' | 'answer';

// A new render supersedes the previous one, even for successive fronts.
// A missing handshake is diagnostic only. Never advance the reviewer here.
export function frameHandshake(notify: (missing: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;
  let expected: Side | undefined;
  let missing = false;
  function clear() {
    clearTimeout(timer);
    if (missing) notify(false);
    missing = false;
    expected = undefined;
  }
  return {
    wait(side?: Side) {
      clear();
      expected = side;
      timer = setTimeout(() => {
        missing = true;
        notify(true);
      }, 8000);
      return ++sequence;
    },
    rendered(id: unknown, side: unknown) {
      if (!expected || id !== sequence || side !== expected) return false;
      clear();
      return true;
    },
    retry(doc: Document | null, redisplay: () => void) {
      if (!missing) return;
      // Keep a typed answer in the existing document if only the ack was lost.
      if (doc?.querySelector('[contenteditable="true"]') ||
          Array.from(doc?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea') ?? [])
            .some(el => el.value)) {
        missing = false;
        notify(false);
        return;
      }
      redisplay();
    },
    clear,
  };
}
