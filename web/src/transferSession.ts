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
  (typeof window !== 'undefined' && window.history?.state?.myAmgiTransfer === true);

// Once a transfer may have installed a new collection, no work from this
// document may reach it, including a sync already waiting for its turn.
let retired = false;
export function requireCurrentSession() {
  if (retired) throw new Error('앱을 다시 열어 현재 데이터와 안전 백업을 확인해 주세요.');
}

export function retireSession(confirmed: boolean) {
  retired = true;
  if (!confirmed && typeof window !== 'undefined') {
    // The reply was lost. Restart offline, without the success notice or a retry.
    window.history.replaceState(null, '', '#/decks?myAmgiTransfer');
    window.location.reload();
  }
}

export function restartAfterTransfer() {
  window.history.replaceState({ myAmgiTransfer: true }, '', '#/decks');
  window.location.reload();
}
