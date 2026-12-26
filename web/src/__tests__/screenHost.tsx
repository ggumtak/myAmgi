import { act, type ReactNode } from 'react';
import { afterEach, vi } from 'vitest';
import { AppProvider, useApp, useAppSync } from '../context/AppContext';
import type { HostPrefs } from '../host';
import { ToastProvider } from '../ui/Toast';

// Node has EventTarget but no document. Give React DOM a small in-memory tree.
// React owns the state, effects, DOM updates and delegated event handlers.
class ElementNode extends EventTarget {
  nodeType = 1;
  ownerDocument = document;
  tagName: string;
  nodeName: string;
  style = { setProperty() {} };
  dataset = {};
  classList = { toggle() {} };
  attrs: Record<string, string> = {};
  children: ElementNode[] = [];
  parentNode?: ElementNode;
  nodeValue = '';
  constructor(name: string) {
    super();
    this.nodeName = this.tagName = name.toUpperCase();
  }
  get textContent(): string { return this.nodeValue + this.children.map(n => n.textContent).join(''); }
  set textContent(text: string) { this.nodeValue = text; this.children = []; }
  setAttribute(k: string, value: string) { this.attrs[k] = String(value); }
  removeAttribute(k: string) { delete this.attrs[k]; }
  appendChild(n: ElementNode) { this.insertBefore(n); }
  insertBefore(n: ElementNode, before?: ElementNode) {
    n.parentNode?.removeChild(n);
    n.parentNode = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, n);
  }
  removeChild(n: ElementNode) { this.children.splice(this.children.indexOf(n), 1); n.parentNode = undefined; }
  contains(n: ElementNode) { return this.all.includes(n); }
  focus() {}
  get all(): ElementNode[] { return [this, ...this.children.flatMap(n => n.all)]; }
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

export async function step(work: () => void = () => {}, ms = 0) {
  await act(async () => { work(); await vi.advanceTimersByTimeAsync(ms); });
}

let root: import('react-dom/client').Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

export const idle = { loggedIn: true, user: 'a', running: false, phase: 'idle', lastSync: 990_000, needsFullSync: false };
export const success = { ok: true, needsFullSync: false, lastSync: 1_000_000 };
export const lost = () => { throw new TypeError('reply lost'); };
export const failed = (status: number) => Response.json({ error: 'failed' }, { status });

export function screen(hash = '#/settings', prefs: HostPrefs = {}) {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(1_000_000);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('HTMLElement', ElementNode);
  const location = { hash, reload: vi.fn() };
  const doc = Object.assign(new EventTarget(), {
    nodeType: 9, oninput: null, hidden: false, visibilityState: 'visible',
    createElement: (name: string) => new ElementNode(name),
    createElementNS: (_: string, name: string) => new ElementNode(name),
    createTextNode: (nodeValue: string) => Object.assign(new ElementNode('#text'), { nodeType: 3, nodeValue }),
    querySelector: () => null, querySelectorAll: () => [],
  });
  vi.stubGlobal('document', doc);
  const body = new ElementNode('body');
  const container = new ElementNode('div');
  body.appendChild(container);
  const win = Object.assign(new EventTarget(), {
    document: doc, location, history: {}, HTMLIFrameElement: class {},
    setTimeout, clearTimeout, setInterval, clearInterval, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  Object.assign(doc, { defaultView: win, documentElement: new ElementNode('html'), body, activeElement: body });
  vi.stubGlobal('window', win);
  let stream: EventTarget;
  vi.stubGlobal('EventSource', class extends EventTarget {
    constructor() { super(); stream = this; }
    close() {}
  });
  const calls: string[] = [];
  const replies: Record<string, (args: HostPrefs) => unknown> = {
    info: () => ({ platform: 'android', build: 99, autoInstall: true }),
    'prefs.get': () => prefs, 'prefs.set': patch => Object.assign(prefs, patch),
    'sync.status': () => idle, 'sync.run': () => success,
    'backup.list': () => ({ backups: [], keep: 20 }), 'collection.status': () => ({}),
  };
  const rpc: Record<string, (bytes: Uint8Array) => unknown> = {};
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const name = url.split('/').pop()!;
    calls.push(name);
    if (url.startsWith('/_anki/')) return await rpc[name]?.(new Uint8Array(init.body as ArrayBuffer)) ?? new Response();
    const answer = await replies[name]?.(JSON.parse(String(init.body)));
    if (answer === undefined) throw Error('Unexpected host call ' + name);
    return answer instanceof Response ? answer : Response.json(answer);
  });
  let app: ReturnType<typeof useApp>, sync: ReturnType<typeof useAppSync>;
  function Observe() { app = useApp(); sync = useAppSync(); return null; }
  async function render(children?: ReactNode) {
    const { createRoot } = await import('react-dom/client');
    root ??= createRoot(container as unknown as HTMLElement);
    await step(() => root!.render(<ToastProvider><AppProvider><Observe />{children}</AppProvider></ToastProvider>));
  }
  const button = (label: string) => container.all.find(n => n.tagName === 'BUTTON' && n.textContent.startsWith(label));
  return {
    render, location, replies, rpc, prefs, button, body,
    click(label: string) {
      const target = button(label);
      if (!target || 'disabled' in target.attrs) throw Error('Unavailable button ' + label);
      const event = new Event('click', { bubbles: true, cancelable: true });
      return step(() => container.dispatchEvent(Object.defineProperty(event, 'target', { value: target })));
    },
    get app() { return app; }, get sync() { return sync; },
    count: (fn: string) => calls.filter(c => c === fn).length,
    emit: (name: string, data: unknown) => step(() => stream.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) }))),
    visible: (show: boolean) => step(() => {
      doc.hidden = !show;
      doc.visibilityState = show ? 'visible' : 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
    }),
    route: (next: string) => step(() => { location.hash = next; win.dispatchEvent(new Event('hashchange')); }),
  };
}
