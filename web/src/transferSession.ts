// The system picker hides the WebView. Returning from it is part of the same
// offline operation, not a request to check the internet for updates.
let pickerUntil = 0;
export function markTransferPicker() {
  pickerUntil = Date.now() + 5000;
}

/** Every file field: whoever chooses a file or takes a photo comes back to finish something. */
export function markFileFields() {
  const onClick = (event: Event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') markTransferPicker();
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}

export function consumeTransferPicker() {
  const opening = Date.now() < pickerUntil;
  pickerUntil = 0;
  return opening;
}

// Capture once per document, before React mounts. Clear the history marker on
// startup so subsequent app launches and ordinary reloads behave as before.
// A replacement WebView has no history state. Stay offline even if the swap rolled back,
// but reserve the success toast for the document that received a successful response.
const replacement = typeof window !== 'undefined' && window.location?.hash === '#/decks?myAmgiTransfer';
if (replacement) window.history.replaceState(null, '', '#/decks');
export const transferReload = replacement ||
  (typeof window !== 'undefined' && window.history.state?.myAmgiTransfer === true);

export function restartAfterTransfer() {
  window.history.replaceState({ myAmgiTransfer: true }, '', '#/decks');
  window.location.reload();
}
