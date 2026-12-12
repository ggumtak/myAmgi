import { cssStrokePlayer, type StrokePlayer } from './strokePlayback';

// Compare both the literal attribute and the browser's resolved URL. In
// particular, don't let a card's <base>, a redirect or a cache parameter
// turn this into a general-purpose object reader.
export function strokeObjectId(raw: string | null, url: string, origin: string) {
  const prefix = origin + '/media/';
  if (!url.startsWith(prefix)) return null;
  const file = url.slice(prefix.length);
  if (raw !== file && raw !== '/media/' + file && raw !== url) return null;
  const id = /^kanji_([1-9]\d{3,5})\.svg(?:\?cache=\d+)*$/.exec(file)?.[1];
  return id && /^\p{Script=Han}$/u.test(String.fromCodePoint(Number(id))) ? 'z' + id : null;
}

const selector = '.stroke-container > object.stroke-svg[type="image/svg+xml"]';

function loadedSvg(object: HTMLObjectElement) {
  const id = strokeObjectId(object.getAttribute('data'), object.data, window.location.origin);
  if (!id) return null;
  const doc = object.contentDocument;
  if (!doc || doc.URL !== object.data || doc.readyState !== 'complete' ||
      doc.contentType !== 'image/svg+xml') return null;
  const root = doc.querySelector<SVGSVGElement>(':root.acjk');
  if (!root || root.namespaceURI !== 'http://www.w3.org/2000/svg' ||
      root.localName !== 'svg' || root.id !== id || !root.getAnimations) return null;
  return root;
}

// Match the exact sibling chain from this diagram, not an unrelated button
// elsewhere in the same card. Element siblings skip formatting whitespace.
export function followsDiagram(anchor: Element, replay: Element) {
  const next = anchor.nextElementSibling;
  if (next === replay) return true;
  const meaning = next?.localName === 'hr' ? next.nextElementSibling : null;
  return !!meaning?.matches('div.meaning') && meaning.nextElementSibling === replay;
}

// Some replay scripts append another ?cache=<timestamp> on every click.
// Load doesn't bubble. Capture it on the card to also handle a replaced object.
export function watchStrokeObject(qa: HTMLElement, show: (player: StrokePlayer | null) => void) {
  const objects = qa.querySelectorAll<HTMLObjectElement>(selector);
  const buttons = qa.querySelectorAll<HTMLButtonElement>('button.replay-btn');
  const replay = buttons[0];
  if (objects.length !== 1 || buttons.length !== 1 || replay.disabled ||
      !replay.getClientRects().length || replay.textContent.trim() !== '획순 리플레이') return;
  const box = objects[0].parentElement!;
  const matchesReplay = (object: HTMLObjectElement) =>
    followsDiagram(replay.parentElement === box ? object : box, replay);
  if (!matchesReplay(objects[0])) return;

  let active = true;
  let current: SVGSVGElement | null = null;
  const refresh = () => {
    if (!active || !qa.isConnected) return;
    const items = qa.querySelectorAll<HTMLObjectElement>(selector);
    const svg = items.length === 1 && items[0].parentElement === box && matchesReplay(items[0])
      ? loadedSvg(items[0]) : null;
    // The SVG root is the load generation. Stale loads never supply a document.
    if (current === svg) return;
    current = svg;
    if (!svg || svg.querySelector('script, foreignObject, animate, animateTransform, animateMotion, set') ||
        [svg, ...svg.querySelectorAll('*')].some(el => el.getAttributeNames().some(n => /^on/i.test(n)))) {
      show(null);
      return;
    }
    show(cssStrokePlayer(svg, svg.getAnimations({ subtree: true }), replay));
  };
  const observer = new MutationObserver(refresh);
  observer.observe(box, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['data', 'type', 'class'],
  });
  box.addEventListener('load', refresh, true);
  box.addEventListener('error', refresh, true);
  refresh();
  return () => {
    active = false;
    observer.disconnect();
    box.removeEventListener('load', refresh, true);
    box.removeEventListener('error', refresh, true);
  };
}
